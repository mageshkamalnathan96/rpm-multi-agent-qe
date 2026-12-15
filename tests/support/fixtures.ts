import { test as base, expect } from "@playwright/test";
import { RpmApi, type TestPatient } from "./api-client";
import type { Role } from "./data";
import { LoginPage } from "../ui/pages/LoginPage";
import { PatientsPage } from "../ui/pages/PatientsPage";
import { PatientPage } from "../ui/pages/PatientPage";

type Fixtures = {
  api: (role?: Role) => Promise<RpmApi>;
  patient: TestPatient;                         // a fresh synthetic patient for this test
  signInAs: (role: Role) => Promise<void>;
  loginPage: LoginPage; patientsPage: PatientsPage; patientPage: PatientPage;
};

export const test = base.extend<Fixtures>({
  api: async ({ request }, use) => {
    await use(async (role) => { const c = new RpmApi(request); if (role) await c.login(role); return c; });
  },
  patient: async ({ request }, use) => { await use(await new RpmApi(request).newPatient()); },
  // Sign in through the API and seed the browser session: fast and stable. The login form has its own test.
  signInAs: async ({ page, request }, use) => {
    await use(async (role) => {
      const session = await new RpmApi(request).login(role);
      await page.goto("/login.html");
      await page.evaluate((s) => sessionStorage.setItem("vw-session", JSON.stringify(s)), session);
    });
  },
  loginPage: async ({ page }, use) => use(new LoginPage(page)),
  patientsPage: async ({ page }, use) => use(new PatientsPage(page)),
  patientPage: async ({ page }, use) => use(new PatientPage(page)),
});
export { expect };
