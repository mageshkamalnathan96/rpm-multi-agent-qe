import { readReport, DEFAULT_REPORT, type TestOutcome, type RunSummary } from "../shared/report";

// Failure triage: classify each failure with explainable rules, then group failures that share a root cause
// (one cluster = one defect, not five). The triage agent's LLM writes the hypothesis on top of this.

export type Category = "product-defect" | "test-maintenance" | "environment" | "flaky";
export interface Cluster {
  id: string; category: Category; component: string; signature: string; expected?: string; actual?: string;
  evidence: string; tests: Array<{ title: string; project: string; location: string; trace?: string }>;
}
export interface Triage { summary: RunSummary; clusters: Cluster[] }

const RULES: Array<{ category: Category; test: (o: TestOutcome, e: string) => boolean; why: string }> = [
  { category: "flaky", test: (o) => o.status === "flaky", why: "Failed, then passed on retry with no code change." },
  { category: "environment", test: (_o, e) => /ECONNREFUSED|ENOTFOUND|net::ERR_|Executable doesn't exist|Received:\s*50[234]\b/.test(e), why: "Service or browser unavailable." },
  { category: "test-maintenance", test: (_o, e) => /locator resolved to 0 elements|waiting for (getBy|locator)|strict mode violation|element\(s\) not found/i.test(e) && !/Received:\s*"/.test(e),
    why: "The test could not find a UI element: usually a renamed label or button, not a clinical-rule bug." },
  { category: "product-defect", test: (_o, e) => /Expected[\s\S]*Received/.test(e), why: "The app returned a different value from the requirement." },
];
const COMPONENTS: Array<[RegExp, string]> = [
  [/spo2|oxygen/i, "SpO2 alerting"], [/heart rate/i, "Heart rate alerting"], [/BP|blood pressure/i, "Blood pressure alerting"], [/glucose/i, "Glucose alerting"],
  [/repeat|duplicate/i, "Alert de-duplication"], [/resolve|acknowledge|lifecycle/i, "Alert workflow"], [/sign in|login|auth/i, "Authentication"],
];

export function classify(o: TestOutcome) {
  const e = o.errors.join("\n");
  const rule = RULES.find((r) => r.test(o, e)) ?? { category: "product-defect" as Category, why: "Unclassified; needs a person to look." };
  const expected = e.match(/Expected[^:\n]*:\s*(.+)/)?.[1]?.trim();
  const actual = e.match(/Received[^:\n]*:\s*(.+)/)?.[1]?.trim();
  // Match the test's own title first, then the describe block (e.g. "RPM-201 Escalate low oxygen readings").
  const leaf = o.title.split(" › ").at(-1) ?? o.title;
  const component = rule.category === "flaky" || rule.category === "environment" ? "Infrastructure"
    : (COMPONENTS.find(([re]) => re.test(leaf)) ?? COMPONENTS.find(([re]) => re.test(o.title)))?.[1] ?? "General";
  const norm = (s?: string) => (s ?? "").replace(/\d+(\.\d+)?/g, "#");
  // Same category + component → one suspected root cause (one defect, not five). The triage agent can split a cluster
  // if the evidence shows two different problems; unknown components keep their mismatch in the key so they stay apart.
  const signature = `${rule.category}|${component}${component === "General" ? `|${norm(expected)}→${norm(actual)}` : ""}`;
  return { category: rule.category as Category, component, expected, actual, signature, evidence: `${rule.why} First error: ${e.split("\n").find((l) => l.trim()) ?? "none"}` };
}

export function triage(file = DEFAULT_REPORT): Triage {
  const { outcomes, summary } = readReport(file);
  const groups = new Map<string, Omit<Cluster, "id">>();
  for (const o of outcomes.filter((x) => x.status === "failed" || x.status === "flaky")) {
    const c = classify(o);
    const g = groups.get(c.signature) ?? { category: c.category, component: c.component, signature: c.signature, expected: c.expected, actual: c.actual, evidence: c.evidence, tests: [] };
    g.tests.push({ title: o.title, project: o.project, location: `${o.file}:${o.line}`, trace: o.tracePath });
    groups.set(c.signature, g);
  }
  const order: Category[] = ["product-defect", "test-maintenance", "environment", "flaky"];
  const clusters = [...groups.values()].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
    .map((g, i) => ({ ...g, id: `C${String(i + 1).padStart(2, "0")}` }));
  return { summary, clusters };
}
