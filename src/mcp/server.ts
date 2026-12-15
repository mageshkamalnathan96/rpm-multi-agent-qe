// rpm-qe MCP server: the QA toolbox shared by every agent (and by Claude Desktop / VS Code).
// Transport: stdio. stdout carries protocol messages only; all logging goes to stderr.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runPlaywright } from "../shared/runner";
import { DEFAULT_REPORT } from "../shared/report";
import { createLogger } from "../shared/logger";
import { providerName } from "../shared/llm";
import { triage } from "../qe/triage";
import { saveDraft, fileDefect, listDefects, getDefect, toMarkdown, type Severity } from "../qe/defects";
import { lintSpec, typeCheck, checkDataCases } from "../qe/guardrails";
import { USERS, type Role } from "../../tests/support/data";

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")); // clients may start us from any folder
const log = createLogger("mcp");
export const PENDING_DIR = "tests/generated/pending";
export const AI_DATA_FILE = "tests/data/ai-generated-readings.json";

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
const fail = (msg: string, fix?: string) => ({ isError: true, content: [{ type: "text" as const, text: fix ? `${msg}\nHow to fix: ${fix}` : msg }] });

// App under test: QE_BASE_URL if set, otherwise started in-process in test mode on a free port.
let baseUrl = process.env.QE_BASE_URL || "";
async function appUrl() {
  if (baseUrl) return baseUrl;
  process.env.TEST_MODE = "1";
  const { createApp } = await import("../../app/server.js");
  const srv = createApp().listen(0);
  await new Promise((r) => srv.once("listening", r));
  return (baseUrl = `http://localhost:${(srv.address() as AddressInfo).port}`);
}

