// Pure logic. No DOM, no storage. The app and the tests both import this file.
// Money is always an integer in minor units (cents), so 0.1 + 0.2 never bites.

export const VERSION = 1;

// How each debt entry moves the balance with a person. Positive = they owe me.
export const KINDS = { lent: 1, paid_back: 1, got_back: -1, borrowed: -1 };
export const KIND_LABEL = {
  lent: 'You lent',
  borrowed: 'You borrowed',
  got_back: 'They paid you',
  paid_back: 'You paid them',
};

export const PALETTE = [
  '#34D399', '#60A5FA', '#F59E0B', '#F472B6', '#A78BFA',
  '#F87171', '#2DD4BF', '#FB923C', '#94A3B8', '#A3E635',
];

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
export const stamp = (o) => ((o.u = Date.now()), o);

export function defaultData(currency = 'PKR') {
  const mk = (id, name, kind, i) => ({ id, name, kind, color: PALETTE[i % PALETTE.length], u: 0 });
  const exp = [
    ['food', 'Food & dining'], ['groceries', 'Groceries'], ['transport', 'Transport'],
    ['bills', 'Bills & utilities'], ['rent', 'Rent'], ['health', 'Health'],
    ['shopping', 'Shopping'], ['education', 'Education'], ['fun', 'Fun'], ['other', 'Other'],
  ];
  const inc = [['salary', 'Salary'], ['freelance', 'Freelance'], ['gift', 'Gifts'], ['other_in', 'Other income']];
  return {
    v: VERSION,
    settings: { currency, theme: 'auto', lastExport: 0, created: Date.now() },
    categories: [
      ...exp.map(([id, n], i) => mk(id, n, 'expense', i)),
      ...inc.map(([id, n], i) => mk(id, n, 'income', i)),
    ],
    transactions: [], // {id,type,amount,cat,date,note,u}
    budgets: {}, // categoryId -> monthly limit
    people: [], // {id,name,phone,u}
    entries: [], // {id,pid,kind,amount,date,note,u}
  };
}

/* ---------- money ---------- */

// "1,250.50" -> 125050. Returns null when it is not a usable number.
export function parseMoney(input) {
  const s = String(input ?? '').replace(/[,\s]/g, '');
  const m = /^(\d*)\.?(\d*)$/.exec(s);
  if (!m || (m[1] === '' && m[2] === '')) return null;
  const frac = (m[2] + '000').slice(0, 3);
  let minor = Number(m[1] || 0) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) minor += 1;
  return Number.isSafeInteger(minor) ? minor : null;
}

export const toInput = (minor) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));

const fmts = new Map();
function nf(locale, cur, whole, compact) {
  const key = [locale, cur, whole, compact].join('|');
  let f = fmts.get(key);
  if (!f) {
    const opts = compact
      ? { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 1 }
      : { style: 'currency', currency: cur, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 };
    f = new Intl.NumberFormat(locale, opts);
    fmts.set(key, f);
  }
  return f;
}
export function formatMoney(minor, cur, { locale, compact = false } = {}) {
  return nf(locale, cur, minor % 100 === 0, compact).format(minor / 100);
}
export function currencySymbol(cur, locale) {
  return nf(locale, cur, true, false).formatToParts(0).find((p) => p.type === 'currency')?.value ?? cur;
}

/* ---------- dates ---------- */

const p2 = (n) => String(n).padStart(2, '0');
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const monthKey = (s) => s.slice(0, 7);
export function shiftMonth(mk, n) {
  let [y, m] = mk.split('-').map(Number);
  m += n - 1;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return `${y}-${p2(m + 1)}`;
}
export const isDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && todayStr(new Date(s + 'T00:00:00')) === s;
const at = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(y, m - 1, 1); };
export const monthLabel = (mk, locale) => at(mk).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
export const monthShort = (mk, locale) => at(mk).toLocaleDateString(locale, { month: 'short' });
export function dayLabel(s, today = todayStr(), locale) {
  if (s === today) return 'Today';
  const [y, m, d] = today.split('-').map(Number);
  if (s === todayStr(new Date(y, m - 1, d - 1))) return 'Yesterday';
  const [sy, sm, sd] = s.split('-').map(Number);
  return new Date(sy, sm - 1, sd).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}
export const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.u || 0) - (a.u || 0);

