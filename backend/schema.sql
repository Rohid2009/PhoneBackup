create extension if not exists pgcrypto with schema extensions;

create table public.users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  pass_hash text not null,
  lang text not null default 'tj' check (lang in ('tj','uz')),
  created_at timestamptz not null default now()
);
create table public.sessions (
  token_hash text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index on public.sessions(user_id);
create table public.progress (
  user_id uuid primary key references public.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  xp integer not null default 0,
  level smallint not null default 0,
  streak integer not null default 0,
  updated_at timestamptz not null default now()
);
create table public.weekly_xp (
  user_id uuid not null references public.users(id) on delete cascade,
  week date not null,
  xp integer not null default 0,
  primary key (user_id, week)
);
create index on public.weekly_xp(week, xp desc);
create table public.friends (
  user_id uuid not null references public.users(id) on delete cascade,
  friend_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
create table public.ai_usage (
  user_id uuid not null references public.users(id) on delete cascade,
  day date not null,
  calls integer not null default 0,
  primary key (user_id, day)
);

alter table public.users enable row level security;
alter table public.sessions enable row level security;
alter table public.progress enable row level security;
alter table public.weekly_xp enable row level security;
alter table public.friends enable row level security;
alter table public.ai_usage enable row level security;
revoke all on public.users, public.sessions, public.progress, public.weekly_xp, public.friends, public.ai_usage from anon, authenticated;

create or replace function public.ustod_week() returns date language sql stable set search_path = '' as
$$ select (date_trunc('week', now() at time zone 'Asia/Dushanbe'))::date $$;

create or replace function public.ustod_user_json(p_uid uuid) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object('id', u.id, 'username', u.username, 'name', u.name, 'lang', u.lang)
   from public.users u where u.id = p_uid $$;

create or replace function public.ustod_new_session(p_uid uuid) returns text language plpgsql volatile set search_path = '' as
$$ declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.sessions(token_hash, user_id) values (encode(extensions.digest(t, 'sha256'), 'hex'), p_uid);
  delete from public.sessions where user_id = p_uid and token_hash not in (
    select token_hash from public.sessions where user_id = p_uid order by last_seen desc limit 10);
  return t;
end $$;

create or replace function public.ustod_auth(p_token text) returns uuid language plpgsql volatile set search_path = '' as
$$ declare uid uuid;
begin
  if p_token is null or length(p_token) <> 64 then return null; end if;
  update public.sessions set last_seen = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
   returning user_id into uid;
  return uid;
end $$;

create or replace function public.ustod_register(p_username text, p_name text, p_password text, p_lang text default 'tj')
returns jsonb language plpgsql volatile set search_path = '' as
$$ declare uid uuid; u text := lower(trim(p_username)); n text := trim(p_name);
begin
  if u !~ '^[a-z0-9_]{3,20}$' then return jsonb_build_object('error','bad_username'); end if;
  if n = '' or char_length(n) > 40 then return jsonb_build_object('error','bad_name'); end if;
  if p_password is null or char_length(p_password) < 6 or char_length(p_password) > 72 then return jsonb_build_object('error','bad_password'); end if;
  if exists (select 1 from public.users where username = u) then return jsonb_build_object('error','taken'); end if;
  insert into public.users(username, name, pass_hash, lang)
  values (u, n, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), case when p_lang = 'uz' then 'uz' else 'tj' end)
  returning id into uid;
  insert into public.progress(user_id) values (uid);
  return jsonb_build_object('token', public.ustod_new_session(uid), 'user', public.ustod_user_json(uid), 'state', null);
end $$;

create or replace function public.ustod_login(p_username text, p_password text) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare r public.users;
begin
  select * into r from public.users where username = lower(trim(p_username));
  if r.id is null or r.pass_hash <> extensions.crypt(coalesce(p_password,''), r.pass_hash) then
    return jsonb_build_object('error','bad_login'); end if;
  return jsonb_build_object('token', public.ustod_new_session(r.id), 'user', public.ustod_user_json(r.id),
    'state', (select nullif(p.state, '{}'::jsonb) from public.progress p where p.user_id = r.id));
end $$;

create or replace function public.ustod_logout(p_token text) returns jsonb language sql volatile set search_path = '' as
$$ delete from public.sessions where token_hash = encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex');
   select jsonb_build_object('ok', true) $$;

create or replace function public.ustod_me(p_token text) returns jsonb language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token);
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  return jsonb_build_object('user', public.ustod_user_json(uid),
    'state', (select nullif(p.state, '{}'::jsonb) from public.progress p where p.user_id = uid),
    'updated_at', (select p.updated_at from public.progress p where p.user_id = uid));
