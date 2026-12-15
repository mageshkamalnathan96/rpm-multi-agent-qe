import { expect, type Page } from "@playwright/test";

export class PatientsPage {
  constructor(private readonly page: Page) {}
  get heading() { return this.page.getByRole("heading", { name: "Monitored patients" }); }
  get riskFilter() { return this.page.getByLabel("Risk"); }
  get rows() { return this.page.getByTestId("patient-row"); }
  get count() { return this.page.locator("#count"); }
  get error() { return this.page.getByRole("alert"); }
  row(patientId: string) { return this.rows.filter({ hasText: patientId }); }
  async open() { await this.page.goto("/index.html"); await expect(this.heading).toBeVisible(); }
  async filterRisk(label: string) {
    const loaded = this.page.waitForResponse((r) => r.url().includes("/api/patients?"));
    await this.riskFilter.selectOption({ label });
    await loaded;
  }
}