/* ---------- numbers behind the screens ---------- */

export function monthTotals(txs, mk) {
  let inc = 0, exp = 0;
  for (const t of txs) if (t.date.startsWith(mk)) t.type === 'income' ? (inc += t.amount) : (exp += t.amount);
  return { inc, exp };
}

export function spendByCat(txs, mk) {
  const m = new Map();
  for (const t of txs) if (t.type === 'expense' && t.date.startsWith(mk)) m.set(t.cat, (m.get(t.cat) || 0) + t.amount);
  return [...m].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
}

export function monthlySeries(txs, endMk, n = 6) {
  const keys = Array.from({ length: n }, (_, i) => shiftMonth(endMk, i - (n - 1)));
  const out = new Map(keys.map((mk) => [mk, { mk, inc: 0, exp: 0 }]));
  for (const t of txs) {
    const row = out.get(monthKey(t.date));
    if (row) t.type === 'income' ? (row.inc += t.amount) : (row.exp += t.amount);
  }
  return keys.map((k) => out.get(k));
}

export function balances(entries) {
  const b = {};
  for (const e of entries) if (!e.done) b[e.pid] = (b[e.pid] || 0) + KINDS[e.kind] * e.amount;
  return b;
}
export function debtTotals(entries) {
  let owed = 0, owe = 0;
  for (const v of Object.values(balances(entries))) v > 0 ? (owed += v) : (owe -= v);
  return { owed, owe };
}

// Open entries only. lent and borrowed with the same person cancel into one net figure.
export function personSummary(entries, pid) {
  let lent = 0, borrowed = 0;
  for (const e of entries) {
    if (e.pid !== pid || e.done) continue;
    KINDS[e.kind] > 0 ? (lent += e.amount) : (borrowed += e.amount);
  }
  return { lent, borrowed, net: lent - borrowed };
}

export function budgetRows(d, mk) {
  const spent = Object.fromEntries(spendByCat(d.transactions, mk).map((r) => [r.cat, r.amount]));
  const rows = d.categories
    .filter((c) => c.kind === 'expense')
    .map((c) => ({ cat: c, limit: d.budgets[c.id] || 0, spent: spent[c.id] || 0 }));
  const limited = rows.filter((r) => r.limit > 0);
  return {
    rows,
    totalLimit: limited.reduce((s, r) => s + r.limit, 0),
    spentLimited: limited.reduce((s, r) => s + r.spent, 0),
    unbudgeted: rows.filter((r) => !r.limit).reduce((s, r) => s + r.spent, 0),
  };
}

/* ---------- edits that touch several lists ---------- */

export function removeCategory(d, id) {
  const c = d.categories.find((x) => x.id === id);
  if (!c || id === 'other' || id === 'other_in') return false;
  const fallback = c.kind === 'expense' ? 'other' : 'other_in';
  for (const t of d.transactions) if (t.cat === id) { t.cat = fallback; t.u = Date.now(); }
  delete d.budgets[id];
  d.categories = d.categories.filter((x) => x.id !== id);
  return true;
}
export function removePerson(d, id) {
  d.people = d.people.filter((p) => p.id !== id);
  d.entries = d.entries.filter((e) => e.pid !== id);
}

/* ---------- backup files ---------- */

const isMoney = (n) => Number.isSafeInteger(n) && n > 0;
const str = (x, max = 120) => (typeof x === 'string' ? x.slice(0, max) : '');

