/* Klubnika_ZF — shared core: config, Supabase client, i18n, helpers */
const KZ_CONFIG = {
  url: 'https://uopbturyipkbarnbtitb.supabase.co',
  key: 'sb_publishable_65IeeyGKgk1obfJ1RPyq3w_oV7XSN-D', // publishable key: safe in the app, data is protected by RLS
  phoneDomain: 'phone.klubnika-zf.app'
};

const sb = supabase.createClient(KZ_CONFIG.url, KZ_CONFIG.key, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'kz-auth' }
});

/* ---------- language ---------- */
let LANG = localStorage.getItem('kz-lang') || 'tg';
if (!I18N[LANG]) LANG = 'tg';
document.documentElement.lang = LANG;
const t = (k) => (I18N[LANG] && I18N[LANG][k]) || I18N.tg[k] || k;
function setLang(l) {
  LANG = l; localStorage.setItem('kz-lang', l); document.documentElement.lang = l;
  if (window.onLangChange) window.onLangChange();
}
/* localized DB field: loc(product,'name') -> name_ru / name_en with fallback to name_tg */
const loc = (o, f) => (o && (o[f + '_' + LANG] || o[f + '_tg'])) || '';

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (Number(n) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ' + t('currency');
const fmtDate = (d, withTime) => {
  if (!d) return '';
  const x = new Date(d);
  return x.toLocaleDateString(LANG === 'en' ? 'en-GB' : 'ru-RU') + (withTime ? ' ' + x.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '');
};
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

/* phone normalisation: +992 XX XXX XX XX */
function normPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 9) d = '992' + d;
  return d;
}
const validPhone = (p) => /^992\d{9}$/.test(normPhone(p));
const prettyPhone = (p) => { const d = normPhone(p); return d.length === 12 ? `+${d.slice(0,3)} ${d.slice(3,5)} ${d.slice(5,8)} ${d.slice(8,10)} ${d.slice(10)}` : (p || ''); };
const phoneEmail = (p) => normPhone(p) + '@' + KZ_CONFIG.phoneDomain;

function toast(msg, bad) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.toggle('bad', !!bad); el.classList.add('show');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function errText(e) {
  const m = (e && (e.message || e.error_description || e)) + '';
  if (/Failed to fetch|NetworkError|network|Load failed/i.test(m)) return t('err_net') + ' ' + t('err_net_hint');
  if (/Invalid login/i.test(m)) return t('err_login');
  if (/already registered|already exists/i.test(m)) return t('err_exists');
  if (/RATE_LIMIT/.test(m)) return t('err_rate');
  if (/PRODUCT_UNAVAILABLE|BAD_VARIANT/.test(m)) return t('err_unavail');
  if (/BAD_COUPON/.test(m)) return t('coupon_bad');
  if (/BAD_ZONE|ZONE_REQUIRED/.test(m)) return t('err_zone');
  if (/BAD_DATE/.test(m)) return t('err_date');
  return t('err_generic') + (m && m !== 'undefined' ? ' (' + m.slice(0, 80) + ')' : '');
}

function modal(html, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  onMount && onMount(bg.firstElementChild, close);
  return close;
}

async function busy(btn, fn) {
  if (btn.disabled) return;
  const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = old; }
}

