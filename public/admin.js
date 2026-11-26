/* ===== Admin console: users (US29), sports/facilities (US30), courts (US31), bookings (US28, US32), equipment (US19), consistency (US35) ===== */
const ADMIN_NAV = [["a-dash", "Dashboard"], ["a-bookings", "Bookings"], ["a-users", "Users"], ["a-catalog", "Sports & facilities"], ["a-courts", "Courts & grounds"], ["a-equip", "Equipment"]];
const fld = (id, label, val = "", type = "text", extra = "") => `<label class="f">${label}<input id="${id}" name="${id.replace(/^m-/, "")}" type="${type}" value="${esc(val)}" ${extra}></label>`;
const modalHead = (t, sub) => `<div><h3>${t}</h3>${sub ? `<p class="muted">${sub}</p>` : ""}</div>`;
const modalFoot = label => `<div class="err" id="m-err" role="alert"></div><div class="row" style="justify-content:flex-end"><button type="button" class="btn alt" data-act="modal-close">Cancel</button><button class="btn" type="submit">${label}</button></div>`;
const tbl = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${head.length}" class="muted">Nothing to show yet.</td></tr>`}</tbody></table></div>`;

/* ---- dashboard + consistency check (US35) ---- */
VIEWS["a-dash"] = () => {
  const s = sessionStats(), t = todayIso();
  const today = DB.bookings.filter(b => b.date === t && b.status !== "cancelled").sort((a, b) => a.start - b.start);
  return `<div class="page-head"><h1>Dashboard</h1><p class="muted">Snapshot of bookings and revenue.</p></div>
  <div class="grid" style="margin-bottom:18px">
    <div class="card stat"><span class="muted">Total bookings</span><b>${s.total}</b></div><div class="card stat"><span class="muted">Upcoming</span><b>${s.upcoming}</b></div>
    <div class="card stat"><span class="muted">Revenue collected</span><b>${inr(s.revenue)}</b></div><div class="card stat"><span class="muted">Registered players</span><b>${s.users}</b></div></div>
  <div class="two"><section class="stack"><h2>Today's schedule</h2>${tbl(["Time", "Ref", "Facility", "Court", "Status"], today.map(b => `<tr><td class="mono">${rangeTxt(b)}</td><td class="mono">${esc(b.ref)}</td><td>${esc(facOf(b.facilityId).name)}</td><td>${esc(courtOf(b.courtId).name)}</td><td>${badge(b.status)}</td></tr>`).join(""))}</section>
  <section class="card stack"><h3>Data consistency</h3><p class="muted">Checks for double bookings, wrong totals, missing courts and negative stock.</p>
    <button class="btn" data-act="run-check">Run check</button><div id="check-out" role="status"></div></section></div>`;
};
acts["run-check"] = async () => {
  const out = document.getElementById("check-out");
  try { const { issues } = await api("GET", "/api/admin/check");
    out.innerHTML = issues.length ? `<ul style="padding-left:18px;margin:0">${issues.map(x => `<li class="err">${esc(x)}</li>`).join("")}</ul>` : `<span class="badge b-ok">All records are consistent</span>`;
  } catch (e) { out.textContent = e.message; }
};