export function createServer() {
  const server = new McpServer({ name: "rpm-qe", version: "1.0.0" }, {
    instructions: "QA tools for the VitalWatch remote patient monitoring demo app. Never call file_defect unless a named person approved that draft.",
  });

  server.registerTool("health_check", {
    description: "Diagnose the setup: Node, Playwright, app under test, last report, LLM provider. Call this first when another tool fails.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    const pw = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["playwright", "--version"], { encoding: "utf8" });
    let app: unknown;
    try { const u = await appUrl(); app = { url: u, ...(await (await fetch(`${u}/api/health`, { signal: AbortSignal.timeout(5000) })).json()) }; }
    catch (e: any) { app = `UNREACHABLE: ${e.message}`; }
    return ok({ node: process.version, playwright: pw.status === 0 ? pw.stdout.trim() : "NOT FOUND → npm ci", app,
      lastReport: fs.existsSync(DEFAULT_REPORT) ? fs.statSync(DEFAULT_REPORT).mtime.toISOString() : "none", llmProvider: providerName() });
  });

  server.registerTool("run_tests", {
    description: "Run Playwright tests and return counts plus failing tests (error, location, trace). bugs switches on demo defects in the app: spo2, resolve, dedupe, relabel, flaky.",
    inputSchema: {
      project: z.string().regex(/^[\w-]{1,30}$/).optional().describe("api | generated | ui-chromium | ui-firefox | ui-webkit"),
      grep: z.string().regex(/^[@\w\s|().:-]{1,60}$/).optional().describe("tag or text, e.g. @smoke"),
      bugs: z.string().regex(/^[a-z0-9,]{0,40}$/).optional(),
    },
  }, async (args) => {
    try {
      const r = await runPlaywright({ ...args, timeoutMs: 900_000 });
      return ok({ summary: r.summary, failures: r.failures.slice(0, 15).map((f) => ({ title: f.title, project: f.project, status: f.status,
        location: `${f.file}:${f.line}`, error: f.errors[0]?.split("\n").slice(0, 5).join("\n"), trace: f.tracePath })) });
    } catch (e: any) { return fail(`Test run failed: ${e.message}`, "call health_check"); }
  });

  server.registerTool("validate_api", {
    description: "Call an endpoint as nurse, clinician or anonymous and check the status code. Use it to reproduce a suspected defect directly.",
    inputSchema: {
      method: z.enum(["GET", "POST"]), path: z.string().regex(/^\/api\/(?!test\/)[\w\/?=&.-]{1,100}$/),
      role: z.enum(["nurse", "clinician", "anonymous"]).default("nurse"), body: z.record(z.string(), z.unknown()).optional(),
      expectedStatus: z.number().int().min(100).max(599).optional(),
    },
  }, async ({ method, path: p, role, body, expectedStatus }) => {
    try {
      const u = await appUrl();
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (role !== "anonymous") headers.authorization = `Bearer ${(await (await fetch(`${u}/api/auth/login`, { method: "POST", headers, body: JSON.stringify(USERS[role as Role]) })).json()).token}`;
      const t0 = Date.now();
      const res = await fetch(u + p, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
      const json = await res.json().catch(() => null);
      return ok({ pass: !expectedStatus || res.status === expectedStatus, status: res.status, ms: Date.now() - t0, body: json });
    } catch (e: any) { return fail(`Request failed: ${e.message}`, "call health_check; check QE_BASE_URL"); }
  });

  server.registerTool("save_test_spec", {
    description: "Save an AI-written Playwright spec for a user story into tests/generated/pending and run the guardrails (lint + type check). It does NOT run in CI until a person approves it.",
    inputSchema: { storyId: z.string().regex(/^[A-Z]+-\d+$/), code: z.string().min(50).max(20_000), acceptanceCriteria: z.array(z.string().regex(/^AC\d+$/)).min(1) },
  }, async ({ storyId, code, acceptanceCriteria }) => {
    fs.mkdirSync(PENDING_DIR, { recursive: true });
    const file = path.join(PENDING_DIR, `${storyId}.spec.ts`);
    fs.writeFileSync(file, `// AI-GENERATED for ${storyId}. NOT YET REVIEWED. Approve with: npm run approve -- ${file} "<your name>"\n${code}`);
    const checks = [...lintSpec(code, acceptanceCriteria), typeCheck(file)];
    const ready = checks.every((c) => c.ok);
    fs.writeFileSync(file.replace(".spec.ts", ".checks.json"), JSON.stringify({ storyId, ready, checks }, null, 2));
    return ok({ file, ready, checks });
  });

  server.registerTool("save_test_data", {
    description: "Save AI-proposed boundary test cases for vital-sign readings. Each case is checked against the app's alert rules (the oracle); wrong or duplicate cases are rejected.",
    inputSchema: { cases: z.array(z.record(z.string(), z.unknown())).min(1).max(50) },
  }, async ({ cases }) => {
    const { accepted, rejected } = checkDataCases(cases);
    fs.writeFileSync(AI_DATA_FILE, JSON.stringify({ savedAt: new Date().toISOString(), cases: accepted }, null, 2) + "\n");
    return ok({ accepted: accepted.length, rejected, file: AI_DATA_FILE });
  });

  server.registerTool("triage_failures", {
    description: "Group failing and flaky tests from the last run into root-cause clusters: product-defect, test-maintenance, environment or flaky.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    try { const t = triage(); fs.mkdirSync("reports", { recursive: true }); fs.writeFileSync("reports/triage.json", JSON.stringify(t, null, 2)); return ok(t); }
    catch (e: any) { return fail(e.message, "call run_tests first"); }
  });

  server.registerTool("draft_defect", {
    description: "Create a defect DRAFT for one product-defect cluster. You write the title, severity, summary and steps; the server attaches the failing tests and evidence from triage. Drafts are not filed.",
    inputSchema: {
      clusterId: z.string().regex(/^C\d{2}$/), title: z.string().min(10).max(120), severity: z.enum(["Critical", "High", "Medium", "Low"]),
      summary: z.string().min(10).max(1500), steps: z.array(z.string().min(3)).min(1).max(10), draftedBy: z.string().max(60).default("agent"),
    },
  }, async ({ clusterId, title, severity, summary, steps, draftedBy }) => {
    if (!fs.existsSync("reports/triage.json")) return fail("No triage yet.", "call triage_failures first");
    const c = JSON.parse(fs.readFileSync("reports/triage.json", "utf8")).clusters.find((x: any) => x.id === clusterId);
    if (!c) return fail(`Cluster ${clusterId} not found.`);
    if (c.category !== "product-defect") return fail(`${clusterId} is ${c.category}, not a product defect: route it to the automation team instead.`);
    try {
      const d = saveDraft({ id: `DRAFT-${clusterId}-${Date.now().toString(36)}`, signature: c.signature, title, severity: severity as Severity, component: c.component, summary, steps,
        expected: c.expected ?? "Behaviour in the requirement", actual: c.actual ?? c.evidence, draftedBy,
        tests: c.tests.map((t: any) => `[${t.project}] ${t.title} (${t.location})`), evidence: [c.evidence, ...c.tests.filter((t: any) => t.trace).map((t: any) => `trace: ${t.trace}`)] });
      fs.writeFileSync(path.join(process.env.QE_DEFECTS_DIR || "defects", `${d.id}.md`), toMarkdown(d));
      return ok({ draftId: d.id, title: d.title, severity: d.severity, tests: d.tests.length });
    } catch (e: any) { return fail(e.message); }
  });

  server.registerTool("get_defect", {
    description: "Return one defect or draft as Markdown, for a person to review.", inputSchema: { id: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ id }) => { try { return ok(toMarkdown(getDefect(id))); } catch (e: any) { return fail(e.message); } });

  server.registerTool("list_defects", {
    description: "List defect drafts and filed defects.", inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => ok(listDefects().map((d) => ({ id: d.id, key: d.key, status: d.status, severity: d.severity, title: d.title, approvedBy: d.approvedBy }))));

  server.registerTool("file_defect", {
    description: "File a reviewed draft. REQUIRES the name of the person who approved it. Never call without explicit human approval of this draft.",
    inputSchema: { draftId: z.string().regex(/^DRAFT-[\w-]+$/), approvedBy: z.string().min(2).max(80) },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ draftId, approvedBy }) => {
    try { const d = fileDefect(draftId, approvedBy); log.info("defect filed", { key: d.key, approvedBy }); return ok({ key: d.key, title: d.title, approvedBy: d.approvedBy }); }
    catch (e: any) { return fail(e.message); }
  });

  return server;
}

if (process.argv[1]?.match(/mcp[\\/]server\.(ts|js)$/)) {
  createServer().connect(new StdioServerTransport()).then(() => log.info("rpm-qe MCP server ready on stdio"))
    .catch((e) => { log.error("MCP server failed", { error: String(e) }); process.exit(1); });
}
