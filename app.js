import * as C from './core.js';

/* ---------- tiny helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const DAY = 864e5;
const main = $('#main');
const dlg = $('#sheet');

let data;
let deferredInstall = null;
const ui = { month: C.monthKey(C.todayStr()), q: '', filter: 'all', lastCat: {}, lastKey: null, persisted: null };

/* ---------- storage: IndexedDB, with localStorage as a fallback ---------- */
const KEY = 'data';
let dbp;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('ledger-db', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
const idb = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('kv', mode);
    const rq = fn(t.objectStore('kv'));
    t.oncomplete = () => res(rq?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
};
async function loadStored() {
  try { const v = await idb('readonly', (s) => s.get(KEY)); if (v) return v; } catch {}
  try { const l = localStorage.getItem(KEY); return l ? JSON.parse(l) : null; } catch { return null; }
}
const bc = 'BroadcastChannel' in self ? new BroadcastChannel('ledger') : null;
let chain = Promise.resolve();
let warned = false;
function persist() {
  const snap = structuredClone(data);
  chain = chain.then(async () => {
    try { await idb('readwrite', (s) => s.put(snap, KEY)); }
    catch {
      try { localStorage.setItem(KEY, JSON.stringify(snap)); }
      catch { if (!warned) { warned = true; toast('Storage is blocked. Changes will not be saved. Export a backup.'); } }
    }
    bc?.postMessage('changed');
  });
}
if (bc) bc.onmessage = async () => { const d = await loadStored(); if (d) { data = d; render(); } };

function commit(fn, focus) { fn(data); persist(); render(focus); }
function replaceData(next) { data = next; persist(); render(); }

/* ---------- formatting ---------- */
const cur = () => data.settings.currency;
const money = (n, o) => C.formatMoney(n, cur(), o);
const catById = (id) => data.categories.find((c) => c.id === id) || { name: 'Other', color: '#94A3B8' };
const barClass = (p) => (p >= 1 ? 'over' : p >= 0.8 ? 'warn' : '');
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
const initial = (n) => ([...n][0] || '?').toUpperCase();
const tint = (n) => C.PALETTE[[...n].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % C.PALETTE.length];
const person = (id) => data.people.find((p) => p.id === id);

/* ---------- routing ---------- */
const VIEWS = { home: vHome, money: vMoney, debts: vDebts, budget: vBudget, more: vMore, categories: vCats };
function route() {
  const [, tab = 'home', arg] = location.hash.split('/');
  return { tab: VIEWS[tab] ? tab : 'home', arg };
}
addEventListener('hashchange', () => { render(); main.focus({ preventScroll: true }); });

function render(focus) {
  applyTheme();
  const { tab, arg } = route();
  main.innerHTML = VIEWS[tab](arg);
  const key = tab + (arg || '');
  if (ui.lastKey !== key) { scrollTo(0, 0); ui.lastKey = key; }
  const navTab = tab === 'categories' ? 'more' : tab;
  document.querySelectorAll('.nav a').forEach((a) => (a.dataset.tab === navTab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const fab = $('#fab');
  const show = tab === 'home' || tab === 'money';
  fab.hidden = !show;
  if (show) {
    fab.setAttribute('aria-label', 'Add transaction');
    fab.innerHTML = `${ico('plus')}<span>Add</span>`;
  }
  if (focus) $(focus, main)?.focus({ preventScroll: true });
}

function applyTheme() {
  const t = data.settings.theme;
  const r = document.documentElement;
  t === 'auto' ? r.removeAttribute('data-theme') : (r.dataset.theme = t);
  try { localStorage.setItem('ledger-theme', t); } catch {}
  const bg = getComputedStyle(r).getPropertyValue('--bg').trim();
  if (bg) $('meta[name="theme-color"]').content = bg;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => data && applyTheme());

/* ---------- toast + sheets ---------- */
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="link" data-act="undo">Undo</button>' : ''}`;
  toast.undo = undo;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 3000);
}

function sheet(title, body, onSubmit) {
  dlg.innerHTML = `<form novalidate><div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Close">${ico('x')}</button></div>${body}<p class="err" role="alert" hidden></p></form>`;
  const f = $('form', dlg);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = onSubmit(new FormData(f), f);
    if (err) { const p = $('.err', f); p.textContent = err; p.hidden = false; } else dlg.close();
  });
  if (!dlg.open) dlg.showModal();
  return f;
}
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { dlg.innerHTML = ''; });

function confirmSheet(title, text, label, onYes) {
  sheet(title, `<p class="hint">${esc(text)}</p><div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn danger" type="submit">${esc(label)}</button></div>`, () => { onYes(); });
}

