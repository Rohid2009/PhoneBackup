/* Klubnika_ZF — Customer App */
const S = {
  user: null, profile: null,
  cats: [], products: [], promos: [], zones: [], favs: new Set(),
  cart: JSON.parse(localStorage.getItem('kz-cart') || '[]'),
  coupon: null, unread: 0, channel: null
};
const view = () => $('#view');
const saveCart = () => { localStorage.setItem('kz-cart', JSON.stringify(S.cart)); renderTabbar(); };
const cartCount = () => S.cart.reduce((a, c) => a + c.qty, 0);
const prodById = (id) => S.products.find((p) => p.id === id);
const go = (h) => { location.hash = h; };
const U = (id, w = 900) => `https://images.unsplash.com/${id}?w=${w}&q=78&auto=format&fit=crop`;
const PHOTOS = {
  hero: [U('photo-1623284060556-37e5ff559dd3', 1400), U('photo-1559715745-e1b33a271c8f', 1400), U('photo-1526081347589-7fa3cb41b4b2', 1400)],
  cats: { 'chocolate-strawberry': U('photo-1559715745-e1b33a271c8f'), 'gift-boxes': U('photo-1526081347589-7fa3cb41b4b2'), romantic: U('photo-1623284060556-37e5ff559dd3'),
    birthday: U('photo-1713774788179-e36fc040d810'), special: U('photo-1739538032906-aa14a22027a2'), seasonal: U('photo-1518635017498-87f514b751ba') }
};
const DEFAULT_CATS = [
  ['chocolate-strawberry', 'Клубника дар шоколад', 'Клубника в шоколаде', 'Chocolate Strawberries'], ['gift-boxes', 'Қуттиҳои тӯҳфавӣ', 'Подарочные боксы', 'Gift Boxes'],
  ['romantic', 'Тӯҳфаҳои ошиқона', 'Романтические подарки', 'Romantic Gifts'], ['birthday', 'Тӯҳфаҳо барои зодрӯз', 'Подарки на день рождения', 'Birthday Gifts'],
  ['special', 'Фармоишҳои махсус', 'Особые заказы', 'Special Orders'], ['seasonal', 'Пешниҳодҳои мавсимӣ', 'Сезонные предложения', 'Seasonal Offers']
].map(([slug, name_tg, name_ru, name_en], i) => ({ id: 'd' + i, slug, name_tg, name_ru, name_en, sort: i, image_url: PHOTOS.cats[slug] }));
const catPhoto = (c) => c?.image_url || PHOTOS.cats[c?.slug] || PHOTOS.hero[1];
const catSlugOf = (p) => S.cats.find((c) => c.id === p?.category_id)?.slug;
const pImg = (p, i = 0) => (p?.images?.[i] ? `<img src="${esc(p.images[i])}" alt="${esc(loc(p, 'name'))}" loading="lazy">`
  : `<div class="ph-soon"><img src="${esc(PHOTOS.cats[catSlugOf(p)] || PHOTOS.hero[1])}" alt="" loading="lazy" onerror="this.remove()"><span>${esc(t('photo_soon'))}</span></div>`);

/* active promotion discount for a product (same rule as the server) */
function promoPct(pid) {
  let best = 0;
  for (const pr of S.promos) if (pr.discount_percent && (pr.product_ids || []).includes(pid)) best = Math.max(best, Number(pr.discount_percent));
  return best;
}
function unitPrice(p, variants = []) {
  const base = Number(p.price) + variants.reduce((a, v) => a + Number(v.price_delta || 0), 0);
  const pct = promoPct(p.id);
  return Math.round(base * (1 - pct / 100) * 100) / 100;
}

/* ---------- boot ---------- */
async function boot() {
  const started = Date.now();
  const splashGuard = setTimeout(() => { $('#splash').classList.add('out'); if (!view().innerHTML) route(); }, 6000);
  const { data: { session } } = await sb.auth.getSession();
  await setUser(session?.user || null);
  const ping = await pingServer();
  if (ping !== 'ok') { S.offline = ping; S.cats = DEFAULT_CATS; }
  else {
    try { await Promise.all([loadSettings(), loadCatalog()]); S.offline = false; }
    catch (e) { console.error(e); S.offline = String(e && e.message || e); if (!S.cats.length) S.cats = DEFAULT_CATS; }
  }
  applyBrand();
  const wait = Math.max(0, 1100 - (Date.now() - started));
  setTimeout(() => { clearTimeout(splashGuard); $('#splash').classList.add('out'); }, wait);
  sb.auth.onAuthStateChange((_e, s) => setTimeout(() => { if ((s?.user?.id || null) !== (S.user?.id || null)) setUser(s?.user || null).then(route); }, 0));
  window.addEventListener('hashchange', route);
  route();
}

async function setUser(u) {
  S.user = u; S.profile = null; S.favs = new Set(); S.unread = 0;
  if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
  if (!u) return renderTabbar();
  const [{ data: prof }, { data: favs }, { count }] = await Promise.all([
    sb.from('profiles').select('*').eq('id', u.id).maybeSingle(),
    sb.from('favorites').select('product_id'),
    sb.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null).eq('user_id', u.id)
  ]);
  S.profile = prof; S.favs = new Set((favs || []).map((f) => f.product_id)); S.unread = count || 0;
  if (prof?.lang && prof.lang !== LANG && !localStorage.getItem('kz-lang')) setLang(prof.lang);
  S.channel = sb.channel('me-' + u.id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + u.id }, (p) => {
      S.unread++; renderTabbar();
      const txt = notifTitle(p.new) + (p.new.body ? ' · ' + p.new.body : '');
      toast(txt);
      if ('Notification' in window && Notification.permission === 'granted') { try { new Notification(SETTINGS.business_name || 'Klubnika_ZF', { body: txt }); } catch (_) {} }
      if (/^#\/order\//.test(location.hash) || location.hash === '#/orders') route();
    }).subscribe();
  renderTabbar();
}
const notifTitle = (n) => (I18N.tg['n_' + n.title] ? t('n_' + n.title) : n.title);

async function loadCatalog() {
  const now = new Date().toISOString();
  const [c, p, pr, z] = await Promise.all([
    sb.from('categories').select('*').eq('is_active', true).order('sort'),
    sb.from('products').select('*').eq('is_active', true).order('sort').order('created_at', { ascending: false }),
    sb.from('promotions').select('*').eq('is_active', true).order('sort'),
    sb.from('delivery_zones').select('*').eq('is_active', true).order('sort')
  ]);
  if (c.error || p.error) throw c.error || p.error;
  S.cats = c.data || []; S.products = p.data || [];
  S.promos = (pr.data || []).filter((x) => (!x.starts_at || x.starts_at <= now) && (!x.ends_at || x.ends_at >= now));
  S.zones = z.data || [];
  S.cart = S.cart.filter((it) => prodById(it.product_id)); saveCart();
}

function applyBrand() {
  document.title = (SETTINGS.business_name || 'Klubnika_ZF') + ' — ' + t('tagline');
  const sl = $('#splash-logo');
  sl.classList.toggle('logo-img', !!SETTINGS.logo_url);
  sl.innerHTML = SETTINGS.logo_url ? `<img src="${esc(SETTINGS.logo_url)}" alt="">` : '';
  sl.classList.toggle('hidden', !SETTINGS.logo_url);
  $('#splash-name').textContent = SETTINGS.business_name || 'Klubnika_ZF';
  $('#splash-tag').textContent = t('tagline');
}
window.onLangChange = () => { applyBrand(); if (S.user) sb.from('profiles').update({ lang: LANG }).eq('id', S.user.id); route(); };

