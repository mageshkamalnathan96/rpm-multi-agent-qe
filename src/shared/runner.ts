import { spawn } from "node:child_process";
import fs from "node:fs";
import { readReport, DEFAULT_REPORT, type RunSummary, type TestOutcome } from "./report";
import { createLogger } from "./logger";

const log = createLogger("runner");

export interface RunOptions {
  project?: string;      // api | generated | ui-chromium | ...
  grep?: string;         // e.g. "@smoke"
  bugs?: string;         // demo defects to switch on in the app, e.g. "tolerance,limit"
  timeoutMs?: number;
}
export interface RunResult { exitCode: number; durationMs: number; summary: RunSummary; failures: TestOutcome[]; stdoutTail: string; command: string }

let running = false; // one run at a time: Playwright writes to shared report folders

// Runs Playwright as a child process and returns a structured summary (used by the MCP server and the agent).
export async function runPlaywright(opts: RunOptions = {}): Promise<RunResult> {
  if (running) throw new Error("A test run is already in progress. Wait for it to finish, then try again.");
  if (opts.grep && !/^[@\w\s|().:-]{1,80}$/.test(opts.grep)) throw new Error("grep may only contain letters, digits, spaces and @ | ( ) . : -");
  if (opts.project && !/^[\w-]{1,40}$/.test(opts.project)) throw new Error("Invalid project name.");
  if (opts.bugs && !/^[a-z0-9,]{0,60}$/.test(opts.bugs)) throw new Error("bugs must be a comma-separated list of lower-case names.");

  const args = ["playwright", "test", "--reporter=list,json"];
  if (opts.project) args.push(`--project=${opts.project}`);
  if (opts.grep) args.push("--grep", opts.grep);
  const env = { ...process.env, BUGS: opts.bugs ?? "", PLAYWRIGHT_JSON_OUTPUT_NAME: DEFAULT_REPORT, FORCE_COLOR: "0" };
  const command = `npx ${args.join(" ")}${opts.bugs ? `  (BUGS=${opts.bugs})` : ""}`;
  log.info("starting test run", { command });

  running = true;
  const started = Date.now();
  try {
    const { code, out } = await new Promise<{ code: number; out: string }>((resolve, reject) => {
      const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", args, { env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => { out = (out + d).slice(-20_000); });
      child.stderr.on("data", (d) => { out = (out + d).slice(-20_000); });
      const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error(`Test run timed out after ${opts.timeoutMs} ms.`)); }, opts.timeoutMs ?? 600_000);
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (c) => { clearTimeout(timer); resolve({ code: c ?? 1, out }); });
    });
    if (!fs.existsSync(DEFAULT_REPORT)) throw new Error(`Playwright did not write ${DEFAULT_REPORT}. Output:\n${out.slice(-2000)}`);
    const { summary, outcomes } = readReport();
    const result = { exitCode: code, durationMs: Date.now() - started, summary,
      failures: outcomes.filter((o) => o.status === "failed" || o.status === "flaky"), stdoutTail: out.slice(-1500), command };
    log.info("test run finished", { exitCode: code, ...summary });
    return result;
  } finally {
    running = false;
  }
}