/* ---------- sheets: transactions ---------- */
function catOptions(type, sel) {
  return data.categories.filter((c) => c.kind === type).map((c) => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
}

function txSheet(id, presetType = 'expense') {
  const old = id && data.transactions.find((t) => t.id === id);
  const t = old || { type: presetType, amount: 0, cat: '', date: C.todayStr(), note: '' };
  const f = sheet(old ? 'Edit transaction' : 'New transaction', `
    <div class="seg" role="radiogroup" aria-label="Type">
      <label><input type="radio" name="type" value="expense"${t.type === 'expense' ? ' checked' : ''}><span>Expense</span></label>
      <label><input type="radio" name="type" value="income"${t.type === 'income' ? ' checked' : ''}><span>Income</span></label>
    </div>
    <label class="field"><span>Amount</span><div class="amt-in"><b>${esc(C.currencySymbol(cur()))}</b><input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${old ? C.toInput(t.amount) : ''}" autofocus></div></label>
    <label class="field"><span>Category</span><select name="cat">${catOptions(t.type, t.cat || ui.lastCat[t.type])}</select></label>
    <label class="field"><span>Date</span><input type="date" name="date" value="${t.date}"></label>
    <label class="field"><span>Note <i>(optional)</i></span><input name="note" maxlength="120" autocomplete="off" value="${esc(t.note)}"></label>
    <div class="actions">${old ? `<button type="button" class="btn danger" data-act="del-tx" data-id="${esc(old.id)}">Delete</button>` : ''}<button class="btn primary" type="submit">Save</button></div>`,
  (fd) => {
    const amount = C.parseMoney(fd.get('amount'));
    if (!amount) return 'Enter an amount above zero, like 250 or 1,250.50.';
    const date = String(fd.get('date'));
    if (!C.isDate(date)) return 'Pick a valid date.';
    const rec = { type: fd.get('type'), amount, cat: fd.get('cat'), date, note: String(fd.get('note')).trim().slice(0, 120) };
    ui.lastCat[rec.type] = rec.cat;
    commit((d) => {
      if (old) { const x = d.transactions.find((v) => v.id === old.id); if (x) { Object.assign(x, rec); C.stamp(x); } }
      else d.transactions.push(C.stamp({ id: C.uid(), ...rec }));
    });
    toast(old ? 'Changes saved' : rec.type === 'income' ? 'Income added' : 'Expense added');
  });
  f.addEventListener('change', (e) => {
    if (e.target.name === 'type') f.elements.cat.innerHTML = catOptions(e.target.value, ui.lastCat[e.target.value]);
  });
}

/* ---------- sheets: debts ---------- */
function entrySheet({ id, kind, pid } = {}) {
  const old = id && data.entries.find((x) => x.id === id);
  const e = old || { kind: kind || 'lent', amount: 0, note: '' };
  const lent = C.KINDS[e.kind] > 0;
  const people = [...data.people].sort((a, b) => a.name.localeCompare(b.name));
  const sel = old ? old.pid : pid || people[0]?.id || '__new';
  const f = sheet(old ? 'Edit entry' : lent ? 'I lent' : 'I borrowed', `
    <label class="field"><span>${lent ? 'Who owes you?' : 'Who do you owe?'}</span>
      <select name="pid">${people.map((p) => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="__new"${sel === '__new' ? ' selected' : ''}>+ New person…</option></select></label>
    <label class="field" data-new${sel === '__new' ? '' : ' hidden'}><span>Their name</span><input name="newname" maxlength="40" autocomplete="off"></label>
    <label class="field"><span>Amount</span><div class="amt-in"><b>${esc(C.currencySymbol(cur()))}</b><input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${e.amount ? C.toInput(e.amount) : ''}"></div></label>
    <label class="field"><span>Note <i>(optional)</i></span><input name="note" maxlength="120" autocomplete="off" value="${esc(e.note)}"></label>
    <div class="actions">${old ? `<button type="button" class="btn danger" data-act="del-entry" data-id="${esc(old.id)}">Delete</button>` : ''}<button class="btn primary" type="submit">Save</button></div>`,
  (fd) => {
    const pick = String(fd.get('pid'));
    const name = String(fd.get('newname')).trim();
    if (pick === '__new' && !name) return 'Type the person’s name.';
    const amount = C.parseMoney(fd.get('amount'));
    if (!amount) return 'Enter an amount above zero.';
    const note = String(fd.get('note')).trim().slice(0, 120);
    commit((d) => {
      let pid = pick;
      if (pick === '__new') {
        let p = d.people.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!p) { p = C.stamp({ id: C.uid(), name: name.slice(0, 40), phone: '' }); d.people.push(p); }
        pid = p.id;
      }
      if (old) { const x = d.entries.find((v) => v.id === old.id); if (x) { Object.assign(x, { pid, amount, note }); C.stamp(x); } }
      else d.entries.push(C.stamp({ id: C.uid(), pid, kind: e.kind, amount, date: C.todayStr(), note, done: false }));
    });
    toast('Saved');
  });
  f.addEventListener('change', (ev) => {
    if (ev.target.name !== 'pid') return;
    const isNew = ev.target.value === '__new';
    $('[data-new]', f).hidden = !isNew;
    (isNew ? f.elements.newname : f.elements.amount).focus();
  });
  setTimeout(() => (sel === '__new' ? f.elements.newname : f.elements.amount).focus(), 0);
}