// Rebuilds a clean data object from untrusted input, or throws a readable error.
export function clean(d) {
  const bad = (m) => { throw new Error(m); };
  if (!d || typeof d !== 'object') bad('The backup has no data in it.');
  const list = (k) => (Array.isArray(d[k]) ? d[k] : bad(`The backup is missing its ${k} list.`));
  const s = d.settings || {};
  const out = defaultData(/^[A-Z]{3}$/.test(s.currency) ? s.currency : 'PKR');
  out.categories = [];
  out.settings.theme = ['auto', 'light', 'dark'].includes(s.theme) ? s.theme : 'auto';
  out.settings.lastExport = Number(s.lastExport) || 0;
  out.settings.created = Number(s.created) || Date.now();

  const seen = new Set();
  const once = (id, what) => {
    if (typeof id !== 'string' || !id) bad(`A ${what} has no id.`);
    if (seen.has(what + id)) bad(`Two ${what}s share the id "${id}".`);
    seen.add(what + id);
  };
  const u = (x) => (Number.isFinite(x.u) ? x.u : 0);

  list('categories').forEach((c, i) => {
    once(c?.id, 'category');
    if (c.kind !== 'expense' && c.kind !== 'income') bad(`Category ${i + 1} has an unknown kind.`);
    out.categories.push({
      id: c.id, name: str(c.name, 40) || 'Untitled', kind: c.kind,
      color: /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : PALETTE[8], u: u(c),
    });
  });
  for (const [id, name, kind] of [['other', 'Other', 'expense'], ['other_in', 'Other income', 'income']]) {
    if (!out.categories.some((c) => c.id === id)) out.categories.push({ id, name, kind, color: PALETTE[8], u: 0 });
  }
  const cat = new Map(out.categories.map((c) => [c.id, c]));

  list('transactions').forEach((t, i) => {
    once(t?.id, 'transaction');
    const n = i + 1;
    if (t.type !== 'expense' && t.type !== 'income') bad(`Transaction ${n} has an unknown type.`);
    if (!isMoney(t.amount)) bad(`Transaction ${n} has an invalid amount.`);
    if (!isDate(t.date)) bad(`Transaction ${n} has an invalid date.`);
    const ok = cat.get(t.cat)?.kind === t.type;
    out.transactions.push({
      id: t.id, type: t.type, amount: t.amount, date: t.date, note: str(t.note), u: u(t),
      cat: ok ? t.cat : t.type === 'expense' ? 'other' : 'other_in',
    });
  });

  const ppl = new Set();
  list('people').forEach((p) => {
    once(p?.id, 'person');
    ppl.add(p.id);
    out.people.push({ id: p.id, name: str(p.name, 40) || 'Unnamed', phone: str(p.phone, 24), u: u(p) });
  });
  list('entries').forEach((e, i) => {
    once(e?.id, 'entry');
    const n = i + 1;
    if (!(e.kind in KINDS)) bad(`Debt entry ${n} has an unknown kind.`);
    if (!ppl.has(e.pid)) bad(`Debt entry ${n} points to a person who is not in the backup.`);
    if (!isMoney(e.amount)) bad(`Debt entry ${n} has an invalid amount.`);
    if (!isDate(e.date)) bad(`Debt entry ${n} has an invalid date.`);
    out.entries.push({ id: e.id, pid: e.pid, kind: e.kind, amount: e.amount, date: e.date, note: str(e.note), done: e.done === true, u: u(e) });
  });

  if (d.budgets && typeof d.budgets === 'object') {
    for (const [k, v] of Object.entries(d.budgets)) if (cat.get(k)?.kind === 'expense' && isMoney(v)) out.budgets[k] = v;
  }
  return out;
}

export function parseBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  if (!raw || raw.app !== 'ledger') throw new Error('That file is not a Ledger backup.');
  if (!(raw.v >= 1 && raw.v <= VERSION)) throw new Error('This backup is from a newer version of Ledger. Update the app first.');
  return { data: clean(raw.data), exportedAt: raw.exportedAt };
}

export const makeBackup = (data) => ({ app: 'ledger', v: VERSION, exportedAt: new Date().toISOString(), data });

// Adds and updates records by id (newer `u` wins). Never deletes anything.
export function merge(cur, inc) {
  const out = structuredClone(cur);
  for (const k of ['categories', 'transactions', 'people', 'entries']) {
    const map = new Map(out[k].map((x) => [x.id, x]));
    for (const x of inc[k]) {
      const o = map.get(x.id);
      if (!o) { out[k].push(structuredClone(x)); }
      else if ((x.u || 0) > (o.u || 0)) Object.assign(o, structuredClone(x));
    }
  }
  for (const [k, v] of Object.entries(inc.budgets)) if (!(k in out.budgets)) out.budgets[k] = v;
  return out;
}

const cell = (v) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCSV(d) {
  const names = Object.fromEntries(d.categories.map((c) => [c.id, c.name]));
  const rows = [['Date', 'Type', 'Category', 'Amount', 'Note']];
  for (const t of [...d.transactions].sort(byDateDesc)) {
    rows.push([t.date, t.type, names[t.cat] || t.cat, (t.amount / 100).toFixed(2), t.note]);
  }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}