-- Klubnika_ZF — final versions of server functions (run after schema.sql)

create or replace function public.promo_percent(p_product uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(max(discount_percent), 0) from public.promotions
   where is_active and discount_percent is not null and p_product = any(product_ids)
     and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now());
$$;
revoke all on function public.promo_percent(uuid) from public;
grant execute on function public.promo_percent(uuid) to anon, authenticated;

-- The ONLY way to create an order: prices, promotions, coupon and delivery fee are computed here.
-- Idempotent per (user, idempotency_key); max 5 orders / 10 min per user.
create or replace function public.place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); v_key uuid; v_existing public.orders; v_order public.orders; v_item jsonb; v_prod public.products;
  v_unit numeric(10,2); v_names text; v_vids uuid[]; v_nvalid int; v_qty int;
  v_subtotal numeric(10,2) := 0; v_fee numeric(10,2) := 0; v_disc numeric(10,2) := 0; v_coupon public.coupons;
  v_code text := upper(nullif(trim(p->>'coupon_code'), '')); v_method public.payment_method; v_settings public.business_settings;
  v_count int; v_date date;
begin
  if uid is null then raise exception 'AUTH_REQUIRED'; end if;
  begin
    v_key := (p->>'idempotency_key')::uuid;
    v_method := coalesce(p->>'payment_method', 'cash')::public.payment_method;
    v_date := (p->>'delivery_date')::date;
  exception when others then raise exception 'BAD_INPUT';
  end;
  if v_key is null then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;

  select * into v_existing from public.orders where user_id = uid and idempotency_key = v_key;
  if found then return jsonb_build_object('id', v_existing.id, 'number', v_existing.number, 'total', v_existing.total, 'duplicate', true); end if;

  select count(*) into v_count from public.orders where user_id = uid and created_at > now() - interval '10 minutes';
  if v_count >= 5 then raise exception 'RATE_LIMIT'; end if;

  select * into v_settings from public.business_settings where id = 1;
  if v_method = 'cash'   and not v_settings.cash_enabled   then raise exception 'PAYMENT_METHOD_DISABLED'; end if;
  if v_method = 'online' and not v_settings.online_enabled then raise exception 'PAYMENT_METHOD_DISABLED'; end if;

  if v_date is null or v_date < (now() at time zone 'Asia/Dushanbe')::date or v_date > current_date + 60 then raise exception 'BAD_DATE'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 or jsonb_array_length(p->'items') > 30 then raise exception 'BAD_ITEMS'; end if;

  if nullif(p->>'zone_id','') is not null then
    select price into v_fee from public.delivery_zones where id = (p->>'zone_id')::uuid and is_active;
    if not found then raise exception 'BAD_ZONE'; end if;
  elsif exists (select 1 from public.delivery_zones where is_active) then
    raise exception 'ZONE_REQUIRED';
  end if;

  insert into public.orders (user_id, customer_name, phone, address, lat, lng, zone_id, delivery_date, delivery_time,
                             comment, greeting, payment_method, subtotal, delivery_fee, discount, total, idempotency_key)
  values (uid, trim(p->>'customer_name'), trim(p->>'phone'), trim(p->>'address'),
          nullif(p->>'lat','')::double precision, nullif(p->>'lng','')::double precision,
          nullif(p->>'zone_id','')::uuid, v_date, p->>'delivery_time',
          nullif(trim(p->>'comment'),''), nullif(trim(p->>'greeting'),''), v_method, 0, v_fee, 0, 0, v_key)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p->'items') loop
    select * into v_prod from public.products where id = (v_item->>'product_id')::uuid and is_active;
    if not found then raise exception 'PRODUCT_UNAVAILABLE'; end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_vids from jsonb_array_elements_text(coalesce(v_item->'variant_ids','[]'::jsonb)) x;
    select count(*), v_prod.price + coalesce(sum(price_delta), 0), string_agg(name_tg, ', ' order by sort)
      into v_nvalid, v_unit, v_names
      from public.product_variants where product_id = v_prod.id and is_active and id = any(v_vids);
    if v_nvalid <> coalesce(array_length(v_vids,1),0) then raise exception 'BAD_VARIANT'; end if;
    v_unit := round(v_unit * (1 - public.promo_percent(v_prod.id) / 100), 2);
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty not between 1 and 50 then raise exception 'BAD_QTY'; end if;
    insert into public.order_items (order_id, product_id, product_name, variant_ids, variant_names, unit_price, qty, line_total)
    values (v_order.id, v_prod.id, v_prod.name_tg, v_vids, v_names, v_unit, v_qty, v_unit * v_qty);
    v_subtotal := v_subtotal + v_unit * v_qty;
  end loop;

  if v_code is not null then
    select * into v_coupon from public.coupons
     where code = v_code and is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())
       and (max_uses is null or used_count < max_uses)
     for update;
    if not found or v_subtotal < v_coupon.min_total then raise exception 'BAD_COUPON'; end if;
    v_disc := case when v_coupon.discount_type = 'percent' then round(v_subtotal * v_coupon.value / 100, 2) else least(v_coupon.value, v_subtotal) end;
    update public.coupons set used_count = used_count + 1 where id = v_coupon.id;
  end if;

  update public.orders set subtotal = v_subtotal, discount = v_disc, coupon_code = v_code, total = greatest(v_subtotal + v_fee - v_disc, 0)
   where id = v_order.id returning * into v_order;

  insert into public.order_status_history (order_id, status, changed_by) values (v_order.id, 'received', uid);
  insert into public.notifications (user_id, order_id, title, body) values (uid, v_order.id, 'order_received', v_order.number);
  update public.profiles set full_name = coalesce(nullif(full_name,''), trim(p->>'customer_name')), phone = coalesce(phone, trim(p->>'phone')) where id = uid;

  return jsonb_build_object('id', v_order.id, 'number', v_order.number, 'total', v_order.total, 'duplicate', false);