/* ---------- router ---------- */
function route() {
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [path, qs] = h.split('?');
  const parts = path.split('/');
  const q = new URLSearchParams(qs || '');
  window.scrollTo(0, 0);
  const needAuth = ['checkout', 'orders', 'order', 'profile', 'notifications', 'success'];
  if (needAuth.includes(parts[0]) && !S.user) return go('/login?next=' + encodeURIComponent(path));
  const r = {
    home: pHome, cat: () => pCat(parts[1], q.get('sort')), search: () => pCat(null, q.get('sort'), q.get('q') || ''),
    p: () => pProduct(parts[1]), cart: pCart, checkout: pCheckout, success: () => pSuccess(parts[1]),
    orders: pOrders, order: () => pOrder(parts[1]), fav: pFav, profile: pProfile,
    notifications: pNotifs, login: () => pLogin(q.get('next'))
  }[parts[0]] || pHome;
  renderTabbar(parts[0]);
  clearInterval(S.heroTimer);
  Promise.resolve(r()).catch((e) => { console.error(e); view().innerHTML = `<div class="page"><div class="empty">${esc(errText(e))}<button class="btn btn-choc" onclick="route()">↻</button></div></div>`; });
}

function renderTabbar(active) {
  const tb = $('#tabbar'); if (!tb) return;
  const a = active || (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || 'home');
  const item = (h, key, icon, on) => `<a href="#/${h}" class="${on ? 'on' : ''}" aria-current="${on ? 'page' : 'false'}">${icon}${esc(t(key))}</a>`;
  tb.innerHTML = item('home', 'home', I.home, a === 'home') + item('cat', 'catalog', I.grid, a === 'cat' || a === 'search' || a === 'p') +
    item('cart', 'cart_short', I.bag + (cartCount() ? `<span class="badge" style="top:0;right:4px">${cartCount()}</span>` : ''), a === 'cart' || a === 'checkout') +
    item('fav', 'favorites', I.heart, a === 'fav') + item('profile', 'profile', I.user + (S.unread ? '<span class="badge" style="top:0;right:6px"></span>' : ''), ['profile', 'orders', 'order', 'notifications', 'login'].includes(a));
  tb.classList.toggle('hidden', ['checkout', 'success'].includes(a));
}

const backBtn = (h) => `<a class="icon-btn" href="${h}" aria-label="${esc(t('close'))}" onclick="if(history.length>1){history.back();return false}">${I.back}</a>`;

/* ---------- product card ---------- */
function pcard(p) {
  const pct = promoPct(p.id);
  const price = unitPrice(p);
  const old = pct ? Number(p.price) : (p.old_price && Number(p.old_price) > Number(p.price) ? Number(p.old_price) : 0);
  const badge = old ? `<span class="pill sale">−${Math.round((1 - price / old) * 100)}%</span>` : (p.is_new ? `<span class="pill new">${esc(t('new_badge'))}</span>` : '');
  const fav = S.favs.has(p.id);
  return `<a class="pcard" href="#/p/${p.id}">${badge}
    <button class="fav-dot" aria-label="${esc(t('favorites'))}" aria-pressed="${fav}" onclick="event.preventDefault();favFromCard(this,'${p.id}')">${fav ? I.heartF.replace(/20/g, '18') : I.heart.replace(/22/g, '18')}</button>
    <div class="ph">${pImg(p)}</div>
    <div class="body"><span class="name">${esc(loc(p, 'name'))}</span>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto">
        <span class="price">${money(price)}${old ? `<span class="old">${money(old)}</span>` : ''}</span>
        <button class="add" aria-label="${esc(t('add_cart'))}" onclick="event.preventDefault();quickAdd('${p.id}', this)">+</button>
      </div></div></a>`;
}
async function favFromCard(btn, pid) {
  await toggleFav(pid);
  if (!S.user) return;
  const on = S.favs.has(pid);
  btn.setAttribute('aria-pressed', on); btn.innerHTML = on ? I.heartF.replace(/20/g, '18') : I.heart.replace(/22/g, '18'); btn.classList.add('bump');
  setTimeout(() => btn.classList.remove('bump'), 500);
}
async function quickAdd(pid, btn) {
  const { data: vars } = await sb.from('product_variants').select('id,kind').eq('product_id', pid).eq('is_active', true);
  if (vars && vars.length) return go('/p/' + pid);  // has options: choose on product page
  addToCart(pid, 1, [], '', btn);
}
function flyToCart(from) {
  const to = $('#tabbar a[href="#/cart"] svg'); if (!from || !to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const dot = document.createElement('div'); dot.className = 'fly';
  dot.style.left = a.left + a.width / 2 - 9 + 'px'; dot.style.top = a.top + a.height / 2 - 9 + 'px';
  document.body.appendChild(dot);
  dot.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${(b.left - a.left) / 2}px, ${(b.top - a.top) / 2 - 80}px) scale(1.2)`, opacity: 1, offset: .5 },
    { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px, ${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.3)`, opacity: .4 }],
    { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' }).onfinish = () => dot.remove();
}
function addToCart(pid, qty, variant_ids, greeting, from) {
  flyToCart(from);
  const key = pid + '|' + [...variant_ids].sort().join(',') + '|' + (greeting || '');
  const ex = S.cart.find((c) => c.key === key);
  if (ex) ex.qty = Math.min(50, ex.qty + qty); else S.cart.push({ key, product_id: pid, qty, variant_ids, greeting: greeting || '' });
  saveCart(); toast(t('added'));
  const b = $('#tabbar .badge'); if (b) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
}

