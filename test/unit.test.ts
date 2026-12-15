// Unit + integration tests: alert rules, AI guardrails, triage, defect store and the MCP server (in-memory transport).
// Run: npm run test:unit
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpm-"));
Object.assign(process.env, { QE_DEFECTS_DIR: path.join(tmp, "defects"), QE_LOG_DIR: path.join(tmp, "logs"), LOG_LEVEL: "error", LLM_PROVIDER: "mock" });

const { evaluate, validateReading, canTransition } = await import("../app/rules.js");
const { lintSpec, typeCheck, checkDataCases } = await import("../src/qe/guardrails");
const { classify } = await import("../src/qe/triage");
const { saveDraft, fileDefect } = await import("../src/qe/defects");
const { extractJson, extractCode } = await import("../src/shared/llm");

const now = new Date().toISOString();
test("SpO2 thresholds: 92 normal, 91 HIGH, 88 HIGH, 87 CRITICAL", () => {
  assert.deepEqual([92, 91, 88, 87].map((v) => evaluate({ type: "spo2", value: v }).severity), ["NONE", "HIGH", "HIGH", "CRITICAL"]);
});
test("blood pressure: systolic 180 or diastolic 120 is a crisis", () => {
  assert.equal(evaluate({ type: "blood_pressure", value: { systolic: 180, diastolic: 90 } }).severity, "CRITICAL");
  assert.equal(evaluate({ type: "blood_pressure", value: { systolic: 150, diastolic: 120 } }).severity, "CRITICAL");
  assert.equal(evaluate({ type: "blood_pressure", value: { systolic: 160, diastolic: 90 } }).severity, "HIGH");
});
test("implausible readings are rejected as data errors, not alerts", () => {
  assert.ok(validateReading({ type: "spo2", value: 101, takenAt: now }).value);
  assert.ok(validateReading({ type: "blood_pressure", value: { systolic: 80, diastolic: 90 }, takenAt: now }).value);
  assert.ok(validateReading({ type: "heart_rate", value: 70, takenAt: "2099-01-01T00:00:00Z" }).takenAt);
  assert.deepEqual(validateReading({ type: "glucose", value: 5.5, takenAt: now }), {});
});
test("alert workflow: nurses acknowledge, only clinicians resolve, with a note", () => {
  const open = { status: "OPEN" };
  assert.equal(canTransition(open, "acknowledge", "nurse").ok, true);
  assert.equal(canTransition(open, "resolve", "nurse", "a long enough note").code, 403);
  assert.equal(canTransition(open, "resolve", "clinician", "short").code, 422);
  assert.equal(canTransition({ status: "ACKNOWLEDGED" }, "acknowledge", "nurse").code, 409);
});

