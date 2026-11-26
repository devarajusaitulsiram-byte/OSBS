/* ===== Core: router, auth (US01-US04), notifications (US34), shared UI ===== */
const app = document.getElementById("app");
const overlay = document.getElementById("overlay");
const toasts = document.getElementById("toasts");
const ST = { me: null, view: "", p: {}, authRole: "user", authMode: "login" };
const VIEWS = {}, acts = {}, forms = {}, changes = {};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const badge = s => {
  const cls = { confirmed: "ok", completed: "neutral", paid: "ok", pending: "warn", "pay-at-venue": "warn", cancelled: "bad", failed: "bad", refunded: "neutral", "no-show": "bad", active: "ok", blocked: "bad", available: "ok", unavailable: "bad" }[s] || "neutral";
  return `<span class="badge b-${cls}">${esc(s.replace(/-/g, " "))}</span>`;
};

function toast(msg, bad) {
  const t = document.createElement("div");
  t.className = "toast" + (bad ? " bad" : ""); t.textContent = msg; t.setAttribute("role", "status");
  while (toasts.children.length >= 3) toasts.firstChild.remove();
  toasts.appendChild(t); setTimeout(() => t.remove(), 3600);
}
function modal(html) {
  overlay.innerHTML = `<div class="modal-bg" data-act="modal-bg"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = overlay.querySelector("input,select,textarea,button.btn"); if (f) f.focus();
}
function closeModal() { overlay.innerHTML = ""; }
let confirmCb = null;
function confirmBox(title, text, yesLabel, cb, danger) {
  confirmCb = cb;
  modal(`<h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>
    <div class="row" style="justify-content:flex-end"><button class="btn alt" data-act="modal-close">Keep it</button>
    <button class="btn ${danger ? "danger" : ""}" data-act="confirm-yes">${esc(yesLabel)}</button></div>`);
}
acts["modal-close"] = closeModal;
acts["modal-bg"] = (el, e) => { if (e.target === el) closeModal(); };
acts["confirm-yes"] = () => { const cb = confirmCb; closeModal(); cb && cb(); };
/* run an API call, refresh the snapshot, then report. Errors show in the open modal (#m-err) or as a toast. */
async function act(fn, okMsg, inModal) {
  try {
    const r = await fn(); await sync(); ST.me = DB.me; if (inModal) closeModal(); render();
    if (okMsg) toast(typeof okMsg === "function" ? okMsg(r) : okMsg);
  } catch (e) {
    if (e.status === 401) { ST.me = null; return render(); }
    const m = inModal && document.getElementById("m-err"); if (m) m.textContent = e.message; else toast(e.message, true);
  }
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

function go(view, p = {}) { ST.view = view; ST.p = p; render(); window.scrollTo(0, 0); }
function render() {
  document.body.classList.toggle("is-admin", !!ST.me && ST.me.role === "admin");
  if (!ST.me) return renderAuth();
  const nav = ST.me.role === "admin" ? ADMIN_NAV : USER_NAV;
  const unread = DB.notifications.filter(n => n.userId === ST.me.id && !n.read).length;
  const navKey = (VIEWS[ST.view] && VIEWS[ST.view].nav) || ST.view;
  app.innerHTML = `
  <header class="top"><div class="wrap">
    <div class="row"><span class="logo"><i></i>OSBS</span><span class="role-pill">${ST.me.role === "admin" ? "Admin console" : "Player"}</span></div>
    <nav class="main" aria-label="Main">${nav.map(([k, l]) => `<button data-act="nav" data-v="${k}" ${navKey === k ? 'aria-current="page"' : ""}>${l}</button>`).join("")}</nav>
    <div class="row">
      ${ST.me.role === "user" ? `<button class="btn alt sm bell" data-act="nav" data-v="notifs" aria-label="Notifications">Alerts${unread ? `<span class="dot">${unread}</span>` : ""}</button>` : ""}
      <button class="btn alt sm" data-act="nav" data-v="profile">${ST.me.role === "admin" ? "Profile" : esc(ST.me.name.split(" ")[0])}</button>
      <button class="btn alt sm" data-act="logout">Log out</button>
    </div></div></header>
  <main class="page wrap" id="page">${(VIEWS[ST.view] || VIEWS.notfound)(ST.p)}</main>`;
  const after = VIEWS[ST.view] && VIEWS[ST.view].after; if (after) after(ST.p);
}
acts.nav = el => go(el.dataset.v);

/* ---- session: the server keeps an HttpOnly cookie; the browser only asks "who am I" ---- */
async function boot() {
  try {
    if (await sync()) { ST.me = DB.me; ST.view = ST.me.role === "admin" ? "a-dash" : "home"; }
  } catch (e) { toast(e.message, true); }
  render();
}
async function refresh(okMsg) {
  try { await sync(); ST.me = DB.me; render(); if (okMsg) toast(okMsg); }
  catch (e) { if (e.status === 401) { ST.me = null; render(); } else toast(e.message, true); }
}

/* ---- auth screens (US01 register, US02 login, separate admin + user portals) ---- */
function courtSvg() {
  return `<svg class="court" viewBox="0 0 400 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="none" stroke="#7fc6a0" stroke-width="2">
  <rect x="40" y="40" width="320" height="440"/><line x1="40" y1="260" x2="360" y2="260"/><rect x="110" y="40" width="180" height="130"/><rect x="110" y="350" width="180" height="130"/><circle cx="200" cy="260" r="46"/><line x1="200" y1="170" x2="200" y2="350" stroke-dasharray="4 8"/></svg>`;
}
function renderAuth() {
  const admin = ST.authRole === "admin", reg = ST.authMode === "register" && !admin;
  app.innerHTML = `
  <div class="auth">
    <section class="auth-art">${courtSvg()}
      <div class="brand">Online Sports Booking System</div>
      <div><h1>${admin ? "Run the venues." : "Book the court. Play the game."}</h1>
      <p style="margin-top:12px">${admin ? "Manage players, facilities, courts, equipment and every booking from one console." : "Find a facility, pick a slot, add equipment and pay in a few taps."}</p></div>
      <div class="brand" style="color:#b8d4c4">Hanamkonda &middot; Warangal &middot; Hyderabad</div>
    </section>
    <section class="auth-card">
      <div class="tabs" role="tablist" aria-label="Portal">
        <button role="tab" aria-selected="${!admin}" data-act="auth-role" data-r="user">User login</button>
        <button role="tab" aria-selected="${admin}" data-act="auth-role" data-r="admin">Admin login</button>
      </div>
      <div><h2>${admin ? "Admin sign in" : reg ? "Create your account" : "Welcome back"}</h2>
      <p class="muted" style="margin-top:4px">${admin ? "Authorised staff only." : reg ? "Takes under a minute." : "Sign in to book your next game."}</p></div>
      ${reg ? registerForm() : loginForm(admin)}
      ${admin ? `<div class="demo">Demo admin: <b>admin@osbs.in</b> / <b>Admin@123</b></div>` :
      `<div class="demo">Demo player: <b>user@osbs.in</b> / <b>User@123</b></div>
       <div class="row"><span class="muted">${reg ? "Already registered?" : "New here?"}</span><button class="btn alt sm" data-act="auth-mode" data-m="${reg ? "login" : "register"}">${reg ? "Sign in" : "Create account"}</button></div>`}
    </section>
  </div>`;
}
const loginForm = admin => `<form class="stack" data-form="login" novalidate>
  <label class="f">Email<input id="l-email" name="email" type="email" autocomplete="username" placeholder="${admin ? "admin@osbs.in" : "you@example.com"}"></label>
  <label class="f">Password<input id="l-pass" name="password" type="password" autocomplete="current-password"></label>
  <div class="err" id="auth-err" role="alert"></div>
  <button class="btn" type="submit">${admin ? "Enter admin console" : "Sign in"}</button></form>`;
const registerForm = () => `<form class="stack" data-form="register" novalidate>
  <label class="f">Full name<input id="r-name" name="name" autocomplete="name"></label>
  <div class="form-grid"><label class="f">Email<input id="r-email" name="email" type="email" autocomplete="email"></label>
  <label class="f">Mobile number<input id="r-phone" name="phone" inputmode="numeric" maxlength="10" placeholder="10 digits"></label></div>
  <div class="form-grid"><label class="f">Password<input id="r-pass" name="password" type="password" autocomplete="new-password"></label>
  <label class="f">Confirm password<input id="r-pass2" name="password2" type="password" autocomplete="new-password"></label></div>
  <p class="muted" style="font-size:.8rem">At least 8 characters with a letter and a number.</p>
  <div class="err" id="auth-err" role="alert"></div>
  <button class="btn" type="submit">Create account</button></form>`;
acts["auth-role"] = el => { ST.authRole = el.dataset.r; ST.authMode = "login"; renderAuth(); };
acts["auth-mode"] = el => { ST.authMode = el.dataset.m; renderAuth(); };
const formData = f => Object.fromEntries(new FormData(f).entries());
const authErr = m => { const e = document.getElementById("auth-err"); if (e) e.textContent = m; };

forms.login = async f => {
  const d = formData(f);
  if (!V.email(d.email)) return authErr("Enter a valid email address.");
  if (!d.password) return authErr("Enter your password.");
  try {
    await api("POST", "/api/login", { email: d.email.trim(), password: d.password, role: ST.authRole });
    await sync(); ST.me = DB.me; ST.p = {}; ST.view = ST.me.role === "admin" ? "a-dash" : "home"; render(); toast(`Signed in as ${ST.me.name}`);
  } catch (e) { authErr(e.message); }
};
forms.register = async f => {
  const d = formData(f);
  if (!V.name(d.name)) return authErr("Enter your full name.");
  if (!V.email(d.email)) return authErr("Enter a valid email address.");
  if (!V.phone(d.phone)) return authErr("Mobile number must be 10 digits starting with 6-9.");
  if (!V.password(d.password)) return authErr("Password needs 8+ characters with a letter and a number.");
  if (d.password !== d.password2) return authErr("Passwords do not match.");
  try {
    await api("POST", "/api/register", { name: d.name, email: d.email, phone: d.phone, password: d.password });
    await sync(); ST.me = DB.me; ST.view = "home"; render(); toast("Account created. Welcome!");
  } catch (e) { authErr(e.message); }
};
acts.logout = async () => {
  try { await api("POST", "/api/logout"); } catch (e) { }
  ST.me = null; ST.authMode = "login"; ST.view = ""; closeModal(); Object.keys(DB).forEach(k => DB[k] = []); render(); toast("You have been logged out.");
};

/* ---- profile (US04) ---- */
VIEWS.profile = () => {
  const u = ST.me;
  return `<div class="page-head"><h1>My profile</h1><p class="muted">Update your details or change your password.</p></div>
  <div class="two"><form class="card stack" data-form="profile" novalidate>
    <h3>Personal details</h3>
    <label class="f">Full name<input id="p-name" name="name" value="${esc(u.name)}"></label>
    <div class="form-grid"><label class="f">Email<input id="p-email" name="email" type="email" value="${esc(u.email)}"></label>
    <label class="f">Mobile<input id="p-phone" name="phone" maxlength="10" value="${esc(u.phone)}"></label></div>
    <div class="err" id="p-err" role="alert"></div><div><button class="btn" type="submit">Save changes</button></div></form>
  <form class="card stack" data-form="password" novalidate>
    <h3>Change password</h3>
    <label class="f">Current password<input id="pw-cur" name="cur" type="password" autocomplete="current-password"></label>
    <label class="f">New password<input id="pw-new" name="next" type="password" autocomplete="new-password"></label>
    <div class="err" id="pw-err" role="alert"></div><div><button class="btn" type="submit">Update password</button></div></form></div>`;
};
forms.profile = async f => {
  const d = formData(f), e = document.getElementById("p-err");
  if (!V.name(d.name)) return e.textContent = "Enter your full name.";
  if (!V.email(d.email)) return e.textContent = "Enter a valid email address.";
  if (!V.phone(d.phone)) return e.textContent = "Mobile number must be 10 digits starting with 6-9.";
  try { await api("POST", "/api/profile", d); await refresh("Profile updated."); } catch (x) { e.textContent = x.message; }
};
forms.password = async f => {
  const d = formData(f), e = document.getElementById("pw-err");
  if (!V.password(d.next)) return e.textContent = "New password needs 8+ characters with a letter and a number.";
  try { await api("POST", "/api/password", d); f.reset(); e.textContent = ""; toast("Password updated."); } catch (x) { e.textContent = x.message; }
};

/* ---- notifications (US34) ---- */
VIEWS.notifs = () => {
  const list = DB.notifications.filter(n => n.userId === ST.me.id);
  return `<div class="page-head"><h1>Notifications</h1><p class="muted">Booking confirmations, cancellations and status changes.</p></div>
  <div class="card">${list.length ? list.map(n => `<div class="notif ${n.read ? "" : "unread"}"><div><b>${n.read ? "" : "New &middot; "}</b>${esc(n.text)}<div class="muted mono">${new Date(n.time).toLocaleString("en-IN")}</div></div></div>`).join("") : `<div class="empty">Nothing here yet.</div>`}</div>
  ${list.some(n => !n.read) ? `<div style="margin-top:12px"><button class="btn alt" data-act="read-all">Mark all as read</button></div>` : ""}`;
};
VIEWS.notifs.nav = "notifs";
acts["read-all"] = async () => { try { await api("POST", "/api/notifications/read"); await refresh(); } catch (e) { toast(e.message, true); } };
VIEWS.notfound = () => `<div class="empty">Page not found.</div>`;

/* ---- global event delegation ---- */
document.addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && acts[el.dataset.act]) acts[el.dataset.act](el, e); });
document.addEventListener("submit", e => { const f = e.target.closest("form[data-form]"); if (f && forms[f.dataset.form]) { e.preventDefault(); forms[f.dataset.form](f); } });
document.addEventListener("input", e => { const el = e.target.closest("[data-on]"); if (el && changes[el.dataset.on]) changes[el.dataset.on](el, e); });
document.addEventListener("change", e => { const el = e.target.closest("[data-change]"); if (el && changes[el.dataset.change]) changes[el.dataset.change](el, e); });
