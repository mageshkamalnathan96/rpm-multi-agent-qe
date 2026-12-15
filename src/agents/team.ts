import fs from "node:fs";
import path from "node:path";
import { extractCode, type ToolCall } from "../shared/llm";
import type { AgentSpec, ToolResult } from "./agent";
import { ROOT } from "./mcp-client";

// The five specialist agents. Each has one job and only the MCP tools that job needs.
// `mock` is the deterministic stand-in used when LLM_PROVIDER=mock (default, and in CI):
// it follows the same plan a real model is asked to follow, deciding each step from earlier tool results.

let n = 0;
const call = (name: string, input: Record<string, unknown> = {}): { toolCalls: ToolCall[] } => ({ toolCalls: [{ id: `call_${++n}`, name, input }] });
const last = (done: ToolResult[], name: string) => [...done].reverse().find((r) => r.name === name);
const json = (s?: string) => { try { return JSON.parse(s ?? ""); } catch { return undefined; } };

export const testDesigner: AgentSpec = {
  name: "test-designer",
  role: "You are a senior SDET. Turn the user story into ONE Playwright TypeScript spec covering every acceptance criterion; start each test title " +
    "with its AC id and tag it @regression. Use only these helpers: fixtures { test, expect } from \"../../support/fixtures\" with api(role?) → client " +
    "(sendReading(patient, reading), patient(id), acknowledge(alertId), resolve(alertId, note)), patient fixture (a fresh synthetic patient); " +
    "reading(type, value) and bp(s, d) from \"../../support/data\". Save it with save_test_spec. If a guardrail fails, fix the code and save again (max 2 tries).",
  tools: ["save_test_spec"],
  mock: (req, done) => {
    const id = req.messages[0].content.match(/#\s*([A-Z]+-\d+)/)?.[1] ?? "";
    const acs = [...req.messages[0].content.matchAll(/\*\*(AC\d+):\*\*/g)].map((m) => m[1]);
    const saved = json(last(done, "save_test_spec")?.output);
    if (!saved) {
      const recorded = path.join(ROOT, "src/agents/recorded", `${id}.md`);
      if (!fs.existsSync(recorded)) return { text: `No recorded answer for ${id} in mock mode. Use LLM_PROVIDER=anthropic or openai to generate it live.` };
      return call("save_test_spec", { storyId: id, acceptanceCriteria: acs, code: extractCode(fs.readFileSync(recorded, "utf8")) });
    }
    return { text: `${id}: spec saved to ${saved.file}; guardrails ${saved.ready ? "all passed" : "FAILED"}. Waiting for human review before it joins CI.` };
  },
};

export const testDataAgent: AgentSpec = {
  name: "test-data",
  role: "You design synthetic vital-sign test data (never real patient data) using boundary value analysis around the alert thresholds: " +
    "SpO2 <92 HIGH, <88 CRITICAL; heart rate >120 or <45 HIGH; BP systolic >=160 HIGH, >=180 or diastolic >=120 CRITICAL; glucose <4.0 or >13.9 HIGH, <3.0 CRITICAL. " +
    "Also include invalid readings (expectedField = the invalid field). Call save_test_data once with 10-15 cases: " +
    '{"id":"AI-01","title","reading":{"type","value"},"expectedSeverity":"NONE|HIGH|CRITICAL"} or {"expectedField":"value|type"}.',
  tools: ["save_test_data"],
  mock: (_req, done) => {
    const saved = json(last(done, "save_test_data")?.output);
    if (saved) return { text: `Saved ${saved.accepted} cases; the oracle rejected ${saved.rejected.length}: ${saved.rejected.map((r: any) => `${r.id} (${r.reason})`).join("; ") || "none"}.` };
    const c = (id: string, title: string, type: string, value: unknown, exp: Record<string, string>) => ({ id, title, reading: { type, value }, ...exp });
    return call("save_test_data", { cases: [
      c("AI-01", "SpO2 92 sits exactly on the normal edge", "spo2", 92, { expectedSeverity: "NONE" }),
      c("AI-02", "SpO2 91 is just below normal", "spo2", 91, { expectedSeverity: "HIGH" }),
      c("AI-03", "SpO2 87 is just below the critical edge", "spo2", 87, { expectedSeverity: "CRITICAL" }),
      c("AI-04", "heart rate 121 just above the upper limit", "heart_rate", 121, { expectedSeverity: "HIGH" }),
      c("AI-05", "heart rate 44 just below the lower limit", "heart_rate", 44, { expectedSeverity: "HIGH" }),
      c("AI-06", "BP 179/119 just under crisis level", "blood_pressure", { systolic: 179, diastolic: 119 }, { expectedSeverity: "HIGH" }),
      c("AI-07", "BP 120/120 diastolic at crisis level", "blood_pressure", { systolic: 121, diastolic: 120 }, { expectedSeverity: "CRITICAL" }),
      c("AI-08", "glucose 13.9 at the high edge", "glucose", 13.9, { expectedSeverity: "NONE" }),
      c("AI-09", "glucose 3.0 at the critical edge", "glucose", 3.0, { expectedSeverity: "HIGH" }),
      c("AI-10", "SpO2 of 100.5 is not a valid reading", "spo2", 100.5, { expectedField: "value" }),
      c("AI-11", "temperature is not a supported vital", "temperature", 37.2, { expectedField: "type" }),
      // Deliberate model mistakes, to show the oracle catching them:
      c("AI-12", "heart rate 120 treated as HIGH (model error)", "heart_rate", 120, { expectedSeverity: "HIGH" }),
      c("AI-13", "repeat of AI-02 (model repeated itself)", "spo2", 91, { expectedSeverity: "HIGH" }),
    ] });
  },
};

export const executor: AgentSpec = {
  name: "executor",
  role: "You run the regression. Call health_check, then run_tests once for the requested scope. If health_check shows a problem, report it instead of running. " +
    "Reply with the counts and the failing test titles. Never claim a test passed unless run_tests says so.",
  tools: ["health_check", "run_tests"],
  mock: (req, done) => {
    if (!last(done, "health_check")) return call("health_check");
    const run = last(done, "run_tests");
    if (!run) {
      const bugs = req.messages[0].content.match(/demo bugs: ([a-z0-9,]+)/)?.[1];
      const project = req.messages[0].content.match(/project: ([\w-]+)/)?.[1];
      return call("run_tests", { ...(project ? { project } : {}), ...(bugs ? { bugs } : {}) });
    }
    const r = json(run.output);
    if (!r) return { text: `Run failed: ${run.output.slice(0, 300)}` };
    const s = r.summary;
    return { text: `${s.total} tests: ${s.passed} passed, ${s.failed} failed, ${s.flaky} flaky.${r.failures.length ? ` Failing: ${r.failures.map((f: any) => f.title.split(" › ").at(-1)).join("; ")}` : ""}` };
  },
};

export const triageAgent: AgentSpec = {
  name: "triage",
  role: "You are a QA lead triaging failures for a remote patient monitoring app. Call triage_failures. For each cluster, state category, likely root cause and next step. " +
    "You may use validate_api once per cluster to reproduce a suspected product defect. Product defects go to the reporter; test-maintenance, environment and flaky go to the automation team.",
  tools: ["triage_failures", "validate_api"],
  mock: (_req, done) => {
    const t = json(last(done, "triage_failures")?.output);
    if (!t) return call("triage_failures");
    if (!t.clusters.length) return { text: "No failures to triage." };
    const why: Record<string, string> = {
      "product-defect": "rule or permission does not match the requirement → reporter",
      "test-maintenance": "UI label/locator changed → update the page object",
      environment: "service unavailable → check health, rerun", flaky: "passed on retry → quarantine if it repeats",
    };
    return { text: t.clusters.map((c: any) => `${c.id} ${c.category} · ${c.component} · ${c.tests.length} test(s): ${why[c.category]}` +
      (c.expected ? ` (expected ${c.expected}, got ${c.actual})` : "")).join("\n") };
  },
};

const SEVERITY: Record<string, string> = { "SpO2 alerting": "Critical", "Alert workflow": "High", "Alert de-duplication": "Medium" };
export const reporter: AgentSpec = {
  name: "reporter",
  role: "You write clear, factual defect reports for a remote patient monitoring app, using only the triage evidence. For each product-defect cluster call draft_defect " +
    "(title under 100 characters; severity Critical if a patient alert can be missed or under-graded, High for permission or audit problems, Medium otherwise; numbered steps). " +
    "Then call file_defect for each draft: a person must approve each one, and you must accept their decision.",
  tools: ["draft_defect", "file_defect", "get_defect", "list_defects"],
  maxSteps: 12,
  mock: (req, done) => {
    const clusters: any[] = json(req.messages[0].content.split("TRIAGE:")[1])?.clusters?.filter((c: any) => c.category === "product-defect") ?? [];
    const drafted = done.filter((r) => r.name === "draft_defect");
    const next = clusters[drafted.length];
    if (next) {
      const t = next.tests[0];
      return call("draft_defect", {
        clusterId: next.id, draftedBy: "reporter-agent (mock)",
        title: `${next.component}: expected ${next.expected ?? "requirement"} but got ${next.actual ?? "a different result"}`.slice(0, 100),
        severity: SEVERITY[next.component] ?? "Medium",
        summary: `${next.tests.length} automated test(s) show ${next.component} not following the requirement. ${next.evidence}`,
        steps: ["Start the app in test mode with a new synthetic patient.", `Run: npx playwright test tests/${t.location} --project=${t.project}`, "Compare the response with the expected value."],
      });
    }
    const filing = done.filter((r) => r.name === "file_defect").length;
    const drafts = drafted.filter((r) => !r.isError).map((r) => json(r.output));
    if (filing < drafts.length) return call("file_defect", { draftId: drafts[filing].draftId, approvedBy: "(requested)" });
    const filed = done.filter((r) => r.name === "file_defect").map((r) => { const f = json(r.output); return f ? `Filed ${f.key} "${f.title}" (approved by ${f.approvedBy}).` : r.output.split("\n")[0]; });
    return { text: [`${drafts.length} defect draft(s) written.`, ...filed].join("\n") };
  },
};

export const TEAM = { "test-designer": testDesigner, "test-data": testDataAgent, executor, triage: triageAgent, reporter };
export type AgentName = keyof typeof TEAM;
