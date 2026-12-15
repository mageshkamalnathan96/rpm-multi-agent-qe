// AI-GENERATED for RPM-214. Reviewed and approved by Magesh Kamalanathan on 2026-12-15.
import { test, expect } from "../../support/fixtures";
import { reading } from "../../support/data";

test.describe("RPM-214 Only clinicians close alerts @generated @api", () => {
  test("AC1: a nurse acknowledges an open alert @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 128))).json();
    const res = await nurse.acknowledge(alertId);
    expect(res.status()).toBe(200);
    expect((await res.json()).status).toBe("ACKNOWLEDGED");
  });

  test("AC2: a nurse cannot resolve an alert @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 128))).json();
    expect((await nurse.resolve(alertId, "Patient says they feel better")).status()).toBe(403);
  });

  test("AC3: a clinician needs a note of at least 10 characters @regression", async ({ api, patient }) => {
    const clinician = await api("clinician");
    const { alertId } = await (await clinician.sendReading(patient, reading("heart_rate", 128))).json();
    expect((await clinician.resolve(alertId, "fine")).status()).toBe(422);
  });

  test("AC4: clinician resolves with a note and the history is complete @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const clinician = await api("clinician");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 128))).json();
    await nurse.acknowledge(alertId);
    const res = await clinician.resolve(alertId, "Reviewed ECG strip; no arrhythmia found");
    expect(res.status()).toBe(200);
    expect((await res.json()).history.map((h: { status: string }) => h.status)).toEqual(["OPEN", "ACKNOWLEDGED", "RESOLVED"]);
  });
});
