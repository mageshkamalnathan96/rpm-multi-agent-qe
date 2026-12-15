import { expect, type Page } from "@playwright/test";

export class PatientPage {
  constructor(private readonly page: Page) {}
  get title() { return this.page.getByRole("heading", { level: 1 }); }
  get risk() { return this.title.getByTestId("risk"); }
  get notice() { return this.page.getByRole("status"); }
  get alertError() { return this.page.locator("#alertErr"); }
  get readings() { return this.page.locator("#readings tr"); }
  // Each alert card is an <article> labelled by its vital, e.g. "SpO2 alert".
  alert(vital: string) { return this.page.getByRole("article", { name: `${vital} alert` }); }
  acknowledge(vital: string) { return this.alert(vital).getByRole("button", { name: "Acknowledge" }); }
  resolveNote(vital: string) { return this.alert(vital).getByLabel("Resolution note"); }
  resolve(vital: string) { return this.alert(vital).getByRole("button", { name: "Resolve" }); }
  async open(patientId: string) { await this.page.goto(`/patient.html?id=${patientId}`); await expect(this.risk).toBeVisible(); }
}