const spec = `import { test, expect } from "../../support/fixtures";\ntest("AC1: a", async () => { expect(1).toBe(1); });\ntest("AC2: b", async () => { expect(2).toBe(2); });`;
test("guardrails pass a clean generated spec", () => {
  assert.deepEqual(lintSpec(spec, ["AC1", "AC2"]).filter((c) => !c.ok), []);
});
test("guardrails catch .only, sleeps, secrets, external calls and missing acceptance criteria", () => {
  const bad = spec.replace('test("AC2', 'test.only("AC9') + `\nawait page.waitForTimeout(500); const k = "Demo#Nurse1"; await fetch("https://example.com");`;
  const failed = lintSpec(bad, ["AC1", "AC2"]).filter((c) => !c.ok).map((c) => c.name);
  assert.deepEqual(failed.sort(), ["covers every acceptance criterion", "no .only", "no external calls", "no fixed sleeps", "no secrets"]);
});
test("type check catches a helper the model invented", () => {
  fs.mkdirSync("tests/generated/pending", { recursive: true });
  const f = "tests/generated/pending/UNIT-TC.spec.ts";
  fs.writeFileSync(f, `import { test, expect } from "../../support/fixtures";\ntest("AC1", async ({ api }) => { await (await api()).dischargePatient("P-1"); expect(1).toBe(1); });\n`);
  try { const r = typeCheck(f); assert.equal(r.ok, false); assert.match(r.detail, /dischargePatient/); } finally { fs.rmSync(f); }
});
test("test-data oracle rejects wrong expectations, duplicates and malformed cases", () => {
  const { accepted, rejected } = checkDataCases([
    { id: "AI-01", title: "HR 121", reading: { type: "heart_rate", value: 121 }, expectedSeverity: "HIGH" },
    { id: "AI-02", title: "HR 120 wrongly HIGH", reading: { type: "heart_rate", value: 120 }, expectedSeverity: "HIGH" },
    { id: "AI-03", title: "dup", reading: { type: "heart_rate", value: 121 }, expectedSeverity: "HIGH" },
    { id: "AI-04", title: "bad SpO2", reading: { type: "spo2", value: 120 }, expectedField: "value" },
    { title: "no id" },
  ]);
  assert.deepEqual(accepted.map((c) => c.id), ["AI-01", "AI-04"]);
  assert.match(rejected[0].reason, /alert rules give NONE/);
  assert.match(rejected[1].reason, /same reading/);
});
test("triage classifies failures by type", () => {
  const o = (status: any, err: string, title = "x") => ({ id: "", title, file: "f", line: 1, project: "api", status, durationMs: 1, attempts: 1, errors: [err] });
  assert.equal(classify(o("failed", 'Expected: "HIGH"\nReceived: "NONE"', "TH-02 SpO2 91% is HIGH")).component, "SpO2 alerting");
  assert.equal(classify(o("failed", "waiting for getByRole('button', { name: 'Acknowledge' })")).category, "test-maintenance");
  assert.equal(classify(o("failed", "connect ECONNREFUSED 127.0.0.1:3310")).category, "environment");
  assert.equal(classify(o("flaky", "Expected: 200\nReceived: 503")).category, "flaky");
});
test("defects: validated drafts, named approver required, no duplicates", () => {
  const base = { id: "DRAFT-C01-x", signature: "sig-1", title: "SpO2 alerting: 91% not flagged", severity: "Critical" as const, component: "SpO2 alerting",
    summary: "s", steps: ["a"], expected: "HIGH", actual: "NONE", tests: ["t"], evidence: [], draftedBy: "unit" };
  assert.throws(() => saveDraft({ ...base, id: "DRAFT-bad", title: "short" }), /title/);
  saveDraft(base);
  assert.throws(() => saveDraft({ ...base, id: "DRAFT-C01-y" }), /Duplicate/);
  assert.throws(() => fileDefect("DRAFT-C01-x", ""), /human approver/);
  assert.equal(fileDefect("DRAFT-C01-x", "Jane Lead").key, "DEF-001");
});
test("model replies: JSON and code are extracted from prose", () => {
  assert.deepEqual(extractJson('Sure: ```json\n{"next":"executor"}\n```'), { next: "executor" });
  assert.equal(extractCode("x\n```ts\nconst a = 1;\n```"), "const a = 1;\n");
});

// ---- MCP server over an in-memory transport ----
let client: any;
before(async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { createServer } = await import("../src/mcp/server");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer().connect(a);
  client = new Client({ name: "unit", version: "1.0.0" });
  await client.connect(b);
});
after(async () => { await client?.close(); setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref(); });
const out = (r: any) => JSON.parse(r.content[0].text);

test("MCP: lists the QA tools; file_defect requires an approver", async () => {
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 10);
  assert.deepEqual(tools.find((t: any) => t.name === "file_defect").inputSchema.required.sort(), ["approvedBy", "draftId"]);
});
test("MCP: validate_api reaches the app and checks status codes", async () => {
  assert.equal(out(await client.callTool({ name: "validate_api", arguments: { method: "GET", path: "/api/patients", role: "nurse", expectedStatus: 200 } })).pass, true);
  const anon = out(await client.callTool({ name: "validate_api", arguments: { method: "GET", path: "/api/patients", role: "anonymous", expectedStatus: 200 } }));
  assert.equal(anon.status, 401);
});
test("MCP: unsafe inputs are refused by the tool schemas", async () => {
  assert.equal((await client.callTool({ name: "validate_api", arguments: { method: "POST", path: "/api/test/reset" } })).isError, true);
  assert.equal((await client.callTool({ name: "run_tests", arguments: { grep: "x; rm -rf /" } })).isError, true);
  assert.equal((await client.callTool({ name: "file_defect", arguments: { draftId: "DRAFT-C01-x", approvedBy: "" } })).isError, true);
});
