// AI-GENERATED for RPM-201. Reviewed and approved by Magesh Kamalanathan on 2026-12-15.
import { test, expect } from "../../support/fixtures";
import { reading } from "../../support/data";

test.describe("RPM-201 Escalate low oxygen readings @generated @api", () => {
  test("AC1: SpO2 of 92% raises no alert @regression", async ({ api, patient }) => {
    const body = await (await (await api()).sendReading(patient, reading("spo2", 92))).json();
    expect(body.severity).toBe("NONE");
    expect(body.alertId).toBeNull();
  });

  for (const value of [91, 88]) {
    test(`AC2: SpO2 of ${value}% opens a HIGH alert @regression`, async ({ api, patient }) => {
      const body = await (await (await api()).sendReading(patient, reading("spo2", value))).json();
      expect(body.severity).toBe("HIGH");
      expect(body.alertId).toMatch(/^A-\d+$/);
    });
  }

  test("AC3: SpO2 of 87% opens a CRITICAL alert @regression", async ({ api, patient }) => {
    const body = await (await (await api()).sendReading(patient, reading("spo2", 87))).json();
    expect(body.severity).toBe("CRITICAL");
  });

  test("AC4: a second low reading updates the same alert and escalates it @regression", async ({ api, patient }) => {
    const nurse = await api("nurse");
    const first = await (await nurse.sendReading(patient, reading("spo2", 90))).json();
    const second = await (await nurse.sendReading(patient, reading("spo2", 85))).json();
    expect(second.alertId).toBe(first.alertId);
    const { alerts } = await (await nurse.patient(patient.id)).json();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ count: 2, severity: "CRITICAL", status: "OPEN" });
  });
});
