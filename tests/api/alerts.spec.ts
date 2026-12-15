import { test, expect } from "../support/fixtures";
import { reading, bp } from "../support/data";
import { alertSchema, patientListSchema, schemaErrors } from "../support/schemas";

test.describe("Alert lifecycle API @api", () => {
  // Lifecycle tests use heart rate and glucose so a defect in one vital's thresholds only fails that vital's tests.
  test("high heart rate opens an alert that matches the contract @smoke", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 130))).json();
    const p = await (await nurse.patient(patient.id)).json();
    const alert = p.alerts.find((a: { id: string }) => a.id === alertId);
    expect(schemaErrors(alertSchema, alert)).toEqual([]);
    expect(alert).toMatchObject({ status: "OPEN", severity: "HIGH", type: "heart_rate" });
    expect(p.risk).toBe("HIGH");
  });

  test("repeat readings update one open alert instead of creating new ones; severity escalates @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const first = await (await nurse.sendReading(patient, reading("glucose", 3.6))).json();
    const second = await (await nurse.sendReading(patient, reading("glucose", 2.7))).json();
    expect(second.alertId).toBe(first.alertId);
    const p = await (await nurse.patient(patient.id)).json();
    expect(p.alerts).toHaveLength(1);
    expect(p.alerts[0]).toMatchObject({ count: 2, severity: "CRITICAL" });
  });

  test("nurse acknowledges, clinician resolves with a note; history is audited @smoke", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const clinician = await api("clinician");
    const { alertId } = await (await nurse.sendReading(patient, bp(185, 110))).json();
    const ack = await nurse.acknowledge(alertId);
    expect(ack.status()).toBe(200);
    expect((await ack.json()).status).toBe("ACKNOWLEDGED");
    const done = await clinician.resolve(alertId, "Called patient; medication adjusted");
    expect(done.status()).toBe(200);
    const body = await done.json();
    expect(body.history.map((h: { status: string }) => h.status)).toEqual(["OPEN", "ACKNOWLEDGED", "RESOLVED"]);
    expect(body.history.at(-1)).toMatchObject({ by: "clinician@demo.test", note: "Called patient; medication adjusted" });
  });

  test("a nurse cannot resolve an alert (403) @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 130))).json();
    const res = await nurse.resolve(alertId, "Patient feels fine now");
    expect(res.status()).toBe(403);
  });

  test("resolving needs a note of at least 10 characters (422) @regression", async ({ api, patient }) => {
    const clinician = await api("clinician");
    const { alertId } = await (await clinician.sendReading(patient, reading("glucose", 3.5))).json();
    expect((await clinician.resolve(alertId, "ok")).status()).toBe(422);
  });

  test("an alert cannot be acknowledged twice (409) @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const { alertId } = await (await nurse.sendReading(patient, reading("heart_rate", 40))).json();
    await nurse.acknowledge(alertId);
    expect((await nurse.acknowledge(alertId)).status()).toBe(409);
  });

  test("a new alert opens after the previous one is resolved @regression", async ({ api, patient }) => {
    const clinician = await api("clinician");
    const first = await (await clinician.sendReading(patient, reading("glucose", 3.5))).json();
    await clinician.resolve(first.alertId, "Patient ate; glucose rechecked at 5.8");
    const second = await (await clinician.sendReading(patient, reading("glucose", 3.5))).json();
    expect(second.alertId).not.toBe(first.alertId);
  });

  test("patient list matches the contract and never exposes device keys @regression", async ({ api }) => {
    const body = await (await (await api("nurse")).patients()).json();
    expect(schemaErrors(patientListSchema, body)).toEqual([]);
  });

  test("risk filter returns only matching patients @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    await nurse.sendReading(patient, bp(190, 100));
    const body = await (await nurse.patients({ risk: "CRITICAL" })).json();
    expect(body.items.every((p: { risk: string }) => p.risk === "CRITICAL")).toBe(true);
    expect(body.items.map((p: { id: string }) => p.id)).toContain(patient.id);
  });
});
