import fs from "node:fs";
import readline from "node:readline/promises";
import { chat, extractJson } from "../shared/llm";
import { createLogger } from "../shared/logger";
import { runAgent, type AgentRun, type ApprovalGate } from "./agent";
import { connect, toolSpecs, toolText, RPM_QE } from "./mcp-client";
import { TEAM, type AgentName } from "./team";

// Orchestrator (supervisor pattern): an LLM decides which specialist agent works next, based on shared state.
// Its choice is checked against the allowed hand-offs; an invalid choice falls back to the standard plan.
//   npm run agents                         full run (design → data → execute → triage → report)
//   npm run agents -- --bugs=spo2,resolve  switch on demo defects so the team has something to find
//   npm run agents -- --skip-design        start from execution
// Filing a defect always asks a person (in CI, with no terminal, nothing is filed).

const log = createLogger("orchestrator");
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const opts = { bugs: arg("bugs") ?? "", project: arg("project") ?? "", skipDesign: process.argv.includes("--skip-design") };

interface State {
  storiesToDesign: string[]; designed: string[]; dataSaved: boolean; executed: boolean;
  failures: number; triage?: any; productDefects: number; reported: boolean;
}

// Which agents may run now (hand-off rules). "finish" is always allowed once tests have run.
function allowed(s: State): Array<AgentName | "finish"> {
  const a: Array<AgentName | "finish"> = [];
  if (s.storiesToDesign.length) a.push("test-designer");
  if (!s.dataSaved) a.push("test-data");
  if (!s.executed && !s.storiesToDesign.length && s.dataSaved) a.push("executor");
  if (s.executed && s.failures > 0 && !s.triage) a.push("triage");
  if (s.triage && s.productDefects > 0 && !s.reported) a.push("reporter");
  if (s.executed && (s.failures === 0 || (s.triage && (s.productDefects === 0 || s.reported)))) a.push("finish");
  return a;
}

const gate: ApprovalGate = async (agent, call, client) => {
  const draftId = String(call.input.draftId);
  if (!process.stdin.isTTY) return { approved: false, reason: `${draftId} waits for human review (no person available to approve).` };
  console.log(`\n──── ${agent} wants to file ${draftId} ────\n${toolText(await client.callTool({ name: "get_defect", arguments: { id: draftId } }))}`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const name = (await rl.question("Type your name to approve filing, or press Enter to reject: ")).trim();
  rl.close();
  return name.length >= 2 ? { approved: true, input: { ...call.input, approvedBy: name }, reason: `approved by ${name}` } : { approved: false, reason: `${draftId} rejected by reviewer.` };
};

function taskFor(agent: AgentName, s: State): string {
  switch (agent) {
    case "test-designer": return fs.readFileSync(s.storiesToDesign[0], "utf8");
    case "test-data": return "Design boundary and invalid test cases for vital-sign readings, then save them.";
    case "executor": return `Run the regression.${opts.project ? ` project: ${opts.project}` : ""}${opts.bugs ? ` demo bugs: ${opts.bugs}` : ""}`;
    case "triage": return "Triage the failures from the last run.";
    case "reporter": return `Write defect drafts for the product-defect clusters, then request filing.\nTRIAGE:${JSON.stringify(s.triage)}`;
  }
}

export async function orchestrate() {
  const { client, close } = await connect(RPM_QE);
  const tools = await toolSpecs(client);
  const stories = fs.readdirSync("stories").filter((f) => f.endsWith(".md")).map((f) => `stories/${f}`);
  const s: State = { storiesToDesign: opts.skipDesign ? [] : stories, designed: [], dataSaved: opts.skipDesign, executed: false, failures: 0, productDefects: 0, reported: false };
  const timeline: Array<{ step: number; agent: string; reason: string; run?: AgentRun }> = [];
  console.log(`Orchestrator connected to rpm-qe MCP (${tools.length} tools). Team: ${Object.keys(TEAM).join(", ")}\n`);

  try {
    for (let step = 1; step <= 12; step++) {
      const options = allowed(s);
      const res = await chat({
        task: "orchestrator",
        system: "You coordinate a QA agent team. Pick the next agent from the allowed list only. Reply with JSON: {\"next\":\"<name>\",\"reason\":\"<one sentence>\"}.",
        messages: [{ role: "user", content: JSON.stringify({ allowed: options, state: { ...s, triage: s.triage ? `${s.triage.clusters.length} clusters` : null } }) }],
      }, () => ({ text: JSON.stringify({ next: options[0], reason: `standard plan: ${options[0]} is the next step that is allowed` }) }));
      let decision: { next: string; reason: string };
      try { decision = extractJson(res.text); } catch { decision = { next: "", reason: "" }; }
      if (!options.includes(decision.next as AgentName)) {
        log.warn("orchestrator chose an agent that is not allowed; using the standard plan", { chose: decision.next, allowed: options });
        decision = { next: options[0], reason: "fallback to the standard plan" };
      }
      if (decision.next === "finish") { timeline.push({ step, agent: "finish", reason: decision.reason }); break; }

      const agent = decision.next as AgentName;
      console.log(`[${step}] ${agent}: ${decision.reason}`);
      const run = await runAgent(TEAM[agent], taskFor(agent, s), client, tools, gate);
      console.log(`    ${run.output.split("\n").join("\n    ")}`);
      timeline.push({ step, agent, reason: decision.reason, run });

      // Update shared state from tool results (facts), never from the agent's free text.
      const out = (name: string) => run.results.filter((r) => r.name === name && !r.isError).map((r) => JSON.parse(r.output));
      if (agent === "test-designer") s.designed.push(s.storiesToDesign.shift()!);
      if (agent === "test-data") s.dataSaved = true;
      if (agent === "executor") { const r = out("run_tests").at(-1); s.executed = true; s.failures = r ? r.summary.failed + r.summary.flaky : 1; }
      if (agent === "triage") { s.triage = out("triage_failures").at(-1) ?? { clusters: [] }; s.productDefects = s.triage.clusters.filter((c: any) => c.category === "product-defect").length; }
      if (agent === "reporter") s.reported = true;
    }
  } finally {
    await close();
  }

  const md = ["# Multi-agent QA run", "", `${new Date().toISOString()} · LLM: ${process.env.LLM_PROVIDER || "mock"}${opts.bugs ? ` · demo bugs: ${opts.bugs}` : ""}`, "",
    "| Step | Agent | Why | Tool calls |", "|---|---|---|---|",
    ...timeline.map((t) => `| ${t.step} | ${t.agent} | ${t.reason} | ${t.run?.results.map((r) => r.name + (r.isError ? " ✘" : "")).join(", ") ?? ""} |`), "",
    ...timeline.filter((t) => t.run).flatMap((t) => [`## ${t.step}. ${t.agent}`, "", t.run!.output, ""])];
  fs.mkdirSync("reports", { recursive: true });
  fs.writeFileSync("reports/orchestration.md", md.join("\n"));
  console.log("\nTimeline and agent outputs: reports/orchestration.md");
}

if (process.argv[1]?.endsWith("orchestrator.ts")) orchestrate().catch((e) => { console.error(e.message); process.exit(1); });
