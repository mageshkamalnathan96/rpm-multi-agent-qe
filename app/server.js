// VitalWatch: a FICTIONAL remote patient monitoring portal used as the system under test.
// Synthetic patients only (no real health data). In-memory store, REST API, small accessible UI.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { validateReading, evaluate, canTransition, SEVERITY_ORDER, activeBugs } from "./rules.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3300);
const TEST_MODE = process.env.TEST_MODE === "1";

export const USERS = {
  "nurse@demo.test": { password: "Demo#Nurse1", role: "nurse", name: "Nia Nurse" },
  "clinician@demo.test": { password: "Demo#Clinician1", role: "clinician", name: "Dr. Cam Clinician" },
};

let db;
const sessions = new Map();

function seed() {
  db = {
    patients: [
      { id: "P-1001", name: "Avery Lee", program: "Heart failure", deviceId: "D-501", deviceKey: "dk-501-demo" },
      { id: "P-1002", name: "Jordan Patel", program: "Hypertension", deviceId: "D-502", deviceKey: "dk-502-demo" },
      { id: "P-1003", name: "Sam Rivera", program: "COPD", deviceId: "D-503", deviceKey: "dk-503-demo" },
      { id: "P-1004", name: "Taylor Chen", program: "Diabetes", deviceId: "D-504", deviceKey: "dk-504-demo" },
    ],
    readings: [], alerts: [], seq: 1,
  };
  const now = Date.now();
  ingest("P-1001", { type: "heart_rate", value: 78, takenAt: new Date(now - 3_600_000).toISOString() });
  ingest("P-1002", { type: "blood_pressure", value: { systolic: 168, diastolic: 96 }, takenAt: new Date(now - 7_200_000).toISOString() });
  ingest("P-1003", { type: "spo2", value: 90, takenAt: new Date(now - 1_800_000).toISOString() });
  ingest("P-1004", { type: "glucose", value: 6.2, takenAt: new Date(now - 5_400_000).toISOString() });
}

function ingest(patientId, r) {
  const reading = { id: `R-${db.seq++}`, patientId, type: r.type, value: r.value, takenAt: r.takenAt, receivedAt: new Date().toISOString() };
  db.readings.push(reading);
  const result = evaluate(reading);
  let alert = null;
  if (result.severity !== "NONE") {
    // One open alert per patient and vital type: repeats increase the count instead of paging the nurse again.
    const existing = !activeBugs().includes("dedupe") &&
      db.alerts.find((a) => a.patientId === patientId && a.type === r.type && a.status !== "RESOLVED");
    if (existing) {
      existing.count += 1; existing.lastReadingId = reading.id;
      if (SEVERITY_ORDER.indexOf(result.severity) > SEVERITY_ORDER.indexOf(existing.severity)) existing.severity = result.severity;
      alert = existing;
    } else {
      alert = { id: `A-${db.seq++}`, patientId, type: r.type, severity: result.severity, reason: result.reason, status: "OPEN", count: 1,
        lastReadingId: reading.id, createdAt: reading.receivedAt, history: [{ status: "OPEN", at: reading.receivedAt, by: "system" }] };
      db.alerts.push(alert);
    }
  }
  return { reading, evaluation: result, alert };
}

const summary = (p) => {
  const open = db.alerts.filter((a) => a.patientId === p.id && a.status !== "RESOLVED");
  const risk = open.reduce((m, a) => (SEVERITY_ORDER.indexOf(a.severity) > SEVERITY_ORDER.indexOf(m) ? a.severity : m), "NONE");
  const { deviceKey, ...pub } = p;
  return { ...pub, risk, openAlerts: open.length };
};

