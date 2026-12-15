import { test, expect } from "../support/fixtures";
import { USERS, reading } from "../support/data";

test.describe("Care team UI @ui", () => {
  test("nurse signs in through the form and sees the patient list @smoke", async ({ page, loginPage, patientsPage }) => {
    await loginPage.open();
    await loginPage.signIn(USERS.nurse.email, USERS.nurse.password);
    await expect(page).toHaveURL(/index\.html/);
    await expect(patientsPage.heading).toBeVisible();
    await expect(patientsPage.rows.first()).toBeVisible();
  });

  test("wrong password shows an accessible error @regression", async ({ loginPage }) => {
    await loginPage.open();
    await loginPage.signIn(USERS.nurse.email, "wrong");
    await expect(loginPage.error).toHaveText("Email or password is incorrect.");
  });

  test("critical reading appears on the patient page; nurse acknowledges it (API → UI → API) @smoke", async ({ api, patient, signInAs, patientPage }) => {
    const nurse = await api("nurse");
    await nurse.sendReading(patient, reading("spo2", 86));          // arrange through the device API
    await signInAs("nurse");
    await patientPage.open(patient.id);
    await expect(patientPage.risk).toHaveText("Critical");
    await expect(patientPage.alert("SpO2")).toContainText("SpO2 86% is below 88%.");
    await patientPage.acknowledge("SpO2").click();
    await expect(patientPage.notice).toHaveText("Alert acknowledged.");
    await expect(patientPage.alert("SpO2").getByTestId("alert-status")).toHaveText("Acknowledged");
    const stored = await (await nurse.patient(patient.id)).json();       // assert the back end too
    expect(stored.alerts[0].status).toBe("ACKNOWLEDGED");
  });

  test("clinician resolves an alert with a note; empty note is refused @regression", async ({ api, patient, signInAs, patientPage }) => {
    await (await api()).sendReading(patient, reading("heart_rate", 135));
    await signInAs("clinician");
    await patientPage.open(patient.id);
    await patientPage.resolve("Heart rate").click();
    await expect(patientPage.alertError).toHaveText("A resolution note of at least 10 characters is required.");
    await patientPage.resolveNote("Heart rate").fill("Patient was exercising; rechecked at 82");
    await patientPage.resolve("Heart rate").click();
    await expect(patientPage.alert("Heart rate").getByTestId("alert-status")).toHaveText("Resolved");
    await expect(patientPage.risk).toHaveText("Stable");
  });

  test("nurses do not see the Resolve button @regression", async ({ api, patient, signInAs, patientPage }) => {
    await (await api()).sendReading(patient, reading("glucose", 3.2));
    await signInAs("nurse");
    await patientPage.open(patient.id);
    await expect(patientPage.acknowledge("Glucose")).toBeVisible();
    await expect(patientPage.resolve("Glucose")).toHaveCount(0);
  });

  test("risk filter shows only critical patients @regression", async ({ api, patient, signInAs, patientsPage }) => {
    await (await api()).sendReading(patient, reading("glucose", 2.5));
    await signInAs("nurse");
    await patientsPage.open();
    await patientsPage.filterRisk("Critical");
    await expect(patientsPage.row(patient.id)).toBeVisible();
    for (const badge of await patientsPage.rows.getByTestId("risk").allTextContents()) expect(badge).toBe("Critical");
  });

  test("service outage shows a clear error instead of an empty list (mocked 503) @regression", async ({ page, signInAs, patientsPage }) => {
    await signInAs("nurse");
    await page.route("**/api/patients?**", (route) => route.fulfill({ status: 503, json: { error: "Patient service timed out." } }));
    await page.goto("/index.html");
    await expect(patientsPage.error).toContainText("Could not load patients");
    await expect(patientsPage.rows).toHaveCount(0);
  });
});
