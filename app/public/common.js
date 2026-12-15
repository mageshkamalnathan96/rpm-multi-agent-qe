// Shared browser helpers for the VitalWatch demo UI.
const Session = {
  get() { try { return JSON.parse(sessionStorage.getItem("vw-session") || "null"); } catch { return null; } },
  set(s) { try { sessionStorage.setItem("vw-session", JSON.stringify(s)); } catch { /* storage blocked */ } },
  clear() { try { sessionStorage.removeItem("vw-session"); } catch { /* ignore */ } },
};
async function api(path, options = {}) {
  const s = Session.get();
  const res = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...(s ? { Authorization: `Bearer ${s.token}` } : {}) } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.includes("/auth/")) { Session.clear(); location.href = "/login.html"; }
  return { status: res.status, ok: res.ok, body };
}
function requireSession() {
  const s = Session.get();
  if (!s) { location.href = "/login.html"; return null; }
  document.getElementById("who").textContent = `${s.name} (${s.role})`;
  document.getElementById("signOut").addEventListener("click", () => { Session.clear(); location.href = "/login.html"; });
  return s;
}
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LABEL = { CRITICAL: "Critical", HIGH: "High", NONE: "Stable", OPEN: "Open", ACKNOWLEDGED: "Acknowledged", RESOLVED: "Resolved" };
const badge = (v, id = "badge") => `<span class="badge ${v}" data-testid="${id}">${LABEL[v] || v}</span>`;
const fmtValue = (r) => r.type === "blood_pressure" ? `${r.value.systolic}/${r.value.diastolic} mmHg` :
  r.type === "spo2" ? `${r.value}%` : r.type === "heart_rate" ? `${r.value} bpm` : `${r.value} mmol/L`;
const TYPE = { heart_rate: "Heart rate", spo2: "SpO2", blood_pressure: "Blood pressure", glucose: "Glucose" };
