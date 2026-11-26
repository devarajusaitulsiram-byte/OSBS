/* ===== API client + shared helpers. The server owns all data and rules; DB is a read-only snapshot from GET /api/state. ===== */
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const inr = n => "₹" + Number(n).toLocaleString("en-IN");
const hh = h => `${pad(h)}:00`;
const fmtDate = s => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

const DB = { sports: [], facilities: [], courts: [], equipment: [], occupancy: [], bookings: [], users: [], notifications: [] };

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  } catch (e) { throw Object.assign(new Error("Cannot reach the server. Check your connection."), { status: 0 }); }
  let data = {}; try { data = await res.json(); } catch (e) { }
  if (!res.ok) throw Object.assign(new Error(data.error || "Request failed."), { status: res.status });
  return data;
}
/* Reload the snapshot. Returns false when not signed in. */
async function sync() {
  try { Object.assign(DB, await api("GET", "/api/state")); return true; }
  catch (e) { if (e.status === 401) return false; throw e; }
}

/* ---- client-side validation, for instant feedback only; the server re-checks everything (US33) ---- */
const V = {
  email: s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s || ""),
  phone: s => /^[6-9]\d{9}$/.test(s || ""),
  password: s => /^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(s || ""),
  name: s => (s || "").trim().length >= 2,
  upi: s => /^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(s || ""),
  card: s => /^\d{16}$/.test((s || "").replace(/\s/g, "")),
  expiry: s => /^(0[1-9]|1[0-2])\/\d{2}$/.test(s || ""),
  cvv: s => /^\d{3}$/.test(s || "")
};

const by = (list, id) => list.find(x => x.id === id);
const sportOf = f => by(DB.sports, f.sportId);
const facOf = id => by(DB.facilities, id);
const courtOf = id => by(DB.courts, id);
const startOf = b => { const d = new Date(b.date + "T00:00:00"); d.setHours(b.start); return d; };

/* ---- availability (US10-US12): occupancy comes from the server for every player, without names ---- */
function slotTaken(courtId, date, hour) {
  return DB.occupancy.some(o => o.courtId === courtId && o.date === date && hour >= o.start && hour < o.start + o.hours);
}
function slotPast(date, hour) { const d = new Date(date + "T00:00:00"); d.setHours(hour); return d.getTime() <= Date.now(); }
function slotState(court, date, hour) {
  const f = facOf(court.facilityId);
  if (hour < f.open || hour >= f.close) return "closed";
  if (slotPast(date, hour)) return "past";
  if (slotTaken(court.id, date, hour)) return "booked";
  return "free";
}
function rangeFree(court, date, start, hours) { for (let h = start; h < start + hours; h++) if (slotState(court, date, h) !== "free") return false; return true; }

/* ---- pricing preview (US16, US20); the server recalculates the real total ---- */
function price(court, hours, equipSel) {
  const courtCost = court.price * hours;
  const lines = equipSel.map(e => ({ ...e, line: e.price * e.qty }));
  const equipCost = lines.reduce((s, l) => s + l.line, 0);
  return { courtCost, equipCost, lines, total: courtCost + equipCost };
}
const equipFree = e => e.available && e.stock > 0;
function canCancel(b) {
  if (!["pending", "confirmed"].includes(b.status)) return { ok: false, why: "Only upcoming bookings can be cancelled." };
  if ((startOf(b).getTime() - Date.now()) / 3600e3 < 2) return { ok: false, why: "Bookings can be cancelled up to 2 hours before the start time." };
  return { ok: true };
}
const STATUS_FLOW = ["pending", "confirmed", "completed", "cancelled", "no-show"];
function verifyPayment(b) {
  if (b.payment.method === "cash" && b.payment.status !== "paid") return { status: b.payment.status, msg: "Pay at the venue before play." };
  const msg = { paid: "Payment received. Transaction " + b.payment.txn + ".", failed: "Payment failed. Please book again.", refunded: "Payment was refunded to the original method." }[b.payment.status];
  return { status: b.payment.status, msg };
}
function sessionStats() {
  const live = DB.bookings.filter(b => b.status !== "cancelled");
  return {
    total: DB.bookings.length,
    upcoming: DB.bookings.filter(b => ["pending", "confirmed"].includes(b.status) && startOf(b) > new Date()).length,
    revenue: live.filter(b => b.payment.status === "paid").reduce((s, b) => s + b.total, 0),
    users: DB.users.filter(u => u.role === "user").length
  };
}
