"""UI smoke test: serves ./web locally, mocks the Supabase API, walks every screen,
collects JS errors and saves screenshots. Usage: python3 test/ui_smoke.py <web_dir> <out_dir>"""
import base64, json, re, sys, threading, time, functools, http.server, socketserver
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1], sys.argv[2]
PORT = int(sys.argv[3]) if len(sys.argv) > 3 else 8766
UID = "11111111-1111-1111-1111-111111111111"
CAT = [{"id": f"c{i}", "slug": s, "name_tg": n, "name_ru": n + " RU", "name_en": n + " EN", "sort": i, "is_active": True, "image_url": "https://images.unsplash.com/x.jpg" if i != 3 else None}
       for i, (s, n) in enumerate([("chocolate-strawberry", "Клубника дар шоколад"), ("gift-boxes", "Қуттиҳои тӯҳфавӣ"), ("romantic", "Тӯҳфаҳои ошиқона"), ("birthday", "Тӯҳфаҳо барои зодрӯз")])]
PROD = [{"id": f"p{i}", "category_id": "c0" if i < 3 else "c1", "name_tg": f"Маҳсулоти санҷишӣ {i}", "name_ru": f"Тестовый товар {i}", "name_en": f"Test product {i}",
         "desc_tg": "Тавсифи санҷишӣ", "price": 100 + i * 10, "images": ["https://images.unsplash.com/prod.jpg"] if i == 0 else [], "old_price": 150 if i == 1 else None, "weight": "12 дона",
         "is_active": True, "is_popular": i < 3, "is_new": i > 2, "sort": i, "created_at": "2026-12-0%dT10:00:00Z" % (i + 1)} for i in range(6)]
VARS = [{"id": "v1", "product_id": "p0", "kind": "chocolate", "name_tg": "Ширӣ", "price_delta": 0, "is_active": True, "sort": 0},
        {"id": "v2", "product_id": "p0", "kind": "chocolate", "name_tg": "Сиёҳ", "price_delta": 10, "is_active": True, "sort": 1},
        {"id": "v3", "product_id": "p0", "kind": "packaging", "name_tg": "Қуттии тӯҳфавӣ", "price_delta": 25, "is_active": True, "sort": 2}]
ORDER = {"id": "o1", "number": "KZ-1001", "user_id": UID, "customer_name": "Тест", "phone": "992900000000", "address": "Зафаробод", "zone_id": "z1",
         "delivery_date": "2026-12-12", "delivery_time": "12:00–15:00", "payment_method": "cash", "status": "preparing", "subtotal": 220, "delivery_fee": 15,
         "discount": 0, "total": 235, "created_at": "2026-12-10T08:00:00Z", "greeting": "Табрик!", "comment": None, "courier_id": None, "internal_note": None, "lat": None, "lng": None, "coupon_code": None}
