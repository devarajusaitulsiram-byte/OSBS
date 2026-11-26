// OSBS HTTP server: REST API + static files. No dependencies beyond Node 22.13+.
process.env.TZ = process.env.TZ || "Asia/Kolkata"; // venue time zone, used for "past slot" and cancellation rules
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { open, tx, uid, hashPassword, checkPassword, iso, addDays } = require("./db");

const PORT = process.env.PORT || 3000;
const db = open(process.env.OSBS_DB);
const PUBLIC = path.join(__dirname, "..", "public");
const SESSION_MS = 7 * 24 * 3600e3;
const pad = n => String(n).padStart(2, "0");
const hh = h => `${pad(h)}:00`;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = m => new HttpError(400, m);

/* ---------- validation (US33) ---------- */
const V = {
  email: s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s || ""), phone: s => /^[6-9]\d{9}$/.test(s || ""),
  password: s => /^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(s || ""), name: s => typeof s === "string" && s.trim().length >= 2 && s.length <= 100,
  upi: s => /^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(s || ""), card: s => /^\d{16}$/.test(String(s || "").replace(/\s/g, "")),
  expiry: s => /^(0[1-9]|1[0-2])\/\d{2}$/.test(s || ""), cvv: s => /^\d{3}$/.test(s || ""),
  date: s => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(new Date(s + "T00:00:00")),
  int: (n, min, max) => Number.isInteger(n) && n >= min && n <= max
};
const toInt = v => (typeof v === "number" ? v : /^\d+$/.test(String(v ?? "").trim()) ? Number(v) : NaN);

/* ---------- shapes sent to the browser ---------- */
const publicUser = u => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, status: u.status });
const facilityOut = f => ({ id: f.id, sportId: f.sport_id, name: f.name, location: f.location, open: f.open_hour, close: f.close_hour, about: f.about, amenities: JSON.parse(f.amenities), active: !!f.active });
const courtOut = c => ({ id: c.id, facilityId: c.facility_id, name: c.name, type: c.type, price: c.price, active: !!c.active });
const equipOut = e => ({ id: e.id, facilityId: e.facility_id, name: e.name, price: e.price, stock: e.stock, available: !!e.available });
function bookingOut(b) {
  return {
    id: b.id, ref: b.ref, userId: b.user_id, courtId: b.court_id, facilityId: b.facility_id, date: b.date, start: b.start_hour, hours: b.hours,
    equipment: db.prepare("SELECT equipment_id id, name, qty, price FROM booking_equipment WHERE booking_id=?").all(b.id).map(r => ({ ...r })),
    courtCost: b.court_cost, equipCost: b.equip_cost, total: b.total, status: b.status,
    payment: { method: b.pay_method, status: b.pay_status, txn: b.pay_txn }, createdAt: b.created_at
  };
}
const notifOut = n => ({ id: n.id, userId: n.user_id, text: n.text, time: n.time, read: !!n.read });

function stateFor(user) {
  const admin = user.role === "admin";
  const today = iso(new Date());
  return {
    me: publicUser(user),
    sports: db.prepare("SELECT * FROM sports ORDER BY name").all().map(s => ({ ...s })),
    facilities: db.prepare("SELECT * FROM facilities").all().map(facilityOut),
    courts: db.prepare("SELECT * FROM courts").all().map(courtOut),
    equipment: db.prepare("SELECT * FROM equipment").all().map(equipOut),
    // anonymous slot occupancy so every player sees what is taken without seeing who booked it
    occupancy: db.prepare("SELECT court_id, date, MIN(hour) start, COUNT(*) hours FROM booking_slots WHERE date >= ? GROUP BY booking_id").all(today)
      .map(r => ({ courtId: r.court_id, date: r.date, start: r.start, hours: r.hours })),
    bookings: db.prepare(admin ? "SELECT * FROM bookings" : "SELECT * FROM bookings WHERE user_id=?").all(...(admin ? [] : [user.id])).map(bookingOut),
    users: admin ? db.prepare("SELECT * FROM users").all().map(publicUser) : [],
    notifications: db.prepare("SELECT * FROM notifications WHERE user_id=? ORDER BY time DESC LIMIT 100").all(user.id).map(notifOut)
  };
}