/* ---------- pages ---------- */
const emptyPhoto = () => `<div class="empty-ph"><img src="${esc(PHOTOS.hero[1])}" alt="" onerror="this.remove()"></div>`;
function heroSlides() {
  const slides = S.promos.filter((b) => b.image_url || b.title_tg).map((b) => ({
    img: b.image_url || SETTINGS.hero_image_url, href: b.product_ids?.length === 1 ? '#/p/' + b.product_ids[0] : '#/cat',
    eyebrow: t('promo') + (b.discount_percent ? ' · −' + Number(b.discount_percent) + '%' : ''), title: loc(b, 'title'), sub: loc(b, 'subtitle')
  }));
  if (!slides.length) slides.push({ img: SETTINGS.hero_image_url || PHOTOS.hero[0], href: '#/cat', eyebrow: (SETTINGS.business_name || 'Klubnika_ZF') + ' · ' + t('place'), title: t('tagline'), sub: t('hero_sub') });
  if (slides.length < 3) S.cats.slice(0, 3 - slides.length + 1).forEach((c) =>
    slides.push({ img: catPhoto(c), href: '#/cat/' + c.slug, eyebrow: t('categories'), title: loc(c, 'name'), sub: t('hero_sub2') }));
  return slides.slice(0, 5);
}
function heroCarousel() {
  const sl = heroSlides();
  return `<div class="carousel" aria-roledescription="carousel"><div class="track" id="htrack">${sl.map((x, i) => `<a class="hero2 slide ${x.img ? '' : 'noimg'}" href="${esc(x.href)}" aria-label="${i + 1} / ${sl.length}">
      ${x.img ? `<img class="bg" src="${esc(x.img)}" alt="" ${i ? 'loading="lazy"' : ''} onerror="this.closest('.hero2').classList.add('noimg');this.remove()">` : ''}<div class="art">${i === 0 ? ART.hero() : ''}</div>
      <div class="txt"><span class="eyebrow">${esc(x.eyebrow)}</span><p class="t">${esc(x.title)}</p>${x.sub ? `<p class="sub">${esc(x.sub)}</p>` : ''}
        <span class="cta">${esc(t('see'))}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span></div></a>`).join('')}</div>
    ${sl.length > 1 ? `<div class="dots" id="hdots">${sl.map((_, i) => `<button aria-label="${i + 1}" class="${i ? '' : 'on'}" data-i="${i}"></button>`).join('')}</div>` : ''}</div>`;
}
function initCarousel() {
  clearInterval(S.heroTimer);
  const tr = $('#htrack'), dots = $$('#hdots button');
  if (!tr || dots.length < 2) return;
  const at = () => Math.round(tr.scrollLeft / tr.clientWidth);
  const goTo = (i) => tr.scrollTo({ left: i * tr.clientWidth, behavior: 'smooth' });
  tr.addEventListener('scroll', () => { const i = at(); dots.forEach((d, k) => d.classList.toggle('on', k === i)); }, { passive: true });
  dots.forEach((d) => d.onclick = () => goTo(+d.dataset.i));
  let hold = 0; tr.addEventListener('touchstart', () => { hold = Date.now(); }, { passive: true });
  S.heroTimer = setInterval(() => { if (!document.body.contains(tr)) return clearInterval(S.heroTimer); if (Date.now() - hold > 6000) goTo((at() + 1) % dots.length); }, 4800);
}
function featuredCard(p) {
  const price = unitPrice(p);
  return `<a class="feat" href="#/p/${p.id}"><div class="ph">${pImg(p)}</div>
    <div class="ft"><span class="eyebrow">${esc(t('featured'))}</span><h3>${esc(loc(p, 'name'))}</h3>${loc(p, 'desc') ? `<p>${esc(loc(p, 'desc'))}</p>` : ''}
      <div class="row2"><span class="price">${money(price)}</span><span class="go">→</span></div></div></a>`;
}
function pHome() {
  const banner = S.promos[0];
  const pop = S.products.filter((p) => p.is_popular).slice(0, 8);
  const fresh = S.products.filter((p) => p.is_new).slice(0, 8);
  const offers = S.products.filter((p) => promoPct(p.id) || (p.old_price && Number(p.old_price) > Number(p.price))).slice(0, 8);
  view().innerHTML = `<div class="page">
    <div class="topbar glass" style="justify-content:space-between">
      <div class="brand"><div class="logo">${logoHtml()}</div><div><h1 class="serif" style="font-size:26px;line-height:1">${esc(SETTINGS.business_name || 'Klubnika_ZF')}</h1><p class="muted" style="margin:2px 0 0;font-size:11px">${esc(t('place'))}</p></div></div>
      <div style="display:flex;gap:8px"><a class="icon-btn" href="#/notifications" aria-label="${esc(t('notif'))}">${I.bell}${S.unread ? `<span class="badge">${S.unread}</span>` : ''}</a>
      <a class="icon-btn" href="#/cart" aria-label="${esc(t('cart'))}">${I.bag}${cartCount() ? `<span class="badge">${cartCount()}</span>` : ''}</a></div>
    </div>
    <form class="search" onsubmit="event.preventDefault();go('/search?q='+encodeURIComponent(this.q.value))">${I.search}<input name="q" placeholder="${esc(t('search_ph'))}" aria-label="${esc(t('search_ph'))}" enterkeyhint="search"></form>
    ${heroCarousel()}
    <section style="display:flex;flex-direction:column;gap:12px"><div class="sec-h"><h2>${esc(t('categories'))}</h2><a href="#/cat">${esc(t('all'))}</a></div>
      <div class="catrow">${S.cats.map((c) => `<a class="catph" href="#/cat/${esc(c.slug)}"><img src="${esc(catPhoto(c))}" alt="" loading="lazy" onerror="this.remove()"><i>${ART.catIcon(c.slug, 20)}</i><span>${esc(loc(c, 'name'))}</span></a>`).join('')}</div></section>
    ${S.products.length ? '' : `<div class="empty">${emptyPhoto()}<span>${esc(t('no_products'))}</span></div>`}
    ${pop.length ? `<section style="display:flex;flex-direction:column;gap:12px"><div class="sec-h"><h2>${esc(t('popular'))}</h2></div>${featuredCard(pop[0])}${pop.length > 1 ? `<div class="grid2">${pop.slice(1).map(pcard).join('')}</div>` : ''}</section>` : ''}
    ${offers.length ? `<section style="display:flex;flex-direction:column;gap:12px"><div class="sec-h"><h2>${esc(t('offers'))}</h2></div><div class="hlist">${offers.map(pcard).join('')}</div></section>` : ''}
    ${fresh.length ? `<section style="display:flex;flex-direction:column;gap:12px"><div class="sec-h"><h2>${esc(t('newest'))}</h2></div><div class="hlist">${fresh.map(pcard).join('')}</div></section>` : ''}
  </div>
  <button class="fab" onclick="go(S.cart.length ? '/checkout' : '/cat')">${I.bolt}${esc(t('quick_order'))}</button>`;
  initCarousel();
}

function pCat(slug, sort, query) {
  const cat = slug ? S.cats.find((c) => c.slug === slug) : null;
  let list = S.products.slice();
  if (cat) list = list.filter((p) => p.category_id === cat.id);
  if (query) { const qq = query.toLowerCase(); list = list.filter((p) => [p.name_tg, p.name_ru, p.name_en, p.desc_tg, p.desc_ru].join(' ').toLowerCase().includes(qq)); }
  sort = sort || 'pop';
  const by = { pop: (a, b) => (b.is_popular - a.is_popular) || (a.sort - b.sort), cheap: (a, b) => unitPrice(a) - unitPrice(b), exp: (a, b) => unitPrice(b) - unitPrice(a), new: (a, b) => (b.created_at > a.created_at ? 1 : -1) };
  list.sort(by[sort] || by.pop);
  const base = query != null ? '/search?q=' + encodeURIComponent(query) + '&' : '/cat' + (slug ? '/' + slug : '') + '?';
  view().innerHTML = `<div class="page">
    <div class="topbar">${backBtn('#/home')}<h1>${esc(query != null ? '«' + query + '»' : cat ? loc(cat, 'name') : t('catalog'))}</h1></div>
    ${query != null ? `<form class="search" onsubmit="event.preventDefault();go('/search?q='+encodeURIComponent(this.q.value))">${I.search}<input name="q" value="${esc(query)}" aria-label="${esc(t('search_ph'))}"></form>` : ''}
    <div class="chips"><a class="chip ${!cat && query == null ? 'on-choc' : ''}" href="#/cat">${esc(t('all'))}</a>${S.cats.map((c) => `<a class="chip ${cat?.id === c.id ? 'on-choc' : ''}" href="#/cat/${esc(c.slug)}">${esc(loc(c, 'name'))}</a>`).join('')}</div>
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px" class="muted"><span>${list.length} ${esc(t('products_n'))}</span>
      <select class="input" style="width:auto;height:38px;font-size:12px;font-weight:600" aria-label="sort" onchange="go('${base}sort='+this.value)">
        ${['pop', 'cheap', 'exp', 'new'].map((s) => `<option value="${s}" ${s === sort ? 'selected' : ''}>${esc(t('sort_' + s))}</option>`).join('')}</select></div>
    ${list.length ? `<div class="grid2">${list.map(pcard).join('')}</div>` : `<div class="empty">${emptyPhoto()}<span>${esc(t(query != null ? 'no_results' : 'no_products'))}</span></div>`}
  </div>`;
}