/* ---------- sheets: budget, categories, welcome, import ---------- */
function budgetSheet(id) {
  const c = catById(id);
  const limit = data.budgets[id];
  sheet(`Budget: ${c.name}`, `
    <label class="field"><span>Monthly limit</span><div class="amt-in"><b>${esc(C.currencySymbol(cur()))}</b><input name="limit" inputmode="decimal" autocomplete="off" placeholder="0" value="${limit ? C.toInput(limit) : ''}" autofocus></div></label>
    <p class="hint">It repeats every month. Leave it empty to remove the limit.</p>
    <div class="actions"><button class="btn primary" type="submit">Save</button></div>`,
  (fd) => {
    const raw = String(fd.get('limit')).trim();
    const v = raw ? C.parseMoney(raw) : 0;
    if (raw && !v) return 'Enter an amount above zero, or leave it empty.';
    commit((d) => { v ? (d.budgets[id] = v) : delete d.budgets[id]; });
  });
}

function catSheet(id) {
  const c = id && data.categories.find((x) => x.id === id);
  const reserved = id === 'other' || id === 'other_in';
  const color = c?.color || C.PALETTE[0];
  sheet(c ? 'Edit category' : 'New category', `
    <label class="field"><span>Name</span><input name="name" maxlength="40" autocomplete="off" value="${c ? esc(c.name) : ''}" autofocus></label>
    ${c ? '' : `<div class="seg" role="radiogroup" aria-label="Kind"><label><input type="radio" name="kind" value="expense" checked><span>Expense</span></label><label><input type="radio" name="kind" value="income"><span>Income</span></label></div>`}
    <div class="field"><span>Color</span><div class="swatches" role="radiogroup" aria-label="Color">${C.PALETTE.map((p, i) => `<label><input type="radio" name="color" value="${p}" aria-label="Color ${i + 1}"${p.toLowerCase() === color.toLowerCase() ? ' checked' : ''}><span style="background:${p}"></span></label>`).join('')}</div></div>
    <div class="actions">${c && !reserved ? `<button type="button" class="btn danger" data-act="del-cat" data-id="${esc(c.id)}">Delete</button>` : ''}<button class="btn primary" type="submit">Save</button></div>`,
  (fd) => {
    const name = String(fd.get('name')).trim();
    if (!name) return 'Type a name.';
    const col = String(fd.get('color'));
    commit((d) => {
      if (c) { const x = d.categories.find((v) => v.id === c.id); if (x) { Object.assign(x, { name: name.slice(0, 40), color: col }); C.stamp(x); } }
      else d.categories.push(C.stamp({ id: C.uid(), name: name.slice(0, 40), kind: fd.get('kind'), color: col }));
    });
  });
}