/* ---------- helpers ---------- */
const notify = (userId, text) => userId && db.prepare("INSERT INTO notifications VALUES (?,?,?,?,0)").run(uid("n"), userId, text, Date.now());
const startOf = (date, hour) => { const d = new Date(date + "T00:00:00"); d.setHours(hour); return d; };
const fmtDate = s => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const one = (sql, ...a) => db.prepare(sql).get(...a);
const must = (row, msg = "Not found") => { if (!row) throw new HttpError(404, msg); return row; };
const liveCount = (sql, ...a) => one(`SELECT COUNT(*) c FROM bookings WHERE status IN ('pending','confirmed') AND ${sql}`, ...a).c;

function releaseBooking(b) {
  db.prepare("DELETE FROM booking_slots WHERE booking_id=?").run(b.id);
  for (const q of db.prepare("SELECT * FROM booking_equipment WHERE booking_id=?").all(b.id))
    if (q.equipment_id) db.prepare("UPDATE equipment SET stock = stock + ? WHERE id=?").run(q.qty, q.equipment_id);
}
function takeBooking(b) {
  const court = must(one("SELECT * FROM courts WHERE id=?", b.court_id));
  for (let h = b.start_hour; h < b.start_hour + b.hours; h++) {
    try { db.prepare("INSERT INTO booking_slots VALUES (?,?,?,?)").run(court.id, b.date, h, b.id); }
    catch (e) { throw bad("That slot has been rebooked and cannot be restored."); }
  }
  for (const q of db.prepare("SELECT * FROM booking_equipment WHERE booking_id=?").all(b.id)) {
    if (!q.equipment_id) continue;
    const e = one("SELECT stock FROM equipment WHERE id=?", q.equipment_id);
    if (!e || e.stock < q.qty) throw bad(`Not enough ${q.name} in stock.`);
    db.prepare("UPDATE equipment SET stock = stock - ? WHERE id=?").run(q.qty, q.equipment_id);
  }
}

/* ---------- auth ---------- */
const attempts = new Map(); // simple login throttle per IP+email
function throttle(key) {
  const now = Date.now(), a = (attempts.get(key) || []).filter(t => now - t < 10 * 60e3);
  if (a.length >= 8) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
  a.push(now); attempts.set(key, a);
}
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(token, userId, Date.now() + SESSION_MS);
  res.setHeader("Set-Cookie", `osbs_sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`);
}
function currentUser(req) {
  const m = /(?:^|;\s*)osbs_sid=([a-f0-9]+)/.exec(req.headers.cookie || ""); if (!m) return null;
  const s = one("SELECT * FROM sessions WHERE token=?", m[1]);
  if (!s || s.expires < Date.now()) return null;
  const u = one("SELECT * FROM users WHERE id=?", s.user_id);
  return u && u.status === "active" ? u : null;
}