end $$;

create or replace function public.ustod_sync(p_token text, p_state jsonb, p_force boolean default false) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); old_xp int; new_xp int; d int;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 400000 then
    return jsonb_build_object('error','bad_state'); end if;
  new_xp := greatest(0, least(coalesce((p_state->>'xp')::int, 0), 10000000));
  select xp into old_xp from public.progress where user_id = uid for update;
  if not coalesce(p_force, false) and new_xp < coalesce(old_xp, 0) then
    -- another phone saved more progress: send it back instead of overwriting it
    return jsonb_build_object('error','stale', 'state', (select p.state from public.progress p where p.user_id = uid));
  end if;
  d := greatest(0, least(new_xp - coalesce(old_xp, 0), 1500));
  insert into public.progress(user_id, state, xp, level, streak, updated_at)
  values (uid, p_state, new_xp, coalesce((p_state->>'level')::int, 0)::smallint, coalesce((p_state->>'streak')::int, 0), now())
  on conflict (user_id) do update set state = excluded.state, xp = excluded.xp, level = excluded.level,
    streak = excluded.streak, updated_at = now();
  if d > 0 then
    insert into public.weekly_xp(user_id, week, xp) values (uid, public.ustod_week(), d)
    on conflict (user_id, week) do update set xp = public.weekly_xp.xp + excluded.xp;
  end if;
  return jsonb_build_object('ok', true, 'gained', d);
end $$;

create or replace function public.ustod_league(p_token text) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); wk date := public.ustod_week(); top jsonb; fr jsonb; me jsonb;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  with ranked as (
    select w.user_id, w.xp, rank() over (order by w.xp desc) as rnk from public.weekly_xp w where w.week = wk and w.xp > 0)
  select coalesce(jsonb_agg(jsonb_build_object('rank', r.rnk, 'name', u.name, 'username', u.username, 'xp', r.xp,
           'level', p.level, 'me', r.user_id = uid) order by r.rnk), '[]'::jsonb)
    into top
    from (select * from ranked order by rnk limit 30) r
    join public.users u on u.id = r.user_id left join public.progress p on p.user_id = r.user_id;
  with ranked as (
    select w.user_id, w.xp, rank() over (order by w.xp desc) as rnk from public.weekly_xp w where w.week = wk and w.xp > 0)
  select jsonb_build_object('rank', r.rnk, 'xp', r.xp) into me from ranked r where r.user_id = uid;
  select coalesce(jsonb_agg(jsonb_build_object('name', u.name, 'username', u.username,
           'xp', coalesce(w.xp, 0), 'level', p.level, 'streak', p.streak, 'me', u.id = uid) order by coalesce(w.xp, 0) desc), '[]'::jsonb)
    into fr
    from public.users u
    left join public.weekly_xp w on w.user_id = u.id and w.week = wk
    left join public.progress p on p.user_id = u.id
   where u.id = uid or u.id in (select f.friend_id from public.friends f where f.user_id = uid);
  return jsonb_build_object('week', wk, 'top', top, 'me', coalesce(me, jsonb_build_object('rank', null, 'xp', 0)),
    'friends', fr, 'players', (select count(*) from public.weekly_xp w where w.week = wk and w.xp > 0));
end $$;

create or replace function public.ustod_add_friend(p_token text, p_username text) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); fid uuid;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  select id into fid from public.users where username = lower(trim(p_username));
  if fid is null then return jsonb_build_object('error','no_user'); end if;
  if fid = uid then return jsonb_build_object('error','self'); end if;
  insert into public.friends(user_id, friend_id) values (uid, fid), (fid, uid) on conflict do nothing;
  return jsonb_build_object('ok', true, 'friend', public.ustod_user_json(fid));