async function pProduct(id) {
  let p = prodById(id);
  if (!p) { const { data } = await sb.from('products').select('*').eq('id', id).eq('is_active', true).maybeSingle(); p = data; }
  if (!p) return go('/cat');
  const { data: vars } = await sb.from('product_variants').select('*').eq('product_id', id).eq('is_active', true).order('sort');
  const groups = {};
  (vars || []).forEach((v) => (groups[v.kind] = groups[v.kind] || []).push(v));
  const sel = {}; Object.keys(groups).forEach((k) => (sel[k] = groups[k][0].id));
  let qty = 1, imgI = 0;
  const imgs = p.images?.length ? p.images : [null];
  const draw = () => {
    const chosen = Object.values(sel).map((vid) => vars.find((v) => v.id === vid));
    const price = unitPrice(p, chosen);
    const old = promoPct(p.id) ? Number(p.price) + chosen.reduce((a, v) => a + Number(v.price_delta), 0) : (p.old_price && Number(p.old_price) > Number(p.price) ? Number(p.old_price) : 0);
    view().innerHTML = `<div class="page" style="padding-bottom:110px">
      <div class="gallery"><div class="main">${pImg(p, imgI)}</div>
        <div class="tl">${backBtn('#/cat')}</div>
        <button class="icon-btn tr" id="favbtn" aria-label="${esc(t('favorites'))}" aria-pressed="${S.favs.has(p.id)}">${S.favs.has(p.id) ? I.heartF : I.heart}</button>
        ${imgs.length > 1 ? `<div class="thumbs">${imgs.map((u, i) => `<button class="${i === imgI ? 'on' : ''}" data-i="${i}" aria-label="${i + 1}">${pImg(p, i)}</button>`).join('')}</div>` : ''}</div>
      <div><h1 class="serif" style="font-size:32px;line-height:1.05">${esc(loc(p, 'name'))}</h1>
        <div style="display:flex;align-items:baseline;gap:10px;margin-top:8px;flex-wrap:wrap"><span class="price" style="font-size:24px">${money(price)}</span>${old ? `<span class="old" style="font-size:14px">${money(old)}</span>` : ''}${p.weight ? `<span class="muted" style="font-size:13px">· ${esc(p.weight)}</span>` : ''}</div>
        ${loc(p, 'desc') ? `<p class="muted" style="margin:10px 0 0;font-size:14px;line-height:1.6;white-space:pre-line">${esc(loc(p, 'desc'))}</p>` : ''}</div>
      ${Object.keys(groups).map((k) => `<div><h2 style="font-size:14px;margin-bottom:10px">${esc(t(k))}</h2>
        <div style="display:flex;flex-wrap:wrap;gap:8px">${groups[k].map((v) => `<button class="opt ${sel[k] === v.id ? 'on' : ''}" data-k="${k}" data-v="${v.id}" aria-pressed="${sel[k] === v.id}">${k === 'chocolate' ? `<span class="sw" style="background:${swatch(v)}"></span>` : ''}${esc(loc(v, 'name'))}${Number(v.price_delta) ? ` <span class="muted">+${money(v.price_delta)}</span>` : ''}</button>`).join('')}</div></div>`).join('')}
      <label class="field" style="font-size:14px">${esc(t('greeting'))}<textarea class="input" id="greet" maxlength="300" placeholder="${esc(t('greeting_ph'))}">${esc(draw.greet || '')}</textarea></label>
    </div>
    <div class="sheet" style="flex-direction:row;align-items:center">
      <div class="stepper"><button id="dec" aria-label="−">−</button><span aria-live="polite">${qty}</span><button id="inc" aria-label="+">+</button></div>
      <button class="btn btn-choc" style="flex:1;padding:0 10px;font-size:13px" id="tocart">${esc(t('add_cart'))}</button>
      <button class="btn btn-red" style="flex:1;padding:0 10px;font-size:13px" id="now">${esc(t('order_now'))}</button></div>`;
    $$('.opt').forEach((b) => b.onclick = () => { draw.greet = $('#greet').value; sel[b.dataset.k] = b.dataset.v; draw(); });
    $$('.thumbs button').forEach((b) => b.onclick = () => { draw.greet = $('#greet').value; imgI = +b.dataset.i; draw(); });
    $('#dec').onclick = () => { draw.greet = $('#greet').value; qty = Math.max(1, qty - 1); draw(); };
    $('#inc').onclick = () => { draw.greet = $('#greet').value; qty = Math.min(50, qty + 1); draw(); };
    $('#favbtn').onclick = () => toggleFav(p.id).then(() => { draw.greet = $('#greet').value; draw(); });
    const add = () => addToCart(p.id, qty, Object.values(sel), $('#greet').value.trim(), $('#tocart'));
    $('#tocart').onclick = add;
    $('#now').onclick = () => { add(); go('/checkout'); };
  };
  draw();
}

function swatch(v) {
  const n = [v.name_tg, v.name_ru, v.name_en].join(' ').toLowerCase();
  if (/сафед|бел|white/.test(n)) return 'radial-gradient(circle at 35% 30%,#FFFDF7,#EBD9B9)';
  if (/ширӣ|шири|молоч|milk/.test(n)) return 'radial-gradient(circle at 35% 30%,#B07A4A,#6E3F22)';
  if (/руби|ruby|гулобӣ|розов|pink/.test(n)) return 'radial-gradient(circle at 35% 30%,#F4A3B4,#C35A72)';
  return 'radial-gradient(circle at 35% 30%,#6A3522,#24100A)';
}
async function toggleFav(pid) {
  if (!S.user) { toast(t('need_login')); return go('/login?next=' + encodeURIComponent('p/' + pid)); }
  if (S.favs.has(pid)) { S.favs.delete(pid); const { error } = await sb.from('favorites').delete().eq('product_id', pid).eq('user_id', S.user.id); if (error) { S.favs.add(pid); toast(errText(error), true); } }
  else { S.favs.add(pid); const { error } = await sb.from('favorites').insert({ user_id: S.user.id, product_id: pid }); if (error) { S.favs.delete(pid); toast(errText(error), true); } }
}

/* cart lines with prices (display only; the server recalculates on order) */
async function cartLines() {
  const ids = [...new Set(S.cart.map((c) => c.product_id))];
  const { data: vars } = ids.length ? await sb.from('product_variants').select('*').in('product_id', ids).eq('is_active', true) : { data: [] };
  return S.cart.map((c) => {
    const p = prodById(c.product_id);
    const vs = c.variant_ids.map((id) => (vars || []).find((v) => v.id === id)).filter(Boolean);
    const unit = unitPrice(p, vs);
    return { ...c, p, vs, unit, line: unit * c.qty };
  });
}