/* ---------- route handlers ---------- */
const R = []; // [method, regex, {auth, admin}, handler]
const route = (method, p, opts, fn) => R.push([method, new RegExp("^" + p.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$"), opts, fn]);
const USER = { auth: true }, ADMIN = { auth: true, admin: true }, OPEN = {};

route("POST", "/api/register", OPEN, ({ body, res }) => {
  const d = body;
  if (!V.name(d.name)) throw bad("Enter your full name.");
  if (!V.email(d.email)) throw bad("Enter a valid email address.");
  if (!V.phone(d.phone)) throw bad("Mobile number must be 10 digits starting with 6-9.");
  if (!V.password(d.password)) throw bad("Password needs 8+ characters with a letter and a number.");
  if (one("SELECT 1 x FROM users WHERE email=?", d.email.trim())) throw bad("An account with this email already exists.");
  const id = uid("u");
  db.prepare("INSERT INTO users VALUES (?,?,?,?,?,'user','active')").run(id, d.name.trim(), d.email.trim().toLowerCase(), d.phone, hashPassword(d.password));
  notify(id, "Welcome to OSBS. Pick a sport to make your first booking.");
  startSession(res, id);
  return { ok: true };
});
route("POST", "/api/login", OPEN, ({ body, res, req }) => {
  const { email, password, role } = body;
  if (!V.email(email)) throw bad("Enter a valid email address.");
  if (!password) throw bad("Enter your password.");
  throttle((req.socket.remoteAddress || "") + "|" + email.toLowerCase());
  const u = one("SELECT * FROM users WHERE email=?", email.trim());
  if (!u || !checkPassword(password, u.password)) throw new HttpError(401, "Email or password is incorrect.");
  if (u.role !== role) throw new HttpError(403, role === "admin" ? "This account is not an admin. Use the User login tab." : "This is an admin account. Use the Admin login tab.");
  if (u.status !== "active") throw new HttpError(403, "This account is blocked. Contact the venue admin.");
  startSession(res, u.id);
  return { ok: true };
});
route("POST", "/api/logout", OPEN, ({ req, res }) => {
  const m = /(?:^|;\s*)osbs_sid=([a-f0-9]+)/.exec(req.headers.cookie || "");
  if (m) db.prepare("DELETE FROM sessions WHERE token=?").run(m[1]);
  res.setHeader("Set-Cookie", "osbs_sid=; HttpOnly; Path=/; Max-Age=0");
  return { ok: true };
});
route("GET", "/api/state", USER, ({ user }) => stateFor(user));

route("POST", "/api/profile", USER, ({ user, body: d }) => {
  if (!V.name(d.name)) throw bad("Enter your full name.");
  if (!V.email(d.email)) throw bad("Enter a valid email address.");
  if (!V.phone(d.phone)) throw bad("Mobile number must be 10 digits starting with 6-9.");
  if (one("SELECT 1 x FROM users WHERE email=? AND id<>?", d.email.trim(), user.id)) throw bad("Another account already uses this email.");
  db.prepare("UPDATE users SET name=?, email=?, phone=? WHERE id=?").run(d.name.trim(), d.email.trim().toLowerCase(), d.phone, user.id);
  return { ok: true };
});
route("POST", "/api/password", USER, ({ user, body: d }) => {
  if (!checkPassword(d.cur || "", user.password)) throw bad("Current password is incorrect.");
  if (!V.password(d.next)) throw bad("New password needs 8+ characters with a letter and a number.");
  db.prepare("UPDATE users SET password=? WHERE id=?").run(hashPassword(d.next), user.id);
  return { ok: true };
});
route("POST", "/api/notifications/read", USER, ({ user }) => { db.prepare("UPDATE notifications SET read=1 WHERE user_id=?").run(user.id); return { ok: true }; });

/* ----- create booking: US14, US16, US20, US21, US22, US12 ----- */
route("POST", "/api/bookings", USER, ({ user, body: d }) => {
  const court = must(one("SELECT * FROM courts WHERE id=? AND active=1", d.courtId), "That court is not available.");
  const fac = must(one("SELECT * FROM facilities WHERE id=? AND active=1", court.facility_id), "That facility is not available.");
  const hours = toInt(d.hours), start = toInt(d.start);
  if (!V.date(d.date)) throw bad("Choose a valid date.");
  if (!V.int(hours, 1, 3)) throw bad("Duration must be 1 to 3 hours.");
  if (!V.int(start, fac.open_hour, fac.close_hour - 1) || start + hours > fac.close_hour) throw bad(`This facility is open ${hh(fac.open_hour)} to ${hh(fac.close_hour)}.`);
  if (startOf(d.date, start) <= new Date()) throw bad("That time has already passed.");
  if (d.date > iso(addDays(new Date(), 30))) throw bad("Bookings open 30 days ahead.");
  // payment (simulated gateway). Raw card data is validated and discarded, never stored.
  const p = d.payment || {}, method = p.method;
  if (!["upi", "card", "cash"].includes(method)) throw bad("Select a payment method.");
  if (method === "upi" && !V.upi(p.upi)) throw bad("Enter a valid UPI ID like name@bank.");
  if (method === "card") {
    if (!V.card(p.card)) throw bad("Card number must be 16 digits.");
    if (!V.expiry(p.exp)) throw bad("Enter expiry as MM/YY.");
    const [mm, yy] = p.exp.split("/").map(Number), now = new Date();
    if (2000 + yy < now.getFullYear() || (2000 + yy === now.getFullYear() && mm < now.getMonth() + 1)) throw bad("This card has expired.");
    if (!V.cvv(p.cvv)) throw bad("CVV must be 3 digits.");
  }
  const declined = (method === "card" && String(p.card).replace(/\s/g, "").endsWith("0000")) || (method === "upi" && /^fail/i.test(p.upi));
  if (declined) throw new HttpError(402, "Payment failed. Your slot is not booked and nothing was charged. Try another method.");

  return tx(db, () => {
    const id = uid("b"), seq = one("SELECT COUNT(*) c FROM bookings").c;
    let ref; do { ref = "OSBS-" + (2400 + (1000 + seq + Math.floor(Math.random() * 9000))); } while (one("SELECT 1 x FROM bookings WHERE ref=?", ref));
    const lines = [];
    for (const s of Array.isArray(d.equipment) ? d.equipment : []) {
      const qty = toInt(s.qty); if (!V.int(qty, 1, 50)) throw bad("Equipment quantity must be between 1 and 50.");
      const e = must(one("SELECT * FROM equipment WHERE id=? AND facility_id=?", s.id, fac.id), "Unknown equipment item.");
      if (!e.available || e.stock < qty) throw bad(`${e.name} is no longer available in that quantity.`);
      lines.push({ e, qty });
    }
    const courtCost = court.price * hours, equipCost = lines.reduce((n, l) => n + l.e.price * l.qty, 0);
    db.prepare("INSERT INTO bookings VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, ref, user.id, court.id, fac.id, d.date, start, hours, courtCost, equipCost, courtCost + equipCost,
      method === "cash" ? "pending" : "confirmed", method, method === "cash" ? "pay-at-venue" : "paid", method === "cash" ? "" : "TXN" + crypto.randomInt(100000, 999999), Date.now());
    for (let h = start; h < start + hours; h++) {
      try { db.prepare("INSERT INTO booking_slots VALUES (?,?,?,?)").run(court.id, d.date, h, id); } // PRIMARY KEY blocks double booking (US12)
      catch (e) { throw new HttpError(409, "That slot was just taken. Please pick another time."); }
    }
    for (const l of lines) {
      db.prepare("INSERT INTO booking_equipment VALUES (?,?,?,?,?)").run(id, l.e.id, l.e.name, l.qty, l.e.price);
      db.prepare("UPDATE equipment SET stock = stock - ? WHERE id=?").run(l.qty, l.e.id);
    }
    notify(user.id, `Booking ${ref} ${method === "cash" ? "received" : "confirmed"} for ${court.name}, ${fmtDate(d.date)} at ${hh(start)}.`);
    return { id, ref };
  });
});

/* ----- cancel (US27) ----- */
function cancel(b, byAdmin) {
  releaseBooking(b);
  db.prepare("UPDATE bookings SET status='cancelled', pay_status=CASE WHEN pay_status='paid' THEN 'refunded' ELSE pay_status END WHERE id=?").run(b.id);
  const refunded = b.pay_status === "paid";
  notify(b.user_id, `Booking ${b.ref} was cancelled${byAdmin ? " by the venue" : ""}${refunded ? ". Your refund is on its way" : ""}.`);
}
route("POST", "/api/bookings/:id/cancel", USER, ({ user, params }) => tx(db, () => {
  const b = must(one("SELECT * FROM bookings WHERE id=?", params.id));
  if (b.user_id !== user.id && user.role !== "admin") throw new HttpError(403, "Not your booking.");
  if (!["pending", "confirmed"].includes(b.status)) throw bad("Only upcoming bookings can be cancelled.");
  if (user.role !== "admin" && (startOf(b.date, b.start_hour) - Date.now()) / 3600e3 < 2) throw bad("Bookings can be cancelled up to 2 hours before the start time.");
  cancel(b, user.role === "admin"); return { ok: true };
}));

/* ----- admin: status (US28), cash received (US32) ----- */
route("POST", "/api/admin/bookings/:id/status", ADMIN, ({ params, body }) => tx(db, () => {
  const b = must(one("SELECT * FROM bookings WHERE id=?", params.id)), s = body.status;
  if (!["pending", "confirmed", "completed", "cancelled", "no-show"].includes(s)) throw bad("Unknown status.");
  if (s === b.status) return { ok: true };
  if (s === "cancelled") cancel(b, true);
  else {
    if (b.status === "cancelled") takeBooking(b);
    db.prepare("UPDATE bookings SET status=? WHERE id=?").run(s, b.id);
    notify(b.user_id, `Booking ${b.ref} is now ${s}.`);
  }
  return { ok: true };
}));
route("POST", "/api/admin/bookings/:id/paid", ADMIN, ({ params }) => tx(db, () => {
  const b = must(one("SELECT * FROM bookings WHERE id=?", params.id));
  if (b.pay_status !== "pay-at-venue" || b.status === "cancelled") throw bad("This booking has no cash payment pending.");
  db.prepare("UPDATE bookings SET pay_status='paid', pay_txn=?, status=CASE WHEN status='pending' THEN 'confirmed' ELSE status END WHERE id=?").run("CASH" + b.ref.slice(-4), b.id);
  notify(b.user_id, `Payment received for ${b.ref}.`); return { ok: true };
}));

/* ----- admin: users (US29) ----- */
route("POST", "/api/admin/users", ADMIN, ({ user, body: d }) => {
  const ex = d.id ? must(one("SELECT * FROM users WHERE id=?", d.id)) : null;
  if (!V.name(d.name)) throw bad("Enter the full name.");
  if (!V.email(d.email)) throw bad("Enter a valid email address.");
  if (!V.phone(d.phone)) throw bad("Mobile must be 10 digits starting with 6-9.");
  if (one("SELECT 1 x FROM users WHERE email=? AND id<>?", d.email.trim(), d.id || "")) throw bad("Another account already uses this email.");
  if ((!ex || d.password) && !V.password(d.password)) throw bad("Password needs 8+ characters with a letter and a number.");
  const role = ex && ex.id === user.id ? "admin" : d.role === "admin" ? "admin" : "user";
  if (ex) {
    db.prepare("UPDATE users SET name=?, email=?, phone=?, role=? WHERE id=?").run(d.name.trim(), d.email.trim().toLowerCase(), d.phone, role, ex.id);
    if (d.password) db.prepare("UPDATE users SET password=? WHERE id=?").run(hashPassword(d.password), ex.id);
  } else db.prepare("INSERT INTO users VALUES (?,?,?,?,?,?,'active')").run(uid("u"), d.name.trim(), d.email.trim().toLowerCase(), d.phone, hashPassword(d.password), role);
  return { ok: true };
});
route("POST", "/api/admin/users/:id/toggle", ADMIN, ({ user, params }) => {
  const u = must(one("SELECT * FROM users WHERE id=?", params.id)); if (u.id === user.id) throw bad("You cannot block your own account.");
  const s = u.status === "active" ? "blocked" : "active";
  db.prepare("UPDATE users SET status=? WHERE id=?").run(s, u.id);
  if (s === "blocked") db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
  return { status: s, name: u.name };
});
route("DELETE", "/api/admin/users/:id", ADMIN, ({ user, params }) => {
  const u = must(one("SELECT * FROM users WHERE id=?", params.id)); if (u.id === user.id) throw bad("You cannot delete your own account.");
  if (liveCount("user_id=?", u.id)) throw bad("This user has upcoming bookings. Cancel them or block the account instead.");
  db.prepare("DELETE FROM users WHERE id=?").run(u.id); return { ok: true };
});

/* ----- admin: sports + facilities (US30) ----- */
route("POST", "/api/admin/sports", ADMIN, ({ body: d }) => {
  if (!V.name(d.name)) throw bad("Enter a sport name.");
  if (one("SELECT 1 x FROM sports WHERE name=? AND id<>?", d.name.trim(), d.id || "")) throw bad("This sport already exists.");
  if (d.id) { must(one("SELECT 1 x FROM sports WHERE id=?", d.id)); db.prepare("UPDATE sports SET name=?, blurb=? WHERE id=?").run(d.name.trim(), (d.blurb || "").trim(), d.id); }
  else db.prepare("INSERT INTO sports VALUES (?,?,?)").run(uid("sp"), d.name.trim(), (d.blurb || "").trim());
  return { ok: true };
});
route("DELETE", "/api/admin/sports/:id", ADMIN, ({ params }) => {
  if (one("SELECT 1 x FROM facilities WHERE sport_id=?", params.id)) throw bad("Move or delete this sport's facilities first.");
  db.prepare("DELETE FROM sports WHERE id=?").run(params.id); return { ok: true };
});
route("POST", "/api/admin/facilities", ADMIN, ({ body: d }) => {
  const open = toInt(d.open), close = toInt(d.close);
  if (!V.name(d.name)) throw bad("Enter a facility name.");
  if (!d.sportId || !one("SELECT 1 x FROM sports WHERE id=?", d.sportId)) throw bad("Choose a sport.");
  if (!V.name(d.location)) throw bad("Enter the location.");
  if (!V.int(open, 0, 23) || !V.int(close, 1, 24) || close <= open) throw bad("Closing hour must be after the opening hour.");
  const amenities = JSON.stringify(String(d.amenities || "").split(",").map(x => x.trim()).filter(Boolean));
  if (d.id) {
    must(one("SELECT 1 x FROM facilities WHERE id=?", d.id));
    const clash = liveCount("facility_id=? AND (start_hour < ? OR start_hour + hours > ?)", d.id, open, close);
    if (clash) throw bad(`${clash} upcoming booking(s) fall outside these hours. Reschedule or cancel them first.`);
    db.prepare("UPDATE facilities SET name=?, sport_id=?, location=?, open_hour=?, close_hour=?, about=?, amenities=? WHERE id=?").run(d.name.trim(), d.sportId, d.location.trim(), open, close, (d.about || "").trim(), amenities, d.id);
  } else db.prepare("INSERT INTO facilities VALUES (?,?,?,?,?,?,?,?,1)").run(uid("f"), d.sportId, d.name.trim(), d.location.trim(), open, close, (d.about || "").trim(), amenities);
  return { ok: true };
});
route("POST", "/api/admin/facilities/:id/toggle", ADMIN, ({ params }) => {
  const f = must(one("SELECT * FROM facilities WHERE id=?", params.id)); db.prepare("UPDATE facilities SET active=? WHERE id=?").run(f.active ? 0 : 1, f.id);
  return { name: f.name, active: !f.active };
});
route("DELETE", "/api/admin/facilities/:id", ADMIN, ({ params }) => {
  if (liveCount("facility_id=?", params.id)) throw bad("Upcoming bookings exist. Cancel them or hide the facility instead.");
  if (one("SELECT 1 x FROM bookings WHERE facility_id=?", params.id)) throw bad("This facility has booking history. Hide it instead of deleting.");
  db.prepare("DELETE FROM facilities WHERE id=?").run(params.id); return { ok: true };
});

/* ----- admin: courts (US31) ----- */
route("POST", "/api/admin/courts", ADMIN, ({ body: d }) => {
  const price = toInt(d.price);
  if (!d.facilityId || !one("SELECT 1 x FROM facilities WHERE id=?", d.facilityId)) throw bad("Choose a facility.");
  if (!V.name(d.name)) throw bad("Enter a court name.");
  if (!V.name(d.type)) throw bad("Enter the surface or type.");
  if (!V.int(price, 1, 100000)) throw bad("Price must be a whole number above 0.");
  if (one("SELECT 1 x FROM courts WHERE facility_id=? AND name=? COLLATE NOCASE AND id<>?", d.facilityId, d.name.trim(), d.id || "")) throw bad("This facility already has a court with that name.");
  if (d.id) {
    const c = must(one("SELECT * FROM courts WHERE id=?", d.id));
    if (c.facility_id !== d.facilityId && liveCount("court_id=?", c.id)) throw bad("Upcoming bookings exist; the court cannot move to another facility.");
    db.prepare("UPDATE courts SET facility_id=?, name=?, type=?, price=? WHERE id=?").run(d.facilityId, d.name.trim(), d.type.trim(), price, c.id);
  } else db.prepare("INSERT INTO courts VALUES (?,?,?,?,?,1)").run(uid("c"), d.facilityId, d.name.trim(), d.type.trim(), price);
  return { ok: true };
});
route("POST", "/api/admin/courts/:id/toggle", ADMIN, ({ params }) => {
  const c = must(one("SELECT * FROM courts WHERE id=?", params.id)); db.prepare("UPDATE courts SET active=? WHERE id=?").run(c.active ? 0 : 1, c.id); return { ok: true };
});
route("DELETE", "/api/admin/courts/:id", ADMIN, ({ params }) => {
  if (one("SELECT 1 x FROM bookings WHERE court_id=?", params.id)) throw bad("This court has bookings on record. Disable it instead.");
  db.prepare("DELETE FROM courts WHERE id=?").run(params.id); return { ok: true };
});

/* ----- admin: equipment (US19) ----- */
route("POST", "/api/admin/equipment", ADMIN, ({ body: d }) => {
  const price = toInt(d.price), stock = toInt(d.stock);
  if (!d.facilityId || !one("SELECT 1 x FROM facilities WHERE id=?", d.facilityId)) throw bad("Choose a facility.");
  if (!V.name(d.name)) throw bad("Enter the item name.");
  if (!V.int(price, 0, 100000)) throw bad("Price must be a whole number, 0 or more.");
  if (!V.int(stock, 0, 10000)) throw bad("Stock must be a whole number, 0 or more.");
  if (d.id) { must(one("SELECT 1 x FROM equipment WHERE id=?", d.id)); db.prepare("UPDATE equipment SET facility_id=?, name=?, price=?, stock=? WHERE id=?").run(d.facilityId, d.name.trim(), price, stock, d.id); }
  else db.prepare("INSERT INTO equipment VALUES (?,?,?,?,?,1)").run(uid("e"), d.facilityId, d.name.trim(), price, stock);
  return { ok: true };
});
route("POST", "/api/admin/equipment/:id/toggle", ADMIN, ({ params }) => {
  const e = must(one("SELECT * FROM equipment WHERE id=?", params.id)); db.prepare("UPDATE equipment SET available=? WHERE id=?").run(e.available ? 0 : 1, e.id);
  return { name: e.name, available: !e.available };
});
route("DELETE", "/api/admin/equipment/:id", ADMIN, ({ params }) => {
  if (liveCount("id IN (SELECT booking_id FROM booking_equipment WHERE equipment_id=?)", params.id)) throw bad("Upcoming bookings include this item. Mark it unavailable instead.");
  db.prepare("UPDATE booking_equipment SET equipment_id=NULL WHERE equipment_id=?").run(params.id);
  db.prepare("DELETE FROM equipment WHERE id=?").run(params.id); return { ok: true };
});

/* ----- admin: consistency check (US35) ----- */
route("GET", "/api/admin/check", ADMIN, () => {
  const issues = [];
  for (const b of db.prepare("SELECT * FROM bookings WHERE status <> 'cancelled'").all()) {
    const n = one("SELECT COUNT(*) c FROM booking_slots WHERE booking_id=?", b.id).c;
    if (n !== b.hours) issues.push(`${b.ref}: reserved slots (${n}) do not match its duration (${b.hours}h).`);
    if (b.court_cost + b.equip_cost !== b.total) issues.push(`${b.ref}: total does not equal court plus equipment.`);
  }
  for (const r of db.prepare("SELECT s.booking_id, b.ref FROM booking_slots s JOIN bookings b ON b.id=s.booking_id WHERE b.status='cancelled'").all()) issues.push(`${r.ref}: cancelled but still holding a slot.`);
  for (const e of db.prepare("SELECT name FROM equipment WHERE stock < 0").all()) issues.push(`${e.name}: negative stock.`);
  return { issues };
});

/* ---------- server ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", c => { n += c.length; if (n > 100e3) { reject(new HttpError(413, "Request too large.")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch (e) { reject(bad("Invalid JSON.")); } });
  });
}
const send = (res, status, obj) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; img-src 'self' data:");
  if (url.pathname.startsWith("/api/")) {
    try {
      const hit = R.map(r => [r, r[0] === req.method && r[1].exec(url.pathname)]).find(x => x[1]);
      if (!hit) throw new HttpError(404, "Unknown API route.");
      const [, , opts, fn] = hit[0];
      if (req.method !== "GET" && (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) throw new HttpError(403, "Cross-site request blocked.");
      const user = currentUser(req);
      if (opts.auth && !user) throw new HttpError(401, "Please sign in.");
      if (opts.admin && user.role !== "admin") throw new HttpError(403, "Admin access required.");
      const body = req.method === "POST" ? await readBody(req) : {};
      send(res, 200, fn({ req, res, user, body, params: hit[1].groups || {} }));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(res, e.status || 500, { error: e instanceof HttpError ? e.message : "Something went wrong on the server." });
    }
    return;
  }
  const file = path.join(PUBLIC, url.pathname === "/" ? "index.html" : path.normalize(url.pathname).replace(/^(\.\.[\/\\])+/, ""));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" }); fs.createReadStream(file).pipe(res);
});

if (require.main === module) server.listen(PORT, () => console.log(`OSBS running at http://localhost:${PORT}`));
module.exports = { server, db };
