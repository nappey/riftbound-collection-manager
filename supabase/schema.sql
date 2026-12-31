-- Card Manager — Supabase schema (free tier).
-- Run in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to re-run: every statement replaces or skips what's already there.
--
-- Who can see what: the site is for one Discord server. When someone signs in,
-- the site asks Discord (with that person's own sign-in token) whether they're
-- in the server, and marks them a member. Members see every member's shared
-- copy and can trade with each other; anyone else who signs in sees nothing
-- and can't save anything.
--
-- profiles       one per signed-in user: display name + whether they're a member
-- user_data      one per user: the same snapshot the desktop sync file held
--                (every game's collection, decks, trade lists…), last change wins.
--                Only its owner can read it.
-- shared_data    one per user: the trimmed copy the team sees (collection, foils,
--                looking-for and up-for-trade lists, shared decks, display name)
-- trade_requests one member asks another for cards and/or offers some

-- ── Your Discord server ─────────────────────────────────────────
-- In Discord: Settings → Advanced → turn on Developer Mode, then right-click
-- the server icon → Copy Server ID, and paste it between the quotes below.

create schema if not exists private;   -- not reachable through the website's API
create table if not exists private.settings (key text primary key, value text not null);
-- No policies: only the database's own functions (verify_membership) read it.
alter table private.settings enable row level security;
insert into private.settings (key, value) values ('discord_server_id', '1515344720119726221')
  on conflict (key) do update set value = excluded.value;

-- ── Tables ──────────────────────────────────────────────────────

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists member boolean not null default false;
alter table public.profiles add column if not exists member_checked_at timestamptz;

create table if not exists public.user_data (
  user_id uuid primary key references auth.users on delete cascade,
  snapshot jsonb not null,
  saved_at bigint not null,          -- snapshot.savedAt (ms since 1970)
  device_id text not null,           -- which browser saved it
  updated_at timestamptz not null default now(),
  -- One person's data is tens of KB; this stops a runaway client from filling
  -- the free plan's 500 MB.
  constraint snapshot_size check (pg_column_size(snapshot) < 2000000)
);

create table if not exists public.shared_data (
  user_id uuid primary key references auth.users on delete cascade,
  snapshot jsonb not null,
  saved_at bigint not null,
  updated_at timestamptz not null default now(),
  constraint shared_size check (pg_column_size(snapshot) < 2000000)
);

create table if not exists public.trade_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users on delete cascade,
  to_user uuid not null references auth.users on delete cascade,
  game_id text not null default 'riftbound' check (char_length(game_id) <= 40),
  wants jsonb not null default '{}',    -- { cardId: qty } the sender asks for
  offers jsonb not null default '{}',   -- { cardId: qty } the sender gives
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_user <> to_user),
  check (jsonb_typeof(wants) = 'object' and jsonb_typeof(offers) = 'object'),
  constraint trade_size check (pg_column_size(wants) + pg_column_size(offers) < 20000)
);
-- A trade's cards: { cardId: quantity } with whole quantities 1–99, at most 200 cards.
create or replace function public.valid_card_counts(j jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(j) = 'object'
     and (select count(*) from jsonb_object_keys(j)) <= 200
     and not exists (
       select 1 from jsonb_each(j) e
       where char_length(e.key) not between 1 and 64
          or jsonb_typeof(e.value) <> 'number'
          or (e.value)::numeric not between 1 and 99
          or (e.value)::numeric <> trunc((e.value)::numeric));
$$;
alter table public.trade_requests drop constraint if exists trade_cards;
alter table public.trade_requests add constraint trade_cards
  check (public.valid_card_counts(wants) and public.valid_card_counts(offers));
create index if not exists trade_requests_to on public.trade_requests (to_user, status);
create index if not exists trade_requests_from on public.trade_requests (from_user, status);

-- ── Membership ──────────────────────────────────────────────────

-- Is the signed-in caller a member? A check counts for 30 days, so someone who
-- leaves the server loses access within a month even if they never sign in
-- again; members just sign in with Discord again to renew it.
create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.member and p.member_checked_at > now() - interval '30 days'
                   from public.profiles p where p.id = (select auth.uid())), false);
$$;

