// SQLite schema and seed data. Uses Node's built-in node:sqlite, so there is nothing to install.
const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const path = require("node:path");

const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const uid = p => p + crypto.randomBytes(5).toString("hex");

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(pw, salt, 64).toString("hex");
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(":");
  const test = crypto.scryptSync(pw, salt, 64);
  const real = Buffer.from(hash, "hex");
  return test.length === real.length && crypto.timingSafeEqual(test, real);
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL,
  password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('user','admin')), status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')));
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sports (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, blurb TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY, sport_id TEXT NOT NULL REFERENCES sports(id), name TEXT NOT NULL, location TEXT NOT NULL,
  open_hour INTEGER NOT NULL, close_hour INTEGER NOT NULL, about TEXT NOT NULL DEFAULT '', amenities TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1, CHECK (close_hour > open_hour));
CREATE TABLE IF NOT EXISTS courts (
  id TEXT PRIMARY KEY, facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE, name TEXT NOT NULL, type TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0), active INTEGER NOT NULL DEFAULT 1, UNIQUE (facility_id, name));
CREATE TABLE IF NOT EXISTS equipment (
  id TEXT PRIMARY KEY, facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE, name TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0), stock INTEGER NOT NULL CHECK (stock >= 0), available INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, court_id TEXT NOT NULL REFERENCES courts(id),
  facility_id TEXT NOT NULL REFERENCES facilities(id), date TEXT NOT NULL, start_hour INTEGER NOT NULL, hours INTEGER NOT NULL CHECK (hours BETWEEN 1 AND 3),
  court_cost INTEGER NOT NULL, equip_cost INTEGER NOT NULL, total INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','completed','cancelled','no-show')),
  pay_method TEXT NOT NULL, pay_status TEXT NOT NULL, pay_txn TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS booking_slots (
  court_id TEXT NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  PRIMARY KEY (court_id, date, hour));
