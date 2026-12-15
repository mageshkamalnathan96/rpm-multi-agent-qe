import fs from "node:fs";
import path from "node:path";

// Local defect tracker (JSON files in defects/). Drafts are written by the reporter agent;
// a draft becomes a defect only when a named person approves it.

const dir = () => process.env.QE_DEFECTS_DIR || "defects";
export type Severity = "Critical" | "High" | "Medium" | "Low";
export interface Defect {
  id: string; status: "DRAFT" | "FILED"; signature: string; title: string; severity: Severity; component: string;
  summary: string; steps: string[]; expected: string; actual: string; tests: string[]; evidence: string[];
  draftedBy: string; createdAt: string; approvedBy?: string; filedAt?: string; key?: string;
}

const file = (id: string) => path.join(dir(), `${id}.json`);
export function listDefects(): Defect[] {
  if (!fs.existsSync(dir())) return [];
  return fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir(), f), "utf8")));
}
export function getDefect(id: string): Defect {
  if (!/^(DRAFT|DEF)-[\w-]+$/.test(id) || !fs.existsSync(file(id))) throw new Error(`Defect ${id} not found.`);
  return JSON.parse(fs.readFileSync(file(id), "utf8"));
}

export function saveDraft(d: Omit<Defect, "status" | "createdAt">): Defect {
  const problems = [
    d.title.length < 10 || d.title.length > 120 ? "title must be 10-120 characters" : "",
    !["Critical", "High", "Medium", "Low"].includes(d.severity) ? "invalid severity" : "",
    d.steps.length === 0 ? "steps are required" : "", !d.expected || !d.actual ? "expected and actual are required" : "",
    d.tests.length === 0 ? "at least one failing test is required as evidence" : "",
  ].filter(Boolean);
  if (problems.length) throw new Error(`Draft rejected: ${problems.join("; ")}`);
  const dup = listDefects().find((x) => x.signature === d.signature);
  if (dup) throw new Error(`Duplicate of ${dup.key ?? dup.id} (same root cause).`);
  const draft: Defect = { ...d, status: "DRAFT", createdAt: new Date().toISOString() };
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(file(draft.id), JSON.stringify(draft, null, 2));
  return draft;
}

export function fileDefect(id: string, approvedBy: string): Defect {
  if (!approvedBy || approvedBy.trim().length < 2) throw new Error("A named human approver is required to file a defect.");
  const d = getDefect(id);
  if (d.status !== "DRAFT") throw new Error(`${id} is already ${d.status}.`);
  const key = `DEF-${String(listDefects().filter((x) => x.status === "FILED").length + 1).padStart(3, "0")}`;
  const filed: Defect = { ...d, status: "FILED", key, approvedBy: approvedBy.trim(), filedAt: new Date().toISOString() };
  fs.writeFileSync(file(id), JSON.stringify(filed, null, 2));
  return filed;
}

export function toMarkdown(d: Defect): string {
  return [`# ${d.title}`, "", `${d.id} · ${d.severity} · ${d.component} · ${d.status}${d.key ? ` (${d.key}, approved by ${d.approvedBy})` : ""}`,
    `Drafted by ${d.draftedBy}: an AI draft that a person must review before filing.`, "", d.summary, "",
    "## Steps", ...d.steps.map((s, i) => `${i + 1}. ${s}`), "", `**Expected:** ${d.expected}`, "", `**Actual:** ${d.actual}`, "",
    "## Failing tests", ...d.tests.map((t) => `- ${t}`), "", "## Evidence", ...d.evidence.map((e) => `- ${e}`), ""].join("\n");
}