export function createApp() {
  seed();
  const app = express();
  app.use(express.json({ limit: "20kb" }));
  if (activeBugs().includes("relabel")) {
    app.get("/patient.html", (req, res) => res.type("html").send(fs.readFileSync(path.join(here, "public/patient.html"), "utf8").replace(/>Acknowledge</g, ">Ack<")));
  }
  app.use(express.static(path.join(here, "public")));
  let calls = 0;

  const auth = (roles) => (req, res, next) => {
    const user = sessions.get((req.headers.authorization || "").replace(/^Bearer /, ""));
    if (!user) return res.status(401).json({ error: "Sign in required." });
    if (roles && !roles.includes(user.role)) return res.status(403).json({ error: "You do not have permission for this action." });
    req.user = user; next();
  };

  app.get("/api/health", (req, res) => res.json({ status: "UP", testMode: TEST_MODE, bugs: activeBugs() }));

  app.post("/api/auth/login", (req, res) => {
    const email = String(req.body?.email || "").toLowerCase();
    const u = USERS[email];
    if (!u || u.password !== req.body?.password) return res.status(401).json({ error: "Email or password is incorrect." });
    const token = crypto.randomBytes(24).toString("hex");
    sessions.set(token, { email, role: u.role, name: u.name });
    res.json({ token, role: u.role, name: u.name });
  });

  // Device ingestion: authenticated with the device key, not a user session.
  app.post("/api/devices/:deviceId/readings", (req, res) => {
    const p = db.patients.find((x) => x.deviceId === req.params.deviceId);
    if (!p || req.headers["x-device-key"] !== p.deviceKey) return res.status(401).json({ error: "Unknown device or wrong device key." });
    const errors = validateReading(req.body);
    if (Object.keys(errors).length) return res.status(422).json({ error: "Reading rejected.", errors });
    const { reading, evaluation, alert } = ingest(p.id, req.body);
    res.status(201).json({ reading, severity: evaluation.severity, alertId: alert?.id ?? null });
  });

  app.get("/api/patients", auth(), (req, res) => {
    if (activeBugs().includes("flaky") && ++calls % 3 === 1) return res.status(503).json({ error: "Patient service timed out." });
    const risk = String(req.query.risk || "");
    const items = db.patients.map(summary).filter((p) => !risk || p.risk === risk);
    res.json({ count: items.length, items });
  });

  app.get("/api/patients/:id", auth(), (req, res) => {
    const p = db.patients.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: "Patient not found." });
    res.json({ ...summary(p),
      readings: db.readings.filter((r) => r.patientId === p.id).sort((a, b) => b.takenAt.localeCompare(a.takenAt)).slice(0, 20),
      alerts: db.alerts.filter((a) => a.patientId === p.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  });

  app.get("/api/alerts", auth(), (req, res) => {
    const { status = "", severity = "" } = req.query;
    const items = db.alerts.filter((a) => (!status || a.status === status) && (!severity || a.severity === severity));
    res.json({ count: items.length, items });
  });

  app.post("/api/alerts/:id/:action(acknowledge|resolve)", auth(), (req, res) => {
    const a = db.alerts.find((x) => x.id === req.params.id);
    if (!a) return res.status(404).json({ error: "Alert not found." });
    const check = canTransition(a, req.params.action, req.user.role, req.body?.note);
    if (!check.ok) return res.status(check.code).json({ error: check.message });
    a.status = check.status;
    a.history.push({ status: check.status, at: new Date().toISOString(), by: req.user.email, note: req.body?.note || undefined });
    res.json(a);
  });

  // Test-only: create a fresh synthetic patient + device so parallel tests never share data.
  app.post("/api/test/patients", (req, res) => {
    if (!TEST_MODE) return res.status(403).json({ error: "Only available in test mode." });
    const n = db.seq++;
    const p = { id: `P-T${n}`, name: String(req.body?.name || `Test Patient ${n}`).slice(0, 60), program: String(req.body?.program || "Hypertension").slice(0, 40),
      deviceId: `D-T${n}`, deviceKey: `dk-t${n}-${crypto.randomBytes(4).toString("hex")}` };
    db.patients.push(p);
    res.status(201).json(p);
  });

  app.post("/api/test/reset", (req, res) => {
    if (!TEST_MODE) return res.status(403).json({ error: "Reset is only available in test mode." });
    seed(); res.json({ status: "reset" });
  });
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createApp().listen(PORT, () => console.log(`VitalWatch on http://localhost:${PORT} (test mode ${TEST_MODE}, bugs: ${activeBugs().join(",") || "none"})`));
}