end $$;

create or replace function public.ustod_set_profile(p_token text, p_name text, p_lang text) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token);
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  update public.users set name = coalesce(nullif(left(trim(p_name), 40), ''), name),
    lang = case when p_lang in ('tj','uz') then p_lang else lang end where id = uid;
  return jsonb_build_object('user', public.ustod_user_json(uid));
end $$;

create or replace function public.ustod_ai_quota(p_token text, p_limit int) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); c int;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  insert into public.ai_usage(user_id, day, calls) values (uid, (now() at time zone 'Asia/Dushanbe')::date, 1)
  on conflict (user_id, day) do update set calls = public.ai_usage.calls + 1 returning calls into c;
  if c > p_limit then return jsonb_build_object('error','limit', 'calls', c); end if;
  return jsonb_build_object('ok', true, 'calls', c);
end $$;

do $$ declare f text; begin
  foreach f in array array['ustod_week()','ustod_user_json(uuid)','ustod_new_session(uuid)','ustod_auth(text)',
    'ustod_register(text,text,text,text)','ustod_login(text,text)','ustod_logout(text)','ustod_me(text)',
    'ustod_sync(text,jsonb,boolean)','ustod_league(text)','ustod_add_friend(text,text)','ustod_set_profile(text,text,text)',
    'ustod_ai_quota(text,int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ===== 3.2: the owner types the Gemini key inside the app; it is kept in Supabase Vault =====
alter table public.users add column if not exists is_owner boolean not null default false;
create table if not exists public.owner_claim (
  id smallint primary key default 1 check (id = 1),
  code_hash text not null, tries integer not null default 0, used_at timestamptz);
alter table public.owner_claim enable row level security;
revoke all on public.owner_claim from public, anon, authenticated;
create or replace function public.ustod_user_json(p_uid uuid) returns jsonb language sql stable set search_path = '' as
$$ select jsonb_build_object('id', u.id, 'username', u.username, 'name', u.name, 'lang', u.lang, 'owner', u.is_owner)
   from public.users u where u.id = p_uid $$;
create or replace function public.ustod_claim_owner(p_token text, p_code text) returns jsonb
language plpgsql volatile set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); c public.owner_claim;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  if (select is_owner from public.users where id = uid) then return jsonb_build_object('ok', true); end if;
  select * into c from public.owner_claim where id = 1 for update;
  if c.id is null or c.used_at is not null or c.tries >= 10 then return jsonb_build_object('error','locked'); end if;
  if c.code_hash <> extensions.crypt(coalesce(trim(p_code), ''), c.code_hash) then
    update public.owner_claim set tries = tries + 1 where id = 1;
    return jsonb_build_object('error','bad_code'); end if;
  update public.owner_claim set used_at = now() where id = 1;
  update public.users set is_owner = true where id = uid;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.ustod_set_key(p_token text, p_key text) returns jsonb
language plpgsql volatile security definer set search_path = '' as
$$ declare uid uuid := public.ustod_auth(p_token); sid uuid;
begin
  if uid is null then return jsonb_build_object('error','auth'); end if;
  if not (select is_owner from public.users where id = uid) then return jsonb_build_object('error','not_owner'); end if;
  if p_key is null or char_length(p_key) not between 20 and 400 then return jsonb_build_object('error','bad_key'); end if;
  select id into sid from vault.secrets where name = 'gemini_api_key';
  if sid is null then perform vault.create_secret(p_key, 'gemini_api_key');
  else perform vault.update_secret(sid, p_key); end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.ustod_get_key() returns text
language sql stable security definer set search_path = '' as
$$ select decrypted_secret from vault.decrypted_secrets where name = 'gemini_api_key' limit 1 $$;
do $$ declare f text; begin
  foreach f in array array['ustod_user_json(uuid)','ustod_claim_owner(text,text)','ustod_set_key(text,text)','ustod_get_key()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
