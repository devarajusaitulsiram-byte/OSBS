/* ===== User portal: explore (US05-US08), booking flow (US09-US24), my bookings (US25-US27) ===== */
const USER_NAV = [["home", "Explore"], ["mybookings", "My bookings"]];
const todayIso = () => iso(new Date());
const EX = { sport: "", text: "", loc: "", max: "" };
let BK = null;

const minPrice = f => Math.min(...DB.courts.filter(c => c.facilityId === f.id && c.active).map(c => c.price), Infinity);
const rangeTxt = b => `${hh(b.start)} - ${hh(b.start + b.hours)}`;

/* US05 sports, US06 search, US08 filter */
VIEWS.home = () => {
  const locs = [...new Set(DB.facilities.filter(f => f.active).map(f => f.location))].sort();
  return `<div class="page-head"><h1>Find a place to play</h1><p class="muted">Hi ${esc(ST.me.name.split(" ")[0])}, choose a sport, then pick a facility.</p></div>
  <div class="chips" style="margin-bottom:16px" role="group" aria-label="Sports">
    <button class="chip" data-act="sport" data-id="" aria-pressed="${EX.sport === ""}">All sports</button>
    ${DB.sports.map(s => `<button class="chip" data-act="sport" data-id="${s.id}" aria-pressed="${EX.sport === s.id}">${esc(s.name)}</button>`).join("")}
  </div>
  <div class="filters">
    <label class="f">Search<input id="ex-text" data-on="ex-text" type="search" placeholder="Facility, area or amenity" value="${esc(EX.text)}"></label>
    <label class="f">Location<select id="ex-loc" data-change="ex-loc"><option value="">Any location</option>${locs.map(l => `<option ${EX.loc === l ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
    <label class="f">Max price per hour<select id="ex-max" data-change="ex-max"><option value="">Any price</option>${[300, 500, 800, 1200].map(p => `<option value="${p}" ${EX.max == p ? "selected" : ""}>Up to ${inr(p)}</option>`).join("")}</select></label>
    <div class="f"><span>&nbsp;</span><button class="btn alt" data-act="ex-clear">Clear filters</button></div>
  </div>
  <div id="results">${facilityResults()}</div>`;
};
VIEWS.home.nav = "home";
function facilityResults() {
  const q = EX.text.trim().toLowerCase();
  const list = DB.facilities.filter(f => f.active && minPrice(f) < Infinity).filter(f => {
    const sp = sportOf(f);
    if (EX.sport && f.sportId !== EX.sport) return false;
    if (EX.loc && f.location !== EX.loc) return false;
    if (EX.max && minPrice(f) > Number(EX.max)) return false;
    if (q && ![f.name, f.location, sp.name, ...f.amenities].join(" ").toLowerCase().includes(q)) return false;
    return true;
  });
  if (!list.length) return `<div class="empty">No facilities match these filters. Try clearing a filter.</div>`;
  return `<p class="muted" style="margin-bottom:10px">${list.length} facilit${list.length > 1 ? "ies" : "y"}</p><div class="grid">${list.map(f => `
    <article class="card click stack" data-act="open-fac" data-id="${f.id}" tabindex="0" role="button" aria-label="${esc(f.name)}">
      <div class="row between"><span class="tag">${esc(sportOf(f).name)}</span><span class="muted">${esc(f.location)}</span></div>
      <h3>${esc(f.name)}</h3>
      <div class="chips">${f.amenities.slice(0, 3).map(a => `<span class="tag">${esc(a)}</span>`).join("")}</div>
      <div class="row between"><span class="muted">${DB.courts.filter(c => c.facilityId === f.id && c.active).length} courts</span><span>from <span class="price">${inr(minPrice(f))}</span>/hr</span></div>
    </article>`).join("")}</div>`;
}
const refreshResults = () => { const r = document.getElementById("results"); if (r) r.innerHTML = facilityResults(); };
acts.sport = el => { EX.sport = el.dataset.id; render(); };
acts["ex-clear"] = () => { Object.assign(EX, { sport: "", text: "", loc: "", max: "" }); render(); };
changes["ex-text"] = el => { EX.text = el.value; refreshResults(); };
changes["ex-loc"] = el => { EX.loc = el.value; refreshResults(); };
changes["ex-max"] = el => { EX.max = el.value; refreshResults(); };
acts["open-fac"] = el => go("facility", { id: el.dataset.id });
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-act='open-fac']")) e.target.click(); });

/* US07 details, US09 courts, US17 equipment */
VIEWS.facility = ({ id }) => {
  const f = facOf(id); if (!f) return VIEWS.notfound();
  const courts = DB.courts.filter(c => c.facilityId === id && c.active);
  const eq = DB.equipment.filter(e => e.facilityId === id);
  const t = todayIso();
  return `<button class="btn alt sm" data-act="nav" data-v="home">&larr; All facilities</button>
  <div class="page-head" style="margin-top:14px"><div class="row"><span class="tag">${esc(sportOf(f).name)}</span><span class="muted">${esc(f.location)}</span></div><h1>${esc(f.name)}</h1><p class="muted" style="max-width:60ch">${esc(f.about)}</p></div>
  <div class="two"><div class="stack">
    <section><h2 style="margin-bottom:10px">Courts and grounds</h2>
    <div class="grid">${courts.map(c => { const free = Array.from({ length: f.close - f.open }, (_, i) => f.open + i).filter(h => slotState(c, t, h) === "free").length;
      return `<div class="card stack"><div class="row between"><h3>${esc(c.name)}</h3><span class="price">${inr(c.price)}/hr</span></div><span class="muted">${esc(c.type)}</span>
      <div>${free ? `<span class="badge b-ok">${free} free slots today</span>` : `<span class="badge b-bad">Full today</span>`}</div></div>`; }).join("")}</div></section>
    <section><h2 style="margin-bottom:10px">Equipment you can add</h2>
    ${eq.length ? `<div class="table-wrap"><table><thead><tr><th>Item</th><th>Price</th><th>Status</th></tr></thead><tbody>${eq.map(e => `<tr><td>${esc(e.name)}</td><td class="price">${inr(e.price)}</td><td>${equipFree(e) ? `<span class="badge b-ok">${e.stock} available</span>` : `<span class="badge b-bad">unavailable</span>`}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No rental equipment at this facility.</div>`}</section>
  </div>
  <aside class="card stack"><h3>Plan your game</h3>
    <dl class="kv"><dt>Open</dt><dd>${hh(f.open)} - ${hh(f.close)}</dd><dt>Courts</dt><dd>${courts.length}</dd><dt>From</dt><dd class="price">${inr(minPrice(f))}/hr</dd></dl>
    <div class="chips">${f.amenities.map(a => `<span class="tag">${esc(a)}</span>`).join("")}</div>
    <button class="btn" data-act="book-start" data-id="${f.id}" ${courts.length ? "" : "disabled"}>Book a slot</button></aside></div>`;
};
VIEWS.facility.nav = "home";

/* booking flow: US10 date, US11 slots, US12 no double booking, US13 court, US14 create */
acts["book-start"] = el => {
  const f = facOf(el.dataset.id), c = DB.courts.find(x => x.facilityId === f.id && x.active);
  BK = { fid: f.id, date: todayIso(), cid: c.id, start: null, hours: 1, equip: {}, method: "upi" };
  go("book");
};
const bkCourt = () => courtOf(BK.cid);
VIEWS.book = () => {
  if (!BK) return VIEWS.notfound();
  const f = facOf(BK.fid), courts = DB.courts.filter(c => c.facilityId === f.id && c.active), court = bkCourt();
  const hours = Array.from({ length: f.close - f.open }, (_, i) => f.open + i);
  const eq = DB.equipment.filter(e => e.facilityId === f.id);
  const sel = equipSel(), p = price(court, BK.hours, sel);
  const ok = BK.start !== null && rangeFree(court, BK.date, BK.start, BK.hours);
  const maxDate = iso(addDays(new Date(), 30));
  return `<button class="btn alt sm" data-act="open-fac" data-id="${f.id}">&larr; ${esc(f.name)}</button>
  <div class="page-head" style="margin-top:14px"><h1>Choose your slot</h1><div class="steps"><span class="on">1 Slot</span><span>2 Payment</span><span>3 Confirmation</span></div></div>
  <div class="two"><div class="stack">
    <section class="card stack"><h3>Date</h3><div class="row">
      <input id="bk-date" type="date" data-change="bk-date" min="${todayIso()}" max="${maxDate}" value="${BK.date}" style="width:auto">
      <button class="chip" data-act="bk-day" data-n="0" aria-pressed="${BK.date === todayIso()}">Today</button>
      <button class="chip" data-act="bk-day" data-n="1" aria-pressed="${BK.date === iso(addDays(new Date(), 1))}">Tomorrow</button></div>
      <span class="muted">${fmtDate(BK.date)}. Bookings open 30 days ahead.</span></section>
    <section class="card stack"><h3>Court or ground</h3><div class="chips">${courts.map(c => `<button class="chip" data-act="bk-court" data-id="${c.id}" aria-pressed="${c.id === BK.cid}">${esc(c.name)} &middot; ${inr(c.price)}/hr</button>`).join("")}</div></section>
    <section class="card stack"><div class="row between"><h3>Start time</h3>
      <label class="row" style="gap:8px">Duration <select id="bk-hours" data-change="bk-hours" style="width:auto">${[1, 2, 3].map(n => `<option value="${n}" ${BK.hours === n ? "selected" : ""}>${n} hour${n > 1 ? "s" : ""}</option>`).join("")}</select></label></div>
      <div class="slots">${hours.map(h => { const st = slotState(court, BK.date, h); const inSel = BK.start !== null && h >= BK.start && h < BK.start + BK.hours;
        return `<button class="slot" data-act="bk-slot" data-h="${h}" aria-pressed="${inSel}" ${st !== "free" ? "disabled" : ""} title="${st}">${hh(h)}</button>`; }).join("")}</div>
      <span class="muted">Struck-through slots are booked, past or outside opening hours.</span>
      ${BK.start !== null && !ok ? `<div class="err">That duration overlaps a booked slot. Choose a shorter duration or another start time.</div>` : ""}</section>
    <section class="card stack"><h3>Equipment (optional)</h3>
      ${eq.length ? eq.map(e => { const q = BK.equip[e.id] || 0; return `<div class="row between" style="padding:6px 0;border-bottom:1px dashed var(--line)">
        <div><b>${esc(e.name)}</b><div class="muted">${inr(e.price)} each &middot; ${equipFree(e) ? e.stock + " in stock" : "unavailable"}</div></div>
        <div class="row" style="gap:6px"><button class="btn alt sm" data-act="bk-eq" data-id="${e.id}" data-d="-1" ${q ? "" : "disabled"} aria-label="Remove one ${esc(e.name)}">-</button><b class="mono" style="min-width:1.5ch;text-align:center">${q}</b>
        <button class="btn alt sm" data-act="bk-eq" data-id="${e.id}" data-d="1" ${equipFree(e) && q < e.stock ? "" : "disabled"} aria-label="Add one ${esc(e.name)}">+</button></div></div>`; }).join("") : `<span class="muted">No rental equipment here.</span>`}</section>
  </div>
  <aside class="card stack" style="position:sticky;top:76px"><h3>Booking summary</h3>${summaryHtml(f, court, sel, p)}
    <button class="btn" data-act="bk-next" ${ok ? "" : "disabled"}>Continue to payment</button>
    ${ok ? "" : `<span class="muted">Select a start time to continue.</span>`}</aside></div>`;
};
VIEWS.book.nav = "home";
function equipSel() {
  return Object.entries(BK.equip).filter(([, q]) => q > 0).map(([id, qty]) => { const e = by(DB.equipment, id); return { id, name: e.name, price: e.price, qty }; });
}
function summaryHtml(f, court, sel, p) {
  return `<dl class="kv"><dt>Facility</dt><dd>${esc(f.name)}</dd><dt>Court</dt><dd>${esc(court.name)}</dd><dt>Date</dt><dd>${fmtDate(BK.date)}</dd>
    <dt>Time</dt><dd>${BK.start !== null ? `${hh(BK.start)} - ${hh(BK.start + BK.hours)}` : "Not selected"}</dd></dl>
    <div><div class="sum-line"><span>Court (${inr(court.price)} x ${BK.hours}h)</span><span class="price">${inr(p.courtCost)}</span></div>
    ${p.lines.map(l => `<div class="sum-line"><span>${esc(l.name)} x ${l.qty}</span><span class="price">${inr(l.line)}</span></div>`).join("")}
    <div class="sum-line"><span>Equipment charges</span><span class="price">${inr(p.equipCost)}</span></div>
    <div class="sum-line total"><span>Total</span><span class="price">${inr(p.total)}</span></div></div>`;
}
changes["bk-date"] = el => { if (el.value && el.value >= todayIso()) { BK.date = el.value; BK.start = null; } render(); };
acts["bk-day"] = el => { BK.date = iso(addDays(new Date(), +el.dataset.n)); BK.start = null; render(); };
acts["bk-court"] = el => { BK.cid = el.dataset.id; BK.start = null; render(); };
acts["bk-slot"] = el => { BK.start = +el.dataset.h; render(); };
changes["bk-hours"] = el => { BK.hours = +el.value; render(); };
acts["bk-eq"] = el => { const id = el.dataset.id, e = by(DB.equipment, id); const q = Math.max(0, Math.min(e.stock, (BK.equip[id] || 0) + +el.dataset.d)); BK.equip[id] = q; render(); };
acts["bk-next"] = () => {
  if (BK.start === null || !rangeFree(bkCourt(), BK.date, BK.start, BK.hours)) { toast("Pick a free start time first.", true); return; }
  go("pay");
};

/* US21 payment method, US22 process payment */
VIEWS.pay = () => {
  if (!BK || BK.start === null) return VIEWS.notfound();
  const f = facOf(BK.fid), court = bkCourt(), sel = equipSel(), p = price(court, BK.hours, sel), m = BK.method;
  const opt = (v, t, d) => `<label class="pay-opt"><input type="radio" name="method" value="${v}" data-change="pay-method" ${m === v ? "checked" : ""}><span><b>${t}</b><br><span class="muted">${d}</span></span></label>`;
  return `<button class="btn alt sm" data-act="nav" data-v="book">&larr; Change slot</button>
  <div class="page-head" style="margin-top:14px"><h1>Payment</h1><div class="steps"><span class="done">1 Slot</span><span class="on">2 Payment</span><span>3 Confirmation</span></div></div>
  <div class="two"><form class="card stack" data-form="pay" novalidate><h3>Select payment method</h3>
    ${opt("upi", "UPI", "Pay with any UPI app")}${opt("card", "Debit or credit card", "Visa, Mastercard, RuPay")}${opt("cash", "Pay at venue", "Booking stays pending until you pay at the counter")}
    ${m === "upi" ? `<label class="f">UPI ID<input id="pay-upi" name="upi" placeholder="name@bank" autocomplete="off"></label>` : ""}
    ${m === "card" ? `<label class="f">Card number<input id="pay-card" name="card" inputmode="numeric" placeholder="16 digits" maxlength="19" autocomplete="cc-number"></label>
      <div class="form-grid"><label class="f">Expiry (MM/YY)<input id="pay-exp" name="exp" placeholder="08/29" maxlength="5"></label><label class="f">CVV<input id="pay-cvv" name="cvv" type="password" inputmode="numeric" maxlength="3"></label></div>` : ""}
    <div class="err" id="pay-err" role="alert"></div>
    <button class="btn" type="submit" id="pay-btn">${m === "cash" ? "Confirm booking" : `Pay ${inr(p.total)}`}</button>
    <span class="muted" style="font-size:.8rem">Demo only: no real charge is made. A card ending 0000 or a UPI ID starting "fail" simulates a failed payment.</span></form>
  <aside class="card stack"><h3>Booking summary</h3>${summaryHtml(f, court, sel, p)}</aside></div>`;
};
VIEWS.pay.nav = "home";
changes["pay-method"] = el => { BK.method = el.value; render(); };
forms.pay = async f => {
  const d = formData(f), e = document.getElementById("pay-err"), m = BK.method;
  if (m === "upi" && !V.upi(d.upi)) return e.textContent = "Enter a valid UPI ID like name@bank.";
  if (m === "card") {
    if (!V.card(d.card)) return e.textContent = "Card number must be 16 digits.";
    if (!V.expiry(d.exp)) return e.textContent = "Enter expiry as MM/YY.";
    if (!V.cvv(d.cvv)) return e.textContent = "CVV must be 3 digits.";
  }
  e.textContent = ""; const btn = document.getElementById("pay-btn"); btn.disabled = true; btn.textContent = "Processing...";
  try {
    const r = await api("POST", "/api/bookings", {
      courtId: BK.cid, date: BK.date, start: BK.start, hours: BK.hours,
      equipment: equipSel().map(x => ({ id: x.id, qty: x.qty })),
      payment: { method: m, upi: d.upi, card: d.card, exp: d.exp, cvv: d.cvv }
    });
    BK = null; await sync(); go("confirm", { id: r.id });
  } catch (x) {
    if (x.status === 409 || x.status === 400) { await sync().catch(() => { }); toast(x.message, true); if (x.status === 409) { BK.start = null; return go("book"); } }
    btn.disabled = false; btn.textContent = m === "cash" ? "Confirm booking" : "Try again"; e.textContent = x.message;
  }
};

/* US24 confirmation */
VIEWS.confirm = ({ id }) => {
  const b = by(DB.bookings, id); if (!b) return VIEWS.notfound();
  const f = facOf(b.facilityId), c = courtOf(b.courtId), v = verifyPayment(b);
  return `<div class="page-head"><h1>${b.status === "confirmed" ? "You're booked" : "Booking received"}</h1><div class="steps"><span class="done">1 Slot</span><span class="done">2 Payment</span><span class="on">3 Confirmation</span></div></div>
  <div class="ticket stack" style="max-width:560px"><div class="muted">Booking reference</div><div class="ref">${esc(b.ref)}</div>
    <dl class="kv"><dt>Facility</dt><dd>${esc(f.name)}, ${esc(f.location)}</dd><dt>Court</dt><dd>${esc(c.name)}</dd><dt>Date</dt><dd>${fmtDate(b.date)}</dd><dt>Time</dt><dd>${rangeTxt(b)}</dd>
    <dt>Equipment</dt><dd>${b.equipment.length ? b.equipment.map(q => `${esc(q.name)} x ${q.qty}`).join(", ") : "None"}</dd><dt>Total</dt><dd class="price">${inr(b.total)}</dd>
    <dt>Status</dt><dd>${badge(b.status)}</dd><dt>Payment</dt><dd>${badge(b.payment.status)}</dd></dl>
    <p class="muted">${esc(v.msg)} Show this reference at the venue.</p></div>
  <div class="row" style="margin-top:16px"><button class="btn" data-act="open-booking" data-id="${b.id}">View details</button><button class="btn alt" data-act="nav" data-v="mybookings">My bookings</button><button class="btn alt" data-act="nav" data-v="home">Book another</button></div>`;
};
VIEWS.confirm.nav = "mybookings";

/* US25 my bookings, US26 details, US27 cancel */
let MB = "upcoming";
VIEWS.mybookings = () => {
  const mine = DB.bookings.filter(b => b.userId === ST.me.id);
  const up = b => ["pending", "confirmed"].includes(b.status) && startOf(b).getTime() + b.hours * 3600e3 > Date.now();
  const groups = { upcoming: mine.filter(up), past: mine.filter(b => !up(b) && b.status !== "cancelled"), cancelled: mine.filter(b => b.status === "cancelled") };
  const list = groups[MB].sort((a, b) => MB === "upcoming" ? startOf(a) - startOf(b) : startOf(b) - startOf(a));
  return `<div class="page-head"><h1>My bookings</h1><p class="muted">Open a booking to see details, check payment or cancel.</p></div>
  <div class="chips" style="margin-bottom:14px">${Object.keys(groups).map(k => `<button class="chip" data-act="mb-tab" data-k="${k}" aria-pressed="${MB === k}">${k[0].toUpperCase() + k.slice(1)} (${groups[k].length})</button>`).join("")}</div>
  ${list.length ? `<div class="grid">${list.map(b => { const f = facOf(b.facilityId); return `<article class="card click stack" data-act="open-booking" data-id="${b.id}" tabindex="0" role="button">
    <div class="row between"><span class="mono">${esc(b.ref)}</span>${badge(b.status)}</div><h3>${esc(f.name)}</h3>
    <span class="muted">${esc(courtOf(b.courtId).name)} &middot; ${fmtDate(b.date)} &middot; ${rangeTxt(b)}</span><span class="price">${inr(b.total)}</span></article>`; }).join("")}</div>`
    : `<div class="empty">No ${MB} bookings. <button class="btn sm" style="margin-left:8px" data-act="nav" data-v="home">Find a court</button></div>`}`;
};
acts["mb-tab"] = el => { MB = el.dataset.k; render(); };
acts["open-booking"] = el => go("booking", { id: el.dataset.id });
VIEWS.booking = ({ id }) => {
  const b = by(DB.bookings, id); if (!b || b.userId !== ST.me.id) return VIEWS.notfound();
  const f = facOf(b.facilityId), c = courtOf(b.courtId), cc = canCancel(b);
  return `<button class="btn alt sm" data-act="nav" data-v="mybookings">&larr; My bookings</button>
  <div class="page-head" style="margin-top:14px"><div class="row"><span class="mono">${esc(b.ref)}</span>${badge(b.status)}</div><h1>${esc(f.name)}</h1></div>
  <div class="two"><section class="card stack"><h3>Booking details</h3>
    <dl class="kv"><dt>Sport</dt><dd>${esc(sportOf(f).name)}</dd><dt>Location</dt><dd>${esc(f.location)}</dd><dt>Court</dt><dd>${esc(c.name)} (${esc(c.type)})</dd><dt>Date</dt><dd>${fmtDate(b.date)}</dd><dt>Time</dt><dd>${rangeTxt(b)} (${b.hours}h)</dd>
    <dt>Booked on</dt><dd>${new Date(b.createdAt).toLocaleString("en-IN")}</dd></dl>
    <h3>Cost</h3><div><div class="sum-line"><span>Court</span><span class="price">${inr(b.courtCost)}</span></div>
    ${b.equipment.map(q => `<div class="sum-line"><span>${esc(q.name)} x ${q.qty}</span><span class="price">${inr(q.price * q.qty)}</span></div>`).join("")}
    <div class="sum-line total"><span>Total</span><span class="price">${inr(b.total)}</span></div></div></section>
  <aside class="card stack"><h3>Payment</h3><dl class="kv"><dt>Method</dt><dd>${esc(b.payment.method.toUpperCase())}</dd><dt>Status</dt><dd>${badge(b.payment.status)}</dd>${b.payment.txn ? `<dt>Transaction</dt><dd class="mono">${esc(b.payment.txn)}</dd>` : ""}</dl>
    <button class="btn alt" data-act="verify-pay" data-id="${b.id}">Check payment status</button><div id="verify-out" class="muted" role="status"></div>
    <hr style="border:0;border-top:1px solid var(--line);width:100%"><h3>Cancellation</h3>
    <p class="muted">${cc.ok ? "Free cancellation until 2 hours before the start. Paid bookings are refunded." : esc(cc.why)}</p>
    <button class="btn danger" data-act="cancel-booking" data-id="${b.id}" ${cc.ok ? "" : "disabled"}>Cancel booking</button></aside></div>`;
};
VIEWS.booking.nav = "mybookings";
acts["verify-pay"] = el => { const b = by(DB.bookings, el.dataset.id), v = verifyPayment(b); document.getElementById("verify-out").textContent = `${v.status.replace(/-/g, " ")}: ${v.msg}`; };
acts["cancel-booking"] = el => {
  const b = by(DB.bookings, el.dataset.id);
  confirmBox("Cancel this booking?", `${b.ref} on ${fmtDate(b.date)} at ${hh(b.start)} will be released.${b.payment.status === "paid" ? " Your payment will be refunded." : ""}`, "Cancel booking", () => {
    act(() => api("POST", `/api/bookings/${b.id}/cancel`), "Booking cancelled.");
  }, true);
};
