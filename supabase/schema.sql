-- =====================================================================
-- KLUBNIKA_ZF — Database schema (PostgreSQL / Supabase)
-- Customers and admins share one database; access is enforced by RLS.
-- Prices, totals and coupons are always computed on the server.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Enums ----------
create type public.user_role      as enum ('customer', 'admin');
create type public.order_status   as enum ('received','confirmed','preparing','ready','on_delivery','delivered','cancelled');
create type public.payment_method as enum ('cash','online');
create type public.payment_status as enum ('pending','paid','failed','refunded');
create type public.discount_type  as enum ('percent','fixed');
create type public.variant_kind   as enum ('chocolate','packaging','size');

-- ---------- Profiles (Users + Admin Accounts) ----------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text check (char_length(full_name) <= 80),
  phone       text check (phone ~ '^\+?[0-9 ]{7,20}$'),
  role        public.user_role not null default 'customer',
  lang        text not null default 'tg' check (lang in ('tg','ru','en')),
  created_at  timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- new auth user -> profile row (always as customer)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (new.id,
          left(coalesce(new.raw_user_meta_data->>'full_name', ''), 80),
          nullif(new.raw_user_meta_data->>'phone', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- customers can never change their own role
create or replace function public.protect_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() and auth.uid() is not null then
    raise exception 'role change not allowed';
  end if;
  return new;
end $$;
create trigger profiles_protect_role before update on public.profiles
  for each row execute function public.protect_role();

-- ---------- Business settings (single row) ----------
create table public.business_settings (
  id              int primary key default 1 check (id = 1),
  business_name   text not null default 'Klubnika_ZF',
  logo_url        text,
  phone           text,
  instagram       text default 'https://www.instagram.com/klubnika_zf/',
  address         text,
  languages       text[] not null default array['tg','ru','en'],
  default_lang    text not null default 'tg',
  cash_enabled    boolean not null default true,
  online_enabled  boolean not null default false,   -- turned on only after a real provider is connected
  online_provider text,
  updated_at      timestamptz not null default now()
);
insert into public.business_settings (id) values (1);

-- ---------- Catalog ----------
create table public.categories (
  id        uuid primary key default gen_random_uuid(),
  slug      text unique not null,
  name_tg   text not null, name_ru text not null, name_en text not null,
  sort      int not null default 0,
  is_active boolean not null default true
);
insert into public.categories (slug, name_tg, name_ru, name_en, sort) values
 ('chocolate-strawberry','Клубника дар шоколад','Клубника в шоколаде','Chocolate Strawberries',1),
 ('gift-boxes','Қуттиҳои тӯҳфавӣ','Подарочные боксы','Gift Boxes',2),
 ('romantic','Тӯҳфаҳои ошиқона','Романтические подарки','Romantic Gifts',3),
 ('birthday','Тӯҳфаҳо барои зодрӯз','Подарки на день рождения','Birthday Gifts',4),
 ('special','Фармоишҳои махсус','Особые заказы','Special Orders',5),
 ('seasonal','Пешниҳодҳои мавсимӣ','Сезонные предложения','Seasonal Offers',6);

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories(id) on delete set null,
  name_tg text not null, name_ru text, name_en text,
  desc_tg text, desc_ru text, desc_en text,
  price       numeric(10,2) not null check (price >= 0),
  old_price   numeric(10,2) check (old_price is null or old_price >= 0),
  weight      text,
  images      text[] not null default '{}',
  is_active   boolean not null default true,
  is_popular  boolean not null default false,
  is_new      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.products (category_id) where is_active;

create table public.product_variants (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  kind        public.variant_kind not null,
  name_tg text not null, name_ru text, name_en text,
  price_delta numeric(10,2) not null default 0,
  is_active   boolean not null default true,
  sort        int not null default 0
);
create index on public.product_variants (product_id);

-- ---------- Customer data ----------
create table public.addresses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  label      text check (char_length(label) <= 40),
  address    text not null check (char_length(address) between 3 and 300),
  lat double precision, lng double precision,
  created_at timestamptz not null default now()
);

create table public.favorites (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

-- ---------- Promotions & coupons ----------
create table public.coupons (
  id            uuid primary key default gen_random_uuid(),
  code          text unique not null check (code ~ '^[A-Z0-9_-]{3,30}$'),
  discount_type public.discount_type not null,
  value         numeric(10,2) not null check (value > 0),
  min_total     numeric(10,2) not null default 0,
  starts_at     timestamptz, ends_at timestamptz,
  max_uses      int, used_count int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.promotions (
  id          uuid primary key default gen_random_uuid(),
  title_tg text not null, title_ru text, title_en text,
  subtitle_tg text, subtitle_ru text, subtitle_en text,
  image_url   text,
  product_ids uuid[] not null default '{}',
  discount_percent numeric(5,2) check (discount_percent is null or (discount_percent > 0 and discount_percent < 100)),
  starts_at timestamptz, ends_at timestamptz,
  is_active   boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);

-- ---------- Delivery ----------
create table public.delivery_zones (
  id          uuid primary key default gen_random_uuid(),
  name_tg text not null, name_ru text, name_en text,
  price       numeric(10,2) not null default 0 check (price >= 0),
  eta_minutes int check (eta_minutes > 0),
  is_active   boolean not null default true,
  sort        int not null default 0
);

create table public.couriers (
  id        uuid primary key default gen_random_uuid(),
  name      text not null,
  phone     text,
  is_active boolean not null default true
);

-- ---------- Orders ----------
create sequence public.order_number_seq start 1001;

create table public.orders (
  id              uuid primary key default gen_random_uuid(),
  number          text unique not null default ('KZ-' || nextval('public.order_number_seq')),
  user_id         uuid not null references public.profiles(id) on delete restrict,
  customer_name   text not null check (char_length(customer_name) between 2 and 80),
  phone           text not null check (phone ~ '^\+?[0-9 ]{7,20}$'),
  address         text not null check (char_length(address) between 3 and 300),
  lat double precision, lng double precision,
  zone_id         uuid references public.delivery_zones(id),
  delivery_date   date not null,
  delivery_time   text not null check (char_length(delivery_time) <= 20),
  comment         text check (char_length(comment) <= 500),
  greeting        text check (char_length(greeting) <= 300),
  payment_method  public.payment_method not null default 'cash',
  payment_status  public.payment_status not null default 'pending',
  status          public.order_status not null default 'received',
  subtotal        numeric(10,2) not null,
  delivery_fee    numeric(10,2) not null default 0,
  discount        numeric(10,2) not null default 0,
  total           numeric(10,2) not null check (total >= 0),
  coupon_code     text,
  courier_id      uuid references public.couriers(id),
  internal_note   text,
  idempotency_key uuid not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, idempotency_key)          -- protects from duplicate orders
);
create index on public.orders (user_id, created_at desc);
create index on public.orders (status, created_at desc);

create table public.order_items (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders(id) on delete cascade,
  product_id    uuid references public.products(id) on delete set null,
  product_name  text not null,
  variant_ids   uuid[] not null default '{}',
  variant_names text,
  unit_price    numeric(10,2) not null,
  qty           int not null check (qty between 1 and 50),
  line_total    numeric(10,2) not null
);
create index on public.order_items (order_id);

create table public.order_status_history (
  id         bigserial primary key,
  order_id   uuid not null references public.orders(id) on delete cascade,
  status     public.order_status not null,
  note       text,
  changed_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.order_status_history (order_id, created_at);

-- Payments: written ONLY by the server (service role / edge function) after the provider confirms.
create table public.payments (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.orders(id) on delete cascade,
  provider        text not null,
  provider_txn_id text,
  amount          numeric(10,2) not null,
  status          public.payment_status not null default 'pending',
  raw             jsonb,
  created_at      timestamptz not null default now(),
  unique (provider, provider_txn_id)
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles(id) on delete cascade,  -- null = all customers (promo)
  order_id   uuid references public.orders(id) on delete cascade,
  kind       text not null default 'order',
  title      text not null,
  body       text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.admin_logs (
  id         bigserial primary key,
  admin_id   uuid references public.profiles(id),
  action     text not null,
  entity     text not null,
  entity_id  text,
  details    jsonb,
  created_at timestamptz not null default now()
);

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table public.profiles             enable row level security;
alter table public.business_settings    enable row level security;
alter table public.categories           enable row level security;
alter table public.products             enable row level security;
alter table public.product_variants     enable row level security;
alter table public.addresses            enable row level security;
alter table public.favorites            enable row level security;
alter table public.coupons              enable row level security;
alter table public.promotions           enable row level security;
alter table public.delivery_zones       enable row level security;
alter table public.couriers             enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;
alter table public.payments             enable row level security;
alter table public.notifications        enable row level security;
alter table public.admin_logs           enable row level security;

-- profiles
create policy "own profile read"   on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "own profile update" on public.profiles for update using (id = auth.uid() or public.is_admin());

-- public catalog (read for everyone, write for admins)
create policy "settings read"  on public.business_settings for select using (true);
create policy "settings admin" on public.business_settings for update using (public.is_admin());

create policy "categories read"  on public.categories for select using (is_active or public.is_admin());
create policy "categories admin" on public.categories for all using (public.is_admin()) with check (public.is_admin());

create policy "products read"  on public.products for select using (is_active or public.is_admin());
create policy "products admin" on public.products for all using (public.is_admin()) with check (public.is_admin());

create policy "variants read"  on public.product_variants for select using (is_active or public.is_admin());
create policy "variants admin" on public.product_variants for all using (public.is_admin()) with check (public.is_admin());

create policy "promotions read"  on public.promotions for select
  using ((is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())) or public.is_admin());
create policy "promotions admin" on public.promotions for all using (public.is_admin()) with check (public.is_admin());

create policy "zones read"  on public.delivery_zones for select using (is_active or public.is_admin());
create policy "zones admin" on public.delivery_zones for all using (public.is_admin()) with check (public.is_admin());

-- admin-only tables
create policy "coupons admin"  on public.coupons    for all using (public.is_admin()) with check (public.is_admin());
create policy "couriers admin" on public.couriers   for all using (public.is_admin()) with check (public.is_admin());
create policy "logs admin read" on public.admin_logs for select using (public.is_admin());
create policy "payments read"  on public.payments   for select
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));

-- customer-owned
create policy "addresses own" on public.addresses for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "favorites own" on public.favorites for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- orders: customers READ their own; all writes go through security-definer functions
create policy "orders read"  on public.orders for select using (user_id = auth.uid() or public.is_admin());
create policy "orders admin update" on public.orders for update using (public.is_admin());
create policy "items read"   on public.order_items for select
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));
create policy "history read" on public.order_status_history for select
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));

