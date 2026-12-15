import thresholds from "../data/alert-thresholds.json" with { type: "json" };
import invalid from "../data/invalid-readings.json" with { type: "json" };
import { test, expect } from "../support/fixtures";
import { reading, minutesAgo, type Reading } from "../support/data";
import { ingestSchema, errorSchema, schemaErrors } from "../support/schemas";

test.describe("Device readings API @api", () => {
  test("device sends a normal reading: stored, no alert @smoke", async ({ api, patient }) => {
    const res = await (await api()).sendReading(patient, reading("heart_rate", 72));
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(schemaErrors(ingestSchema, body)).toEqual([]);
    expect(body).toMatchObject({ severity: "NONE", alertId: null });
  });

  // Data-driven boundary tests: one JSON row per alert threshold edge.
  for (const t of thresholds) {
    test(`${t.id} ${t.title} @regression`, async ({ api, patient }) => {
      const res = await (await api()).sendReading(patient, reading(t.type as Reading["type"], t.value));
      expect(res.status()).toBe(201);
      const body = await res.json();
      expect(body.severity).toBe(t.severity);
      expect(body.alertId === null).toBe(t.severity === "NONE");
    });
  }

  for (const c of invalid) {
    test(`rejects ${c.title} with 422 @regression`, async ({ api, patient }) => {
      const res = await (await api()).sendReading(patient, { takenAt: minutesAgo(5), ...c.reading });
      expect(res.status()).toBe(422);
      const body = await res.json();
      expect(schemaErrors(errorSchema, body)).toEqual([]);
      expect(Object.keys(body.errors)).toContain(c.field);
    });
  }

  test("wrong device key is refused with 401 @regression", async ({ api, patient }) => {
    const res = await (await api()).sendReading({ deviceId: patient.deviceId, deviceKey: "stolen-key" }, reading("spo2", 97));
    expect(res.status()).toBe(401);
  });
});