const COMMON = ['PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'INR', 'AUD', 'CAD'];
function currencyOptions(sel) {
  let names;
  try { names = new Intl.DisplayNames(undefined, { type: 'currency' }); } catch {}
  const label = (c) => { try { return names?.of(c) || c; } catch { return c; } };
  const all = Intl.supportedValuesOf?.('currency') || COMMON;
  const opt = (c) => `<option value="${c}"${c === sel ? ' selected' : ''}>${c} · ${esc(label(c))}</option>`;
  return `<optgroup label="Common">${COMMON.map(opt).join('')}</optgroup><optgroup label="All">${all.map(opt).join('')}</optgroup>`;
}

function welcomeSheet() {
  sheet('Welcome to Ledger', `
    <p class="hint">Everything stays on this device. No account, no server. Pick your currency to start.</p>
    <label class="field"><span>Currency</span><select name="cur">${currencyOptions(cur())}</select></label>
    <div class="actions"><button class="btn primary" type="submit">Start</button></div>`,
  (fd) => { commit((d) => { d.settings.currency = fd.get('cur'); }); });
}

function importSheet(inc, exportedAt) {
  const when = exportedAt ? new Date(exportedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'unknown date';
  sheet('Import backup', `
    <p class="hint">Backup from ${esc(when)}: ${inc.transactions.length} transactions, ${inc.people.length} people, ${inc.entries.length} debt entries.</p>
    <p class="hint"><b>Merge</b> adds new records and updates ones that changed. It never deletes anything.<br><b>Replace</b> swaps everything on this device for the backup.</p>
    <div class="btn-col">
      <button type="button" class="btn primary" data-act="do-merge">Merge into my data</button>
      <button type="button" class="btn danger" data-act="do-replace">Replace my data</button>
      <button type="button" class="btn ghost" data-act="close">Cancel</button>
    </div>`, () => {});
  importSheet.pending = inc;
}

/* ---------- views ---------- */
const monthNav = () => `<div class="monthnav"><button class="icon-btn" data-act="month" data-d="-1" aria-label="Previous month">${ico('chev-l')}</button><h2>${C.monthLabel(ui.month)}</h2><button class="icon-btn" data-act="month" data-d="1" aria-label="Next month">${ico('chev-r')}</button></div>`;

function needsBackup() {
  const s = data.settings;
  const records = data.transactions.length + data.entries.length;
  return records > 0 && Date.now() - (s.lastExport || s.created) > 7 * DAY;
}
const backupBanner = () => (needsBackup()
  ? `<div class="banner" role="note"><span>Your data lives only on this device. Save a backup file.</span><a href="#/more">Back up</a></div>` : '');

const txRow = (t, withDate) => {
  const c = catById(t.cat);
  const inc = t.type === 'income';
  const sub = [withDate ? C.dayLabel(t.date) : '', t.note].filter(Boolean).join(' · ');
  return `<button class="row" data-act="edit-tx" data-id="${esc(t.id)}"><span class="dot" style="background:${c.color}"></span><span class="grow"><b>${esc(c.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><b class="${inc ? 'pos' : ''}">${inc ? '+' : '−'}${money(t.amount)}</b></button>`;
};

function donut(rows, total) {
  const R = 42, L = 2 * Math.PI * R;
  let off = 0;
  const segs = rows.map((r) => {
    const len = (r.amount / total) * L;
    const s = `<circle r="${R}" cx="60" cy="60" fill="none" stroke="${r.color}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(L - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 60 60)"/>`;
    off += len;
    return s;
  }).join('');
  return `<svg viewBox="0 0 120 120" role="img" aria-label="Spending by category"><circle class="track" r="${R}" cx="60" cy="60" fill="none" stroke-width="16"/>${segs}<text class="donut-total" x="60" y="60">${esc(money(total, { compact: true }))}</text><text class="donut-sub" x="60" y="73">spent</text></svg>`;
}

function spendCard(spend, total) {
  if (!total) return '';
  const rows = spend.map((r) => ({ name: catById(r.cat).name, color: catById(r.cat).color, amount: r.amount }));
  const top = rows.slice(0, 5);
  const rest = rows.slice(5).reduce((s, r) => s + r.amount, 0);
  if (rest) top.push({ name: 'Everything else', color: '#64748B', amount: rest });
  const legend = top.map((r) => {
    const p = r.amount / total;
    return `<li><span class="dot" style="background:${r.color}"></span><span class="grow">${esc(r.name)}</span><span class="muted">${p < 0.005 ? '<1%' : Math.round(p * 100) + '%'}</span><b>${money(r.amount)}</b></li>`;
  }).join('');
  return `<section class="card"><h2>Where it went</h2><div class="donut-wrap">${donut(top, total)}<ul class="legend">${legend}</ul></div></section>`;
}

function trendCard(mk) {
  const s = C.monthlySeries(data.transactions, mk, 6);
  const max = Math.max(...s.flatMap((x) => [x.inc, x.exp]));
  if (!max) return '';
  const H = 80;
  const bars = s.map((m, i) => {
    const x = i * 50 + 11, hi = Math.round((m.inc / max) * H), he = Math.round((m.exp / max) * H);
    return `<g><title>${esc(C.monthLabel(m.mk))}: income ${esc(money(m.inc))}, spent ${esc(money(m.exp))}</title><rect class="b-in" x="${x}" y="${90 - hi}" width="13" height="${hi}" rx="3"/><rect class="b-out" x="${x + 15}" y="${90 - he}" width="13" height="${he}" rx="3"/><text x="${x + 14}" y="108" text-anchor="middle">${esc(C.monthShort(m.mk))}</text></g>`;
  }).join('');
  return `<section class="card"><h2>Last 6 months</h2><svg class="trend" viewBox="0 0 300 116" role="img" aria-label="Income and spending for the last six months">${bars}</svg><p class="legend-inline"><span class="dot" style="background:var(--pos)"></span>Income <span class="dot" style="background:var(--neg)"></span>Spent</p></section>`;
}

function budgetCard(b) {
  if (!b.totalLimit) return `<a class="card link-card" href="#/budget"><span>Set a monthly budget</span>${ico('chev-r')}</a>`;
  const left = b.totalLimit - b.spentLimited;
  const p = b.spentLimited / b.totalLimit;
  return `<a class="card" href="#/budget"><h2>Budget</h2><p class="${left < 0 ? 'neg' : ''}" style="font-size:20px;font-weight:800;margin-bottom:10px">${left < 0 ? 'Over by ' + money(-left) : money(left) + ' left'}</p><div class="bar ${barClass(p)}" role="progressbar" aria-label="Budget used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(b.spentLimited, b.totalLimit)}"><i style="width:${pct(b.spentLimited, b.totalLimit)}%"></i></div><p class="hint">${money(b.spentLimited)} of ${money(b.totalLimit)} this month</p></a>`;
}

function vHome() {
  const mk = C.monthKey(C.todayStr());
  const { inc, exp } = C.monthTotals(data.transactions, mk);
  const { owed, owe } = C.debtTotals(data.entries);
  const net = inc - exp;
  const empty = !data.transactions.length && !data.people.length;
  const recent = [...data.transactions].sort(C.byDateDesc).slice(0, 5);
  const rest = empty
    ? `<section class="card empty"><p>Nothing here yet. Log your first expense, or note down who owes you.</p><button class="btn primary" data-act="add-tx">Add an expense</button><button class="btn" data-act="add-entry" data-kind="lent">Add a debt</button></section>`
    : budgetCard(C.budgetRows(data, mk)) + spendCard(C.spendByCat(data.transactions, mk), exp) + trendCard(mk)
      + (recent.length ? `<section class="card"><h2>Recent</h2>${recent.map((t) => txRow(t, true)).join('')}<p style="margin-top:8px"><a class="link" href="#/money">See all</a></p></section>` : '');
  return `
    <header class="top"><div><p class="eyebrow">${C.monthLabel(mk)}</p><h1>Ledger</h1></div></header>
    ${backupBanner()}
    <section class="card hero" aria-label="This month">
      <p class="label">Net this month</p>
      <p class="big ${net < 0 ? 'neg' : ''}">${net < 0 ? '−' : ''}${money(Math.abs(net))}</p>
      <div class="split"><div><span class="label">Income</span><b class="pos">${money(inc)}</b></div><div><span class="label">Spent</span><b>${money(exp)}</b></div></div>
    </section>
    <div class="grid2">
      <a class="card stat" href="#/debts"><span class="label">Owed to you</span><b class="${owed ? 'pos' : ''}">${money(owed)}</b></a>
      <a class="card stat" href="#/debts"><span class="label">You owe</span><b class="${owe ? 'neg' : ''}">${money(owe)}</b></a>
    </div>
    ${rest}`;
}

function vMoney() {
  const { inc, exp } = C.monthTotals(data.transactions, ui.month);
  const net = inc - exp;
  const chips = [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']]
    .map(([v, l]) => `<button class="chip" data-act="filter" data-v="${v}" aria-pressed="${ui.filter === v}">${l}</button>`).join('');
  return `
    <header class="top"><h1>Money</h1></header>
    ${monthNav()}
    <section class="card split3"><div><span class="label">Income</span><b class="pos">${money(inc)}</b></div><div><span class="label">Spent</span><b>${money(exp)}</b></div><div><span class="label">Net</span><b class="${net < 0 ? 'neg' : ''}">${net < 0 ? '−' : ''}${money(Math.abs(net))}</b></div></section>
    <div class="search">${ico('search')}<input id="q" type="search" placeholder="Search notes or categories" aria-label="Search transactions" value="${esc(ui.q)}"></div>
    <div class="chips" role="group" aria-label="Filter">${chips}</div>
    <div id="txlist">${txList()}</div>`;
}

function txList() {
  const q = ui.q.trim().toLowerCase();
  const list = data.transactions
    .filter((t) => t.date.startsWith(ui.month) && (ui.filter === 'all' || t.type === ui.filter)
      && (!q || t.note.toLowerCase().includes(q) || catById(t.cat).name.toLowerCase().includes(q)))
    .sort(C.byDateDesc);
  if (!list.length) {
    const filtered = q || ui.filter !== 'all';
    return `<div class="card empty"><p>${filtered ? 'Nothing matches.' : `No transactions in ${esc(C.monthLabel(ui.month))}.`}</p>${filtered ? '' : '<button class="btn primary" data-act="add-tx">Add one</button>'}</div>`;
  }
  let last = '', html = '<div class="card flush">';
  for (const t of list) {
    if (t.date !== last) { html += `<h3 class="day">${esc(C.dayLabel(t.date))}</h3>`; last = t.date; }
    html += txRow(t);
  }
  return html + '</div>';
}

const entryRow = (e, withName) => {
  const cls = e.done ? 'muted' : C.KINDS[e.kind] > 0 ? 'pos' : 'neg';
  const top = withName ? person(e.pid)?.name || 'Unknown' : C.KIND_LABEL[e.kind];
  const bits = [withName ? C.KIND_LABEL[e.kind] : '', C.dayLabel(e.date), e.note].filter(Boolean).join(' · ');
  const sub = e.done ? `Settled · ${bits}` : bits;
  return `<div class="row${e.done ? ' done' : ''}"><button class="row-main grow" data-act="edit-entry" data-id="${esc(e.id)}"><b>${esc(top)}</b><small>${esc(sub)}</small></button><b class="${cls}">${money(e.amount)}</b><button class="btn small${e.done ? ' ghost' : ''}" data-act="settle" data-id="${esc(e.id)}" aria-label="${e.done ? 'Reopen' : 'Settle'} ${esc(top)} ${money(e.amount)}">${e.done ? 'Undo' : 'Settle'}</button></div>`;
};

function vDebts(pid) {
  if (pid) return vPerson(pid);
  const { owed, owe } = C.debtTotals(data.entries);
  const rows = data.people
    .filter((p) => data.entries.some((e) => e.pid === p.id))
    .map((p) => ({ p, s: C.personSummary(data.entries, p.id) }))
    .sort((a, b) => Math.abs(b.s.net) - Math.abs(a.s.net) || a.p.name.localeCompare(b.p.name))
    .map(({ p, s }) => {
      const open = s.lent + s.borrowed > 0;
      const status = !open ? 'Settled up' : s.net > 0 ? 'Owes you' : s.net < 0 ? 'You owe' : 'Cancels to zero';
      const detail = open ? `Lent ${money(s.lent)} · Borrowed ${money(s.borrowed)}` : 'Nothing open';
      return `<a class="row" href="#/debts/${esc(p.id)}"><span class="grow"><b>${esc(p.name)}</b><small>${status} · ${detail}</small></span><b class="${s.net > 0 ? 'pos' : s.net < 0 ? 'neg' : 'muted'}">${s.net ? money(Math.abs(s.net)) : '—'}</b></a>`;
    }).join('');
  return `
    <header class="top"><h1>Debts</h1></header>
    <div class="actions" style="margin:0 0 12px"><button class="btn primary" data-act="add-entry" data-kind="lent">I lent</button><button class="btn primary" data-act="add-entry" data-kind="borrowed">I borrowed</button></div>
    <div class="grid2">
      <div class="card stat"><span class="label">Owed to you</span><b class="${owed ? 'pos' : ''}">${money(owed)}</b></div>
      <div class="card stat"><span class="label">You owe</span><b class="${owe ? 'neg' : ''}">${money(owe)}</b></div>
    </div>
    <p class="hint">Lent and borrowed with the same person cancel out. Tap a name to see their entries.</p>
    ${rows ? `<section class="card flush">${rows}</section>` : '<p class="hint" style="text-align:center;margin-top:24px">Nothing yet. Tap I lent or I borrowed.</p>'}`;
}

function vPerson(pid) {
  const p = person(pid);
  if (!p) { location.replace('#/debts'); return ''; }
  const s = C.personSummary(data.entries, pid);
  const open = data.entries.filter((e) => e.pid === pid && !e.done).sort(C.byDateDesc);
  const done = data.entries.filter((e) => e.pid === pid && e.done).sort(C.byDateDesc);
  const status = s.net > 0 ? `${p.name} owes you` : s.net < 0 ? `You owe ${p.name}` : open.length ? 'Cancels out to zero' : 'All settled up';
  return `
    <header class="top"><a class="icon-btn" href="#/debts" aria-label="Back to debts">${ico('chev-l')}</a><div class="grow"><p class="eyebrow">Debts</p><h1>${esc(p.name)}</h1></div></header>
    <section class="card hero"><p class="label">${esc(status)}</p><p class="big ${s.net > 0 ? 'pos' : s.net < 0 ? 'neg' : ''}">${money(Math.abs(s.net))}</p>
      <div class="split"><div><span class="label">You lent</span><b class="pos">${money(s.lent)}</b></div><div><span class="label">You borrowed</span><b class="neg">${money(s.borrowed)}</b></div></div>
      <p class="hint">Only open entries count. Settle an entry to take it out of the total.</p>
      <div class="actions"><button class="btn primary" data-act="add-entry" data-kind="lent" data-pid="${esc(pid)}">I lent</button><button class="btn primary" data-act="add-entry" data-kind="borrowed" data-pid="${esc(pid)}">I borrowed</button></div>
    </section>
    <h2>Open</h2>
    <section class="card flush">${open.length ? open.map((e) => entryRow(e, false)).join('') : '<p class="hint" style="padding:14px 0">No open entries.</p>'}</section>
    ${done.length ? `<h2>Settled</h2><section class="card flush">${done.map((e) => entryRow(e, false)).join('')}</section>` : ''}`;
}

function vBudget() {
  const b = C.budgetRows(data, ui.month);
  const left = b.totalLimit - b.spentLimited;
  const p = b.totalLimit ? b.spentLimited / b.totalLimit : 0;
  const limited = b.rows.filter((r) => r.limit).sort((x, y) => y.spent / y.limit - x.spent / x.limit);
  const free = b.rows.filter((r) => !r.limit);
  const summary = b.totalLimit
    ? `<section class="card"><p class="label">${left < 0 ? 'Over budget by' : 'Left to spend'}</p><p class="big ${left < 0 ? 'neg' : ''}" style="font-size:32px;font-weight:800;margin:2px 0 12px">${money(Math.abs(left))}</p><div class="bar ${barClass(p)}" role="progressbar" aria-label="Budget used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(b.spentLimited, b.totalLimit)}"><i style="width:${pct(b.spentLimited, b.totalLimit)}%"></i></div><p class="hint">${money(b.spentLimited)} spent of ${money(b.totalLimit)}${b.unbudgeted ? ` · ${money(b.unbudgeted)} spent in categories with no limit` : ''}</p></section>`
    : `<section class="card"><p class="hint" style="margin:0">Tap a category below to give it a monthly limit.</p></section>`;
  const limitedRows = limited.map((r) => {
    const over = r.spent > r.limit;
    return `<button class="row col" data-act="set-budget" data-id="${esc(r.cat.id)}"><span class="line"><span class="dot" style="background:${r.cat.color}"></span><b class="grow">${esc(r.cat.name)}</b><span class="${over ? 'neg' : 'muted'}">${over ? 'Over by ' + money(r.spent - r.limit) : money(r.limit - r.spent) + ' left'}</span></span><span class="bar ${barClass(r.spent / r.limit)}" role="progressbar" aria-label="${esc(r.cat.name)} budget" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(r.spent, r.limit)}"><i style="width:${pct(r.spent, r.limit)}%"></i></span><small>${money(r.spent)} of ${money(r.limit)}</small></button>`;
  }).join('');
  const freeRows = free.map((r) => `<button class="row" data-act="set-budget" data-id="${esc(r.cat.id)}"><span class="dot" style="background:${r.cat.color}"></span><span class="grow"><b>${esc(r.cat.name)}</b><small>${r.spent ? money(r.spent) + ' spent · ' : ''}No limit</small></span>${ico('chev-r')}</button>`).join('');
  return `<header class="top"><h1>Budget</h1></header>${monthNav()}${summary}
    ${limitedRows ? `<section class="card flush">${limitedRows}</section>` : ''}
    ${freeRows ? `<h2 style="margin:20px 4px 0">No limit yet</h2><section class="card flush">${freeRows}</section>` : ''}`;
}

function vCats() {
  const rows = (kind) => data.categories.filter((c) => c.kind === kind).map((c) => `<button class="row" data-act="edit-cat" data-id="${esc(c.id)}"><span class="dot" style="background:${c.color}"></span><span class="grow"><b>${esc(c.name)}</b></span>${ico('chev-r')}</button>`).join('');
  return `<header class="top"><a class="icon-btn" href="#/more" aria-label="Back">${ico('chev-l')}</a><h1 class="grow" style="font-size:22px">Categories</h1><button class="btn small" data-act="add-cat">${ico('plus')} New</button></header>
    <h2 style="margin:12px 4px 0">Expenses</h2><section class="card flush">${rows('expense')}</section>
    <h2 style="margin:12px 4px 0">Income</h2><section class="card flush">${rows('income')}</section>`;
}

function vMore() {
  const s = data.settings;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const canShare = !!navigator.canShare?.({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] });
  const last = s.lastExport ? `Last backup: ${new Date(s.lastExport).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.` : 'No backup yet.';
  const themes = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<label><input type="radio" name="theme" value="${v}"${s.theme === v ? ' checked' : ''}><span>${l}</span></label>`).join('');
  const install = standalone ? '<p class="hint">Running as an installed app.</p>'
    : deferredInstall ? '<button class="btn primary" data-act="install">Install on this device</button>'
    : '<p class="hint">To install: on iPhone tap Share, then Add to Home Screen. On Android open the browser menu and tap Install app.</p>';
  return `<header class="top"><h1>More</h1></header>
    <section class="card"><h2>Appearance</h2><div class="seg" role="radiogroup" aria-label="Theme" style="margin-top:12px">${themes}</div></section>
    <section class="card"><h2>Currency</h2><select id="cur" aria-label="Currency" style="margin-top:12px">${currencyOptions(s.currency)}</select><p class="hint">This only changes the symbol. Existing amounts are not converted.</p></section>
    <a class="card link-card" href="#/categories"><span>Categories</span>${ico('chev-r')}</a>
    <section class="card"><h2>Backup and transfer</h2>
      <p class="hint">${last} Your data lives only on this device. Save a file to keep a copy or move it to another device, then import it there.</p>
      <div class="btn-col">
        <button class="btn primary" data-act="export-json">${ico('download')} Save backup file</button>
        ${canShare ? `<button class="btn" data-act="share-json">${ico('share')} Share backup…</button>` : ''}
        <button class="btn" data-act="import">${ico('upload')} Import backup</button>
        <button class="btn" data-act="export-csv">${ico('table')} Export transactions (CSV)</button>
      </div>
      <input id="file" type="file" accept=".json,application/json" hidden></section>
    <section class="card"><h2>This device</h2>${install}<p class="hint">${ui.persisted ? 'Storage is protected from automatic clearing.' : 'The browser may clear storage if the device runs low on space. Installing the app and keeping backups avoids surprises.'}</p></section>
    <section class="card"><h2>Danger zone</h2><div class="btn-col"><button class="btn danger" data-act="erase">Erase all data</button></div></section>
    <p class="foot">Ledger v${C.VERSION} · works offline · no account, no tracking</p>`;
}

/* ---------- export / import ---------- */
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
async function exportJSON(share) {
  const name = `ledger-backup-${C.todayStr()}.json`;
  const blob = new Blob([JSON.stringify(C.makeBackup(data), null, 1)], { type: 'application/json' });
  if (share) {
    try { await navigator.share({ files: [new File([blob], name, { type: 'application/json' })], title: 'Ledger backup' }); }
    catch (e) { if (e.name !== 'AbortError') toast('Sharing failed. Use Save backup file instead.'); return; }
  } else download(blob, name);
  commit((d) => { d.settings.lastExport = Date.now(); });
  toast('Backup ready');
}
async function onFile(file) {
  if (!file) return;
  if (file.size > 25e6) return toast('That file is too large to be a Ledger backup.');
  try {
    const { data: inc, exportedAt } = C.parseBackup(await file.text());
    importSheet(inc, exportedAt);
  } catch (err) { toast(err.message); }
}

/* ---------- actions ---------- */
const acts = {
  close: () => dlg.close(),
  undo: () => { toast.undo?.(); toast.undo = null; $('#toast').classList.remove('show'); },
  month: (el) => { ui.month = C.shiftMonth(ui.month, +el.dataset.d); render(`[data-act="month"][data-d="${el.dataset.d}"]`); },
  filter: (el) => { ui.filter = el.dataset.v; render(`[data-act="filter"][data-v="${el.dataset.v}"]`); },
  fab: () => txSheet(),
  'add-tx': () => txSheet(),
  'edit-tx': (el) => txSheet(el.dataset.id),
  'del-tx': (el) => {
    const t = data.transactions.find((x) => x.id === el.dataset.id);
    if (!t) return;
    commit((d) => { d.transactions = d.transactions.filter((x) => x.id !== t.id); });
    dlg.close();
    toast('Transaction deleted', () => commit((d) => d.transactions.push(t)));
  },
  'add-entry': (el) => entrySheet({ kind: el.dataset.kind, pid: el.dataset.pid }),
  'edit-entry': (el) => entrySheet({ id: el.dataset.id }),
  'del-entry': (el) => {
    const e = data.entries.find((x) => x.id === el.dataset.id);
    if (!e) return;
    commit((d) => { d.entries = d.entries.filter((x) => x.id !== e.id); });
    dlg.close();
    toast('Entry deleted', () => commit((d) => d.entries.push(e)));
  },
  settle: (el) => {
    const e = data.entries.find((x) => x.id === el.dataset.id);
    if (!e) return;
    const was = !!e.done;
    const set = (v) => (d) => { const x = d.entries.find((y) => y.id === e.id); if (x) { x.done = v; C.stamp(x); } };
    commit(set(!was));
    toast(was ? 'Reopened' : 'Settled', () => commit(set(was)));
  },
  'set-budget': (el) => budgetSheet(el.dataset.id),
  'add-cat': () => catSheet(),
  'edit-cat': (el) => catSheet(el.dataset.id),
  'del-cat': (el) => {
    const c = data.categories.find((x) => x.id === el.dataset.id);
    if (!c) return;
    confirmSheet(`Delete ${c.name}?`, 'Its transactions move to Other. Its budget is removed.', 'Delete', () => commit((d) => C.removeCategory(d, c.id)));
  },
  'export-json': () => exportJSON(false),
  'share-json': () => exportJSON(true),
  'export-csv': () => download(new Blob([C.toCSV(data)], { type: 'text/csv' }), `ledger-transactions-${C.todayStr()}.csv`),
  import: () => $('#file').click(),
  'do-merge': () => { const inc = importSheet.pending; dlg.close(); replaceData(C.merge(data, inc)); toast('Merged'); },
  'do-replace': () => { const inc = importSheet.pending; dlg.close(); replaceData(inc); toast('Backup restored'); },
  erase: () => confirmSheet('Erase all data?', 'Everything on this device will be deleted. Save a backup first if you may want it back.', 'Erase everything', () => {
    const s = data.settings;
    const fresh = C.defaultData(s.currency);
    fresh.settings.theme = s.theme;
    replaceData(fresh);
    toast('All data erased');
  }),
  install: async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; render(); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el) acts[el.dataset.act]?.(el, e);
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'cur') commit((d) => { d.settings.currency = t.value; }, '#cur');
  else if (t.name === 'theme' && !dlg.contains(t)) commit((d) => { d.settings.theme = t.value; }, 'input[name="theme"]:checked');
  else if (t.id === 'file') { onFile(t.files[0]); t.value = ''; }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { ui.q = e.target.value; $('#txlist').innerHTML = txList(); }
});
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; if (data && route().tab === 'more') render(); });

/* ---------- start ---------- */
const REGION_CUR = { PK: 'PKR', US: 'USD', GB: 'GBP', AE: 'AED', SA: 'SAR', IN: 'INR', AU: 'AUD', CA: 'CAD', DE: 'EUR', FR: 'EUR', IT: 'EUR', ES: 'EUR', NL: 'EUR' };
function guessCurrency() {
  try { return REGION_CUR[new Intl.Locale(navigator.language).region] || 'PKR'; } catch { return 'PKR'; }
}

(async function init() {
  const stored = await loadStored();
  data = stored || C.defaultData(guessCurrency());
  if (!stored) persist();
  render();
  navigator.storage?.persist?.().then((v) => { ui.persisted = v; }, () => {});
  if (!stored) welcomeSheet();
  const add = new URLSearchParams(location.search).get('add');
  if (add) {
    txSheet(null, add === 'income' ? 'income' : 'expense');
    history.replaceState(null, '', location.pathname + location.hash);
  }
})();

if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));