/* ---- bookings: view + manage (US28, US32) ---- */
const AF = { status: "", date: "", q: "" };
function bookingRows() {
  const q = AF.q.trim().toLowerCase();
  const list = DB.bookings.filter(b => {
    const u = by(DB.users, b.userId), f = facOf(b.facilityId);
    if (AF.status && b.status !== AF.status) return false;
    if (AF.date && b.date !== AF.date) return false;
    if (q && ![b.ref, u && u.name, u && u.email, f && f.name].join(" ").toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => startOf(b) - startOf(a));
  return tbl(["Ref", "Player", "Facility / court", "When", "Total", "Payment", "Status", ""], list.map(b => {
    const u = by(DB.users, b.userId);
    return `<tr><td class="mono">${esc(b.ref)}</td><td>${esc(u ? u.name : "Deleted user")}</td><td>${esc(facOf(b.facilityId).name)}<div class="muted">${esc(courtOf(b.courtId).name)}</div></td>
    <td>${fmtDate(b.date)}<div class="muted mono">${rangeTxt(b)}</div></td><td class="price">${inr(b.total)}</td><td>${badge(b.payment.status)}</td>
    <td><select data-change="a-status" data-id="${b.id}" aria-label="Status for ${esc(b.ref)}" style="width:auto">${STATUS_FLOW.map(s => `<option ${b.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
    <td class="actions"><button class="btn alt sm" data-act="a-view-booking" data-id="${b.id}">View</button></td></tr>`;
  }).join(""));
}
VIEWS["a-bookings"] = () => `<div class="page-head"><h1>Bookings</h1><p class="muted">Search every booking, update its status or cancel it. Players are notified of changes.</p></div>
  <div class="filters"><label class="f">Search<input id="ab-q" data-on="ab-q" type="search" placeholder="Ref, player or facility" value="${esc(AF.q)}"></label>
  <label class="f">Status<select id="ab-status" data-change="ab-status"><option value="">All</option>${STATUS_FLOW.map(s => `<option ${AF.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
  <label class="f">Date<input id="ab-date" type="date" data-change="ab-date" value="${AF.date}"></label>
  <div class="f"><span>&nbsp;</span><button class="btn alt" data-act="ab-clear">Clear</button></div></div><div id="ab-table">${bookingRows()}</div>`;
const refreshBookings = () => { const t = document.getElementById("ab-table"); if (t) t.innerHTML = bookingRows(); };
changes["ab-q"] = el => { AF.q = el.value; refreshBookings(); };
changes["ab-status"] = el => { AF.status = el.value; refreshBookings(); };
changes["ab-date"] = el => { AF.date = el.value; refreshBookings(); };
acts["ab-clear"] = () => { Object.assign(AF, { status: "", date: "", q: "" }); render(); };
changes["a-status"] = el => {
  const b = by(DB.bookings, el.dataset.id);
  act(() => api("POST", `/api/admin/bookings/${b.id}/status`, { status: el.value }), `${b.ref} is now ${el.value}.`);
};
acts["a-view-booking"] = el => {
  const b = by(DB.bookings, el.dataset.id), u = by(DB.users, b.userId);
  modal(`${modalHead(esc(b.ref), esc(facOf(b.facilityId).name))}<dl class="kv"><dt>Player</dt><dd>${esc(u ? u.name : "Deleted")}<div class="muted">${esc(u ? u.email : "")}</div></dd><dt>Court</dt><dd>${esc(courtOf(b.courtId).name)}</dd>
    <dt>When</dt><dd>${fmtDate(b.date)}, ${rangeTxt(b)}</dd><dt>Equipment</dt><dd>${b.equipment.length ? b.equipment.map(q => `${esc(q.name)} x ${q.qty}`).join(", ") : "None"}</dd>
    <dt>Total</dt><dd class="price">${inr(b.total)}</dd><dt>Payment</dt><dd>${esc(b.payment.method.toUpperCase())} ${badge(b.payment.status)}</dd><dt>Status</dt><dd>${badge(b.status)}</dd></dl>
    <div class="row" style="justify-content:flex-end">${b.payment.method === "cash" && b.payment.status === "pay-at-venue" && b.status !== "cancelled" ? `<button class="btn alt" data-act="mark-paid" data-id="${b.id}">Mark cash received</button>` : ""}
    <button class="btn alt" data-act="modal-close">Close</button></div>`);
};
acts["mark-paid"] = el => act(() => api("POST", `/api/admin/bookings/${el.dataset.id}/paid`), "Payment recorded.", true);

/* ---- users (US29) ---- */
VIEWS["a-users"] = () => `<div class="page-head row between"><div><h1>Users</h1><p class="muted">Add, edit, block or remove accounts.</p></div><button class="btn" data-act="user-edit" data-id="">Add user</button></div>
  ${tbl(["Name", "Email", "Mobile", "Role", "Status", ""], DB.users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td class="mono">${esc(u.phone)}</td><td>${badge(u.role === "admin" ? "confirmed" : "neutral").replace(/>[^<]*</, `>${u.role}<`)}</td><td>${badge(u.status)}</td>
  <td class="actions"><button class="btn alt sm" data-act="user-edit" data-id="${u.id}">Edit</button> ${u.id !== ST.me.id ? `<button class="btn alt sm" data-act="user-toggle" data-id="${u.id}">${u.status === "active" ? "Block" : "Unblock"}</button> <button class="btn alt sm" data-act="user-del" data-id="${u.id}">Delete</button>` : `<span class="muted">You</span>`}</td></tr>`).join(""))}`;
acts["user-edit"] = el => {
  const u = by(DB.users, el.dataset.id) || { name: "", email: "", phone: "", role: "user" }, isNew = !u.id;
  modal(`<form class="stack" data-form="m-user" novalidate>${modalHead(isNew ? "Add user" : "Edit user")}<input type="hidden" name="id" value="${u.id || ""}">
    ${fld("m-name", "Full name", u.name)}${fld("m-email", "Email", u.email, "email")}${fld("m-phone", "Mobile", u.phone, "text", 'maxlength="10"')}
    <label class="f">Role<select id="m-role" name="role" ${u.id === ST.me.id ? "disabled" : ""}><option value="user" ${u.role === "user" ? "selected" : ""}>Player</option><option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option></select></label>
    ${fld("m-password", isNew ? "Password" : "New password (leave blank to keep)", "", "password", 'autocomplete="new-password"')}${modalFoot("Save user")}</form>`);
};
forms["m-user"] = f => act(() => api("POST", "/api/admin/users", formData(f)), "User saved.", true);
acts["user-toggle"] = el => act(() => api("POST", `/api/admin/users/${el.dataset.id}/toggle`), r => `${r.name} is now ${r.status}.`);
acts["user-del"] = el => {
  const u = by(DB.users, el.dataset.id);
  confirmBox("Delete user?", `${u.name} will be removed. Past bookings are kept for records.`, "Delete", () => act(() => api("DELETE", `/api/admin/users/${u.id}`), "User deleted."), true);
};

/* ---- sports + facilities (US30) ---- */
VIEWS["a-catalog"] = () => `<div class="page-head"><h1>Sports and facilities</h1><p class="muted">What players can browse and book.</p></div>
  <div class="row between" style="margin-bottom:8px"><h2>Sports</h2><button class="btn" data-act="sport-edit" data-id="">Add sport</button></div>
  ${tbl(["Sport", "Description", "Facilities", ""], DB.sports.map(s => `<tr><td><b>${esc(s.name)}</b></td><td class="muted">${esc(s.blurb)}</td><td>${DB.facilities.filter(f => f.sportId === s.id).length}</td><td class="actions"><button class="btn alt sm" data-act="sport-edit" data-id="${s.id}">Edit</button> <button class="btn alt sm" data-act="sport-del" data-id="${s.id}">Delete</button></td></tr>`).join(""))}
  <div class="row between" style="margin:26px 0 8px"><h2>Facilities</h2><button class="btn" data-act="fac-edit" data-id="">Add facility</button></div>
  ${tbl(["Facility", "Sport", "Location", "Hours", "Status", ""], DB.facilities.map(f => `<tr><td><b>${esc(f.name)}</b></td><td>${esc(sportOf(f) ? sportOf(f).name : "-")}</td><td>${esc(f.location)}</td><td class="mono">${hh(f.open)}-${hh(f.close)}</td><td>${badge(f.active ? "active" : "blocked").replace(">blocked<", ">hidden<")}</td>
  <td class="actions"><button class="btn alt sm" data-act="fac-edit" data-id="${f.id}">Edit</button> <button class="btn alt sm" data-act="fac-toggle" data-id="${f.id}">${f.active ? "Hide" : "Show"}</button> <button class="btn alt sm" data-act="fac-del" data-id="${f.id}">Delete</button></td></tr>`).join(""))}`;
acts["sport-edit"] = el => {
  const s = by(DB.sports, el.dataset.id) || { name: "", blurb: "" };
  modal(`<form class="stack" data-form="m-sport" novalidate>${modalHead(s.id ? "Edit sport" : "Add sport")}<input type="hidden" name="id" value="${s.id || ""}">${fld("m-name", "Sport name", s.name)}${fld("m-blurb", "Short description", s.blurb)}${modalFoot("Save sport")}</form>`);
};
forms["m-sport"] = f => act(() => api("POST", "/api/admin/sports", formData(f)), "Sport saved.", true);
acts["sport-del"] = el => {
  const s = by(DB.sports, el.dataset.id);
  confirmBox("Delete sport?", `${s.name} will be removed.`, "Delete", () => act(() => api("DELETE", `/api/admin/sports/${s.id}`), "Sport deleted."), true);
};
acts["fac-edit"] = el => {
  const f = by(DB.facilities, el.dataset.id) || { name: "", sportId: DB.sports[0] && DB.sports[0].id, location: "", open: 6, close: 22, about: "", amenities: [] };
  modal(`<form class="stack" data-form="m-fac" novalidate>${modalHead(f.id ? "Edit facility" : "Add facility")}<input type="hidden" name="id" value="${f.id || ""}">
    ${fld("m-name", "Facility name", f.name)}<div class="form-grid"><label class="f">Sport<select id="m-sportId" name="sportId">${DB.sports.map(s => `<option value="${s.id}" ${f.sportId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>${fld("m-location", "Location", f.location)}</div>
    <div class="form-grid">${fld("m-open", "Opens (hour, 0-23)", f.open, "number", 'min="0" max="23"')}${fld("m-close", "Closes (hour, 1-24)", f.close, "number", 'min="1" max="24"')}</div>
    ${fld("m-about", "About", f.about)}${fld("m-amenities", "Amenities (comma separated)", f.amenities.join(", "))}${modalFoot("Save facility")}</form>`);
};
forms["m-fac"] = f => act(() => api("POST", "/api/admin/facilities", formData(f)), "Facility saved.", true);
acts["fac-toggle"] = el => act(() => api("POST", `/api/admin/facilities/${el.dataset.id}/toggle`), r => `${r.name} is now ${r.active ? "visible" : "hidden"} to players.`);
acts["fac-del"] = el => {
  const f = by(DB.facilities, el.dataset.id);
  confirmBox("Delete facility?", `${f.name}, its courts and equipment will be removed.`, "Delete", () => act(() => api("DELETE", `/api/admin/facilities/${f.id}`), "Facility deleted."), true);
};

/* ---- courts and grounds (US31) ---- */
let CF = "";
VIEWS["a-courts"] = () => {
  const list = DB.courts.filter(c => !CF || c.facilityId === CF);
  return `<div class="page-head row between"><div><h1>Courts and grounds</h1><p class="muted">Set prices and switch courts on or off.</p></div><button class="btn" data-act="court-edit" data-id="">Add court</button></div>
  <div class="filters"><label class="f">Facility<select id="cf" data-change="cf"><option value="">All facilities</option>${DB.facilities.map(f => `<option value="${f.id}" ${CF === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label></div>
  ${tbl(["Court", "Facility", "Surface", "Price / hr", "Status", ""], list.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(facOf(c.facilityId) ? facOf(c.facilityId).name : "-")}</td><td>${esc(c.type)}</td><td class="price">${inr(c.price)}</td><td>${badge(c.active ? "available" : "unavailable")}</td>
  <td class="actions"><button class="btn alt sm" data-act="court-edit" data-id="${c.id}">Edit</button> <button class="btn alt sm" data-act="court-toggle" data-id="${c.id}">${c.active ? "Disable" : "Enable"}</button> <button class="btn alt sm" data-act="court-del" data-id="${c.id}">Delete</button></td></tr>`).join(""))}`;
};
changes.cf = el => { CF = el.value; render(); };
acts["court-edit"] = el => {
  const c = by(DB.courts, el.dataset.id) || { name: "", type: "", price: "", facilityId: CF || (DB.facilities[0] && DB.facilities[0].id) };
  modal(`<form class="stack" data-form="m-court" novalidate>${modalHead(c.id ? "Edit court" : "Add court")}<input type="hidden" name="id" value="${c.id || ""}">
    <label class="f">Facility<select id="m-facilityId" name="facilityId">${DB.facilities.map(f => `<option value="${f.id}" ${c.facilityId === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label>
    ${fld("m-name", "Court or ground name", c.name)}<div class="form-grid">${fld("m-type", "Surface or type", c.type)}${fld("m-price", "Price per hour (INR)", c.price, "number", 'min="1"')}</div>${modalFoot("Save court")}</form>`);
};
forms["m-court"] = f => act(() => api("POST", "/api/admin/courts", formData(f)), "Court saved. New price applies to future bookings.", true);
acts["court-toggle"] = el => act(() => api("POST", `/api/admin/courts/${el.dataset.id}/toggle`), "Court updated. Existing bookings stay valid.");
acts["court-del"] = el => {
  const c = by(DB.courts, el.dataset.id);
  confirmBox("Delete court?", `${c.name} will be removed.`, "Delete", () => act(() => api("DELETE", `/api/admin/courts/${c.id}`), "Court deleted."), true);
};

/* ---- equipment availability (US19) ---- */
VIEWS["a-equip"] = () => `<div class="page-head row between"><div><h1>Equipment</h1><p class="muted">Control what players can rent and how many are in stock.</p></div><button class="btn" data-act="eq-edit" data-id="">Add equipment</button></div>
  ${tbl(["Item", "Facility", "Price", "In stock", "Availability", ""], DB.equipment.map(e => `<tr><td><b>${esc(e.name)}</b></td><td>${esc(facOf(e.facilityId) ? facOf(e.facilityId).name : "-")}</td><td class="price">${inr(e.price)}</td><td class="mono">${e.stock}</td><td>${badge(equipFree(e) ? "available" : "unavailable")}</td>
  <td class="actions"><button class="btn alt sm" data-act="eq-edit" data-id="${e.id}">Edit</button> <button class="btn alt sm" data-act="eq-toggle" data-id="${e.id}">${e.available ? "Make unavailable" : "Make available"}</button> <button class="btn alt sm" data-act="eq-del" data-id="${e.id}">Delete</button></td></tr>`).join(""))}`;
acts["eq-edit"] = el => {
  const e = by(DB.equipment, el.dataset.id) || { name: "", price: "", stock: "", facilityId: DB.facilities[0] && DB.facilities[0].id };
  modal(`<form class="stack" data-form="m-eq" novalidate>${modalHead(e.id ? "Edit equipment" : "Add equipment")}<input type="hidden" name="id" value="${e.id || ""}">
    <label class="f">Facility<select id="m-facilityId" name="facilityId">${DB.facilities.map(f => `<option value="${f.id}" ${e.facilityId === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select></label>
    ${fld("m-name", "Item name", e.name)}<div class="form-grid">${fld("m-price", "Rental price (INR)", e.price, "number", 'min="0"')}${fld("m-stock", "Units in stock", e.stock, "number", 'min="0"')}</div>${modalFoot("Save equipment")}</form>`);
};
forms["m-eq"] = f => act(() => api("POST", "/api/admin/equipment", formData(f)), "Equipment saved.", true);
acts["eq-toggle"] = el => act(() => api("POST", `/api/admin/equipment/${el.dataset.id}/toggle`), r => `${r.name} is now ${r.available ? "available" : "unavailable"}.`);
acts["eq-del"] = el => {
  const e = by(DB.equipment, el.dataset.id);
  confirmBox("Delete equipment?", `${e.name} will be removed from the rental list.`, "Delete", () => act(() => api("DELETE", `/api/admin/equipment/${e.id}`), "Equipment deleted."), true);
};

/* ---- boot ---- */
boot();
