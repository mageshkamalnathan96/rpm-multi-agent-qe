import fs from "node:fs";
import path from "node:path";

// Reads Playwright's JSON reporter output into a flat list of test outcomes.
export interface TestOutcome {
  id: string; title: string; file: string; line: number; project: string;
  status: "passed" | "failed" | "flaky" | "skipped";
  durationMs: number; attempts: number; errors: string[]; tracePath?: string; screenshotPath?: string;
}
export interface RunSummary { total: number; passed: number; failed: number; flaky: number; skipped: number; durationMs: number; startTime?: string }

export const DEFAULT_REPORT = process.env.QE_REPORT || "reports/playwright-results.json";

const rel = (p?: string) => (p ? path.relative(process.cwd(), p).split(path.sep).join("/") : undefined);
const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "");

export function readReport(file = DEFAULT_REPORT): { outcomes: TestOutcome[]; summary: RunSummary } {
  if (!fs.existsSync(file)) throw new Error(`No Playwright JSON report at ${file}. Run the tests first (npm test).`);
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  const outcomes: TestOutcome[] = [];

  const walk = (suite: any, titles: string[]) => {
    const here = suite.title && !suite.title.endsWith(".ts") ? [...titles, suite.title] : titles;
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const results = t.results || [];
        const last = results.at(-1) || {};
        const status: TestOutcome["status"] = t.status === "skipped" ? "skipped" : t.status === "flaky" ? "flaky" : t.status === "unexpected" ? "failed" : "passed";
        const failedResults = results.filter((r: any) => r.status !== "passed" && r.status !== "skipped");
        const errors = failedResults.flatMap((r: any) => (r.errors || []).map((e: any) => stripAnsi(e.message || e.value || "")))
          .filter(Boolean).slice(0, 3);
        const att = (name: string) => [...failedResults].reverse().flatMap((r: any) => r.attachments || []).find((a: any) => a.name === name)?.path;
        outcomes.push({
          id: `${t.projectName}::${spec.file}:${spec.line}`,
          title: [...here, spec.title].join(" › "), file: spec.file, line: spec.line, project: t.projectName,
          status, durationMs: results.reduce((s: number, r: any) => s + (r.duration || 0), 0), attempts: results.length,
          errors, tracePath: rel(att("trace")), screenshotPath: rel(att("screenshot")),
        });
        void last;
      }
    }
    for (const child of suite.suites || []) walk(child, here);
  };
  for (const s of json.suites || []) walk(s, []);

  const count = (st: TestOutcome["status"]) => outcomes.filter((o) => o.status === st).length;
  return {
    outcomes,
    summary: { total: outcomes.length, passed: count("passed"), failed: count("failed"), flaky: count("flaky"), skipped: count("skipped"),
      durationMs: Math.round(json.stats?.duration || 0), startTime: json.stats?.startTime },
  };
}
