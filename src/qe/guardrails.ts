import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { validateReading, evaluate } from "../../app/rules.js";

// Guardrails for AI output. Nothing an agent writes is trusted until it passes these checks,
// and generated tests still need a person's approval before CI runs them.

export interface Check { name: string; ok: boolean; detail: string }

export function lintSpec(code: string, acIds: string[]): Check[] {
  const tests = code.match(/\btest\(\s*["'`]/g)?.length ?? 0;
  const expects = code.match(/\bexpect\(/g)?.length ?? 0;
  const missing = acIds.filter((ac) => !new RegExp(`\\b${ac}\\b`).test(code));
  return [
    { name: "uses shared fixtures", ok: /from "\.\.\/\.\.\/support\/fixtures"/.test(code), detail: "import { test, expect } from ../../support/fixtures" },
    { name: "no .only", ok: !/\.only\(/.test(code), detail: "test.only would silently skip the rest of the suite" },
    { name: "no fixed sleeps", ok: !/waitForTimeout|setTimeout\(/.test(code), detail: "use web-first assertions instead" },
    { name: "no secrets", ok: !/Demo#|dk-\d|password\s*:/i.test(code), detail: "sign in through the fixtures" },
    { name: "no external calls", ok: !/https?:\/\/(?!localhost)/.test(code), detail: "only the app under test" },
    { name: "asserts in every test", ok: tests > 0 && expects >= tests, detail: `${tests} tests, ${expects} expect() calls` },
    { name: "covers every acceptance criterion", ok: missing.length === 0, detail: missing.length ? `missing ${missing.join(", ")}` : acIds.join(", ") },
  ];
}

// Compile the spec with the real support code: catches helpers the model invented.
export function typeCheck(specFile: string): Check {
  const cfg = path.join(path.dirname(specFile), `.tsconfig.${path.basename(specFile)}.json`);
  fs.writeFileSync(cfg, JSON.stringify({ extends: path.relative(path.dirname(specFile), "tsconfig.json"),
    include: [path.basename(specFile), path.relative(path.dirname(specFile), "tests/support")], exclude: [] }));
  const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["tsc", "--noEmit", "-p", cfg], { encoding: "utf8" });
  fs.rmSync(cfg, { force: true });
  return { name: "type-checks", ok: r.status === 0, detail: r.status === 0 ? "tsc passed" : (r.stdout + r.stderr).trim().split("\n").slice(0, 3).join(" | ") };
}

export interface DataCase { id: string; title: string; reading: { type: string; value: unknown }; expectedSeverity?: string; expectedField?: string }

// The app's own rules are the oracle: an AI-proposed expected result is kept only if the rules agree.
export function checkDataCases(cases: unknown[]): { accepted: DataCase[]; rejected: Array<{ id: string; reason: string }> } {
  const accepted: DataCase[] = [], rejected: Array<{ id: string; reason: string }> = [], seen = new Set<string>();
  for (const raw of cases) {
    const c = raw as DataCase;
    const id = c?.id ?? "(no id)";
    if (!c?.id || !/^AI-\d{2}$/.test(c.id) || !c.title || !c.reading?.type || (!c.expectedSeverity && !c.expectedField)) { rejected.push({ id, reason: "missing id, title, reading or expected result" }); continue; }
    const key = JSON.stringify(c.reading);
    if (seen.has(key)) { rejected.push({ id, reason: "same reading as an earlier case" }); continue; }
    const r = { ...c.reading, takenAt: new Date().toISOString() };
    const errors = Object.keys(validateReading(r));
    const truth = errors.length ? { field: errors[0] } : { severity: evaluate(r).severity };
    const agrees = truth.field ? truth.field === c.expectedField : truth.severity === c.expectedSeverity;
    if (!agrees) { rejected.push({ id, reason: `AI expected ${c.expectedSeverity ?? c.expectedField}, the alert rules give ${truth.severity ?? `422 on ${truth.field}`}` }); continue; }
    seen.add(key); accepted.push(c);
  }
  return { accepted, rejected };
}
