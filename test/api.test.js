const test = require("node:test");
const assert = require("node:assert");
process.env.OSBS_DB = ":memory:";
const { server } = require("../server/server");

let base, cookies = {};
test.before(() => new Promise(r => server.listen(0, () => { base = "http://127.0.0.1:" + server.address().port; r(); })));
test.after(() => server.close());

async function call(who, method, path, body) {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(cookies[who] ? { Cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) cookies[who] = sc.split(";")[0];
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const tomorrow = () => { const d = new Date(Date.now() + 86400e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const upi = { method: "upi", upi: "abhi@okaxis" };

test("login: roles are separate, wrong password rejected, state needs a session", async () => {
  assert.equal((await call("x", "GET", "/api/state")).status, 401);
  assert.equal((await call("u", "POST", "/api/login", { email: "user@osbs.in", password: "bad", role: "user" })).status, 401);
  assert.equal((await call("u", "POST", "/api/login", { email: "admin@osbs.in", password: "Admin@123", role: "user" })).status, 403);
  assert.equal((await call("u", "POST", "/api/login", { email: "user@osbs.in", password: "User@123", role: "user" })).status, 200);
  assert.equal((await call("a", "POST", "/api/login", { email: "admin@osbs.in", password: "Admin@123", role: "admin" })).status, 200);
  const st = (await call("u", "GET", "/api/state")).data;
  assert.equal(st.me.role, "user"); assert.equal(st.users.length, 0); assert.ok(!JSON.stringify(st).includes("scrypt") && !("password" in st.me));
  assert.ok(st.bookings.every(b => b.userId === st.me.id), "players only see their own bookings");
});
test("players cannot reach admin routes", async () => {
  assert.equal((await call("u", "POST", "/api/admin/sports", { name: "Golf" })).status, 403);
  assert.equal((await call("u", "GET", "/api/admin/check")).status, 403);
});
test("register validates and rejects duplicates", async () => {
  assert.equal((await call("n", "POST", "/api/register", { name: "A", email: "x", phone: "1", password: "x" })).status, 400);
  assert.equal((await call("n", "POST", "/api/register", { name: "New Player", email: "user@osbs.in", phone: "9876500000", password: "Passw0rdx" })).status, 400);
  assert.equal((await call("n", "POST", "/api/register", { name: "New Player", email: "new@osbs.in", phone: "9876500000", password: "Passw0rdx" })).status, 200);
});
let booking;
test("booking: price = court + equipment, stock drops, double booking blocked (US12, US16, US20)", async () => {
  const before = (await call("u", "GET", "/api/state")).data.equipment.find(e => e.id === "e1").stock;
  const r = await call("u", "POST", "/api/bookings", { courtId: "c3", date: tomorrow(), start: 10, hours: 2, equipment: [{ id: "e1", qty: 2 }], payment: upi });
  assert.equal(r.status, 200, JSON.stringify(r.data)); booking = r.data;
  const st = (await call("u", "GET", "/api/state")).data, b = st.bookings.find(x => x.id === booking.id);
  assert.equal(b.courtCost, 760); assert.equal(b.equipCost, 120); assert.equal(b.total, 880); assert.equal(b.status, "confirmed"); assert.equal(b.payment.status, "paid");
  assert.equal(st.equipment.find(e => e.id === "e1").stock, before - 2);
  const dup = await call("n", "POST", "/api/bookings", { courtId: "c3", date: tomorrow(), start: 11, hours: 1, equipment: [], payment: upi });
  assert.equal(dup.status, 409);
  assert.ok((await call("n", "GET", "/api/state")).data.occupancy.some(o => o.courtId === "c3" && o.start === 10 && o.hours === 2), "occupancy is visible to others");
  assert.ok(!(await call("n", "GET", "/api/state")).data.bookings.some(x => x.id === booking.id), "but not the booking itself");
});
test("booking validation: hours, past, closed, payment failure, no stock oversell", async () => {
  const b = o => call("u", "POST", "/api/bookings", { courtId: "c1", date: tomorrow(), start: 8, hours: 1, equipment: [], payment: upi, ...o });
  assert.equal((await b({ hours: 5 })).status, 400);
  assert.equal((await b({ start: 3 })).status, 400);
  assert.equal((await b({ date: "2020-01-01" })).status, 400);
  assert.equal((await b({ payment: { method: "card", card: "4111111111110000", exp: "12/39", cvv: "123" } })).status, 402);
  assert.equal((await b({ payment: { method: "upi", upi: "nope" } })).status, 400);
  assert.equal((await b({ equipment: [{ id: "e1", qty: 999 }] })).status, 400);
  assert.equal((await b({ equipment: [{ id: "e4", qty: 1 }] })).status, 404, "equipment from another facility is rejected");
});
test("cancel frees the slot, restores stock, refunds; others cannot cancel it (US27)", async () => {
  assert.equal((await call("n", "POST", `/api/bookings/${booking.id}/cancel`)).status, 403);
  assert.equal((await call("u", "POST", `/api/bookings/${booking.id}/cancel`)).status, 200);
  const st = (await call("u", "GET", "/api/state")).data, b = st.bookings.find(x => x.id === booking.id);
  assert.equal(b.status, "cancelled"); assert.equal(b.payment.status, "refunded");
  assert.ok(!st.occupancy.some(o => o.courtId === "c3" && o.start === 10));
  assert.equal(st.equipment.find(e => e.id === "e1").stock, 12);
  assert.equal((await call("n", "POST", "/api/bookings", { courtId: "c3", date: tomorrow(), start: 10, hours: 1, equipment: [], payment: upi })).status, 200, "slot can be rebooked");
});
test("admin: status changes, reopen conflict, notifications (US28, US34)", async () => {
  const s = (await call("a", "GET", "/api/state")).data;
  assert.ok(s.users.length >= 4 && s.bookings.length >= 6);
  const b4 = s.bookings.find(b => b.ref === "OSBS-2404");
  assert.equal((await call("a", "POST", `/api/admin/bookings/${b4.id}/paid`)).status, 200);
  assert.equal((await call("a", "POST", `/api/admin/bookings/${b4.id}/status`, { status: "completed" })).status, 200);
  assert.equal((await call("a", "POST", `/api/admin/bookings/${b4.id}/status`, { status: "bogus" })).status, 400);
  // reopen a cancelled booking whose slot was rebooked -> conflict
  assert.equal((await call("a", "POST", `/api/admin/bookings/${booking.id}/status`, { status: "confirmed" })).status, 400);
  assert.equal((await call("a", "GET", "/api/admin/check")).data.issues.length, 0);
});
test("admin CRUD and delete guards (US29-US31, US19)", async () => {
  const sp = await call("a", "POST", "/api/admin/sports", { name: "Squash", blurb: "Glass courts" }); assert.equal(sp.status, 200);
  assert.equal((await call("a", "POST", "/api/admin/sports", { name: "squash" })).status, 400, "duplicate sport");
  const st = () => call("a", "GET", "/api/state").then(r => r.data);
  const sid = (await st()).sports.find(s => s.name === "Squash").id;
  assert.equal((await call("a", "POST", "/api/admin/facilities", { name: "Glass Box", sportId: sid, location: "Warangal", open: 9, close: 8 })).status, 400);
  assert.equal((await call("a", "POST", "/api/admin/facilities", { name: "Glass Box", sportId: sid, location: "Warangal", open: 6, close: 22, amenities: "AC, Lockers" })).status, 200);
  const fid = (await st()).facilities.find(f => f.name === "Glass Box").id;
  assert.equal((await call("a", "POST", "/api/admin/courts", { facilityId: fid, name: "Glass 1", type: "Glass", price: 0 })).status, 400);
  assert.equal((await call("a", "POST", "/api/admin/courts", { facilityId: fid, name: "Glass 1", type: "Glass", price: 400 })).status, 200);
  assert.equal((await call("a", "POST", "/api/admin/equipment", { facilityId: fid, name: "Racket", price: 50, stock: 4 })).status, 200);
  assert.equal((await call("a", "DELETE", `/api/admin/sports/${sid}`)).status, 400, "sport with facility");
  assert.equal((await call("a", "DELETE", "/api/admin/facilities/f1")).status, 400, "facility with bookings");
  assert.equal((await call("a", "DELETE", "/api/admin/courts/c1")).status, 400, "court with bookings");
  assert.equal((await call("a", "POST", "/api/admin/facilities/f1/toggle")).status, 200);
  assert.equal((await call("a", "POST", "/api/admin/facilities", { id: "f1", name: "Kakatiya Indoor Arena", sportId: "sp1", location: "Hanamkonda", open: 12, close: 14 })).status, 400, "hours would orphan bookings");
  assert.equal((await call("a", "DELETE", `/api/admin/facilities/${fid}`)).status, 200);
  assert.equal((await call("a", "POST", "/api/admin/users/u1/toggle")).data.status, "blocked");
  assert.equal((await call("u", "GET", "/api/state")).status, 401, "blocking ends the session");
  assert.equal((await call("u", "POST", "/api/login", { email: "user@osbs.in", password: "User@123", role: "user" })).status, 403);
  assert.equal((await call("a", "DELETE", "/api/admin/users/u0")).status, 400, "cannot delete self");
});
