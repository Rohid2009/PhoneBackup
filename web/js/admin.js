/* Klubnika_ZF — Admin Panel */
const A = { user: null, cats: [], products: [], zones: [], couriers: [], tab: 'dash', chan: null, orderFilter: { q: '', st: '', d: '' } };
const main = () => $('#main');
const val = (el) => (el.value || '').trim();
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));
const dtLocal = (d) => (d ? new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const isoOrNull = (v) => (v ? new Date(v).toISOString() : null);
const fail = (error) => { if (error) { console.error(error); toast(errText(error), true); return true; } return false; };

/* ---------- image upload (resized on the device, stored in Supabase Storage) ---------- */
async function shrink(file, max = 1400) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('type');
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', 0.86));
}
async function upload(file, folder) {
  const blob = await shrink(file);
  const path = `${folder}/${uuid()}.jpg`;
  const { error } = await sb.storage.from('media').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
}
function pickFiles(multiple) {
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp'; i.multiple = !!multiple; i.onchange = () => res([...i.files]); i.click(); });
}

/* ---------- boot / auth ---------- */
async function aboot() {
  window.onLangChange = () => { if (A.user) { shell(); show(A.tab); } else loginView(); };
  await loadSettings().catch(() => {});
  const { data: { session } } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((e) => setTimeout(() => { if (e === 'SIGNED_OUT') location.reload(); }, 0));
  if (!session) return loginView();
  await enter(session.user);
}
function loginView(msg) {
  $('#root').innerHTML = `<form class="page" id="al" style="max-width:420px;margin:0 auto;min-height:100vh;justify-content:center;gap:18px" novalidate>
    <div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px"><div class="logo" style="width:80px;height:80px;border-radius:40px">${logoHtml()}</div>
    <h1 class="serif" style="font-size:34px">${esc(SETTINGS.business_name || 'Klubnika_ZF')}</h1><p class="muted" style="margin:0">${esc(t('a_panel'))}</p></div>
    <label class="field">${esc(t('phone'))}<input class="input" name="phone" type="tel" autocomplete="username"></label>
    <label class="field">${esc(t('password'))}<input class="input" name="pass" type="password" autocomplete="current-password"></label>
    <p class="err-text" id="aerr" role="alert">${esc(msg || '')}</p>
    <button class="btn btn-red" id="ago">${esc(t('do_login'))}</button>
    <div class="seg">${[['tg', 'TJ'], ['ru', 'RU'], ['en', 'EN']].map(([k, n]) => `<button type="button" class="${LANG === k ? 'on' : ''}" onclick="setLang('${k}')">${n}</button>`).join('')}</div></form>`;
  $('#al').onsubmit = (e) => { e.preventDefault(); busy($('#ago'), async () => {
    const f = $('#al');
    if (!validPhone(f.phone.value)) return ($('#aerr').textContent = t('err_phone'));
    const { data, error } = await sb.auth.signInWithPassword({ email: phoneEmail(f.phone.value), password: f.pass.value });
    if (error) return ($('#aerr').textContent = errText(error));
    await enter(data.user);
  }); };
}
async function enter(user) {
  const { data: prof } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (prof?.role !== 'admin') { await sb.auth.signOut(); return loginView(t('a_no_access')); }
  A.user = user; A.profile = prof;
  await refreshRefs();
  shell(); show(location.hash.slice(2) || 'dash');
  A.chan = sb.channel('admin-orders').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (p) => {
    beep(); toast(t('a_new_order_alert') + ' #' + p.new.number);
    if ('Notification' in window && Notification.permission === 'granted') { try { new Notification(t('a_new_order_alert'), { body: '#' + p.new.number + ' · ' + money(p.new.total) }); } catch (_) {} }
    if (A.tab === 'orders' || A.tab === 'dash') show(A.tab);
  }).subscribe();
  if ('Notification' in window && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (_) {} }
}
function beep() { try { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(.2, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .6); o.start(); o.stop(c.currentTime + .6); } catch (_) {} }
async function refreshRefs() {
  const [c, p, z, k] = await Promise.all([
    sb.from('categories').select('*').order('sort'), sb.from('products').select('*').order('sort').order('created_at', { ascending: false }),
    sb.from('delivery_zones').select('*').order('sort'), sb.from('couriers').select('*').order('name')]);
  A.cats = c.data || []; A.products = p.data || []; A.zones = z.data || []; A.couriers = k.data || [];
}
const TABS = [['dash', 'a_dash'], ['orders', 'a_orders'], ['products', 'a_products'], ['customers', 'a_customers'], ['promos', 'a_promos'], ['delivery', 'a_delivery'], ['settings', 'a_settings'], ['logs', 'a_logs']];
function shell() {
  $('#root').innerHTML = `<div class="adm"><aside class="no-print">
    <div class="brandbox" style="display:flex;align-items:center;gap:10px;padding:0 6px 18px"><div class="logo" style="width:40px;height:40px">${logoHtml()}</div>
      <div><p style="margin:0;font-family:var(--serif);font-size:22px;font-weight:700;color:var(--cream)">${esc(SETTINGS.business_name || 'Klubnika_ZF')}</p><p style="margin:0;font-size:11px;color:var(--pink)">${esc(t('a_panel'))}</p></div></div>
    ${TABS.map(([k, l]) => `<button class="nav" data-tab="${k}">${esc(t(l))}</button>`).join('')}
    <div style="flex:1"></div>
    <div class="seg brandbox" style="background:rgba(255,255,255,.08)">${[['tg', 'TJ'], ['ru', 'RU'], ['en', 'EN']].map(([k, n]) => `<button class="${LANG === k ? 'on' : ''}" style="color:${LANG === k ? 'var(--choc)' : '#F5E9DD'}" onclick="setLang('${k}')">${n}</button>`).join('')}</div>
    <button class="nav" id="shop">← ${esc(SETTINGS.business_name || 'Klubnika_ZF')}</button>
    <button class="nav" id="out">⎋ ${esc(t('logout'))}</button></aside><main id="main"></main></div>`;
  $$('[data-tab]').forEach((b) => b.onclick = () => show(b.dataset.tab));
  $('#out').onclick = () => sb.auth.signOut();
  $('#shop').onclick = () => { if (window.KZ_EMBED) { location.hash = '#/profile'; location.reload(); } else location.href = 'index.html'; };
}
function show(tab) {
  if (!TABS.find(([k]) => k === tab)) tab = 'dash';
  A.tab = tab; history.replaceState(null, '', '#/' + tab);
  $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  main().innerHTML = `<div class="skel" style="height:60px"></div><div class="skel" style="height:300px"></div>`;
  ({ dash: vDash, orders: vOrders, products: vProducts, customers: vCustomers, promos: vPromos, delivery: vDelivery, settings: vSettings, logs: vLogs })[tab]()
    .catch((e) => { console.error(e); main().innerHTML = `<div class="empty">${esc(errText(e))}</div>`; });
}