DATA = {
    "business_settings": [{"id": 1, "business_name": "Klubnika_ZF", "logo_url": None, "phone": None, "instagram": "https://www.instagram.com/klubnika_zf/", "address": None,
                           "languages": ["tg", "ru", "en"], "cash_enabled": True, "online_enabled": False, "hero_image_url": "https://images.unsplash.com/h.jpg"}],
    "categories": CAT, "products": PROD, "product_variants": VARS,
    "promotions": [],
    "delivery_zones": [{"id": "z1", "name_tg": "Маркази ноҳия", "price": 15, "eta_minutes": 40, "is_active": True, "sort": 0}],
    "couriers": [{"id": "k1", "name": "Курьер", "phone": "992900000001", "is_active": True}],
    "profiles": [{"id": UID, "full_name": "Тест Корбар", "phone": "992900000000", "role": "admin", "lang": "tg"}],
    "favorites": [{"product_id": "p1"}], "addresses": [{"id": "a1", "user_id": UID, "label": "Хона", "address": "Зафаробод, кӯчаи 1", "lat": None, "lng": None}],
    "notifications": [{"id": "n1", "user_id": UID, "order_id": "o1", "title": "status_preparing", "body": "KZ-1001", "read_at": None, "created_at": "2026-12-10T09:00:00Z"}],
    "orders": [ORDER], "order_items": [{"id": "i1", "order_id": "o1", "product_id": "p0", "product_name": "Маҳсулоти санҷишӣ 0", "variant_ids": ["v2"], "variant_names": "Сиёҳ", "unit_price": 110, "qty": 2, "line_total": 220}],
    "order_status_history": [{"id": 1, "order_id": "o1", "status": "received", "created_at": "2026-12-10T08:00:00Z", "profiles": None}, {"id": 2, "order_id": "o1", "status": "confirmed", "created_at": "2026-12-10T08:10:00Z", "profiles": {"full_name": "Админ"}}, {"id": 3, "order_id": "o1", "status": "preparing", "created_at": "2026-12-10T08:30:00Z", "profiles": None}],
    "coupons": [{"id": "cp1", "code": "SWEET10", "discount_type": "percent", "value": 10, "min_total": 0, "used_count": 2, "max_uses": 50, "is_active": True, "created_at": "2026-12-01T00:00:00Z"}],
    "admin_logs": [{"id": 1, "admin_id": UID, "action": "update", "entity": "products", "details": {"after": {"name_tg": "Маҳсулот"}}, "created_at": "2026-12-10T09:00:00Z", "profiles": {"full_name": "Тест"}}],
}
RPC = {
    "admin_dashboard": {"today": 235, "week": 900, "month": 3400, "revenue": 3100, "orders": 18, "new": 2, "done": 14, "cancelled": 1,
                        "by_day": [{"d": "2026-12-%02d" % d, "s": (d * 37) % 300 + 50} for d in range(1, 11)], "top": [{"product_name": "Маҳсулоти санҷишӣ 0", "qty": 31}]},
    "admin_customers": [{"id": UID, "full_name": "Тест Корбар", "phone": "992900000000", "orders": 3, "spent": 640, "last_order": "2026-12-10T08:00:00Z", "created_at": "2026-12-01T00:00:00Z"}],
    "check_coupon": {"valid": True, "discount": 22},
    "place_order": {"id": "o1", "number": "KZ-1001", "total": 235, "duplicate": False},
    "admin_set_order_status": None,
}
calls = []

def jwt():
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return enc({"alg": "HS256", "typ": "JWT"}) + "." + enc({"sub": UID, "role": "authenticated", "exp": 4102444800}) + ".sig"

SESSION = {"access_token": jwt(), "refresh_token": "r", "token_type": "bearer", "expires_in": 3600, "expires_at": 4102444800,
           "user": {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "992900000000@phone.klubnika-zf.app", "app_metadata": {}, "user_metadata": {}}}

def handle(route):
    req = route.request; url = req.url
    if "images.unsplash.com" in url:
        return route.fulfill(status=200, content_type="image/jpeg", body=open("/tmp/fakephoto.jpg","rb").read())
    if "supabase.co" not in url:
        return route.abort() if "fonts.g" in url else route.continue_()
    calls.append((req.method, re.sub(r"https://[^/]+", "", url)[:140]))
    m = re.search(r"/rest/v1/rpc/(\w+)", url)
    if m:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(RPC.get(m.group(1))))
    m = re.search(r"/rest/v1/(\w+)", url)
    if m:
        rows = DATA.get(m.group(1), [])
        if req.method in ("PATCH", "DELETE", "POST"):
            return route.fulfill(status=201, content_type="application/json", body=json.dumps(rows[:1] if "return=representation" in (req.headers.get("prefer") or "") and "object" not in (req.headers.get("accept") or "") else (rows[0] if rows else {})))
        if req.method == "HEAD":
            return route.fulfill(status=200, headers={"content-range": f"0-0/{len(rows)}"}, body="")
        if "pgrst.object" in (req.headers.get("accept") or ""):
            return route.fulfill(status=200, content_type="application/json", body=json.dumps(rows[0] if rows else None))
        return route.fulfill(status=200, content_type="application/json", headers={"content-range": f"0-{len(rows)}/{len(rows)}"}, body=json.dumps(rows))
    if "/functions/v1/account" in url:
        calls.append(("ACCOUNT", req.post_data or ""))
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))
    if "/functions/v1/register" in url:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))
    if "/auth/v1/token" in url or "/auth/v1/signup" in url:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(SESSION))
    if "/auth/v1/user" in url:
        return route.fulfill(status=200, content_type="application/json", body=json.dumps(SESSION["user"]))
    if "/auth/v1/logout" in url:
        return route.fulfill(status=204, body="")
    return route.fulfill(status=404, body="{}")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=WEB))