CREATE TABLE IF NOT EXISTS booking_equipment (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, equipment_id TEXT, name TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, time INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date);
`;

function open(file) {
  const db = new DatabaseSync(file || path.join(__dirname, "..", "osbs.db"));
  db.exec(SCHEMA);
  if (db.prepare("SELECT COUNT(*) c FROM users").get().c === 0) seed(db);
  return db;
}

function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}

function seed(db) {
  const t = new Date();
  const ins = (sql, rows) => { const s = db.prepare(sql); rows.forEach(r => s.run(...r)); };
  ins("INSERT INTO users VALUES (?,?,?,?,?,?,?)", [
    ["u0", "Site Admin", "admin@osbs.in", "9000000000", hashPassword("Admin@123"), "admin", "active"],
    ["u1", "Abhiram Billa", "user@osbs.in", "9876543210", hashPassword("User@123"), "user", "active"],
    ["u2", "Sneha Reddy", "sneha@osbs.in", "9812345678", hashPassword("User@123"), "user", "active"]]);
  ins("INSERT INTO sports VALUES (?,?,?)", [
    ["sp1", "Badminton", "Indoor wooden courts, 4 players max per court"], ["sp2", "Tennis", "Hard and clay courts with floodlights"],
    ["sp3", "Cricket", "Turf nets and full grounds"], ["sp4", "Football", "5-a-side and 7-a-side turf"],
    ["sp5", "Basketball", "Full and half courts"], ["sp6", "Table Tennis", "Tournament-grade tables"]]);
  const J = JSON.stringify;
  ins("INSERT INTO facilities VALUES (?,?,?,?,?,?,?,?,1)", [
    ["f1", "sp1", "Kakatiya Indoor Arena", "Hanamkonda", 6, 22, "Six wooden courts with BWF-approved mats, shower rooms and a coaching desk.", J(["Parking", "Showers", "Drinking water", "Coaching"])],
    ["f2", "sp1", "Warangal Shuttle Club", "Warangal", 6, 21, "Air-cooled hall with four courts and a small cafe.", J(["Cafe", "Lockers", "Parking"])],
    ["f3", "sp2", "Fort City Tennis Centre", "Warangal", 6, 21, "Two hard courts and one clay court, floodlit until 9 pm.", J(["Floodlights", "Pro shop", "Showers"])],
    ["f4", "sp3", "Deccan Cricket Grounds", "Hyderabad", 6, 20, "Turf wicket, practice nets and a pavilion for 40 people.", J(["Pavilion", "Nets", "Parking", "Scoreboard"])],
    ["f5", "sp4", "Goal Park Turf", "Hanamkonda", 7, 23, "Two 7-a-side turf pitches under lights.", J(["Floodlights", "Changing rooms", "Parking"])],
    ["f6", "sp5", "Hoops House", "Hyderabad", 8, 22, "Indoor full court with wooden flooring.", J(["AC", "Lockers", "Water"])],
    ["f7", "sp6", "Spin Zone TT Academy", "Hanamkonda", 8, 21, "Eight tournament tables, coach available on request.", J(["Coaching", "AC", "Lockers"])]]);
  ins("INSERT INTO courts VALUES (?,?,?,?,?,1)", [
    ["c1", "f1", "Court 1", "Wooden", 300], ["c2", "f1", "Court 2", "Wooden", 300], ["c3", "f1", "Court 3 (Premium)", "Synthetic mat", 380],
    ["c4", "f2", "Court A", "Wooden", 250], ["c5", "f2", "Court B", "Wooden", 250],
    ["c6", "f3", "Hard Court 1", "Hard", 500], ["c7", "f3", "Hard Court 2", "Hard", 500], ["c8", "f3", "Clay Court", "Clay", 650],
    ["c9", "f4", "Main Ground", "Turf", 1200], ["c10", "f4", "Net Lane 1", "Turf nets", 700],
    ["c11", "f5", "Pitch A", "7-a-side turf", 800], ["c12", "f5", "Pitch B", "7-a-side turf", 800],
    ["c13", "f6", "Full Court", "Wooden", 600], ["c14", "f7", "Table 1", "Tournament", 150], ["c15", "f7", "Table 2", "Tournament", 150]]);
  ins("INSERT INTO equipment VALUES (?,?,?,?,?,1)", [
    ["e1", "f1", "Racket", 60, 12], ["e2", "f1", "Shuttle tube (12)", 180, 20], ["e3", "f2", "Racket", 50, 8],
    ["e4", "f3", "Tennis racket", 120, 6], ["e5", "f3", "Ball can (3)", 150, 15], ["e6", "f4", "Bat", 150, 6], ["e7", "f4", "Leather ball", 250, 5],
    ["e8", "f4", "Pads and gloves set", 200, 8], ["e9", "f5", "Football", 100, 6], ["e10", "f5", "Training bibs (set of 10)", 80, 4],
    ["e11", "f6", "Basketball", 80, 5], ["e12", "f7", "Paddle", 40, 10], ["e13", "f7", "Ball box (6)", 60, 10]]);
  const courts = Object.fromEntries(db.prepare("SELECT * FROM courts").all().map(c => [c.id, c]));
  const mk = (n, user, court, off, start, hrs, status, method, pstatus) => {
    const c = courts[court], cost = c.price * hrs, id = "b" + n, date = iso(addDays(t, off));
    db.prepare("INSERT INTO bookings VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id, "OSBS-" + (2400 + n), user, court, c.facility_id, date, start, hrs, cost, 0, cost,
      status, method, pstatus, method === "cash" ? "" : "TXN" + (700000 + n * 137), Date.now() - n * 3600e3);
    if (status !== "cancelled") for (let h = start; h < start + hrs; h++) db.prepare("INSERT INTO booking_slots VALUES (?,?,?,?)").run(court, date, h, id);
  };
  mk(1, "u1", "c1", 2, 18, 1, "confirmed", "upi", "paid"); mk(2, "u1", "c6", 5, 7, 2, "confirmed", "card", "paid");
  mk(3, "u1", "c4", -6, 19, 1, "completed", "upi", "paid"); mk(4, "u2", "c1", 2, 19, 1, "pending", "cash", "pay-at-venue");
  mk(5, "u2", "c11", 1, 20, 2, "confirmed", "card", "paid");
  db.prepare("INSERT INTO notifications VALUES (?,?,?,?,0)").run("n1", "u1", "Booking OSBS-2401 confirmed for Court 1.", Date.now() - 7200e3);
}

module.exports = { open, tx, uid, hashPassword, checkPassword, iso, addDays };