/* ---------- Dashboard ---------- */
async function vDash() {
  const [{ data: d, error }, { data: recent }] = await Promise.all([
    sb.rpc('admin_dashboard'), sb.from('orders').select('id,number,customer_name,phone,delivery_date,delivery_time,total,status').order('created_at', { ascending: false }).limit(6)]);
  if (fail(error)) return;
  const days = []; for (let i = 13; i >= 0; i--) { const x = new Date(); x.setDate(x.getDate() - i); days.push(x.toISOString().slice(0, 10)); }
  const byDay = Object.fromEntries((d.by_day || []).map((r) => [r.d, Number(r.s)]));
  const mx = Math.max(1, ...days.map((k) => byDay[k] || 0));
  main().innerHTML = `<div><h1>${esc(t('a_dash'))}</h1><p class="muted" style="margin:2px 0 0;font-size:13px">${esc(t('a_sample'))}</p></div>
    <div class="kpis"><div class="kpi"><p>${esc(t('a_today'))}</p><b>${money(d.today)}</b></div><div class="kpi"><p>${esc(t('a_week'))}</p><b>${money(d.week)}</b></div>
      <div class="kpi"><p>${esc(t('a_month'))}</p><b>${money(d.month)}</b></div><div class="kpi" style="background:var(--choc);color:var(--cream)"><p style="color:var(--beige)">${esc(t('a_revenue'))}</p><b>${money(d.revenue)}</b></div></div>
    <div class="kpis"><div class="kpi"><p>${esc(t('a_all_orders'))}</p><b>${d.orders}</b></div><div class="kpi"><p>${esc(t('a_new'))}</p><b style="color:var(--red-text)">${d.new}</b></div>
      <div class="kpi"><p>${esc(t('a_done'))}</p><b style="color:var(--green-text)">${d.done}</b></div><div class="kpi"><p>${esc(t('a_cancelled'))}</p><b style="color:#5C4A42">${d.cancelled}</b></div></div>
    <div class="cols"><div class="panel wide"><h2 style="font-size:15px;margin-bottom:14px">${esc(t('a_chart'))}</h2>
        <div class="chart" role="img" aria-label="${esc(t('a_chart'))}">${days.map((k) => `<div style="height:${((byDay[k] || 0) / mx) * 100}%" title="${k}: ${money(byDay[k] || 0)}"></div>`).join('')}</div>
        <div class="chart-l">${days.map((k) => `<span>${k.slice(8)}</span>`).join('')}</div></div>
      <div class="panel"><h2 style="font-size:15px;margin-bottom:12px">${esc(t('a_top'))}</h2>
        ${(d.top || []).length ? d.top.map((x, i) => `<div style="display:flex;gap:10px;align-items:center;padding:8px 0;font-size:13px;border-bottom:1px solid var(--beige)"><b style="color:var(--red-text);width:18px">${i + 1}</b><span style="flex:1;font-weight:600">${esc(x.product_name)}</span><span class="muted">${x.qty}</span></div>`).join('') : '<p class="muted">—</p>'}</div></div>
    <div class="panel"><div class="sec-h" style="margin-bottom:6px"><h2 style="font-size:15px">${esc(t('a_recent'))}</h2><a href="#/orders" onclick="show('orders');return false">${esc(t('all'))}</a></div>
      <div class="tbl-wrap">${ordersTable(recent || [])}</div></div>`;
  bindOrderRows();
}
function ordersTable(rows) {
  if (!rows.length) return `<p class="muted">—</p>`;
  return `<table class="tbl"><thead><tr><th>№</th><th>${esc(t('a_customer'))}</th><th>${esc(t('a_received'))}</th><th>${esc(t('a_amount'))}</th><th>${esc(t('a_status'))}</th></tr></thead><tbody>
    ${rows.map((o) => `<tr class="click" data-oid="${o.id}" tabindex="0"><td><b>#${esc(o.number)}</b></td><td>${esc(o.customer_name)}<br><span class="muted" style="font-size:11px">${esc(prettyPhone(o.phone))}</span></td>
      <td>${fmtDate(o.delivery_date)} ${esc(o.delivery_time)}</td><td><b>${money(o.total)}</b></td><td>${stPill(o.status)}</td></tr>`).join('')}</tbody></table>`;
}
function bindOrderRows() { $$('[data-oid]').forEach((r) => { r.onclick = () => orderModal(r.dataset.oid); r.onkeydown = (e) => { if (e.key === 'Enter') orderModal(r.dataset.oid); }; }); }