threading.Thread(target=srv.serve_forever, daemon=True).start()

errors = []
def run(page, name, url, wait=900, action=None, full=False):
    page.goto(url); page.wait_for_timeout(wait)
    if action: action(page); page.wait_for_timeout(600)
    page.screenshot(path=f"{OUT}/{name}.png", full_page=full)
    print("shot", name)

with sync_playwright() as p:
    b = p.chromium.launch()
    # ---- customer (guest) ----
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1)
    ctx.route("**/*", handle)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(("page", str(e))))
    pg.on("console", lambda m: m.type == "error" and errors.append(("console", m.text)))
    base = f"http://127.0.0.1:{PORT}/index.html"
    pg.goto(base); pg.wait_for_timeout(300); pg.screenshot(path=f"{OUT}/c00_splash.png")
    pg.wait_for_timeout(1400)
    run(pg, "c01_home", base + "#/home", full=True)
    run(pg, "c02_category", base + "#/cat/chocolate-strawberry")
    run(pg, "c03_product", base + "#/p/p0", action=lambda x: (x.click("text=Сиёҳ"), x.click("#inc")))
    pg.click("#tocart"); pg.wait_for_timeout(300)
    run(pg, "c04_cart", base + "#/cart")
    run(pg, "c05_login_redirect", base + "#/checkout")
    run(pg, "c06_register", base + "#/login", action=lambda x: x.click("[data-r='1']"))
    pg.fill("[name=name]", "Тест"); pg.fill("[name=phone]", "900000000"); pg.fill("[name=pass]", "secret123"); pg.click("#lgo"); pg.wait_for_timeout(1200)
    print("after register ->", pg.url)
    run(pg, "c07_checkout", base + "#/checkout", full=True)
    pg.fill("[name=address]", "Зафаробод, кӯчаи Сомонӣ 5"); pg.select_option("[name=zone]", "z1"); pg.click("#place"); pg.wait_for_timeout(1200)
    print("after order ->", pg.url)
    pg.screenshot(path=f"{OUT}/c08_success.png")
    run(pg, "c09_tracking", base + "#/order/o1", full=True)
    run(pg, "c10_profile", base + "#/profile", full=True)
    run(pg, "c11_favorites", base + "#/fav")
    run(pg, "c12_notifications", base + "#/notifications")
    pg.goto(base + "#/profile"); pg.wait_for_timeout(700); pg.click("text=Русский"); pg.wait_for_timeout(700)
    run(pg, "c13_home_ru", base + "#/home")
    pg.evaluate("setLang('en')"); pg.wait_for_timeout(400)
    run(pg, "c14_cart_en", base + "#/cart")
    pg.evaluate("setLang('tg')")
    run(pg, "c15_search", base + "#/search?q=" + "санҷишӣ 4")
    # ---- admin inside the customer app ----
    pg.goto(base + "#/profile"); pg.wait_for_timeout(900)
    pg.click("#toadmin"); pg.wait_for_timeout(1500)
    pg.screenshot(path=f"{OUT}/m1_inapp_admin_dash.png", full_page=True); print("shot m1")
    pg.click("[data-tab=products]"); pg.wait_for_timeout(1000)
    pg.screenshot(path=f"{OUT}/m15_inapp_products_cats.png", full_page=True); print("shot m15")
    pg.click("text=+ Маҳсулоти нав"); pg.wait_for_timeout(800)
    pg.screenshot(path=f"{OUT}/m2_inapp_new_product.png"); print("shot m2")
    pg.evaluate("document.querySelector('.modal-bg').remove()")
    pg.click("[data-tab=orders]"); pg.wait_for_timeout(1000); pg.click("[data-oid]"); pg.wait_for_timeout(900)
    pg.screenshot(path=f"{OUT}/m3_inapp_order.png"); print("shot m3")
    pg.evaluate("document.querySelector('.modal-bg').remove()")
    pg.click("#shop"); pg.wait_for_timeout(2500)
    print("back to shop ->", pg.url, pg.locator("#tabbar").count())
    # ---- admin ----
    actx = b.new_context(viewport={"width": 1280, "height": 900})
    actx.route("**/*", handle)
    ap = actx.new_page()
    ap.on("pageerror", lambda e: errors.append(("admin page", str(e))))
    ap.on("console", lambda m: m.type == "error" and errors.append(("admin console", m.text)))
    abase = f"http://127.0.0.1:{PORT}/admin.html"
    run(ap, "a00_login", abase)
    ap.fill("[name=phone]", "900000000"); ap.fill("[name=pass]", "secret123"); ap.click("#ago"); ap.wait_for_timeout(1500)
    ap.screenshot(path=f"{OUT}/a01_dashboard.png", full_page=True); print("shot a01_dashboard")
    ap.click("[data-tab=settings]"); ap.wait_for_timeout(900)
    ap.fill("#acf [name=full_name]", "Соҳиби мағоза"); ap.fill("#acf [name=phone]", "901112233")
    ap.fill("#acf [name=pass]", "NewPass123"); ap.fill("#acf [name=pass2]", "NewPass123"); ap.click("#acsv"); ap.wait_for_timeout(1200)
    print("account toast:", ap.inner_text("#toast"), "| sent:", [c[1] for c in calls if c[0] == "ACCOUNT"])
    ap.screenshot(path=f"{OUT}/a_account.png", full_page=True)
    for tab in ["orders", "products", "customers", "promos", "delivery", "settings", "logs"]:
        ap.click(f"[data-tab={tab}]"); ap.wait_for_timeout(900)
        ap.screenshot(path=f"{OUT}/a_{tab}.png", full_page=True); print("shot a_" + tab)
    ap.click("[data-tab=orders]"); ap.wait_for_timeout(700); ap.click("[data-oid]"); ap.wait_for_timeout(900)
    ap.screenshot(path=f"{OUT}/a_order_modal.png"); print("shot a_order_modal")
    ap.evaluate("document.querySelector('.modal-bg').remove()"); ap.click("[data-tab=products]"); ap.wait_for_timeout(1200)
    ap.click("[data-ed=p0]"); ap.wait_for_timeout(900)
    ap.screenshot(path=f"{OUT}/a_product_modal.png"); print("shot a_product_modal")
    # mobile admin
    mctx = b.new_context(viewport={"width": 390, "height": 844}); mctx.route("**/*", handle)
    mp = mctx.new_page(); mp.on("pageerror", lambda e: errors.append(("mobile admin", str(e))))
    mp.goto(abase); mp.wait_for_timeout(800); mp.fill("[name=phone]", "900000000"); mp.fill("[name=pass]", "x"); mp.click("#ago"); mp.wait_for_timeout(1500)
    mp.screenshot(path=f"{OUT}/a_mobile.png"); print("shot a_mobile")
    b.close()

srv.shutdown()
place = [c for c in calls if "place_order" in c[1]]
print("place_order calls:", len(place))
print("ERRORS:", len(errors))
for e in errors[:30]: print(" ", e)