async function pCart() {
  if (!S.cart.length) {
    view().innerHTML = `<div class="page"><div class="topbar">${backBtn('#/home')}<h1>${esc(t('cart'))}</h1></div>
      <div class="empty">${emptyPhoto()}<span>${esc(t('cart_empty'))}</span><a class="btn btn-red" href="#/cat">${esc(t('go_shop'))}</a></div></div>`;
    return;
  }
  const lines = await cartLines();
  const sub = lines.reduce((a, l) => a + l.line, 0);
  if (S.coupon && S.user) {
    const { data } = await sb.rpc('check_coupon', { p_code: S.coupon.code, p_subtotal: sub });
    S.coupon = data?.valid ? { code: S.coupon.code, discount: Number(data.discount) } : null;
  }
  const disc = S.coupon?.discount || 0;
  view().innerHTML = `<div class="page" style="padding-bottom:270px">
    <div class="topbar">${backBtn('#/home')}<h1>${esc(t('cart'))}</h1></div>
    ${lines.map((l, i) => `<div class="card citem" style="animation-delay:${i * 50}ms">
      <a class="ph" href="#/p/${l.p.id}" style="background:radial-gradient(circle,#fff,#FDE7EC)">${pImg(l.p)}</a>
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:8px;min-width:0">
        <div style="display:flex;justify-content:space-between;gap:8px"><div style="min-width:0"><p style="margin:0;font-size:14px;font-weight:600">${esc(loc(l.p, 'name'))}</p>
          <p class="muted" style="margin:3px 0 0;font-size:12px">${esc(l.vs.map((v) => loc(v, 'name')).join(' · '))}${l.greeting ? ' · «' + esc(l.greeting) + '»' : ''}</p></div>
          <button class="icon-btn" style="width:34px;height:34px;box-shadow:none;background:var(--beige)" aria-label="${esc(t('remove'))}" onclick="cartRemove('${esc(l.key)}')">${I.trash}</button></div>
        <div style="display:flex;justify-content:space-between;align-items:center"><span class="price">${money(l.line)}</span>
          <div class="stepper"><button aria-label="−" onclick="cartQty('${esc(l.key)}',-1)">−</button><span>${l.qty}</span><button aria-label="+" onclick="cartQty('${esc(l.key)}',1)">+</button></div></div>
      </div></div>`).join('')}
    <form class="card" style="display:flex;gap:8px;align-items:center;padding:6px 6px 6px 16px" onsubmit="event.preventDefault();applyCoupon(this)">
      ${I.ticket}<input name="code" class="input" style="box-shadow:none;height:40px;padding:0" placeholder="${esc(t('coupon_ph'))}" value="${esc(S.coupon?.code || '')}" aria-label="${esc(t('coupon_ph'))}" autocapitalize="characters">
      <button class="btn btn-choc btn-sm">${esc(t('apply'))}</button></form>
  </div>
  <div class="sheet">
    <div class="sumrow"><span>${esc(t('items_sum'))}</span><span>${money(sub)}</span></div>
    <div class="sumrow"><span>${esc(t('delivery'))}</span><span>${S.zones.length ? esc(t('by_zone')) : money(0)}</span></div>
    ${disc ? `<div class="sumrow" style="color:var(--green-text)"><span>${esc(t('discount'))} (${esc(S.coupon.code)})</span><span>−${money(disc)}</span></div>` : ''}
    <div style="height:1px;background:var(--beige)"></div>
    <div class="sumrow total"><span>${esc(t('total'))}</span><b>${money(Math.max(0, sub - disc))}</b></div>
    <a class="btn btn-red btn-block" href="#/checkout">${esc(t('checkout'))}</a></div>`;
}
function cartQty(key, d) { const c = S.cart.find((x) => x.key === key); if (!c) return; c.qty = Math.min(50, Math.max(1, c.qty + d)); saveCart(); pCart(); }
function cartRemove(key) { S.cart = S.cart.filter((x) => x.key !== key); saveCart(); pCart(); }
async function applyCoupon(f) {
  const code = f.code.value.trim().toUpperCase();
  if (!code) { S.coupon = null; return pCart(); }
  if (!S.user) { toast(t('need_login')); return go('/login?next=cart'); }
  const lines = await cartLines();
  const { data, error } = await sb.rpc('check_coupon', { p_code: code, p_subtotal: lines.reduce((a, l) => a + l.line, 0) });
  if (error || !data?.valid) { S.coupon = null; toast(t('coupon_bad'), true); }
  else { S.coupon = { code, discount: Number(data.discount) }; toast(t('coupon_ok')); }
  pCart();
}

async function pCheckout() {
  if (!S.cart.length) return go('/cart');
  const [lines, { data: addrs }] = await Promise.all([cartLines(), sb.from('addresses').select('*').order('created_at', { ascending: false })]);
  const sub = lines.reduce((a, l) => a + l.line, 0);
  const disc = S.coupon?.discount || 0;
  const today = new Date(); const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const max = new Date(); max.setDate(max.getDate() + 60);
  const slots = ['09:00–12:00', '12:00–15:00', '15:00–18:00', '18:00–21:00'];
  let lat = null, lng = null;
  view().innerHTML = `<form class="page" id="cf" novalidate style="padding-bottom:130px">
    <div class="topbar">${backBtn('#/cart')}<h1>${esc(t('checkout_t'))}</h1></div>
    <h2 class="muted" style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase">${esc(t('receiver'))}</h2>
    <div class="row"><label class="field">${esc(t('name'))}<input class="input" name="name" autocomplete="name" maxlength="80" required value="${esc(S.profile?.full_name || '')}" placeholder="${esc(t('name_ph'))}"></label>
      <label class="field">${esc(t('phone'))}<input class="input" name="phone" type="tel" autocomplete="tel" required value="${esc(prettyPhone(S.profile?.phone || ''))}" placeholder="+992 __ ___ __ __"></label></div>
    ${addrs?.length ? `<label class="field">${esc(t('saved_addr'))}<select class="input" id="addrsel"><option value="">—</option>${addrs.map((a) => `<option value="${a.id}">${esc((a.label ? a.label + ': ' : '') + a.address)}</option>`).join('')}</select></label>` : ''}
    <label class="field">${esc(t('address'))}<input class="input" name="address" autocomplete="street-address" maxlength="300" required placeholder="${esc(t('address_ph'))}"></label>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button type="button" class="btn btn-sm" id="geo" style="background:#fff;color:var(--red-text);box-shadow:inset 0 0 0 1.5px var(--pink)">${I.pin}${esc(t('map_btn'))}</button><span id="geoinfo" class="muted" style="font-size:12px"></span></div>
    <label class="check" style="font-size:13px"><input type="checkbox" name="saveaddr">${esc(t('save_addr'))}</label>
    ${S.zones.length ? `<label class="field">${esc(t('zone'))}<select class="input" name="zone" required><option value="">${esc(t('choose'))}</option>${S.zones.map((z) => `<option value="${z.id}" data-fee="${z.price}">${esc(loc(z, 'name'))} — ${money(z.price)}${z.eta_minutes ? ' · ~' + z.eta_minutes + ' min' : ''}</option>`).join('')}</select></label>` : ''}
    <h2 class="muted" style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;margin-top:4px">${esc(t('when'))}</h2>
    <div class="row"><label class="field">${esc(t('date'))}<input class="input" type="date" name="date" required min="${iso(today)}" max="${iso(max)}" value="${iso(today)}"></label>
      <label class="field">${esc(t('time'))}<select class="input" name="time">${slots.map((s) => `<option>${s}</option>`).join('')}</select></label></div>
    <label class="field">${esc(t('greeting'))}<input class="input" name="greeting" maxlength="300" placeholder="${esc(t('greeting_ph'))}" value="${esc(lines.map((l) => l.greeting).filter(Boolean)[0] || '')}"></label>
    <label class="field">${esc(t('comment'))}<input class="input" name="comment" maxlength="500" placeholder="${esc(t('comment_ph'))}"></label>
    <h2 class="muted" style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;margin-top:4px">${esc(t('pay'))}</h2>
    ${SETTINGS.cash_enabled !== false ? `<label class="opt on" style="display:flex;gap:12px;align-items:center"><input type="radio" name="pay" value="cash" checked style="accent-color:var(--red-btn)">${esc(t('pay_cash'))}</label>` : ''}
    ${SETTINGS.online_enabled ? `<label class="opt" style="display:flex;gap:12px;align-items:center"><input type="radio" name="pay" value="online" style="accent-color:var(--red-btn)">${esc(t('pay_online'))}</label>`
      : `<div class="opt" style="display:flex;gap:12px;align-items:center;background:var(--beige);color:#5C4A42"><input type="radio" disabled aria-label="${esc(t('pay_online'))}"><span>${esc(t('pay_online'))}<br><span style="font-size:11px;font-weight:500">${esc(t('pay_online_off'))}</span></span></div>`}
    <p class="err-text" id="ferr" role="alert"></p>
  </form>
  <div class="sheet" style="flex-direction:row;align-items:center;gap:14px">
    <div><p class="muted" style="margin:0;font-size:12px">${esc(t('total'))}</p><p class="price" style="margin:2px 0 0;font-size:20px" id="tot">${money(Math.max(0, sub - disc))}</p>
      <p class="muted" style="margin:0;font-size:11px" id="totd">${disc ? esc(t('discount')) + ' −' + money(disc) : ''}</p></div>
    <button class="btn btn-red" style="flex:1" id="place">${esc(t('confirm_order'))}</button></div>`;
  const f = $('#cf');
  const recalc = () => { const fee = Number(f.zone?.selectedOptions[0]?.dataset.fee || 0); $('#tot').textContent = money(Math.max(0, sub + fee - disc)); };
  f.zone && f.zone.addEventListener('change', recalc);
  $('#addrsel') && ($('#addrsel').onchange = (e) => { const a = addrs.find((x) => x.id === e.target.value); if (a) { f.address.value = a.address; lat = a.lat; lng = a.lng; $('#geoinfo').textContent = lat ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : ''; } });
  $('#geo').onclick = () => {
    if (!navigator.geolocation) return toast(t('err_generic'), true);
    navigator.geolocation.getCurrentPosition((pos) => {
      lat = pos.coords.latitude; lng = pos.coords.longitude;
      $('#geoinfo').innerHTML = `${esc(t('map_ok'))} · <a style="color:var(--red-text);font-weight:700" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${lat},${lng}">${esc(t('map_open'))}</a>`;
    }, () => toast(t('err_generic'), true), { enableHighAccuracy: true, timeout: 12000 });
  };
  const key = sessionStorage.getItem('kz-okey') || uuid(); sessionStorage.setItem('kz-okey', key);
  $('#place').onclick = (ev) => busy(ev.currentTarget, async () => {
    $$('.input', f).forEach((i) => i.classList.remove('err'));
    const bad = (el, msg) => { el.classList.add('err'); el.focus(); $('#ferr').textContent = msg; toast(msg, true); return null; };
    if (f.name.value.trim().length < 2) return bad(f.name, t('err_name'));
    if (!validPhone(f.phone.value)) return bad(f.phone, t('err_phone'));
    if (f.address.value.trim().length < 3) return bad(f.address, t('err_addr'));
    if (f.zone && !f.zone.value) return bad(f.zone, t('err_zone'));
    if (!f.date.value) return bad(f.date, t('err_date'));
    $('#ferr').textContent = '';
    const payload = {
      idempotency_key: key, customer_name: f.name.value.trim(), phone: normPhone(f.phone.value), address: f.address.value.trim(),
      lat, lng, zone_id: f.zone?.value || null, delivery_date: f.date.value, delivery_time: f.time.value,
      greeting: f.greeting.value.trim(), comment: f.comment.value.trim(), payment_method: (f.pay && f.pay.value) || 'cash',
      coupon_code: S.coupon?.code || null,
      items: S.cart.map((c) => ({ product_id: c.product_id, qty: c.qty, variant_ids: c.variant_ids }))
    };
    const { data, error } = await sb.rpc('place_order', { p: payload });
    if (error) { $('#ferr').textContent = errText(error); toast(errText(error), true); return; }
    if (f.saveaddr.checked) await sb.from('addresses').insert({ user_id: S.user.id, address: payload.address, lat, lng });
    sessionStorage.removeItem('kz-okey'); S.cart = []; S.coupon = null; saveCart();
    if ('Notification' in window && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (_) {} }
    go('/success/' + data.id);
  });
}

