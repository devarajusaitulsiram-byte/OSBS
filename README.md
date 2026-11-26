# OSBS: Online Sports Booking System

Full-stack build of user stories US01 to US35: a player portal, a separate admin console, a REST API and a SQLite database.
No packages to install. It needs Node.js 22.13 or newer.

## Run

    npm start
    # open http://localhost:3000

The database file `osbs.db` is created and seeded on first start. Delete it to reset the demo data.

| Portal | Login tab | Email | Password |
|---|---|---|---|
| Player | User login | user@osbs.in | User@123 |
| Admin | Admin login | admin@osbs.in | Admin@123 |

Change these before any real use. Players can also register themselves.

## Test

    npm test      # API tests (login, roles, booking, double-booking, cancel, admin CRUD, delete guards)

## Layout

    server/db.js       schema, constraints, seed data
    server/server.js   REST API, sessions, validation, business rules
    public/            browser app (index.html, app.css, store.js, main.js, user.js, admin.js)
    test/api.test.js

## How the stories map

- US01-04 register, login, logout, profile: `/api/register`, `/api/login`, `/api/logout`, `/api/profile`, `/api/password`. Passwords are hashed with scrypt; sessions use an HttpOnly cookie.
- US05-09 sports, search, facility details, filters, courts: served by `/api/state`, filtered in the browser.
- US10-12 date, time slots, no double booking: `booking_slots` has a primary key of (court, date, hour), so the database itself rejects an overlapping booking even if two people click at once.
- US13-16 court choice, create booking, summary, cost: `POST /api/bookings`. The server recalculates every price.
- US17-20 equipment list, selection, availability, charges: stock is reduced on booking and restored on cancellation.
- US21-24 payment method, processing, status, confirmation: simulated gateway. Card numbers are validated and never stored. A card ending 0000 or a UPI ID starting "fail" simulates a decline.
- US25-27 my bookings, details, cancel: cancelling is allowed until 2 hours before the start; paid bookings are refunded.
- US28, US32 admin booking status and management: `/api/admin/bookings/...`
- US29-31 admin users, sports and facilities, courts: `/api/admin/...`, with guards against deleting anything that has bookings.
- US33 validation: checked in the browser and again on the server.
- US34 notifications: written on booking, cancellation, payment and status changes.
- US35 data consistency: foreign keys, CHECK constraints, transactions, and `GET /api/admin/check`.

## Notes for production

- Payments are simulated. Plug in a real gateway in the `POST /api/bookings` handler.
- Serve behind HTTPS and add `Secure` to the session cookie in `startSession`.
- Times use the venue time zone (default Asia/Kolkata). Set `TZ` to change it.
- Optional env vars: `PORT`, `OSBS_DB` (database path), `TZ`.
