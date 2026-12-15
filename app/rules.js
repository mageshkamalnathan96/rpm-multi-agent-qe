// VitalWatch alert rules (pure functions, unit tested).
// FICTIONAL demo thresholds for test automation practice. Not clinical guidance.
// BUGS env var switches on known defects so the agents have something to find, e.g. BUGS=spo2,resolve

const bugs = () => new Set(String(process.env.BUGS || "").split(",").map((s) => s.trim()).filter(Boolean));
export const activeBugs = () => [...bugs()];

export const TYPES = ["heart_rate", "spo2", "blood_pressure", "glucose"];
export const SEVERITY_ORDER = ["NONE", "HIGH", "CRITICAL"];

// Physiologically plausible input ranges: anything outside is a device or data error (422), not an alert.
export function validateReading(r, now = Date.now()) {
  const e = {};
  if (!TYPES.includes(r?.type)) e.type = `type must be one of ${TYPES.join(", ")}.`;
  const t = Date.parse(r?.takenAt);
  if (!r?.takenAt || Number.isNaN(t)) e.takenAt = "takenAt must be an ISO date-time.";
  else if (t > now + 5 * 60_000) e.takenAt = "takenAt cannot be in the future.";
  else if (t < now - 7 * 86_400_000) e.takenAt = "takenAt cannot be older than 7 days.";
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  if (r?.type === "heart_rate" && !num(r.value, 20, 250)) e.value = "Heart rate must be 20-250 bpm.";
  if (r?.type === "spo2" && !(num(r.value, 50, 100) && Number.isInteger(r.value))) e.value = "SpO2 must be a whole number 50-100 %.";
  if (r?.type === "glucose" && !num(r.value, 1, 40)) e.value = "Glucose must be 1-40 mmol/L.";
  if (r?.type === "blood_pressure") {
    const v = r.value || {};
    if (!num(v.systolic, 50, 300) || !num(v.diastolic, 30, 200)) e.value = "Blood pressure needs systolic 50-300 and diastolic 30-200 mmHg.";
    else if (v.systolic <= v.diastolic) e.value = "Systolic must be higher than diastolic.";
  }
  return e;
}

// Returns { severity: NONE | HIGH | CRITICAL, reason }
export function evaluate(r) {
  const low = bugs().has("spo2") ? 90 : 92; // injected defect: wrong SpO2 threshold
  switch (r.type) {
    case "spo2":
      if (r.value < 88) return { severity: "CRITICAL", reason: `SpO2 ${r.value}% is below 88%.` };
      if (r.value < low) return { severity: "HIGH", reason: `SpO2 ${r.value}% is below 92%.` };
      break;
    case "heart_rate":
      if (r.value > 120) return { severity: "HIGH", reason: `Heart rate ${r.value} bpm is above 120.` };
      if (r.value < 45) return { severity: "HIGH", reason: `Heart rate ${r.value} bpm is below 45.` };
      break;
    case "blood_pressure": {
      const { systolic: s, diastolic: d } = r.value;
      if (s >= 180 || d >= 120) return { severity: "CRITICAL", reason: `Blood pressure ${s}/${d} is at crisis level (≥180/120).` };
      if (s >= 160) return { severity: "HIGH", reason: `Systolic ${s} is 160 or more.` };
      break;
    }
    case "glucose":
      if (r.value < 3.0) return { severity: "CRITICAL", reason: `Glucose ${r.value} mmol/L is below 3.0.` };
      if (r.value < 4.0) return { severity: "HIGH", reason: `Glucose ${r.value} mmol/L is below 4.0.` };
      if (r.value > 13.9) return { severity: "HIGH", reason: `Glucose ${r.value} mmol/L is above 13.9.` };
      break;
  }
  return { severity: "NONE", reason: "Within range." };
}

// Alert lifecycle: OPEN → ACKNOWLEDGED → RESOLVED. Nurses and clinicians acknowledge; only clinicians resolve.
export function canTransition(alert, action, role, note) {
  if (action === "acknowledge") {
    if (!["nurse", "clinician"].includes(role)) return { ok: false, code: 403, message: "Only care team members can acknowledge alerts." };
    if (alert.status !== "OPEN") return { ok: false, code: 409, message: `Alert is already ${alert.status}.` };
    return { ok: true, status: "ACKNOWLEDGED" };
  }
  if (action === "resolve") {
    const allowed = bugs().has("resolve") ? ["nurse", "clinician"] : ["clinician"]; // injected defect: nurses can resolve
    if (!allowed.includes(role)) return { ok: false, code: 403, message: "Only clinicians can resolve alerts." };
    if (alert.status === "RESOLVED") return { ok: false, code: 409, message: "Alert is already RESOLVED." };
    if (String(note || "").trim().length < 10) return { ok: false, code: 422, message: "A resolution note of at least 10 characters is required." };
    return { ok: true, status: "RESOLVED" };
  }
  return { ok: false, code: 422, message: "action must be acknowledge or resolve." };
}