async function pSuccess(id) {
  const { data: o } = await sb.from('orders').select('*').eq('id', id).maybeSingle();
  if (!o) return go('/orders');
  view().innerHTML = `<div class="page" style="min-height:90vh;justify-content:center;align-items:center;text-align:center;gap:22px">
    <div class="okmark"><svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true"><circle class="ring" cx="66" cy="66" r="60"/><circle class="fill" cx="66" cy="66" r="52"/><path class="tick" d="M42 68 l16 16 l32 -34"/></svg></div>
    <div><h1 class="serif" style="font-size:38px;line-height:1.05">${esc(t('thanks'))}<br>${esc(t('order_ok'))}</h1><p class="muted" style="font-size:14px;line-height:1.55">${esc(t('order_ok_d'))}</p></div>
    <div class="card" style="width:100%;padding:16px;display:flex;flex-direction:column;gap:10px;font-size:13px;text-align:left">
      <div class="sumrow" style="color:var(--choc)"><span class="muted">${esc(t('order_no'))}</span><b>#${esc(o.number)}</b></div>
      <div class="sumrow" style="color:var(--choc)"><span class="muted">${esc(t('when'))}</span><b>${fmtDate(o.delivery_date)}, ${esc(o.delivery_time)}</b></div>
      <div class="sumrow" style="color:var(--choc)"><span class="muted">${esc(t('pay'))}</span><b>${esc(t(o.payment_method === 'cash' ? 'pay_cash' : 'pay_online'))}</b></div>
      <div class="sumrow" style="color:var(--choc)"><span class="muted">${esc(t('total'))}</span><b class="price">${money(o.total)}</b></div></div>
    <div style="width:100%;display:flex;flex-direction:column;gap:10px"><a class="btn btn-red" href="#/order/${o.id}">${esc(t('track'))}</a><a class="btn btn-ghost" href="#/home">${esc(t('to_home'))}</a></div></div>`;
}

async function pOrders() {
  const { data } = await sb.from('orders').select('id,number,status,total,created_at,delivery_date,delivery_time').order('created_at', { ascending: false });
  view().innerHTML = `<div class="page"><div class="topbar">${backBtn('#/profile')}<h1>${esc(t('my_orders'))}</h1></div>
    ${data?.length ? data.map((o) => `<a class="card" href="#/order/${o.id}" style="padding:16px;display:flex;justify-content:space-between;gap:10px;align-items:center">
      <div><b>#${esc(o.number)}</b><p class="muted" style="margin:4px 0 0;font-size:12px">${fmtDate(o.created_at, true)}</p></div>
      <div style="text-align:right">${stPill(o.status)}<p class="price" style="margin:6px 0 0">${money(o.total)}</p></div></a>`).join('')
      : `<div class="empty">${emptyPhoto()}<span>${esc(t('no_orders'))}</span><a class="btn btn-red" href="#/cat">${esc(t('go_shop'))}</a></div>`}</div>`;
}