/* ---------- Orders ---------- */
async function vOrders() {
  const f = A.orderFilter;
  let q = sb.from('orders').select('id,number,customer_name,phone,delivery_date,delivery_time,total,status,payment_method,created_at').order('created_at', { ascending: false }).limit(200);
  if (f.st) q = q.eq('status', f.st);
  if (f.d) q = q.eq('delivery_date', f.d);
  if (f.q) { const s = f.q.replace(/[%,()]/g, ''); q = q.or(`number.ilike.%${s}%,customer_name.ilike.%${s}%,phone.ilike.%${normPhone(s) || s}%`); }
  const { data, error } = await q; if (fail(error)) return;
  main().innerHTML = `<h1>${esc(t('a_orders'))}</h1>
    <form class="toolbar" id="of"><input class="input" name="q" placeholder="${esc(t('a_search'))}" value="${esc(f.q)}">
      <select class="input" name="st"><option value="">${esc(t('a_all_status'))}</option>${[...STATUSES, 'cancelled'].map((s) => `<option value="${s}" ${f.st === s ? 'selected' : ''}>${esc(t('st_' + s))}</option>`).join('')}</select>
      <input class="input" type="date" name="d" value="${esc(f.d)}" style="flex:0 1 170px"><button class="btn btn-choc btn-sm">${esc(t('apply'))}</button></form>
    <div class="panel tbl-wrap">${ordersTable(data || [])}</div>`;
  $('#of').onsubmit = (e) => { e.preventDefault(); const x = e.target; A.orderFilter = { q: val(x.q), st: x.st.value, d: x.d.value }; vOrders(); };
  bindOrderRows();
}
async function orderModal(id) {
  const [{ data: o }, { data: items }, { data: hist }] = await Promise.all([
    sb.from('orders').select('*').eq('id', id).single(), sb.from('order_items').select('*').eq('order_id', id),
    sb.from('order_status_history').select('*, profiles(full_name)').eq('order_id', id).order('created_at')]);
  if (!o) return;
  const zone = A.zones.find((z) => z.id === o.zone_id);
  modal(`<div class="print-area" style="display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2 class="serif" style="font-size:28px">#${esc(o.number)}</h2>${stPill(o.status)}</div>
      <div style="font-size:13px;line-height:1.7"><b>${esc(o.customer_name)}</b> · <a href="tel:+${esc(normPhone(o.phone))}" style="color:var(--red-text);font-weight:700">${esc(prettyPhone(o.phone))}</a><br>
        ${esc(o.address)}${o.lat ? ` · <a target="_blank" rel="noopener" style="color:var(--red-text)" href="https://www.google.com/maps?q=${o.lat},${o.lng}">${esc(t('map_open'))}</a>` : ''}${zone ? ' · ' + esc(loc(zone, 'name')) : ''}<br>
        ${esc(t('when'))}: <b>${fmtDate(o.delivery_date)}, ${esc(o.delivery_time)}</b><br>${esc(t('pay'))}: ${esc(t(o.payment_method === 'cash' ? 'pay_cash' : 'pay_online'))}
        ${o.greeting ? `<br>${esc(t('greeting'))}: «${esc(o.greeting)}»` : ''}${o.comment ? `<br>${esc(t('comment'))}: ${esc(o.comment)}` : ''}</div>
      <div style="border-radius:14px;background:#fff;padding:12px;font-size:13px;display:flex;flex-direction:column;gap:8px">
        ${(items || []).map((i) => `<div class="sumrow" style="color:var(--choc)"><span>${esc(i.product_name)} × ${i.qty}${i.variant_names ? ' · ' + esc(i.variant_names) : ''}</span><b>${money(i.line_total)}</b></div>`).join('')}
        <div class="sumrow"><span>${esc(t('delivery'))}</span><span>${money(o.delivery_fee)}</span></div>
        ${Number(o.discount) ? `<div class="sumrow"><span>${esc(t('discount'))} ${esc(o.coupon_code || '')}</span><span>−${money(o.discount)}</span></div>` : ''}
        <div class="sumrow total"><span>${esc(t('total'))}</span><b>${money(o.total)}</b></div></div></div>
    <div class="no-print" style="display:flex;flex-direction:column;gap:12px">
      ${o.status === 'received' ? `<div class="row"><button class="btn btn-green" id="acc">${esc(t('a_accept'))}</button><button class="btn btn-ghost-red" id="rej">${esc(t('a_reject'))}</button></div>` : ''}
      <div class="row"><label class="field">${esc(t('a_status'))}<select class="input" id="ost">${[...STATUSES, 'cancelled'].map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${esc(t('st_' + s))}</option>`).join('')}</select></label>
        <label class="field">${esc(t('a_courier'))}<select class="input" id="ocr"><option value="">${esc(t('a_no_courier'))}</option>${A.couriers.filter((c) => c.is_active || c.id === o.courier_id).map((c) => `<option value="${c.id}" ${o.courier_id === c.id ? 'selected' : ''}>${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</option>`).join('')}</select></label></div>
      <label class="field">${esc(t('a_note'))}<textarea class="input" id="onote" placeholder="${esc(t('a_note_ph'))}">${esc(o.internal_note || '')}</textarea></label>
      <div class="row"><button class="btn btn-red" id="osave">${esc(t('save'))}</button><button class="btn btn-ghost" id="oprint">${esc(t('a_print'))}</button></div>
      <div style="font-size:12px;line-height:1.8" class="muted"><b style="color:var(--choc)">${esc(t('a_history'))}</b><br>${(hist || []).map((h) => `${fmtDate(h.created_at, true)} — ${esc(t('st_' + h.status))}${h.profiles?.full_name ? ' · ' + esc(h.profiles.full_name) : ''}${h.note ? ' · ' + esc(h.note) : ''}`).join('<br>')}</div></div>`,
  (m, close) => {
    const setSt = async (st) => { const { error } = await sb.rpc('admin_set_order_status', { p_order: id, p_status: st, p_note: null }); if (fail(error)) return false; return true; };
    $('#acc', m) && ($('#acc', m).onclick = (e) => busy(e.currentTarget, async () => { if (await setSt('confirmed')) { close(); toast(t('saved')); show(A.tab); } }));
    $('#rej', m) && ($('#rej', m).onclick = (e) => busy(e.currentTarget, async () => { if (await setSt('cancelled')) { close(); toast(t('saved')); show(A.tab); } }));
    $('#oprint', m).onclick = () => window.print();
    $('#osave', m).onclick = (e) => busy(e.currentTarget, async () => {
      const st = $('#ost', m).value;
      if (st !== o.status && !(await setSt(st))) return;
      const { error } = await sb.from('orders').update({ courier_id: $('#ocr', m).value || null, internal_note: val($('#onote', m)) || null }).eq('id', id);
      if (fail(error)) return; close(); toast(t('saved')); show(A.tab);
    });
  });
}

/* ---------- Products ---------- */
async function vProducts() {
  await refreshRefs();
  const catName = (id) => loc(A.cats.find((c) => c.id === id), 'name') || '—';
  main().innerHTML = `<div class="toolbar" style="justify-content:space-between"><h1>${esc(t('a_products'))}</h1><button class="btn btn-red btn-sm" id="np">${esc(t('a_new_product'))}</button></div>
    <div class="toolbar"><input class="input" id="ps" placeholder="${esc(t('search_ph'))}"><select class="input" id="pc"><option value="">${esc(t('all'))}</option>${A.cats.map((c) => `<option value="${c.id}">${esc(loc(c, 'name'))}</option>`).join('')}</select></div>
    <div class="panel tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('a_product'))}</th><th>${esc(t('a_category'))}</th><th>${esc(t('a_price'))}</th><th>${esc(t('a_popular'))}</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody id="pb"></tbody></table></div>
    <div class="panel"><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_categories'))}</h2><button class="btn btn-red btn-sm" id="ncat">${esc(t('a_new_category'))}</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('name'))} TJ / RU / EN</th><th>Sort</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody>
      ${A.cats.map((c) => `<tr data-cat="${c.id}"><td><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><button class="im" data-cimg style="width:56px;height:56px;border:0;padding:0;border-radius:12px;overflow:hidden;background:var(--beige);flex:0 0 auto" aria-label="${esc(t('a_upload'))}">${c.image_url ? `<img src="${esc(c.image_url)}" alt="" style="width:100%;height:100%;object-fit:cover">` : '+'}</button><input class="input" style="height:40px;flex:1 1 140px" data-f="name_tg" maxlength="60" value="${esc(c.name_tg)}"><input class="input" style="height:40px;flex:1 1 120px" data-f="name_ru" maxlength="60" value="${esc(c.name_ru)}"><input class="input" style="height:40px;flex:1 1 120px" data-f="name_en" maxlength="60" value="${esc(c.name_en)}"></div></td>
        <td><input class="input" style="height:40px;width:70px" type="number" data-f="sort" value="${esc(c.sort)}"></td>
        <td><input type="checkbox" data-f="is_active" ${c.is_active ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--green)"></td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-choc" data-cs>${esc(t('save'))}</button> <button class="btn btn-sm btn-ghost-red" data-cx>${esc(t('delete'))}</button></td></tr>`).join('')}</tbody></table></div></div>`;
  const draw = () => {
    const s = val($('#ps')).toLowerCase(), c = $('#pc').value;
    const rows = A.products.filter((p) => (!c || p.category_id === c) && (!s || [p.name_tg, p.name_ru, p.name_en].join(' ').toLowerCase().includes(s)));
    $('#pb').innerHTML = rows.length ? rows.map((p) => `<tr><td><div style="display:flex;gap:10px;align-items:center">${p.images?.[0] ? `<img class="thumb" src="${esc(p.images[0])}" alt="">` : '<div class="thumb"></div>'}<b>${esc(p.name_tg)}</b></div></td>
      <td>${esc(catName(p.category_id))}</td><td><b>${money(p.price)}</b>${p.old_price ? `<span class="old">${money(p.old_price)}</span>` : ''}</td>
      <td><input type="checkbox" class="check" aria-label="${esc(t('a_popular'))}" data-pop="${p.id}" ${p.is_popular ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--red-btn)"></td>
      <td><input type="checkbox" aria-label="${esc(t('a_active'))}" data-act="${p.id}" ${p.is_active ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--green)"></td>
      <td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-ed="${p.id}">${esc(t('edit'))}</button> <button class="btn btn-sm btn-ghost-red" data-del="${p.id}">${esc(t('delete'))}</button></td></tr>`).join('')
      : `<tr><td colspan="6" class="muted">—</td></tr>`;
    $$('[data-pop]').forEach((x) => x.onchange = async () => { const { error } = await sb.from('products').update({ is_popular: x.checked }).eq('id', x.dataset.pop); if (!fail(error)) A.products.find((p) => p.id === x.dataset.pop).is_popular = x.checked; });
    $$('[data-act]').forEach((x) => x.onchange = async () => { const { error } = await sb.from('products').update({ is_active: x.checked }).eq('id', x.dataset.act); if (!fail(error)) A.products.find((p) => p.id === x.dataset.act).is_active = x.checked; });
    $$('[data-ed]').forEach((x) => x.onclick = () => productModal(A.products.find((p) => p.id === x.dataset.ed)));
    $$('[data-del]').forEach((x) => x.onclick = async () => { if (!confirm(t('a_confirm_del'))) return; const { error } = await sb.from('products').delete().eq('id', x.dataset.del); if (!fail(error)) vProducts(); });
  };
  $('#ps').oninput = draw; $('#pc').onchange = draw; $('#np').onclick = () => productModal(null);
  $('#ncat').onclick = (e) => busy(e.currentTarget, async () => {
    const { error } = await sb.from('categories').insert({ slug: 'cat-' + Date.now().toString(36), name_tg: 'Категорияи нав', name_ru: 'Новая категория', name_en: 'New category', sort: A.cats.length + 1 });
    if (!fail(error)) vProducts();
  });
  $$('[data-cat]').forEach((tr) => {
    const get = (f) => $(`[data-f="${f}"]`, tr);
    $('[data-cimg]', tr).onclick = async (e) => { const [f] = await pickFiles(false); if (!f) return; busy(e.currentTarget, async () => {
      try { const url = await upload(f, 'categories'); const { error } = await sb.from('categories').update({ image_url: url }).eq('id', tr.dataset.cat); if (!fail(error)) vProducts(); } catch (er) { fail(er); } }); };
    $('[data-cs]', tr).onclick = (e) => busy(e.currentTarget, async () => {
      const name_tg = val(get('name_tg')); if (!name_tg) return toast(t('err_name'), true);
      const row = { name_tg, name_ru: val(get('name_ru')) || name_tg, name_en: val(get('name_en')) || name_tg, sort: Number(get('sort').value) || 0, is_active: get('is_active').checked };
      const { error } = await sb.from('categories').update(row).eq('id', tr.dataset.cat);
      if (!fail(error)) { toast(t('saved')); await refreshRefs(); }
    });
    $('[data-cx]', tr).onclick = async () => {
      const used = A.products.some((p) => p.category_id === tr.dataset.cat);
      if (!confirm((used ? t('a_cat_has_products') + '. ' : '') + t('a_confirm_del'))) return;
      const { error } = await sb.from('categories').delete().eq('id', tr.dataset.cat);
      if (!fail(error)) vProducts();
    };
  });
  draw();
}
async function productModal(p) {
  p = p || { name_tg: '', price: '', images: [], is_active: true, is_new: true, category_id: A.cats[0]?.id };
  let images = [...(p.images || [])];
  const { data: vars } = p.id ? await sb.from('product_variants').select('*').eq('product_id', p.id).order('sort') : { data: [] };
  let variants = (vars || []).map((v) => ({ ...v }));
  const delVars = [];
  modal(`<h2 class="serif" style="font-size:28px">${esc(p.id ? p.name_tg : t('a_new_product').replace('+ ', ''))}</h2>
    <div><p class="field" style="margin:0 0 8px">${esc(t('a_images'))}</p><div class="imgs" id="imgs"></div></div>
    <label class="field">${esc(t('name'))} (TJ) *<input class="input" id="n_tg" maxlength="120" value="${esc(p.name_tg)}"></label>
    <div class="row"><label class="field">${esc(t('a_name_ru'))}<input class="input" id="n_ru" maxlength="120" value="${esc(p.name_ru || '')}"></label><label class="field">${esc(t('a_name_en'))}<input class="input" id="n_en" maxlength="120" value="${esc(p.name_en || '')}"></label></div>
    <div class="row"><label class="field">${esc(t('a_price'))} *<input class="input" id="pr" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(p.price)}"></label>
      <label class="field">${esc(t('a_old_price'))}<input class="input" id="op" type="number" min="0" step="0.01" value="${esc(p.old_price ?? '')}"></label></div>
    <div class="row"><label class="field">${esc(t('a_category'))}<select class="input" id="ct">${A.cats.map((c) => `<option value="${c.id}" ${p.category_id === c.id ? 'selected' : ''}>${esc(loc(c, 'name'))}</option>`).join('')}</select></label>
      <label class="field">${esc(t('a_weight'))}<input class="input" id="wt" maxlength="40" value="${esc(p.weight || '')}"></label></div>
    <label class="field">${esc(t('a_desc'))} (TJ)<textarea class="input" id="d_tg" maxlength="2000">${esc(p.desc_tg || '')}</textarea></label>
    <label class="field">${esc(t('a_desc_ru'))}<textarea class="input" id="d_ru" maxlength="2000">${esc(p.desc_ru || '')}</textarea></label>
    <label class="field">${esc(t('a_desc_en'))}<textarea class="input" id="d_en" maxlength="2000">${esc(p.desc_en || '')}</textarea></label>
    <div style="display:flex;gap:18px;flex-wrap:wrap"><label class="check"><input type="checkbox" id="ia" ${p.is_active ? 'checked' : ''}>${esc(t('a_active'))}</label>
      <label class="check"><input type="checkbox" id="ip" ${p.is_popular ? 'checked' : ''}>${esc(t('a_popular'))}</label><label class="check"><input type="checkbox" id="in" ${p.is_new ? 'checked' : ''}>${esc(t('a_is_new'))}</label></div>
    <div><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_variants'))}</h2><a href="javascript:void 0" id="av">${esc(t('a_add_variant'))}</a></div><div id="vl" style="display:flex;flex-direction:column;gap:8px"></div></div>
    <p class="err-text" id="perr" role="alert"></p>
    <div class="row"><button class="btn btn-ghost" id="pcx">${esc(t('cancel'))}</button><button class="btn btn-red" id="psv">${esc(t('save'))}</button></div>`,
  (m, close) => {
    const drawImgs = () => {
      $('#imgs', m).innerHTML = images.map((u, i) => `<div class="im"><img src="${esc(u)}" alt=""><button aria-label="${esc(t('delete'))}" data-ri="${i}">×</button></div>`).join('') +
        `<button class="im" id="up" style="border:2px dashed var(--pink);color:var(--red-text);font-weight:700;font-size:11px">${esc(t('a_upload'))}</button>`;
      $$('[data-ri]', m).forEach((b) => b.onclick = () => { images.splice(+b.dataset.ri, 1); drawImgs(); });
      $('#up', m).onclick = async (e) => { const files = await pickFiles(true); if (!files.length) return; busy(e.currentTarget, async () => {
        for (const f of files.slice(0, 6 - images.length)) { try { images.push(await upload(f, 'products')); } catch (er) { fail(er); } } drawImgs(); }); };
    };
    const drawVars = () => {
      $('#vl', m).innerHTML = variants.map((v, i) => `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:#fff;border-radius:14px;padding:8px">
        <select class="input" style="flex:1 1 110px;height:40px" data-vk="${i}">${['chocolate', 'packaging', 'size'].map((k) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${esc(t(k))}</option>`).join('')}</select>
        <input class="input" style="flex:2 1 120px;height:40px" placeholder="TJ" data-vn="${i}" value="${esc(v.name_tg || '')}"><input class="input" style="flex:1 1 90px;height:40px" placeholder="RU" data-vr="${i}" value="${esc(v.name_ru || '')}"><input class="input" style="flex:1 1 90px;height:40px" placeholder="EN" data-ve="${i}" value="${esc(v.name_en || '')}">
        <input class="input" style="flex:0 1 90px;height:40px" type="number" step="0.01" placeholder="${esc(t('a_delta'))}" data-vd="${i}" value="${esc(v.price_delta ?? 0)}">
        <button class="icon-btn" style="width:36px;height:36px" aria-label="${esc(t('delete'))}" data-vx="${i}">${I.trash}</button></div>`).join('');
      const bind = (attr, key, fn = (x) => x) => $$(`[${attr}]`, m).forEach((el) => el.oninput = el.onchange = () => { variants[+el.getAttribute(attr)][key] = fn(el.value); });
      bind('data-vk', 'kind'); bind('data-vn', 'name_tg'); bind('data-vr', 'name_ru'); bind('data-ve', 'name_en'); bind('data-vd', 'price_delta', Number);
      $$('[data-vx]', m).forEach((b) => b.onclick = () => { const [v] = variants.splice(+b.dataset.vx, 1); if (v.id) delVars.push(v.id); drawVars(); });
    };
    drawImgs(); drawVars();
    $('#av', m).onclick = () => { variants.push({ kind: 'chocolate', name_tg: '', price_delta: 0, is_active: true }); drawVars(); };
    $('#pcx', m).onclick = close;
    $('#psv', m).onclick = (e) => busy(e.currentTarget, async () => {
      const row = { name_tg: val($('#n_tg', m)), name_ru: val($('#n_ru', m)) || null, name_en: val($('#n_en', m)) || null,
        price: numOrNull($('#pr', m).value), old_price: numOrNull($('#op', m).value), category_id: $('#ct', m).value || null, weight: val($('#wt', m)) || null,
        desc_tg: val($('#d_tg', m)) || null, desc_ru: val($('#d_ru', m)) || null, desc_en: val($('#d_en', m)) || null, images,
        is_active: $('#ia', m).checked, is_popular: $('#ip', m).checked, is_new: $('#in', m).checked };
      if (!row.name_tg) return ($('#perr', m).textContent = t('err_name'));
      if (row.price == null || row.price < 0) return ($('#perr', m).textContent = t('a_price') + '?');
      if (variants.some((v) => !val({ value: v.name_tg }))) return ($('#perr', m).textContent = t('a_variants') + ': ' + t('err_name'));
      const res = p.id ? await sb.from('products').update(row).eq('id', p.id).select().single() : await sb.from('products').insert(row).select().single();
      if (fail(res.error)) return;
      const pid = res.data.id;
      if (delVars.length) { const { error } = await sb.from('product_variants').delete().in('id', delVars); if (fail(error)) return; }
      for (const [i, v] of variants.entries()) {
        const vr = { product_id: pid, kind: v.kind, name_tg: v.name_tg.trim(), name_ru: v.name_ru || null, name_en: v.name_en || null, price_delta: Number(v.price_delta) || 0, sort: i, is_active: true };
        const { error } = v.id ? await sb.from('product_variants').update(vr).eq('id', v.id) : await sb.from('product_variants').insert(vr);
        if (fail(error)) return;
      }
      close(); toast(t('saved')); vProducts();
    });
  });
}

