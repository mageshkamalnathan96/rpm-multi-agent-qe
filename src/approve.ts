import fs from "node:fs";
import path from "node:path";

// Human review step for AI-generated tests: npm run approve -- tests/generated/pending/RPM-201.spec.ts "Your Name"
const [file, reviewer] = process.argv.slice(2);
if (!file || !reviewer || reviewer.trim().length < 2) {
  console.log('Usage: npm run approve -- <pending spec> "<reviewer name>"\nPending:');
  for (const f of fs.existsSync("tests/generated/pending") ? fs.readdirSync("tests/generated/pending").filter((x) => x.endsWith(".spec.ts")) : []) console.log(`  tests/generated/pending/${f}`);
  process.exit(1);
}
const checks = JSON.parse(fs.readFileSync(file.replace(".spec.ts", ".checks.json"), "utf8"));
if (!checks.ready) { console.error("Guardrail checks failed for this spec; fix it before approving."); process.exit(1); }
const target = path.join("tests/generated/approved", path.basename(file));
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, fs.readFileSync(file, "utf8").replace(/NOT YET REVIEWED\..*\n/, `Reviewed and approved by ${reviewer.trim()} on ${new Date().toISOString().slice(0, 10)}.\n`));
fs.rmSync(file); fs.rmSync(file.replace(".spec.ts", ".checks.json"));
console.log(`Approved → ${target}. It now runs in CI (project "generated").`);
