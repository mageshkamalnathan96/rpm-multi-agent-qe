import { expect, type APIRequestContext } from "@playwright/test";
import { USERS, type Role, type Reading } from "./data";

export interface TestPatient { id: string; name: string; program: string; deviceId: string; deviceKey: string }

// Reusable API client: tests read as clinical steps; auth headers and endpoints live in one place.
export class RpmApi {
  private token = "";
  constructor(private readonly request: APIRequestContext) {}

  async login(role: Role) {
    const res = await this.request.post("/api/auth/login", { data: USERS[role] });
    expect(res.status(), `login as ${role}`).toBe(200);
    const body = await res.json();
    this.token = body.token;
    return body as { token: string; role: string; name: string };
  }
  private get headers(): Record<string, string> { return this.token ? { Authorization: `Bearer ${this.token}` } : {}; }

  // A fresh synthetic patient per test keeps parallel tests independent.
  async newPatient(program = "Hypertension"): Promise<TestPatient> {
    const res = await this.request.post("/api/test/patients", { data: { program } });
    expect(res.status()).toBe(201);
    return res.json();
  }
  sendReading(p: Pick<TestPatient, "deviceId" | "deviceKey">, r: Reading | Record<string, unknown>) {
    return this.request.post(`/api/devices/${p.deviceId}/readings`, { data: r, headers: { "x-device-key": p.deviceKey } });
  }
  patients(params: Record<string, string> = {}) { return this.request.get("/api/patients", { params, headers: this.headers }); }
  patient(id: string) { return this.request.get(`/api/patients/${id}`, { headers: this.headers }); }
  alerts(params: Record<string, string> = {}) { return this.request.get("/api/alerts", { params, headers: this.headers }); }
  acknowledge(alertId: string) { return this.request.post(`/api/alerts/${alertId}/acknowledge`, { headers: this.headers }); }
  resolve(alertId: string, note?: string) { return this.request.post(`/api/alerts/${alertId}/resolve`, { data: { note }, headers: this.headers }); }
}