end $$;
revoke all on function public.place_order(jsonb) from public, anon;
grant execute on function public.place_order(jsonb) to authenticated;

-- status change: history + customer notification (title is a translation key for the app)
create or replace function public.admin_set_order_status(p_order uuid, p_status public.order_status, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  update public.orders set status = p_status where id = p_order returning * into o;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.order_status_history (order_id, status, note, changed_by) values (p_order, p_status, nullif(trim(p_note),''), auth.uid());
  insert into public.notifications (user_id, order_id, title, body) values (o.user_id, o.id, 'status_' || p_status::text, o.number);
end $$;
revoke all on function public.admin_set_order_status(uuid, public.order_status, text) from public, anon;
grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;

create or replace function public.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select jsonb_build_object(
    'today', coalesce(sum(total) filter (where created_at >= date_trunc('day', now() at time zone 'Asia/Dushanbe') at time zone 'Asia/Dushanbe' and status <> 'cancelled'), 0),
    'week',  coalesce(sum(total) filter (where created_at >= date_trunc('week', now() at time zone 'Asia/Dushanbe') at time zone 'Asia/Dushanbe' and status <> 'cancelled'), 0),
    'month', coalesce(sum(total) filter (where created_at >= date_trunc('month', now() at time zone 'Asia/Dushanbe') at time zone 'Asia/Dushanbe' and status <> 'cancelled'), 0),
    'revenue', coalesce(sum(total) filter (where status = 'delivered'), 0),
    'orders', count(*), 'new', count(*) filter (where status = 'received'),
    'done', count(*) filter (where status = 'delivered'), 'cancelled', count(*) filter (where status = 'cancelled'),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 's', s) order by d), '[]'::jsonb)
                 from (select (created_at at time zone 'Asia/Dushanbe')::date d, sum(total) s from public.orders
                        where created_at > now() - interval '14 days' and status <> 'cancelled' group by 1) x),
    'top', (select coalesce(jsonb_agg(t), '[]'::jsonb) from (
              select product_name, sum(qty) qty from public.order_items i join public.orders o on o.id = i.order_id
               where o.status <> 'cancelled' group by 1 order by 2 desc limit 5) t)
  ) into r from public.orders;
  return r;
end $$;
revoke all on function public.admin_dashboard() from public, anon;
grant execute on function public.admin_dashboard() to authenticated;

create or replace function public.admin_customers() returns table (id uuid, full_name text, phone text, orders bigint, spent numeric, last_order timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  return query
    select p.id, p.full_name, p.phone, count(o.id), coalesce(sum(o.total) filter (where o.status <> 'cancelled'), 0), max(o.created_at), p.created_at
      from public.profiles p left join public.orders o on o.user_id = p.id
     where p.role = 'customer' group by p.id order by max(o.created_at) desc nulls last;
end $$;
revoke all on function public.admin_customers() from public, anon;
grant execute on function public.admin_customers() to authenticated;

-- Make the first administrator (run once in the SQL editor, with the owner's phone):
-- update public.profiles set role = 'admin' where phone = '992XXXXXXXXX';
