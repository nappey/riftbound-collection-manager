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
-- profiles       one per signed-in user: Discord name and picture + whether they're a member
-- user_data      one per user: the same snapshot the desktop sync file held
--                (every game's collection, decks, trade lists…), last change wins.
--                Only its owner can read it.
-- shared_data    one per user: the trimmed copy the team sees (collection, foils,
--                looking-for and up-for-trade lists, shared decks, display name)
-- trade_requests one member asks another for cards and/or offers some
-- deck_posts     comments and card suggestions on a shared deck. Members see
--                them while the deck is shared; its owner accepts or declines
-- live_matches   one per member playing an event right now: opponent and score.
--                Members see it until it ends or goes 3 hours without a change
-- team_events    events teammates have signed up for, and their results once over,
--                as PlayRiftbound gave them. Members see and add to it
-- private.push_devices, event_follows   which phones and browsers to alert, and
--                about which events. Nobody can read them through the website
-- team_logo      one row: the team's logo. Any member can change it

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
-- Name and picture come from Discord: verify_membership sets both at each sign-in.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles drop constraint if exists avatar_from_discord;
alter table public.profiles add constraint avatar_from_discord
  check (avatar_url ~ '^https://cdn\.discordapp\.com/[A-Za-z0-9_./-]+$' and char_length(avatar_url) <= 300);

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

-- A card suggestion: { main: { cardId: change }, sideboard: { … } } with whole
-- changes from -12 to 12 (never 0), at most 40 cards.
create or replace function public.valid_card_changes(j jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(j) is distinct from 'object' then false else
     not exists (select 1 from jsonb_each(j) z where z.key not in ('main', 'sideboard') or jsonb_typeof(z.value) <> 'object')
     and (select count(*) between 1 and 40
             and coalesce(bool_and(char_length(c.key) between 1 and 64
               and case when jsonb_typeof(c.value) = 'number'
                        then (c.value)::numeric between -12 and 12 and (c.value)::numeric <> 0
                             and (c.value)::numeric = trunc((c.value)::numeric)
                        else false end), false)
          from jsonb_each(j) z
          cross join lateral jsonb_each(case when jsonb_typeof(z.value) = 'object' then z.value else '{}'::jsonb end) c)
  end;
$$;

create table if not exists public.deck_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,   -- whose deck
  game_id text not null check (char_length(game_id) between 1 and 40),
  deck_id text not null check (char_length(deck_id) between 1 and 64),
  build_id text check (char_length(build_id) between 1 and 64),     -- null: the deck itself
  author_id uuid not null references auth.users on delete cascade,
  body text not null default '' check (char_length(body) <= 1000),
  cards jsonb check (cards is null or public.valid_card_changes(cards)),  -- null: a comment
  kind text generated always as (case when cards is null then 'comment' else 'suggestion' end) stored,
  status text not null default 'open' check (status in ('open', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint post_not_empty check (cards is not null or btrim(body) <> ''),
  constraint post_status check (cards is not null or status = 'open')
);
create index if not exists deck_posts_deck on public.deck_posts (owner_id, game_id, deck_id, created_at);
create index if not exists deck_posts_author on public.deck_posts (author_id, created_at);

-- Who is playing an event, and the score. The site overwrites your one row as
-- you play and deletes it when the event ends.
create table if not exists public.live_matches (
  user_id uuid primary key references auth.users on delete cascade,
  game_id text not null check (char_length(game_id) between 1 and 40),
  event_name text not null check (char_length(event_name) between 1 and 80),
  round int not null default 1 check (round between 1 and 99),
  wins int not null default 0 check (wins between 0 and 99),       -- rounds so far
  losses int not null default 0 check (losses between 0 and 99),
  legend_id text check (char_length(legend_id) between 1 and 64),
  opp_id text check (char_length(opp_id) between 1 and 64),        -- null: between rounds
  best_of int not null default 3 check (best_of in (1, 3)),
  games text not null default '' check (games ~ '^[WL]{0,3}$'),     -- finished games this round
  playing boolean not null default false,                          -- a game is on
  me int not null default 0 check (me between 0 and 99),
  them int not null default 0 check (them between 0 and 99),
  turn int not null default 1 check (turn between 1 and 999),
  updated_at timestamptz not null default now()
);

-- The team's logo, as a small picture written out as text. There's only ever one row.
create table if not exists public.team_logo (
  id boolean primary key default true check (id),
  image text check (char_length(image) <= 200000 and image ~ '^data:image/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$'),  -- null: taken down
  updated_by uuid references auth.users on delete set null,
  updated_at timestamptz not null default now()
);

-- Events teammates are in, remembered because PlayRiftbound's search drops them
-- once they start. The website's server (functions/events.js) fills it in as
-- whoever is looking; data is the event with every teammate's rounds.
create table if not exists public.team_events (
  id text primary key check (id ~ '^[0-9]{6,25}$'),
  starts_at timestamptz not null,
  done boolean not null default false,   -- over: it won't change again
  data jsonb check (pg_column_size(data) <= 60000),
  added_at timestamptz not null default now()
);
create index if not exists team_events_starts on public.team_events (starts_at desc);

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
  update public.profiles set
    display_name = left(coalesce(nullif(btrim(who ->> 'global_name'), ''), nullif(who ->> 'username', ''), display_name), 60),
    avatar_url = case when who ->> 'avatar' ~ '^[A-Za-z0-9_]{1,80}$'
      then 'https://cdn.discordapp.com/avatars/' || my_discord || '/' || (who ->> 'avatar') || '.png' end
  where id = me;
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

-- Every deck shared right now, by members, for a caller who is a member. Reads
-- the shared copies defensively: a malformed one is skipped, not an error.
create or replace function public.team_decks()
returns table (owner_id uuid, game_id text, deck_id text)
language sql stable security definer set search_path = '' as $$
  select s.user_id, g.key, d.value ->> 'id'
  from public.shared_data s
  join public.profiles p on p.id = s.user_id and p.member and p.member_checked_at > now() - interval '30 days'
  cross join lateral jsonb_each(case when jsonb_typeof(s.snapshot -> 'games') = 'object' then s.snapshot -> 'games' else '{}'::jsonb end) g
  cross join lateral jsonb_array_elements(case when jsonb_typeof(g.value -> 'decks') = 'array' then g.value -> 'decks' else '[]'::jsonb end) d
  where (select public.is_member()) and d.value ->> 'id' is not null;
$$;

-- Keeps one person from flooding a deck or the free plan's storage.
create or replace function public.limit_deck_posts()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.deck_posts p
      where p.author_id = new.author_id and p.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Too many posts. Try again in a few minutes.';
  end if;
  if (select count(*) from public.deck_posts p
      where p.owner_id = new.owner_id and p.game_id = new.game_id and p.deck_id = new.deck_id) >= 300 then
    raise exception 'This deck has reached its limit of 300 posts. Delete some old ones first.';
  end if;
  return new;
end;
$$;
drop trigger if exists limit_deck_posts on public.deck_posts;
create trigger limit_deck_posts before insert on public.deck_posts
  for each row execute function public.limit_deck_posts();

-- The database's clock decides how fresh a live match is, not the player's.
create or replace function public.touch_live_match()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists touch_live_match on public.live_matches;
create trigger touch_live_match before insert or update on public.live_matches
  for each row execute function public.touch_live_match();

-- Who changed the logo and when comes from the database too.
create or replace function public.touch_team_logo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.image is distinct from old.image then
    new.updated_by := auth.uid();
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists touch_team_logo on public.team_logo;
create trigger touch_team_logo before insert or update on public.team_logo
  for each row execute function public.touch_team_logo();

-- The deck's owner accepts or declines an open suggestion, or reopens a declined
-- one (an accepted one is already in the deck).
-- → the new status, or 'not_allowed' (so two tabs can't both accept it).
create or replace function public.resolve_suggestion(post uuid, new_status text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() or new_status is null or new_status not in ('open', 'accepted', 'declined') then return 'not_allowed'; end if;
  update public.deck_posts p set status = new_status
  where p.id = post and p.owner_id = auth.uid() and p.cards is not null
    and p.status = (case when new_status = 'open' then 'declined' else 'open' end);
  if not found then return 'not_allowed'; end if;
  return new_status;
end;
$$;

-- People who signed in before pictures were added (or had typed their own name):
-- take both from the Discord account Supabase Auth has on record.
update public.profiles p set
  display_name = left(coalesce(nullif(btrim(i.identity_data -> 'custom_claims' ->> 'global_name'), ''),
    nullif(i.identity_data ->> 'full_name', ''), nullif(i.identity_data ->> 'name', ''), p.display_name), 60),
  avatar_url = case when i.identity_data ->> 'avatar_url' ~ '^https://cdn\.discordapp\.com/[A-Za-z0-9_./-]{1,250}$'
    then i.identity_data ->> 'avatar_url' end
from auth.identities i
where i.user_id = p.id and i.provider = 'discord';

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
revoke all on function public.valid_card_changes(jsonb) from public, anon;
revoke all on function public.team_decks() from public, anon;
revoke all on function public.limit_deck_posts() from public, anon, authenticated;
revoke all on function public.resolve_suggestion(uuid, text) from public, anon;
revoke all on function public.touch_live_match() from public, anon, authenticated;
grant execute on function public.valid_card_changes(jsonb) to authenticated;
grant execute on function public.team_decks() to authenticated;
grant execute on function public.resolve_suggestion(uuid, text) to authenticated;

-- ── Row level security ─────────────────────────────────────────

alter table public.profiles enable row level security;
alter table public.user_data enable row level security;
alter table public.shared_data enable row level security;
alter table public.trade_requests enable row level security;
alter table public.deck_posts enable row level security;
alter table public.live_matches enable row level security;
alter table public.team_logo enable row level security;
alter table public.team_events enable row level security;

-- Profiles: your own; members also see every member's.
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.team_member(id));
drop policy if exists "profiles insert own" on public.profiles;
drop policy if exists "profiles update own" on public.profiles;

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

-- Deck posts: members read and write them on decks that are shared right now
-- (the owner always sees their own deck's). The author or the deck's owner can
-- delete one; nobody can edit one. The uncorrelated subquery runs once per
-- request, not once per row.
drop policy if exists "posts read" on public.deck_posts;
create policy "posts read" on public.deck_posts for select to authenticated
  using ((select public.is_member()) and (owner_id = (select auth.uid())
    or (owner_id, game_id, deck_id) in (select t.owner_id, t.game_id, t.deck_id from public.team_decks() t)));
drop policy if exists "posts add" on public.deck_posts;
create policy "posts add" on public.deck_posts for insert to authenticated
  with check (author_id = (select auth.uid()) and status = 'open' and public.is_member()
    and (owner_id, game_id, deck_id) in (select t.owner_id, t.game_id, t.deck_id from public.team_decks() t));
drop policy if exists "posts delete" on public.deck_posts;
create policy "posts delete" on public.deck_posts for delete to authenticated
  using ((select auth.uid()) in (author_id, owner_id) and (select public.is_member()));

-- Live matches: members see every member's recent one; write only your own.
drop policy if exists "live read" on public.live_matches;
create policy "live read" on public.live_matches for select to authenticated
  using (user_id = (select auth.uid())
    or (updated_at > now() - interval '3 hours' and public.team_member(user_id)));
drop policy if exists "live insert own" on public.live_matches;
create policy "live insert own" on public.live_matches for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "live update own" on public.live_matches;
create policy "live update own" on public.live_matches for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and public.is_member());
drop policy if exists "live delete own" on public.live_matches;
create policy "live delete own" on public.live_matches for delete to authenticated
  using (user_id = (select auth.uid()));

-- Team logo: members see it and can change it. Nobody can delete the row (taking
-- the logo down empties it), so everyone's copy notices.
drop policy if exists "logo read" on public.team_logo;
create policy "logo read" on public.team_logo for select to authenticated
  using ((select public.is_member()));
drop policy if exists "logo insert" on public.team_logo;
create policy "logo insert" on public.team_logo for insert to authenticated
  with check (public.is_member());
drop policy if exists "logo update" on public.team_logo;
create policy "logo update" on public.team_logo for update to authenticated
  using (public.is_member()) with check (public.is_member());

-- Team events: members see and add them, and update one until it's over.
drop policy if exists "events read" on public.team_events;
create policy "events read" on public.team_events for select to authenticated
  using ((select public.is_member()));
drop policy if exists "events add" on public.team_events;
create policy "events add" on public.team_events for insert to authenticated
  with check (public.is_member());
drop policy if exists "events update" on public.team_events;
create policy "events update" on public.team_events for update to authenticated
  using (not done and public.is_member()) with check (public.is_member());

-- ── Table access for signed-in users ───────────────────────────
-- Newer Supabase projects don't grant new tables to the API roles, so grant
-- exactly what the app uses (row level security above still limits which
-- rows). Signed-out visitors (anon) get nothing.
revoke all on public.profiles, public.user_data, public.shared_data, public.trade_requests, public.deck_posts, public.live_matches, public.team_logo, public.team_events from anon;
grant select, insert, update, delete on public.user_data to authenticated;
grant select, insert, update, delete on public.shared_data to authenticated;
-- Read only: names, pictures and membership are set by the database, from Discord.
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from authenticated;
revoke update on public.trade_requests from authenticated;
grant select, delete on public.trade_requests to authenticated;
revoke insert on public.trade_requests from authenticated;
grant insert (to_user, game_id, wants, offers, message, from_user) on public.trade_requests to authenticated;

-- A post's status changes only through resolve_suggestion.
revoke insert, update on public.deck_posts from authenticated;
grant select, delete on public.deck_posts to authenticated;
grant insert (owner_id, game_id, deck_id, build_id, author_id, body, cards) on public.deck_posts to authenticated;

-- A live match's time comes from the database, so updated_at can't be written.
revoke insert, update on public.live_matches from authenticated;
grant select, delete on public.live_matches to authenticated;
grant insert (user_id, game_id, event_name, round, wins, losses, legend_id, opp_id, best_of, games, playing, me, them, turn),
      update (user_id, game_id, event_name, round, wins, losses, legend_id, opp_id, best_of, games, playing, me, them, turn)
  on public.live_matches to authenticated;

revoke insert, update, delete on public.team_logo from authenticated;
grant select, insert (id, image), update (id, image) on public.team_logo to authenticated;

revoke insert, update, delete on public.team_events from authenticated;
grant select, insert (id, starts_at, done, data), update (id, starts_at, done, data) on public.team_events to authenticated;

-- ── Alerts for followed events ──────────────────────────────────
-- Push notifications that arrive with the site closed. Every minute the
-- database checks whether an event someone follows is on; only then it calls
-- the site's server (functions/alerts.js), which reads the event, asks here
-- who to tell, and sends. The server holds no secret of its own: each call
-- carries a random key kept in private.settings, and the functions below do
-- nothing without it. Push keys and followed events aren't readable through
-- the website's API at all; people only change their own, by these functions.

create table if not exists private.push_devices (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now(),
  -- Only the browsers' own push services, so the server can't be sent elsewhere.
  constraint push_service check (char_length(endpoint) <= 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/')
);
create index if not exists push_devices_user on private.push_devices (user_id);
create table if not exists private.event_follows (
  user_id uuid not null references auth.users on delete cascade,
  event_id text not null check (event_id ~ '^[0-9]{6,25}$'),
  starts_at timestamptz not null,
  primary key (user_id, event_id)
);
create table if not exists private.event_told ( -- what followers have been told (seenOf() in utils/followEvents.js)
  event_id text primary key,
  seen jsonb not null,
  at timestamptz not null default now()
);
alter table private.push_devices enable row level security;
alter table private.event_follows enable row level security;
alter table private.event_told enable row level security;

insert into private.settings (key, value) values
  ('alerts_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  ('site', 'https://riftbound-card-manager.pages.dev')
  on conflict (key) do nothing;

-- The public half of the server's signing key, which a browser needs to sign up; null until the first check has made one.
create or replace function public.push_key()
returns text language sql stable security definer set search_path = '' as $$
  select s.value::jsonb ->> 'public' from private.settings s where s.key = 'push_key' and public.is_member();
$$;

create or replace function public.save_push_device(endpoint text, p256dh text, auth text)
returns void language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  if not public.is_member() then raise exception 'Members only'; end if;
  -- Whoever is signed in on this browser now gets its alerts.
  delete from private.push_devices d where d.endpoint = save_push_device.endpoint;
  insert into private.push_devices values (endpoint, auth.uid(), p256dh, auth);
  delete from private.push_devices d where d.user_id = auth.uid() and d.endpoint not in
    (select n.endpoint from private.push_devices n where n.user_id = auth.uid() order by n.created_at desc limit 8);
end;
$$;

create or replace function public.drop_push_device(endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from private.push_devices d where d.endpoint = drop_push_device.endpoint and d.user_id = auth.uid();
$$;

-- Replace the caller's followed events. events: { id: when it starts, in ms }
create or replace function public.set_follows(events jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() then raise exception 'Members only'; end if;
  delete from private.event_follows f where f.user_id = auth.uid();
  insert into private.event_follows (user_id, event_id, starts_at)
    select auth.uid(), e.key, to_timestamp(e.value::text::bigint / 1000.0) from jsonb_each(events) e limit 50;
end;
$$;

-- For the site's server only: each call needs the key.
create or replace function private.alerts_ok(job_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.settings s where s.key = 'alerts_key' and s.value = job_key);
$$;

-- Followed events that are on now. Same hours as isOnSoon() in utils/followEvents.js.
create or replace function private.followed_now()
returns table (event_id text, user_id uuid) language sql stable security definer set search_path = '' as $$
  select f.event_id, f.user_id from private.event_follows f
  join public.profiles p on p.id = f.user_id and p.member and p.member_checked_at > now() - interval '30 days'
  left join private.event_told t on t.event_id = f.event_id
  where f.starts_at between now() - interval '14 hours' and now() + interval '15 minutes'
    and coalesce(t.seen ->> 'over', 'false') <> 'true'
    and exists (select 1 from private.push_devices d where d.user_id = f.user_id);
$$;

-- → { key: the signing key, or null if there isn't one yet, events: [{ id, seen, people: [{ name, devices: [{ endpoint, p256dh, auth }] }] }] }
create or replace function public.alerts_due(job_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.alerts_ok(job_key) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'key', (select s.value::jsonb from private.settings s where s.key = 'push_key'),
    'events', coalesce((select jsonb_agg(e) from (
      select f.event_id as id, (select t.seen from private.event_told t where t.event_id = f.event_id) as seen,
        jsonb_agg(jsonb_build_object('name', p.display_name, 'devices',
          (select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
           from private.push_devices d where d.user_id = f.user_id))) as people
      from private.followed_now() f join public.profiles p on p.id = f.user_id
      group by f.event_id limit 6) e), '[]'::jsonb));
end;
$$;

-- Keep the first signing key made. → the one in use
create or replace function public.alerts_save_key(job_key text, signing_key jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.alerts_ok(job_key) then raise exception 'Not allowed'; end if;
  insert into private.settings (key, value) values ('push_key', signing_key::text) on conflict (key) do nothing;
  return (select s.value::jsonb from private.settings s where s.key = 'push_key');
end;
$$;

-- Claim an event's news before sending it, so two checks at once can't both send. → whether it's yours to send
create or replace function public.alerts_claim(job_key text, event text, was jsonb, next jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not private.alerts_ok(job_key) then raise exception 'Not allowed'; end if;
  if was is null or was = 'null'::jsonb then
    insert into private.event_told (event_id, seen) values (event, next) on conflict (event_id) do nothing;
  else
    update private.event_told t set seen = next, at = now() where t.event_id = event and t.seen = was;
  end if;
  return found;
end;
$$;

-- Devices the push service says are gone.
create or replace function public.alerts_gone(job_key text, endpoints text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.alerts_ok(job_key) then raise exception 'Not allowed'; end if;
  delete from private.push_devices d where d.endpoint = any (endpoints);
end;
$$;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create or replace function private.alerts_tick()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.followed_now())
     or not exists (select 1 from private.settings s where s.key = 'push_key') then
    perform net.http_post(
      url := (select s.value from private.settings s where s.key = 'site') || '/alerts',
      headers := jsonb_build_object('content-type', 'application/json', 'x-alerts-key',
        (select s.value from private.settings s where s.key = 'alerts_key')),
      body := '{}'::jsonb, timeout_milliseconds := 25000);
  end if;
end;
$$;
create or replace function private.alerts_tidy()
returns void language sql security definer set search_path = '' as $$
  delete from private.event_follows where starts_at < now() - interval '3 days';
  delete from private.event_told where at < now() - interval '7 days';
  delete from cron.job_run_details where end_time < now() - interval '2 days';
$$;
select cron.schedule('followed-event-alerts', '* * * * *', 'select private.alerts_tick()');
select cron.schedule('followed-event-tidy', '23 8 * * *', 'select private.alerts_tidy()');

revoke all on function public.push_key(), public.save_push_device(text, text, text), public.drop_push_device(text), public.set_follows(jsonb),
  public.alerts_due(text), public.alerts_save_key(text, jsonb), public.alerts_claim(text, text, jsonb, jsonb), public.alerts_gone(text, text[]),
  private.alerts_ok(text), private.followed_now(), private.alerts_tick(), private.alerts_tidy() from public, anon, authenticated;
grant execute on function public.push_key(), public.save_push_device(text, text, text), public.drop_push_device(text), public.set_follows(jsonb) to authenticated;
-- The server calls these signed out, with the key.
grant execute on function public.alerts_due(text), public.alerts_save_key(text, jsonb), public.alerts_claim(text, text, jsonb, jsonb), public.alerts_gone(text, text[]) to anon;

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