let orderChan = null;
async function pOrder(id) {
  const [{ data: o }, { data: items }, { data: hist }] = await Promise.all([
    sb.from('orders').select('*').eq('id', id).maybeSingle(),
    sb.from('order_items').select('*').eq('order_id', id),
    sb.from('order_status_history').select('*').eq('order_id', id).order('created_at')
  ]);
  if (!o) return go('/orders');
  const at = (s) => hist?.filter((h) => h.status === s).pop()?.created_at;
  const cur = STATUSES.indexOf(o.status);
  const steps = o.status === 'cancelled' ? ['received', 'cancelled'] : STATUSES;
  view().innerHTML = `<div class="page">
    <div class="topbar">${backBtn('#/orders')}<div><h1>#${esc(o.number)}</h1><p class="muted" style="margin:4px 0 0;font-size:12px">${esc(t('when'))}: ${fmtDate(o.delivery_date)}, ${esc(o.delivery_time)}</p></div></div>
    <div style="border-radius:24px;background:var(--choc);color:var(--cream);padding:18px;display:flex;align-items:center;gap:14px">
      <div style="width:52px;height:52px;border-radius:26px;background:var(--red);display:flex;align-items:center;justify-content:center;color:#fff">${I.bag}</div>
      <div><p style="margin:0;font-size:12px;color:#F5E9DD">${esc(t('current'))}</p><p style="margin:2px 0 0;font-size:18px;font-weight:700">${esc(t('st_' + o.status))}</p></div></div>
    <div class="card timeline" style="padding:20px 18px">${steps.map((s, i) => {
      const done = o.status === 'cancelled' ? true : i < cur; const isCur = o.status === 'cancelled' ? s === 'cancelled' : i === cur;
      return `<div class="step"><div class="dotcol"><div class="dot ${isCur ? 'cur' : done ? 'done' : ''}"></div>${i < steps.length - 1 ? `<div class="line ${done ? 'done' : ''}"></div>` : ''}</div>
        <div class="txt"><p style="margin:0;font-size:14px;font-weight:${i <= cur || isCur ? 700 : 500}" class="${i <= cur || isCur ? '' : 'muted'}">${esc(t('st_' + s))}</p><p class="muted" style="margin:2px 0 0;font-size:12px">${at(s) ? fmtDate(at(s), true) : '—'}</p></div></div>`; }).join('')}</div>
    <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:8px;font-size:13px">
      ${(items || []).map((i) => `<div class="sumrow" style="color:var(--choc)"><span>${esc(i.product_name)} × ${i.qty}${i.variant_names ? ' · ' + esc(i.variant_names) : ''}</span><b>${money(i.line_total)}</b></div>`).join('')}
      <div class="sumrow"><span>${esc(t('delivery'))}</span><span>${money(o.delivery_fee)}</span></div>
      ${Number(o.discount) ? `<div class="sumrow" style="color:var(--green-text)"><span>${esc(t('discount'))}</span><span>−${money(o.discount)}</span></div>` : ''}
      <div class="sumrow total"><span>${esc(t('total'))}</span><b>${money(o.total)}</b></div></div>
    <div style="display:flex;gap:10px">${SETTINGS.phone ? `<a class="btn btn-red" style="flex:1" href="tel:+${esc(normPhone(SETTINGS.phone))}">${esc(t('call_shop'))}</a>` : ''}
      <button class="btn btn-ghost" style="flex:1" id="reorder">${esc(t('reorder'))}</button></div></div>`;
  $('#reorder').onclick = () => { (items || []).forEach((i) => i.product_id && prodById(i.product_id) && addToCart(i.product_id, i.qty, i.variant_ids || [], '')); go('/cart'); };
  if (orderChan) sb.removeChannel(orderChan);
  orderChan = sb.channel('o-' + id).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: 'id=eq.' + id }, () => { if (location.hash === '#/order/' + id) pOrder(id); }).subscribe();
}

async function pFav() {
  if (!S.user) {
    view().innerHTML = `<div class="page"><h1 class="serif" style="font-size:34px">${esc(t('favorites'))}</h1><div class="empty">${emptyPhoto()}<span>${esc(t('need_login'))}</span><a class="btn btn-red" href="#/login?next=fav">${esc(t('login'))}</a></div></div>`;
    return;
  }
  const list = S.products.filter((p) => S.favs.has(p.id));
  view().innerHTML = `<div class="page"><div><h1 class="serif" style="font-size:34px">${esc(t('favorites'))}</h1><p class="muted" style="margin:4px 0 0;font-size:13px">${list.length} ${esc(t('products_n'))}</p></div>
    ${list.length ? `<div class="grid2">${list.map(pcard).join('')}</div>` : `<div class="empty">${I.heart}<span>${esc(t('fav_empty'))}</span><a class="btn btn-red" href="#/cat">${esc(t('go_shop'))}</a></div>`}</div>`;
}

async function pProfile() {
  const [{ count: oc }, { data: addrs }] = await Promise.all([
    sb.from('orders').select('id', { count: 'exact', head: true }),
    sb.from('addresses').select('*').order('created_at', { ascending: false })
  ]);
  const p = S.profile || {};
  view().innerHTML = `<div class="page">
    <div style="display:flex;align-items:center;gap:14px">
      <div style="width:64px;height:64px;border-radius:32px;background:var(--pink);display:flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:30px;font-weight:700">${esc((p.full_name || '?').slice(0, 1).toUpperCase())}</div>
      <div style="flex:1;min-width:0"><h1 class="serif" style="font-size:28px">${esc(p.full_name || '—')}</h1><p class="muted" style="margin:2px 0 0;font-size:13px">${esc(prettyPhone(p.phone || ''))}</p></div>
      <button class="btn btn-sm btn-ghost" id="editp">${esc(t('edit'))}</button></div>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;text-align:center">
      <a class="card" href="#/orders" style="padding:12px 6px"><b style="font-size:20px">${oc || 0}</b><p class="muted" style="margin:2px 0 0;font-size:11px">${esc(t('orders'))}</p></a>
      <a class="card" href="#/fav" style="padding:12px 6px"><b style="font-size:20px">${S.favs.size}</b><p class="muted" style="margin:2px 0 0;font-size:11px">${esc(t('favorites'))}</p></a>
      <div class="card" style="padding:12px 6px"><b style="font-size:20px">${addrs?.length || 0}</b><p class="muted" style="margin:2px 0 0;font-size:11px">${esc(t('addresses'))}</p></div></div>
    <div class="card menu" style="padding:4px 14px">
      <a href="#/orders"><span class="mic">${I.bag}</span><span style="flex:1">${esc(t('my_orders'))}</span></a>
      <a href="#/notifications"><span class="mic">${I.bell}</span><span style="flex:1">${esc(t('notif'))}</span>${S.unread ? `<span class="pill sale">${S.unread}</span>` : ''}</a>
      <a href="#/fav"><span class="mic">${I.heart}</span><span style="flex:1">${esc(t('favorites'))}</span></a></div>
    <section style="display:flex;flex-direction:column;gap:10px"><div class="sec-h"><h2 style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase" class="muted">${esc(t('saved_addr'))}</h2><a href="javascript:void 0" id="addaddr">${esc(t('add_address'))}</a></div>
      ${(addrs || []).map((a) => `<div class="card" style="padding:12px 14px;display:flex;gap:10px;align-items:center">${I.pin}<span style="flex:1;font-size:13px">${a.label ? '<b>' + esc(a.label) + '</b> · ' : ''}${esc(a.address)}</span>
        <button class="icon-btn" style="width:34px;height:34px;box-shadow:none;background:var(--beige)" aria-label="${esc(t('delete'))}" data-del="${a.id}">${I.trash}</button></div>`).join('')}</section>
    <section style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase" class="muted">${esc(t('language'))}</h2>
      <div class="seg">${[['tg', 'Тоҷикӣ'], ['ru', 'Русский'], ['en', 'English']].map(([k, n]) => `<button class="${LANG === k ? 'on' : ''}" onclick="setLang('${k}')">${n}</button>`).join('')}</div></section>
    ${SETTINGS.phone || SETTINGS.instagram ? `<div class="card menu" style="padding:4px 14px">
      ${SETTINGS.phone ? `<a href="tel:+${esc(normPhone(SETTINGS.phone))}"><span class="mic">${I.pin}</span><span style="flex:1">${esc(t('contact'))}: ${esc(SETTINGS.phone)}</span></a>` : ''}
      ${SETTINGS.instagram ? `<a href="${esc(SETTINGS.instagram)}" target="_blank" rel="noopener"><span class="mic">${I.heart}</span><span style="flex:1">Instagram</span></a>` : ''}</div>` : ''}
    ${p.role === 'admin' && window.startAdmin ? `<button class="btn btn-choc" id="toadmin">⚙ ${esc(t('a_panel'))}</button>` : ''}
    <button class="btn btn-ghost-red" id="logout">${esc(t('logout'))}</button></div>`;
  $('#toadmin') && ($('#toadmin').onclick = openAdmin);
  $('#logout').onclick = async () => { await sb.auth.signOut(); go('/home'); };
  $$('[data-del]').forEach((b) => b.onclick = async () => { await sb.from('addresses').delete().eq('id', b.dataset.del); pProfile(); });
  $('#addaddr').onclick = () => modal(`<h2 class="serif" style="font-size:26px">${esc(t('add_address'))}</h2>
    <label class="field">${esc(t('label'))}<input class="input" id="al" maxlength="40" placeholder="Хона / Кор"></label>
    <label class="field">${esc(t('address'))}<input class="input" id="aa" maxlength="300" placeholder="${esc(t('address_ph'))}"></label>
    <button class="btn btn-red" id="as">${esc(t('save'))}</button>`, (m, close) => {
    $('#as', m).onclick = (e) => busy(e.currentTarget, async () => {
      const address = $('#aa', m).value.trim(); if (address.length < 3) return toast(t('err_addr'), true);
      const { error } = await sb.from('addresses').insert({ user_id: S.user.id, label: $('#al', m).value.trim() || null, address });
      if (error) return toast(errText(error), true); close(); pProfile();
    });
  });
  $('#editp').onclick = () => modal(`<h2 class="serif" style="font-size:26px">${esc(t('profile'))}</h2>
    <label class="field">${esc(t('name'))}<input class="input" id="pn" maxlength="80" value="${esc(p.full_name || '')}"></label>
    <label class="field">${esc(t('phone'))}<input class="input" id="pp" type="tel" value="${esc(prettyPhone(p.phone || ''))}"></label>
    <label class="field">${esc(t('a_new_pass'))}<input class="input" id="pw" type="password" autocomplete="new-password" placeholder="${esc(t('a_new_pass_ph'))}"></label>
    <button class="btn btn-red" id="ps">${esc(t('save'))}</button>`, (m, close) => {
    $('#ps', m).onclick = (e) => busy(e.currentTarget, async () => {
      const full_name = $('#pn', m).value.trim(); const phone = $('#pp', m).value;
      if (full_name.length < 2) return toast(t('err_name'), true);
      if (!validPhone(phone)) return toast(t('err_phone'), true);
      const fields = {};
      if (full_name !== (p.full_name || '')) fields.full_name = full_name;
      if (normPhone(phone) !== (p.phone || '')) fields.phone = normPhone(phone);
      const pw = $('#pw', m).value;
      if (pw) { if (pw.length < 8) return toast(t('err_pass'), true); fields.password = pw; }
      if (Object.keys(fields).length) { try { await updateAccount(fields); } catch (er) { return toast(accountErr(er), true); } }
      S.profile = { ...S.profile, full_name, phone: normPhone(phone) }; close(); toast(t('saved')); pProfile();
    });
  });
}