/* ---------- icons (stroke svg) ---------- */
const I = {
  bag: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" stroke="currentColor" aria-hidden="true"><path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>',
  home: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke="currentColor" aria-hidden="true"><path d="M3 11 12 4l9 7v9H3z"/></svg>',
  grid: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke="currentColor" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  heart: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke="currentColor" aria-hidden="true"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z"/></svg>',
  heartF: '<svg width="20" height="20" viewBox="0 0 24 24" fill="#E63946" stroke="#E63946" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z"/></svg>',
  user: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A2518" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 5 8 12l7 7"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7A5A4E" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  bolt: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>',
  trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4A2518" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  pin: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#A11D2B" stroke-width="1.8" aria-hidden="true"><path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  ticket: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#A11D2B" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 9V5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6Z"/></svg>',
  check: '<svg width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  berry: `<svg class="berry" width="110" height="122" viewBox="0 0 120 132" aria-hidden="true"><path d="M60 30C28 30 10 52 14 78s28 48 46 50c18-2 42-24 46-50S92 30 60 30Z" fill="#E63946"/><path d="M14 70c16-8 30 4 46-4s32 6 46-2V52C96 36 80 30 60 30S24 36 14 52Z" fill="#4A2518"/><path d="M60 30c-8-12-20-16-30-12 10 4 18 10 30 12Zm0 0c8-12 20-16 30-12-10 4-18 10-30 12Z" fill="#4D873F"/><path d="M60 30c-2-10 0-20 6-26" stroke="#4D873F" stroke-width="3" fill="none" stroke-linecap="round"/><g fill="#FFF9F2"><circle cx="44" cy="92" r="2.4"/><circle cx="62" cy="104" r="2.4"/><circle cx="80" cy="90" r="2.4"/><circle cx="54" cy="80" r="2.4"/><circle cx="72" cy="114" r="2.4"/></g></svg>`,
  miniBerry: '<svg width="34" height="34" viewBox="0 0 120 132" aria-hidden="true"><path d="M60 30C28 30 10 52 14 78s28 48 46 50c18-2 42-24 46-50S92 30 60 30Z" fill="#E63946"/><path d="M14 70c16-8 30 4 46-4s32 6 46-2V52C96 36 80 30 60 30S24 36 14 52Z" fill="#4A2518"/><path d="M60 30c-8-12-20-16-30-12 10 4 18 10 30 12Zm0 0c8-12 20-16 30-12-10 4-18 10-30 12Z" fill="#4D873F"/></svg>'
};

const STATUSES = ['received', 'confirmed', 'preparing', 'ready', 'on_delivery', 'delivered'];
const stPill = (s) => `<span class="pill st-${s}">${esc(t('st_' + s))}</span>`;

/* connection check: tells whether the phone can reach the server at all */
async function pingServer() {
  const ctl = 'AbortController' in window ? new AbortController() : null;
  const timer = ctl && setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch(KZ_CONFIG.url + '/rest/v1/business_settings?select=id&limit=1', { headers: { apikey: KZ_CONFIG.key }, cache: 'no-store', signal: ctl?.signal });
    clearTimeout(timer);
    return r.ok ? 'ok' : 'http ' + r.status;
  } catch (e) { clearTimeout(timer); return e && e.name === 'AbortError' ? 'timeout' : String(e && e.message || e); }
}

/* change own name / phone (login) / password through the server */
async function updateAccount(fields) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error('AUTH_REQUIRED');
  let r;
  try {
    r = await fetch(KZ_CONFIG.url + '/functions/v1/account', {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KZ_CONFIG.key, Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify(fields)
    });
  } catch (e) { throw new Error('Failed to fetch'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'FAILED');
  await sb.auth.refreshSession().catch(() => {});
  return true;
}
function accountErr(e) {
  const m = (e && e.message) || '';
  return m === 'EXISTS' ? t('err_exists') : m === 'BAD_PHONE' ? t('err_phone') : m === 'BAD_PASSWORD' ? t('err_pass') : m === 'BAD_NAME' ? t('err_name') : errText(e);
}

/* business settings cache */
let SETTINGS = { business_name: 'Klubnika_ZF' };
async function loadSettings() {
  const { data } = await sb.from('business_settings').select('*').eq('id', 1).maybeSingle();
  if (data) SETTINGS = data;
  return SETTINGS;
}
const logoHtml = () => `<img src="${esc(SETTINGS.logo_url || 'https://images.unsplash.com/photo-1559715745-e1b33a271c8f?w=160&h=160&q=80&auto=format&fit=crop')}" alt="${esc(SETTINGS.business_name)}">`;
const imgOr = (url, alt) => url ? `<img src="${esc(url)}" alt="${esc(alt || '')}" loading="lazy">` : `<div class="ph-empty">${I.miniBerry}</div>`;
