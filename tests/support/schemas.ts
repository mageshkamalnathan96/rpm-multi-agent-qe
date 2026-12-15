import Ajv from "ajv";

// JSON Schemas are the API contract: a renamed, missing or retyped field fails the contract tests.
export const alertSchema = {
  type: "object", additionalProperties: false,
  required: ["id", "patientId", "type", "severity", "reason", "status", "count", "lastReadingId", "createdAt", "history"],
  properties: {
    id: { type: "string", pattern: "^A-\\d+$" }, patientId: { type: "string" }, type: { enum: ["heart_rate", "spo2", "blood_pressure", "glucose"] },
    severity: { enum: ["HIGH", "CRITICAL"] }, reason: { type: "string", minLength: 5 }, status: { enum: ["OPEN", "ACKNOWLEDGED", "RESOLVED"] },
    count: { type: "integer", minimum: 1 }, lastReadingId: { type: "string" }, createdAt: { type: "string" },
    history: { type: "array", minItems: 1, items: { type: "object", required: ["status", "at", "by"] } },
  },
} as const;
export const ingestSchema = {
  type: "object", required: ["reading", "severity", "alertId"],
  properties: { severity: { enum: ["NONE", "HIGH", "CRITICAL"] }, alertId: { type: ["string", "null"] },
    reading: { type: "object", required: ["id", "patientId", "type", "value", "takenAt", "receivedAt"] } },
};
export const patientListSchema = {
  type: "object", required: ["count", "items"],
  properties: { count: { type: "integer" }, items: { type: "array", items: { type: "object", required: ["id", "name", "program", "deviceId", "risk", "openAlerts"],
    properties: { risk: { enum: ["NONE", "HIGH", "CRITICAL"] } }, not: { required: ["deviceKey"] } } } },
};
export const errorSchema = { type: "object", required: ["error"], properties: { error: { type: "string", minLength: 1 }, errors: { type: "object" } } };

const ajv = new Ajv({ allErrors: true });
export function schemaErrors(schema: object, data: unknown): string[] {
  const v = ajv.compile(schema);
  return v(data) ? [] : (v.errors ?? []).map((e) => `${e.instancePath || "(root)"} ${e.message}`);
}