create policy "notifications read" on public.notifications for select
  using (user_id = auth.uid() or (user_id is null and auth.uid() is not null) or public.is_admin());
create policy "notifications mark read" on public.notifications for update using (user_id = auth.uid());
create policy "notifications admin" on public.notifications for insert with check (public.is_admin());

-- customers may only touch harmless profile columns / mark notifications read
revoke update on public.profiles from authenticated, anon;
grant update (full_name, phone, lang) on public.profiles to authenticated;
revoke update on public.notifications from authenticated, anon;
grant update (read_at) on public.notifications to authenticated;

-- =====================================================================
-- Audit log for every important admin change
-- =====================================================================
create or replace function public.audit_admin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() then
    insert into public.admin_logs (admin_id, action, entity, entity_id, details)
    values (auth.uid(), lower(tg_op), tg_table_name,
            coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'id', ''),
            case when tg_op = 'UPDATE' then jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new))
                 when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['products','product_variants','categories','coupons','promotions',
                           'delivery_zones','couriers','business_settings','orders','profiles']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s
                    for each row execute function public.audit_admin()', t);
  end loop;
end $$;

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
create trigger products_touch before update on public.products for each row execute function public.touch_updated_at();
create trigger orders_touch   before update on public.orders   for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.business_settings for each row execute function public.touch_updated_at();

