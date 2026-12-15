import fs from "node:fs";
import { test, expect } from "../support/fixtures";
import { minutesAgo } from "../support/data";

// Test data proposed by the test-data agent and accepted by the oracle (app alert rules). Regenerate: npm run agents
const FILE = "tests/data/ai-generated-readings.json";
const cases = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")).cases : [];

test.describe("AI-generated vital-sign data @api @ai-data", () => {
  for (const c of cases) {
    test(`${c.id} ${c.title} @regression`, async ({ api, patient }) => {
      const res = await (await api()).sendReading(patient, { ...c.reading, takenAt: minutesAgo(2) });
      if (c.expectedField) {
        expect(res.status()).toBe(422);
        expect(Object.keys((await res.json()).errors)).toContain(c.expectedField);
      } else {
        expect(res.status()).toBe(201);
        expect((await res.json()).severity).toBe(c.expectedSeverity);
      }
    });
  }
});