/* ---------- Customers ---------- */
async function vCustomers() {
  const { data, error } = await sb.rpc('admin_customers'); if (fail(error)) return;
  main().innerHTML = `<h1>${esc(t('a_customers'))}</h1><div class="toolbar"><input class="input" id="cs" placeholder="${esc(t('a_search'))}"></div>
    <div class="panel tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('name'))}</th><th>${esc(t('phone'))}</th><th>${esc(t('a_orders_n'))}</th><th>${esc(t('a_spent'))}</th><th>${esc(t('a_last'))}</th></tr></thead><tbody id="cb"></tbody></table></div>`;
  const draw = () => {
    const s = val($('#cs')).toLowerCase();
    const rows = (data || []).filter((c) => !s || (c.full_name || '').toLowerCase().includes(s) || (c.phone || '').includes(normPhone(s) || s));
    $('#cb').innerHTML = rows.map((c) => `<tr class="click" data-cid="${c.id}" tabindex="0"><td><b>${esc(c.full_name || '—')}</b></td><td>${esc(prettyPhone(c.phone || ''))}</td><td>${c.orders}</td><td><b>${money(c.spent)}</b></td><td>${fmtDate(c.last_order)}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">—</td></tr>`;
    $$('[data-cid]').forEach((r) => r.onclick = async () => {
      const c = data.find((x) => x.id === r.dataset.cid);
      const { data: os } = await sb.from('orders').select('id,number,customer_name,phone,delivery_date,delivery_time,total,status').eq('user_id', c.id).order('created_at', { ascending: false });
      const close = modal(`<h2 class="serif" style="font-size:28px">${esc(c.full_name || '—')}</h2><p class="muted" style="margin:0">${esc(prettyPhone(c.phone || ''))} · ${c.orders} · ${money(c.spent)}</p><div class="tbl-wrap">${ordersTable(os || [])}</div>`);
      $$('.modal [data-oid]').forEach((x) => x.onclick = () => { close(); orderModal(x.dataset.oid); });
    });
  };
  $('#cs').oninput = draw; draw();
}

/* ---------- Promotions & coupons ---------- */
async function vPromos() {
  const [{ data: promos }, { data: coupons }] = await Promise.all([sb.from('promotions').select('*').order('sort'), sb.from('coupons').select('*').order('created_at', { ascending: false })]);
  main().innerHTML = `<h1>${esc(t('a_promos'))}</h1>
    <div class="panel"><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_promotions'))}</h2><button class="btn btn-red btn-sm" id="npr">${esc(t('a_add'))}</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>${esc(t('a_title'))}</th><th>%</th><th>${esc(t('a_from'))} – ${esc(t('a_to'))}</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody>
      ${(promos || []).map((x) => `<tr><td>${x.image_url ? `<img class="thumb" src="${esc(x.image_url)}" alt="">` : ''}</td><td><b>${esc(x.title_tg)}</b></td><td>${x.discount_percent ? Number(x.discount_percent) + '%' : '—'}</td>
        <td>${fmtDate(x.starts_at) || '…'} – ${fmtDate(x.ends_at) || '…'}</td><td>${x.is_active ? '✓' : '—'}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-pe="${x.id}">${esc(t('edit'))}</button> <button class="btn btn-sm btn-ghost-red" data-pd="${x.id}">${esc(t('delete'))}</button></td></tr>`).join('') || `<tr><td colspan="6" class="muted">—</td></tr>`}</tbody></table></div></div>
    <div class="panel"><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_coupons'))}</h2><button class="btn btn-red btn-sm" id="ncp">${esc(t('a_add'))}</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('a_code'))}</th><th>${esc(t('a_value'))}</th><th>${esc(t('a_min'))}</th><th>${esc(t('a_from'))} – ${esc(t('a_to'))}</th><th>${esc(t('a_used'))}</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody>
      ${(coupons || []).map((c) => `<tr><td><b style="letter-spacing:1px">${esc(c.code)}</b></td><td>${Number(c.value)}${c.discount_type === 'percent' ? '%' : ' ' + esc(t('currency'))}</td><td>${money(c.min_total)}</td>
        <td>${fmtDate(c.starts_at) || '…'} – ${fmtDate(c.ends_at) || '…'}</td><td>${c.used_count}${c.max_uses ? ' / ' + c.max_uses : ''}</td><td>${c.is_active ? '✓' : '—'}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-ghost" data-ce="${c.id}">${esc(t('edit'))}</button> <button class="btn btn-sm btn-ghost-red" data-cd="${c.id}">${esc(t('delete'))}</button></td></tr>`).join('') || `<tr><td colspan="7" class="muted">—</td></tr>`}</tbody></table></div></div>
    <div class="panel" style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:15px">${esc(t('notif'))} → ${esc(t('all'))}</h2>
      <input class="input" id="bt" maxlength="120" placeholder="${esc(t('a_title'))}"><textarea class="input" id="bb" maxlength="500" placeholder="${esc(t('a_desc'))}"></textarea>
      <button class="btn btn-choc" id="bsend" style="align-self:flex-start">${esc(t('a_add'))}</button></div>`;
  $('#npr').onclick = () => promoModal(null);
  $$('[data-pe]').forEach((b) => b.onclick = () => promoModal(promos.find((x) => x.id === b.dataset.pe)));
  $$('[data-pd]').forEach((b) => b.onclick = async () => { if (confirm(t('a_confirm_del')) && !fail((await sb.from('promotions').delete().eq('id', b.dataset.pd)).error)) vPromos(); });
  $('#ncp').onclick = () => couponModal(null);
  $$('[data-ce]').forEach((b) => b.onclick = () => couponModal(coupons.find((x) => x.id === b.dataset.ce)));
  $$('[data-cd]').forEach((b) => b.onclick = async () => { if (confirm(t('a_confirm_del')) && !fail((await sb.from('coupons').delete().eq('id', b.dataset.cd)).error)) vPromos(); });
  $('#bsend').onclick = (e) => busy(e.currentTarget, async () => {
    const title = val($('#bt')); if (!title) return toast(t('a_title') + '?', true);
    const { error } = await sb.from('notifications').insert({ user_id: null, kind: 'promo', title, body: val($('#bb')) || null });
    if (!fail(error)) { toast(t('saved')); $('#bt').value = ''; $('#bb').value = ''; }
  });
}
function promoModal(x) {
  x = x || { title_tg: '', is_active: true, product_ids: [] };
  let image = x.image_url || null;
  modal(`<h2 class="serif" style="font-size:28px">${esc(t('a_promotions'))}</h2>
    <div class="imgs"><div class="im" style="width:160px;height:90px" id="pim">${image ? `<img src="${esc(image)}" alt="">` : ''}</div><button class="btn btn-sm btn-ghost" id="pup">${esc(t('a_banner_img'))}</button></div>
    <label class="field">${esc(t('a_title'))} (TJ) *<input class="input" id="t_tg" maxlength="120" value="${esc(x.title_tg)}"></label>
    <div class="row"><label class="field">RU<input class="input" id="t_ru" maxlength="120" value="${esc(x.title_ru || '')}"></label><label class="field">EN<input class="input" id="t_en" maxlength="120" value="${esc(x.title_en || '')}"></label></div>
    <label class="field">${esc(t('a_subtitle'))} (TJ)<input class="input" id="s_tg" maxlength="160" value="${esc(x.subtitle_tg || '')}"></label>
    <div class="row"><label class="field">RU<input class="input" id="s_ru" maxlength="160" value="${esc(x.subtitle_ru || '')}"></label><label class="field">EN<input class="input" id="s_en" maxlength="160" value="${esc(x.subtitle_en || '')}"></label></div>
    <div class="row"><label class="field">% (${esc(t('discount'))})<input class="input" id="dp" type="number" min="0" max="99" step="0.5" value="${esc(x.discount_percent ?? '')}"></label><label class="field">Sort<input class="input" id="so" type="number" value="${esc(x.sort ?? 0)}"></label></div>
    <div class="row"><label class="field">${esc(t('a_from'))}<input class="input" id="sa" type="datetime-local" value="${dtLocal(x.starts_at)}"></label><label class="field">${esc(t('a_to'))}<input class="input" id="ea" type="datetime-local" value="${dtLocal(x.ends_at)}"></label></div>
    <div><p class="field" style="margin:0 0 6px">${esc(t('a_disc_products'))}</p><div style="max-height:180px;overflow:auto;background:#fff;border-radius:14px;padding:8px 12px">
      ${A.products.map((p) => `<label class="check" style="padding:6px 0;font-weight:500"><input type="checkbox" value="${p.id}" class="pp" ${(x.product_ids || []).includes(p.id) ? 'checked' : ''}>${esc(p.name_tg)}</label>`).join('') || '—'}</div></div>
    <label class="check"><input type="checkbox" id="pa" ${x.is_active ? 'checked' : ''}>${esc(t('a_active'))}</label>
    <div class="row"><button class="btn btn-ghost" id="cx">${esc(t('cancel'))}</button><button class="btn btn-red" id="sv">${esc(t('save'))}</button></div>`, (m, close) => {
    $('#cx', m).onclick = close;
    $('#pup', m).onclick = async (e) => { const [f] = await pickFiles(false); if (f) busy(e.currentTarget, async () => { try { image = await upload(f, 'banners'); $('#pim', m).innerHTML = `<img src="${esc(image)}" alt="">`; } catch (er) { fail(er); } }); };
    $('#sv', m).onclick = (e) => busy(e.currentTarget, async () => {
      const dp = numOrNull($('#dp', m).value);
      const row = { title_tg: val($('#t_tg', m)), title_ru: val($('#t_ru', m)) || null, title_en: val($('#t_en', m)) || null,
        subtitle_tg: val($('#s_tg', m)) || null, subtitle_ru: val($('#s_ru', m)) || null, subtitle_en: val($('#s_en', m)) || null,
        image_url: image, discount_percent: dp ? dp : null, sort: Number($('#so', m).value) || 0,
        starts_at: isoOrNull($('#sa', m).value), ends_at: isoOrNull($('#ea', m).value), is_active: $('#pa', m).checked,
        product_ids: $$('.pp', m).filter((c) => c.checked).map((c) => c.value) };
      if (!row.title_tg) return toast(t('a_title') + '?', true);
      const { error } = x.id ? await sb.from('promotions').update(row).eq('id', x.id) : await sb.from('promotions').insert(row);
      if (!fail(error)) { close(); toast(t('saved')); vPromos(); }
    });
  });
}
function couponModal(c) {
  c = c || { code: '', discount_type: 'percent', value: '', min_total: 0, is_active: true };
  modal(`<h2 class="serif" style="font-size:28px">${esc(t('a_coupons'))}</h2>
    <label class="field">${esc(t('a_code'))} *<input class="input" id="cc" maxlength="30" style="text-transform:uppercase" value="${esc(c.code)}"></label>
    <div class="row"><label class="field">${esc(t('a_type'))}<select class="input" id="ct"><option value="percent" ${c.discount_type === 'percent' ? 'selected' : ''}>%</option><option value="fixed" ${c.discount_type === 'fixed' ? 'selected' : ''}>${esc(t('a_fixed'))}</option></select></label>
      <label class="field">${esc(t('a_value'))} *<input class="input" id="cv" type="number" min="0" step="0.01" value="${esc(c.value)}"></label></div>
    <div class="row"><label class="field">${esc(t('a_min'))}<input class="input" id="cm" type="number" min="0" step="0.01" value="${esc(c.min_total)}"></label><label class="field">${esc(t('a_max_uses'))}<input class="input" id="cu" type="number" min="1" value="${esc(c.max_uses ?? '')}"></label></div>
    <div class="row"><label class="field">${esc(t('a_from'))}<input class="input" id="cs" type="datetime-local" value="${dtLocal(c.starts_at)}"></label><label class="field">${esc(t('a_to'))}<input class="input" id="ce" type="datetime-local" value="${dtLocal(c.ends_at)}"></label></div>
    <label class="check"><input type="checkbox" id="ca" ${c.is_active ? 'checked' : ''}>${esc(t('a_active'))}</label>
    <p class="err-text" id="cerr"></p>
    <div class="row"><button class="btn btn-ghost" id="cx">${esc(t('cancel'))}</button><button class="btn btn-red" id="sv">${esc(t('save'))}</button></div>`, (m, close) => {
    $('#cx', m).onclick = close;
    $('#sv', m).onclick = (e) => busy(e.currentTarget, async () => {
      const row = { code: val($('#cc', m)).toUpperCase(), discount_type: $('#ct', m).value, value: numOrNull($('#cv', m).value), min_total: Number($('#cm', m).value) || 0,
        max_uses: numOrNull($('#cu', m).value), starts_at: isoOrNull($('#cs', m).value), ends_at: isoOrNull($('#ce', m).value), is_active: $('#ca', m).checked };
      if (!/^[A-Z0-9_-]{3,30}$/.test(row.code)) return ($('#cerr', m).textContent = 'A-Z, 0-9, 3–30');
      if (!row.value || row.value <= 0 || (row.discount_type === 'percent' && row.value >= 100)) return ($('#cerr', m).textContent = t('a_value') + '?');
      const { error } = c.id ? await sb.from('coupons').update(row).eq('id', c.id) : await sb.from('coupons').insert(row);
      if (!fail(error)) { close(); toast(t('saved')); vPromos(); }
    });
  });
}

/* ---------- Delivery ---------- */
async function vDelivery() {
  await refreshRefs();
  main().innerHTML = `<h1>${esc(t('a_delivery'))}</h1>
    <div class="panel"><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_zones'))}</h2><button class="btn btn-red btn-sm" id="nz">${esc(t('a_add'))}</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('a_zone_name'))} TJ / RU / EN</th><th>${esc(t('a_price'))}</th><th>${esc(t('a_eta'))}</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody>
      ${A.zones.map((z) => `<tr data-z="${z.id}"><td><div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" style="height:40px;flex:1 1 120px" data-f="name_tg" value="${esc(z.name_tg)}"><input class="input" style="height:40px;flex:1 1 100px" data-f="name_ru" value="${esc(z.name_ru || '')}"><input class="input" style="height:40px;flex:1 1 100px" data-f="name_en" value="${esc(z.name_en || '')}"></div></td>
        <td><input class="input" style="height:40px;width:100px" type="number" min="0" step="0.01" data-f="price" value="${esc(z.price)}"></td><td><input class="input" style="height:40px;width:90px" type="number" min="1" data-f="eta_minutes" value="${esc(z.eta_minutes ?? '')}"></td>
        <td><input type="checkbox" data-f="is_active" ${z.is_active ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--green)"></td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-choc" data-zs>${esc(t('save'))}</button> <button class="btn btn-sm btn-ghost-red" data-zd>${esc(t('delete'))}</button></td></tr>`).join('') || `<tr><td colspan="5" class="muted">—</td></tr>`}</tbody></table></div></div>
    <div class="panel"><div class="sec-h" style="margin-bottom:8px"><h2 style="font-size:15px">${esc(t('a_couriers'))}</h2><button class="btn btn-red btn-sm" id="nc">${esc(t('a_add'))}</button></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('name'))}</th><th>${esc(t('phone'))}</th><th>${esc(t('a_active'))}</th><th></th></tr></thead><tbody>
      ${A.couriers.map((c) => `<tr data-c="${c.id}"><td><input class="input" style="height:40px" data-f="name" value="${esc(c.name)}"></td><td><input class="input" style="height:40px" type="tel" data-f="phone" value="${esc(c.phone || '')}"></td>
        <td><input type="checkbox" data-f="is_active" ${c.is_active ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--green)"></td>
        <td style="white-space:nowrap"><button class="btn btn-sm btn-choc" data-cs>${esc(t('save'))}</button> <button class="btn btn-sm btn-ghost-red" data-cd>${esc(t('delete'))}</button></td></tr>`).join('') || `<tr><td colspan="4" class="muted">—</td></tr>`}</tbody></table></div></div>`;
  const rowData = (tr) => Object.fromEntries($$('[data-f]', tr).map((i) => [i.dataset.f, i.type === 'checkbox' ? i.checked : i.type === 'number' ? numOrNull(i.value) : (i.value.trim() || null)]));
  $('#nz').onclick = async () => { if (!fail((await sb.from('delivery_zones').insert({ name_tg: '—', price: 0, sort: A.zones.length })).error)) vDelivery(); };
  $('#nc').onclick = async () => { if (!fail((await sb.from('couriers').insert({ name: '—' })).error)) vDelivery(); };
  $$('[data-zs]').forEach((b) => b.onclick = (e) => busy(e.currentTarget, async () => { const tr = b.closest('tr'); const d = rowData(tr); if (!d.name_tg) return toast(t('err_name'), true); d.price = d.price || 0; if (!fail((await sb.from('delivery_zones').update(d).eq('id', tr.dataset.z)).error)) toast(t('saved')); }));
  $$('[data-zd]').forEach((b) => b.onclick = async () => { if (confirm(t('a_confirm_del')) && !fail((await sb.from('delivery_zones').delete().eq('id', b.closest('tr').dataset.z)).error)) vDelivery(); });
  $$('[data-cs]').forEach((b) => b.onclick = (e) => busy(e.currentTarget, async () => { const tr = b.closest('tr'); const d = rowData(tr); if (!d.name) return toast(t('err_name'), true); if (!fail((await sb.from('couriers').update(d).eq('id', tr.dataset.c)).error)) toast(t('saved')); }));
  $$('[data-cd]').forEach((b) => b.onclick = async () => { if (confirm(t('a_confirm_del')) && !fail((await sb.from('couriers').delete().eq('id', b.closest('tr').dataset.c)).error)) vDelivery(); });
}

/* ---------- Settings ---------- */
async function vSettings() {
  await loadSettings();
  const s = SETTINGS; let logo = s.logo_url; let hero = s.hero_image_url;
  main().innerHTML = `<h1>${esc(t('a_settings'))}</h1>
    <div class="cols"><form class="panel" id="sf" style="display:flex;flex-direction:column;gap:12px" novalidate>
      <h2 style="font-size:15px">${esc(t('a_business'))}</h2>
      <div style="display:flex;gap:14px;align-items:center"><div class="logo" style="width:76px;height:76px;border-radius:38px" id="lg">${logoHtml()}</div><button type="button" class="btn btn-sm btn-choc" id="lup">${esc(t('a_logo'))}</button></div>
      <label class="field">${esc(t('a_bname'))}<input class="input" name="business_name" maxlength="60" value="${esc(s.business_name)}"></label>
      <div style="display:flex;gap:14px;align-items:center"><div style="width:120px;height:68px;border-radius:12px;overflow:hidden;background:var(--beige)" id="hg">${s.hero_image_url ? `<img src="${esc(s.hero_image_url)}" alt="" style="width:100%;height:100%;object-fit:cover">` : ''}</div><button type="button" class="btn btn-sm btn-choc" id="hup">${esc(t('a_banner_img'))}</button></div>
      <label class="field">${esc(t('phone'))}<input class="input" name="phone" type="tel" value="${esc(s.phone || '')}" placeholder="+992 …"></label>
      <label class="field">Instagram<input class="input" name="instagram" type="url" value="${esc(s.instagram || '')}"></label>
      <label class="field">${esc(t('address'))}<input class="input" name="address" maxlength="200" value="${esc(s.address || '')}"></label>
      <h2 style="font-size:15px;margin-top:6px">${esc(t('a_langs'))}</h2>
      <div style="display:flex;gap:16px;flex-wrap:wrap">${[['tg', 'Тоҷикӣ'], ['ru', 'Русский'], ['en', 'English']].map(([k, n]) => `<label class="check"><input type="checkbox" name="lang_${k}" ${(s.languages || []).includes(k) ? 'checked' : ''} ${k === 'tg' ? 'disabled checked' : ''}>${n}</label>`).join('')}</div>
      <h2 style="font-size:15px;margin-top:6px">${esc(t('a_payments'))}</h2>
      <label class="check"><input type="checkbox" name="cash_enabled" ${s.cash_enabled ? 'checked' : ''}>${esc(t('pay_cash'))}</label>
      <div style="border-radius:14px;background:var(--cream);padding:14px;font-size:13px;display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>${esc(t('pay_online'))}</b><span class="pill st-cancelled">${esc(s.online_enabled ? 'ON' : t('a_not_connected'))}</span></div>
        <span class="muted" style="font-size:12px;line-height:1.5">${esc(t('a_online_note'))}</span></div>
      <button class="btn btn-red" id="ssv">${esc(t('save'))}</button></form>
    <form class="panel" id="acf" style="display:flex;flex-direction:column;gap:12px" novalidate autocomplete="off">
      <h2 style="font-size:15px">${esc(t('a_my_account'))}</h2>
      <p class="muted" style="margin:0;font-size:12px;line-height:1.5">${esc(t('a_my_account_d'))}</p>
      <label class="field">${esc(t('name'))}<input class="input" name="full_name" maxlength="80" value="${esc(A.profile.full_name || '')}"></label>
      <label class="field">${esc(t('phone'))}<input class="input" name="phone" type="tel" value="${esc(prettyPhone(A.profile.phone || ''))}"></label>
      <label class="field">${esc(t('a_new_pass'))}<input class="input" name="pass" type="password" autocomplete="new-password" placeholder="${esc(t('a_new_pass_ph'))}"></label>
      <label class="field">${esc(t('a_new_pass2'))}<input class="input" name="pass2" type="password" autocomplete="new-password"></label>
      <p class="err-text" id="acerr" role="alert"></p>
      <button class="btn btn-red" id="acsv">${esc(t('save'))}</button></form></div>`;
  $('#lup').onclick = async (e) => { const [f] = await pickFiles(false); if (f) busy(e.currentTarget, async () => { try { logo = await upload(f, 'brand'); $('#lg').innerHTML = `<img src="${esc(logo)}" alt="">`; } catch (er) { fail(er); } }); };
  $('#hup').onclick = async (e) => { const [f] = await pickFiles(false); if (f) busy(e.currentTarget, async () => { try { hero = await upload(f, 'brand'); $('#hg').innerHTML = `<img src="${esc(hero)}" alt="" style="width:100%;height:100%;object-fit:cover">`; } catch (er) { fail(er); } }); };
  $('#acf').onsubmit = (e) => { e.preventDefault(); busy($('#acsv'), async () => {
    const f = $('#acf'); const err = (m) => ($('#acerr').textContent = m);
    const fields = {};
    const name = val(f.full_name), phone = normPhone(f.phone.value);
    if (name !== (A.profile.full_name || '')) { if (name.length < 2) return err(t('err_name')); fields.full_name = name; }
    if (phone !== (A.profile.phone || '')) { if (!validPhone(phone)) return err(t('err_phone')); fields.phone = phone; }
    if (f.pass.value || f.pass2.value) {
      if (f.pass.value.length < 8) return err(t('err_pass'));
      if (f.pass.value !== f.pass2.value) return err(t('a_pass_mismatch'));
      fields.password = f.pass.value;
    }
    if (!Object.keys(fields).length) return err('');
    try { await updateAccount(fields); } catch (er) { return err(accountErr(er)); }
    err(''); f.pass.value = ''; f.pass2.value = '';
    Object.assign(A.profile, fields.full_name ? { full_name: fields.full_name } : {}, fields.phone ? { phone: fields.phone } : {});
    toast(fields.phone ? t('a_login_changed') + ' ' + prettyPhone(fields.phone) : t('saved'));
  }); };
  $('#sf').onsubmit = (e) => { e.preventDefault(); busy($('#ssv'), async () => {
    const f = $('#sf');
    const row = { business_name: val(f.business_name) || 'Klubnika_ZF', phone: val(f.phone) || null, instagram: val(f.instagram) || null, address: val(f.address) || null,
      logo_url: logo || null, hero_image_url: hero || null, cash_enabled: f.cash_enabled.checked, languages: ['tg', ...['ru', 'en'].filter((k) => f['lang_' + k].checked)] };
    const { error } = await sb.from('business_settings').update(row).eq('id', 1);
    if (!fail(error)) { Object.assign(SETTINGS, row); toast(t('saved')); shell(); show('settings'); }
  }); };
}

/* ---------- Logs ---------- */
async function vLogs() {
  const { data, error } = await sb.from('admin_logs').select('*, profiles(full_name)').order('created_at', { ascending: false }).limit(200);
  if (fail(error)) return;
  main().innerHTML = `<h1>${esc(t('a_logs'))}</h1><div class="panel tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('a_when'))}</th><th>${esc(t('a_admin'))}</th><th>${esc(t('a_action'))}</th><th>${esc(t('a_entity'))}</th><th></th></tr></thead><tbody>
    ${(data || []).map((l) => { const d = l.details?.after || l.details || {}; return `<tr><td style="white-space:nowrap">${fmtDate(l.created_at, true)}</td><td>${esc(l.profiles?.full_name || '—')}</td><td><b>${esc(l.action)}</b></td><td>${esc(l.entity)}</td>
      <td class="muted" style="font-size:12px">${esc(d.name_tg || d.title_tg || d.code || d.number || d.name || d.business_name || '')}${l.entity === 'orders' && l.details?.before?.status !== l.details?.after?.status && l.details?.after ? ' → ' + esc(t('st_' + l.details.after.status)) : ''}</td></tr>`; }).join('') || `<tr><td colspan="5" class="muted">—</td></tr>`}</tbody></table></div>`;
}

window.startAdmin = aboot;
if (!window.KZ_EMBED) aboot();