-- place_order / promo_percent: see functions.sql (final versions)

-- coupon preview for the cart (does not consume the coupon)
create or replace function public.check_coupon(p_code text, p_subtotal numeric) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.coupons;
begin
  select * into c from public.coupons
   where code = upper(trim(p_code)) and is_active
     and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())
     and (max_uses is null or used_count < max_uses);
  if not found or p_subtotal < c.min_total then return jsonb_build_object('valid', false); end if;
  return jsonb_build_object('valid', true,
    'discount', case when c.discount_type = 'percent' then round(p_subtotal * c.value / 100, 2) else least(c.value, p_subtotal) end);
end $$;
grant execute on function public.check_coupon(text, numeric) to authenticated;

-- admin: change order status (history + customer notification + log)
create or replace function public.admin_set_order_status(p_order uuid, p_status public.order_status, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; msg text;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  update public.orders set status = p_status where id = p_order returning * into o;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, p_status, p_note, auth.uid());
  msg := case p_status
    when 'confirmed'   then 'Фармоиши шумо тасдиқ шуд'
    when 'preparing'   then 'Фармоиши шумо омода мешавад'
    when 'ready'       then 'Фармоиши шумо тайёр аст'
    when 'on_delivery' then 'Курьер ба роҳ баромад'
    when 'delivered'   then 'Фармоиш расонида шуд. Ташаккур!'
    when 'cancelled'   then 'Фармоиш бекор шуд'
    else 'Ҳолати фармоиш иваз шуд' end;
  insert into public.notifications (user_id, order_id, title, body) values (o.user_id, o.id, msg, o.number);
