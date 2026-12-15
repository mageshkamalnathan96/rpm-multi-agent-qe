import { test, expect } from "../support/fixtures";
import { USERS } from "../support/data";

test.describe("Authentication @api", () => {
  for (const [role, creds] of Object.entries(USERS)) {
    test(`${role} can sign in @smoke`, async ({ request }) => {
      const res = await request.post("/api/auth/login", { data: creds });
      expect(res.status()).toBe(200);
      expect((await res.json()).role).toBe(role);
    });
  }
  test("wrong password is refused @regression", async ({ request }) => {
    expect((await request.post("/api/auth/login", { data: { email: USERS.nurse.email, password: "nope" } })).status()).toBe(401);
  });
  test("patient data needs a session (401) @regression", async ({ request }) => {
    for (const url of ["/api/patients", "/api/patients/P-1001", "/api/alerts"]) expect((await request.get(url)).status(), url).toBe(401);
  });
});