-- Is someone else a member? Only answers for callers who are members themselves.
create or replace function public.team_member(uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_member() and exists (select 1 from public.profiles p where p.id = uid and p.member
                                        and p.member_checked_at > now() - interval '30 days');
$$;

-- Discord API call with the person's own sign-in token → JSON, or null on any error.
create extension if not exists http with schema extensions;
create or replace function private.discord_get(path text, token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r extensions.http_response;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
  select * into r from extensions.http((
    'GET', 'https://discord.com/api/v10' || path,
    array[extensions.http_header('Authorization', 'Bearer ' || token),
          extensions.http_header('User-Agent', 'card-manager (collection site)')],
    null, null)::extensions.http_request);
  if r.status <> 200 then return null; end if;
  return r.content::jsonb;
exception when others then
  return null;
end;
$$;

-- Called by the site right after Discord sign-in, with the Discord token that
-- sign-in returned. Checks the token belongs to the caller's own Discord
-- account, then whether that account is in the server. If Discord can't be
-- reached, the previous answer stands. → true if the caller is a member.
create or replace function public.verify_membership(provider_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_discord text;
  server text;
  who jsonb;
  servers jsonb;
  ok boolean;
begin
  if me is null then raise exception 'Not signed in'; end if;
  -- Only the identity record Supabase Auth keeps (users can edit their own metadata).
  select i.provider_id into my_discord from auth.identities i where i.user_id = me and i.provider = 'discord' limit 1;
  select s.value into server from private.settings s where s.key = 'discord_server_id';
  who := private.discord_get('/users/@me', provider_token);
  if who is null or my_discord is null or who ->> 'id' is distinct from my_discord then
    return public.is_member();
  end if;
  servers := private.discord_get('/users/@me/guilds', provider_token);
  if servers is null or jsonb_typeof(servers) <> 'array' then return public.is_member(); end if;
  ok := exists (select 1 from jsonb_array_elements(servers) g where g ->> 'id' = server);
  update public.profiles set member = ok, member_checked_at = now() where id = me;
  return ok;
end;
$$;

-- New sign-in → profile, named after the Discord account.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(
    new.raw_user_meta_data -> 'custom_claims' ->> 'global_name',
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name',
    ''), 60))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Trade status changes: the recipient accepts or declines a pending request;
-- the sender cancels one; either side marks an accepted one completed.
create or replace function public.set_trade_status(trade uuid, new_status text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t public.trade_requests;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not public.is_member() then return 'not_allowed'; end if;
  select * into t from public.trade_requests where id = trade and me in (from_user, to_user);
  if not found then return 'not_found'; end if;
  if (new_status in ('accepted', 'declined') and t.status = 'pending' and me = t.to_user)
     or (new_status = 'cancelled' and t.status in ('pending', 'accepted') and me = t.from_user)
     or (new_status = 'completed' and t.status = 'accepted') then
    update public.trade_requests set status = new_status, updated_at = now() where id = trade;
    return new_status;
  end if;
  return 'not_allowed';
end;
$$;

revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
revoke all on function private.discord_get(text, text) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.is_member() from public, anon;
revoke all on function public.team_member(uuid) from public, anon;
revoke all on function public.verify_membership(text) from public, anon;
revoke all on function public.set_trade_status(uuid, text) from public, anon;
revoke all on function public.valid_card_counts(jsonb) from public, anon;
grant execute on function public.valid_card_counts(jsonb) to authenticated;
grant execute on function public.is_member() to authenticated;
grant execute on function public.team_member(uuid) to authenticated;
grant execute on function public.verify_membership(text) to authenticated;
grant execute on function public.set_trade_status(uuid, text) to authenticated;

-- ── Row level security ─────────────────────────────────────────

alter table public.profiles enable row level security;
alter table public.user_data enable row level security;
alter table public.shared_data enable row level security;
alter table public.trade_requests enable row level security;

-- Profiles: your own; members also see every member's.
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.team_member(id));
drop policy if exists "profiles insert own" on public.profiles;
create policy "profiles insert own" on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Full data: only its owner. Saving needs membership (keeps strangers from
-- using the free plan's storage); reading and deleting your own always works.
drop policy if exists "data read" on public.user_data;
create policy "data read" on public.user_data for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "data insert own" on public.user_data;
create policy "data insert own" on public.user_data for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "data update own" on public.user_data;
create policy "data update own" on public.user_data for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "data delete own" on public.user_data;
create policy "data delete own" on public.user_data for delete to authenticated
  using (user_id = (select auth.uid()));

-- Shared copy: members read every member's; write only your own.
drop policy if exists "shared read" on public.shared_data;
create policy "shared read" on public.shared_data for select to authenticated
  using (user_id = (select auth.uid()) or public.team_member(user_id));
drop policy if exists "shared insert own" on public.shared_data;
create policy "shared insert own" on public.shared_data for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "shared update own" on public.shared_data;
create policy "shared update own" on public.shared_data for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "shared delete own" on public.shared_data;
create policy "shared delete own" on public.shared_data for delete to authenticated
  using (user_id = (select auth.uid()));

-- Trades: only the two people in one see it, while they're members; sent only between members; its
-- cards can't be edited afterwards, only its status (set_trade_status).
drop policy if exists "trades read" on public.trade_requests;
create policy "trades read" on public.trade_requests for select to authenticated
  using ((select auth.uid()) in (from_user, to_user) and public.is_member());
drop policy if exists "trades send" on public.trade_requests;
create policy "trades send" on public.trade_requests for insert to authenticated
  with check (from_user = (select auth.uid()) and status = 'pending' and public.team_member(to_user));
drop policy if exists "trades clear" on public.trade_requests;
create policy "trades clear" on public.trade_requests for delete to authenticated
  using ((select auth.uid()) in (from_user, to_user) and status <> 'pending' and public.is_member());

-- ── Table access for signed-in users ───────────────────────────
-- Newer Supabase projects don't grant new tables to the API roles, so grant
-- exactly what the app uses (row level security above still limits which
-- rows). Signed-out visitors (anon) get nothing.
revoke all on public.profiles, public.user_data, public.shared_data, public.trade_requests from anon;
grant select, insert, update, delete on public.user_data to authenticated;
grant select, insert, update, delete on public.shared_data to authenticated;
-- The client may set only its display name; membership is set by verify_membership.
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from authenticated;
grant insert (id, display_name) on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
revoke update on public.trade_requests from authenticated;
grant select, delete on public.trade_requests to authenticated;
revoke insert on public.trade_requests from authenticated;
grant insert (to_user, game_id, wants, offers, message, from_user) on public.trade_requests to authenticated;

-- ── Keep-alive ──────────────────────────────────────────────────
-- The free plan pauses a project after 7 days without activity; the website
-- workflow calls this once a day. It reads nothing and returns true.
create or replace function public.keep_alive()
returns boolean language sql stable set search_path = '' as $$ select true $$;
revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;

-- ── Clean-up from the earlier friend-request version ───────────
drop function if exists public.send_friend_request(text);
drop function if exists public.accept_friend_request(uuid);
drop table if exists public.friendships;
drop function if exists public.are_friends(uuid, uuid);
drop function if exists public.knows(uuid, uuid);
alter table public.profiles drop column if exists friend_code;