end $$;
grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;

-- admin: dashboard numbers
create or replace function public.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select jsonb_build_object(
    'today', coalesce(sum(total) filter (where created_at::date = current_date and status <> 'cancelled'), 0),
    'week',  coalesce(sum(total) filter (where created_at >= date_trunc('week', now()) and status <> 'cancelled'), 0),
    'month', coalesce(sum(total) filter (where created_at >= date_trunc('month', now()) and status <> 'cancelled'), 0),
    'revenue', coalesce(sum(total) filter (where status = 'delivered'), 0),
    'orders', count(*),
    'new', count(*) filter (where status = 'received'),
    'done', count(*) filter (where status = 'delivered'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 's', s) order by d), '[]')
                 from (select created_at::date d, sum(total) s from public.orders
                        where created_at > now() - interval '14 days' and status <> 'cancelled' group by 1) x),
    'top', (select coalesce(jsonb_agg(t), '[]') from (
              select product_name, sum(qty) qty from public.order_items i join public.orders o on o.id = i.order_id
               where o.status <> 'cancelled' group by 1 order by 2 desc limit 5) t)
  ) into r from public.orders;
  return r;
end $$;
grant execute on function public.admin_dashboard() to authenticated;

-- realtime for live order sync on all devices
alter publication supabase_realtime add table public.orders, public.order_status_history, public.notifications;

-- =====================================================================
-- Storage: product images and logo (public read, admin write)
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
create policy "media insert" on storage.objects for insert with check (bucket_id = 'media' and public.is_admin());
create policy "media update" on storage.objects for update using (bucket_id = 'media' and public.is_admin());
create policy "media delete" on storage.objects for delete using (bucket_id = 'media' and public.is_admin());

-- harden: trigger functions are not callable through the API
revoke execute on function public.audit_admin()      from public, anon, authenticated;
revoke execute on function public.handle_new_user()  from public, anon, authenticated;
revoke execute on function public.protect_role()     from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- Then run functions.sql