async function pNotifs() {
  const { data } = await sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(50);
  view().innerHTML = `<div class="page"><div class="topbar">${backBtn('#/profile')}<h1>${esc(t('notif'))}</h1></div>
    ${data?.length ? data.map((n) => `<a class="card" href="${n.order_id ? '#/order/' + n.order_id : '#/home'}" style="padding:14px 16px;display:flex;gap:12px;align-items:flex-start;${n.read_at ? '' : 'box-shadow:inset 3px 0 0 var(--red),var(--shadow)'}">
      <span class="mic">${I.bell}</span><div style="flex:1"><b style="font-size:14px">${esc(notifTitle(n))}</b>${n.body ? `<p class="muted" style="margin:3px 0 0;font-size:13px">${esc(n.body)}</p>` : ''}<p class="muted" style="margin:4px 0 0;font-size:11px">${fmtDate(n.created_at, true)}</p></div></a>`).join('')
      : `<div class="empty">${I.bell}<span>${esc(t('no_notif'))}</span></div>`}</div>`;
  const unread = (data || []).filter((n) => !n.read_at && n.user_id).map((n) => n.id);
  if (unread.length) { await sb.from('notifications').update({ read_at: new Date().toISOString() }).in('id', unread); S.unread = 0; renderTabbar(); }
}

function pLogin(next) {
  if (S.user) return go('/' + (next || 'profile'));
  let reg = false;
  const draw = () => {
    view().innerHTML = `<form class="page" id="lf" novalidate style="min-height:88vh;justify-content:center;gap:22px">
      <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center"><div class="logo" style="width:84px;height:84px;border-radius:42px">${logoHtml()}</div>
        <h1 class="serif" style="font-size:36px">${esc(t('welcome'))}</h1><p class="muted" style="margin:0;font-size:13px">${esc(t('login_d'))}</p></div>
      <div class="seg two"><button type="button" class="${reg ? '' : 'on'}" data-r="0">${esc(t('login'))}</button><button type="button" class="${reg ? 'on' : ''}" data-r="1">${esc(t('register'))}</button></div>
      ${reg ? `<label class="field">${esc(t('name'))}<input class="input" name="name" autocomplete="name" maxlength="80" placeholder="${esc(t('name_ph'))}"></label>` : ''}
      <label class="field">${esc(t('phone'))}<input class="input" name="phone" type="tel" autocomplete="tel" placeholder="+992 __ ___ __ __"></label>
      <label class="field">${esc(t('password'))}<input class="input" name="pass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" placeholder="${esc(t('password_ph'))}"></label>
      <p class="err-text" id="lerr" role="alert"></p>
      <button class="btn btn-red" id="lgo">${esc(t(reg ? 'do_register' : 'do_login'))}</button>
      <p class="muted" style="margin:0;font-size:11px;line-height:1.5;text-align:center">${esc(t('privacy'))}</p></form>`;
    $$('[data-r]').forEach((b) => b.onclick = () => { reg = b.dataset.r === '1'; draw(); });
    $('#lf').onsubmit = (e) => { e.preventDefault(); $('#lgo').click(); };
    $('#lgo').onclick = (e) => { e.preventDefault(); busy(e.currentTarget, async () => {
      const f = $('#lf'); const err = (m) => { $('#lerr').textContent = m; };
      if (reg && f.name.value.trim().length < 2) return err(t('err_name'));
      if (!validPhone(f.phone.value)) return err(t('err_phone'));
      if (f.pass.value.length < 8) return err(t('err_pass'));
      const email = phoneEmail(f.phone.value);
      let res;
      if (reg) {
        let r;
        try {
          r = await fetch(KZ_CONFIG.url + '/functions/v1/register', {
            method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KZ_CONFIG.key },
            body: JSON.stringify({ phone: normPhone(f.phone.value), password: f.pass.value, full_name: f.name.value.trim() })
          });
        } catch (e) { return err(t('err_net') + ' ' + t('err_net_hint') + ' [' + (e && e.message || e) + ']'); }
        if (!r.ok) {
          const code = (await r.json().catch(() => ({}))).error;
          return err(code === 'EXISTS' ? t('err_exists') : code === 'RATE_LIMIT' ? t('err_rate') : code === 'BAD_PHONE' ? t('err_phone') : code === 'BAD_PASSWORD' ? t('err_pass') : t('err_generic'));
        }
      }
      res = await sb.auth.signInWithPassword({ email, password: f.pass.value });
      if (res.error) return err(errText(res.error));
      await setUser(res.data.user);
      go('/' + (next || 'profile'));
    }); };
  };
  draw();
}

/* admin mode inside the app (only for accounts with role = admin; the server checks the role on every request) */
function openAdmin() {
  window.removeEventListener('hashchange', route);
  if (orderChan) sb.removeChannel(orderChan);
  if (S.channel) sb.removeChannel(S.channel);
  $('.app').remove(); $('#tabbar').remove(); $('.fab')?.remove();
  const r = document.createElement('div'); r.id = 'root'; document.body.appendChild(r);
  history.replaceState(null, '', '#/dash');
  window.scrollTo(0, 0);
  window.startAdmin();
}

boot();
