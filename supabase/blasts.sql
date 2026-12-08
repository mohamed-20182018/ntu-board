-- ============================================================================
-- Campus Board: blast requests
-- Run this ONCE in the Supabase SQL editor (Dashboard > SQL Editor > New query).
-- Safe to run again, and safe to run over an earlier version of this file.
--
-- What it adds
--   blasts                 one row per blast a student sends
--   blast_recipients       which businesses received it (distance, seen or not)
--   blast_replies          a business's one reply to a blast
--   blast_business_places  where each business is based (a postcode area like
--                          NG7 and its map point), set by the owner on the site
--   + functions the website calls. The tables are locked: the site can only go
--     through the functions, which check who is calling.
--
-- How targeting works
--   A student's blast has a radius around where they are: 3 km + 0.7 km per
--   point (a live review = 5 points = +3.5 km), capped at 40 km.
--   It goes to every live business in the chosen category that is within that
--   radius of the student. A business that has not set where it is based
--   (or works online) gets every blast in its category.
--   The site works out map points from a postcode area (or the student's GPS)
--   and sends only the numbers. The student's position is NOT stored.
--
-- Assumptions about your existing tables (all already used by index.html):
--   businesses(id, name, what, status, owner_id)   status = 'live'
--   reviews(user_id, status)                        status = 'live'
-- Business ids are handled as text, so it works whether they are uuid or int.
-- ============================================================================

-- ---------- tables ----------
create table if not exists public.blasts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  sender_name     text not null,
  category        text not null,
  whats           text[] not null,
  area            text not null,           -- label only, e.g. 'NG7' or 'Near you'
  message         text not null check (char_length(message) between 1 and 1000),
  radius_km       numeric not null default 3,
  recipient_count int  not null default 0,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '7 days')
);

-- bring an earlier version of this file up to date
alter table public.blasts drop constraint if exists blasts_message_check;
alter table public.blasts add constraint blasts_message_check check (char_length(message) between 1 and 1000);
alter table public.blasts drop constraint if exists blasts_area_check;
alter table public.blasts add constraint blasts_area_check check (char_length(area) between 1 and 40);
alter table public.blasts add column if not exists radius_km numeric not null default 3;
alter table public.blasts drop column if exists reach;
drop table if exists public.blast_places;   -- campus points: no longer used

create index if not exists blasts_user_created_idx on public.blasts (user_id, created_at desc);

create table if not exists public.blast_recipients (
  blast_id    uuid not null references public.blasts(id) on delete cascade,
  business_id text not null,
  seen_at     timestamptz,
  distance_km numeric,                     -- null if the business hasn't set where it is
  primary key (blast_id, business_id)
);
alter table public.blast_recipients add column if not exists distance_km numeric;
create index if not exists blast_recipients_biz_idx on public.blast_recipients (business_id);

create table if not exists public.blast_replies (
  blast_id    uuid not null references public.blasts(id) on delete cascade,
  business_id text not null,
  body        text not null check (char_length(body) between 1 and 300),
  created_at  timestamptz not null default now(),
  primary key (blast_id, business_id)
);

create table if not exists public.blast_business_places (
  business_id text primary key,
  label       text not null check (label ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$'),   -- postcode area, e.g. NG7
  lat         double precision not null,
  lng         double precision not null,
  updated_at  timestamptz not null default now()
);

-- straight-line distance in km between two points
create or replace function public.blast_km(a_lat double precision, a_lng double precision,
                                           b_lat double precision, b_lng double precision)
returns double precision language sql immutable set search_path = public as $$
  select 2 * 6371 * asin(sqrt(
    power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$$;

-- ---------- lock the tables down ----------
alter table public.blasts                enable row level security;
alter table public.blast_recipients      enable row level security;
alter table public.blast_replies         enable row level security;
alter table public.blast_business_places enable row level security;

revoke all on public.blasts, public.blast_recipients, public.blast_replies, public.blast_business_places
  from anon, authenticated;
grant select on public.blasts to authenticated;

drop policy if exists "students read own blasts" on public.blasts;
create policy "students read own blasts" on public.blasts
  for select to authenticated using (user_id = auth.uid());
-- the other tables deliberately have NO policies:
-- nobody can read or write them directly, only the functions below can.

-- ---------- offensive-language filter ----------
-- Same word list as the submit-post checker for listings and reviews.
-- Returns the word it found, or null if the text is clean.
create or replace function public.board_offensive(p text)
returns text
language plpgsql immutable set search_path = public
as $$
declare
  n text; sq text; w text;
  words text[] := array['fuck', 'fuk', 'fck', 'fuq', 'motherfucker', 'fucker', 'fuckwit', 'fuckhead', 'cunt', 'twat', 'wanker', 'bellend', 'knobhead', 'cocksucker', 'whore', 'slut', 'kys', 'kill yourself', 'go die', 'i will kill', 'rape', 'rapist', 'nigger', 'nigga', 'niggas', 'negro', 'coon', 'paki', 'chink', 'gook', 'spic', 'wetback', 'kike', 'yid', 'raghead', 'towelhead', 'sandnigger', 'gypo', 'gyppo', 'pikey', 'golliwog', 'faggot', 'fag', 'dyke', 'tranny', 'shemale', 'batty boy', 'battyman', 'nazi', 'heil', 'sieg heil', 'white power', 'kkk', 'retard', 'retarded', 'spaz', 'spastic', 'mong', 'nonce', 'shit', 'shite', 'bullshit', 'shithead', 'dick', 'dickhead', 'prick', 'cock', 'bastard', 'bitch', 'bollocks', 'bugger', 'arse', 'arsehole', 'asshole', 'ass', 'piss', 'pissed', 'tosser', 'slag', 'skank', 'tits', 'titties', 'boobs', 'pussy', 'minge', 'wank', 'stfu', 'gtfo', 'wtf', 'milf', 'porn', 'nudes', 'onlyfans', 'weed for sale', 'selling weed', 'coke for sale', 'xanax', 'ket', 'mdma', 'plug for'];
  strong text[] := array['fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'motherfucker', 'wanker', 'bellend', 'sandnigger'];
begin
  -- undo common disguises: f*ck, sh1t, $hit, @ss
  n := translate(lower(coalesce(p, '')), '@4310!|5$7*', 'aaeioiisstu');
  n := regexp_replace(n, '[^a-z ]', ' ', 'g');
  n := btrim(regexp_replace(n, ' +', ' ', 'g'));
  foreach w in array words loop
    if n ~ ('(^| )' || w || '(s|es|ed|er|ers|ing|in|y)?( |$)') then return w; end if;
  end loop;
  -- strongest words are also caught when hidden or spaced out: "f u c k", "xxcuntxx"
  sq := replace(n, ' ', '');
  foreach w in array strong loop
    if position(w in sq) > 0 then return w; end if;
  end loop;
  return null;
end $$;

-- ---------- points and radius ----------
-- 5 points per live review. Radius = 3 km + 0.7 km per point, capped at 40 km.
create or replace function public.blast_status()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_pts int; v_sent int;
begin
  if uid is null then raise exception 'login_required'; end if;
  select count(*) * 5 into v_pts
    from public.reviews r
   where r.user_id::text = uid::text and r.status = 'live';
  select count(*) into v_sent
    from public.blasts b
   where b.user_id = uid and b.created_at > now() - interval '24 hours';
  return jsonb_build_object(
    'points', v_pts,
    'radius_km', least(40, 3 + 0.7 * v_pts),
    'max_km', 40,
    'sent_today', v_sent,
    'daily_limit', 3
  );
end $$;

-- ---------- send a blast ----------
-- p_area is just a label to show ('NG7', 'Near you'). p_lat / p_lng is where the
-- student is; they are used once to pick recipients and are not stored.
drop function if exists public.send_blast(text, text[], text, text);
drop function if exists public.send_blast(text, text[], text, text, double precision, double precision);
create or replace function public.send_blast(
  p_category text, p_whats text[], p_area text, p_message text,
  p_lat double precision, p_lng double precision
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_msg text; v_name text; v_pts int; v_radius numeric; v_id uuid; v_n int; v_label text;
begin
  if uid is null then raise exception 'login_required'; end if;
  perform pg_advisory_xact_lock(hashtext('blast:' || uid::text));

  if p_lat is null or p_lng is null
     or p_lat not between 49 and 61 or p_lng not between -9 and 2 then
    raise exception 'bad_location';
  end if;
  v_label := left(coalesce(nullif(btrim(p_area), ''), 'Near you'), 40);

  if coalesce(array_length(p_whats, 1), 0) not between 1 and 10
     or coalesce(char_length(p_category), 0) not between 1 and 40 then
    raise exception 'bad_category';
  end if;

  v_msg := btrim(regexp_replace(coalesce(p_message, ''), '\s+', ' ', 'g'));
  if char_length(v_msg) < 1 or char_length(v_msg) > 1000 then
    raise exception 'bad_message';
  end if;
  -- keep contact details out of blasts (businesses reply on the Board)
  if v_msg ~* '(https?://|www\.|@[a-z0-9_.]|\.(com|co|uk|net|org|io|me|ly)\y|(\d[ ().-]*){9,})' then
    raise exception 'contact_details';
  end if;
  if public.board_offensive(v_msg) is not null then
    raise exception 'offensive';
  end if;

  if (select count(*) from public.blasts b
       where b.user_id = uid and b.created_at > now() - interval '24 hours') >= 3 then
    raise exception 'limit_reached';
  end if;

  select count(*) * 5 into v_pts
    from public.reviews r
   where r.user_id::text = uid::text and r.status = 'live';
  v_radius := least(40, 3 + 0.7 * v_pts);

  v_name := left(coalesce(nullif(btrim(split_part(
              coalesce(auth.jwt() -> 'user_metadata' ->> 'name', ''), ' ', 1)), ''), 'A student'), 30);

  insert into public.blasts (user_id, sender_name, category, whats, area, message, radius_km)
  values (uid, v_name, p_category, p_whats, v_label, v_msg, v_radius)
  returning id into v_id;

  insert into public.blast_recipients (blast_id, business_id, distance_km)
  select v_id, b.id::text,
         case when bp.lat is null then null
              else round(public.blast_km(p_lat, p_lng, bp.lat, bp.lng)::numeric, 1) end
    from public.businesses b
    left join public.blast_business_places bp on bp.business_id = b.id::text
   where b.status = 'live'
     and b.what = any (p_whats)
     and b.owner_id::text is distinct from uid::text
     and (bp.lat is null                                  -- hasn't said where it is, or works online
          or public.blast_km(p_lat, p_lng, bp.lat, bp.lng) <= v_radius)
   limit 100;
  get diagnostics v_n = row_count;

  if v_n = 0 then
    delete from public.blasts where id = v_id;   -- nobody to send to: don't use up a send
    return jsonb_build_object('sent', false, 'recipients', 0, 'radius_km', v_radius);
  end if;

  update public.blasts set recipient_count = v_n where id = v_id;
  return jsonb_build_object('sent', true, 'recipients', v_n, 'radius_km', v_radius, 'id', v_id);
end $$;

-- ---------- student: my blasts and the replies they got ----------
create or replace function public.my_blasts()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select b.id, b.category, b.area, b.message, b.radius_km, b.recipient_count,
             b.created_at, b.expires_at,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                        'business_id', r.business_id,
                        'business_name', biz.name,
                        'body', r.body,
                        'created_at', r.created_at) order by r.created_at)
                 from public.blast_replies r
                 left join public.businesses biz on biz.id::text = r.business_id
                where r.blast_id = b.id
             ), '[]'::jsonb) as replies
        from public.blasts b
       where b.user_id = uid
       order by b.created_at desc
       limit 30
    ) x
  ), '[]'::jsonb);
end $$;

-- ---------- business owner: requests sent to my businesses ----------
create or replace function public.blast_inbox()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select bl.id as blast_id, rc.business_id, biz.name as business_name,
             bl.sender_name, bl.category, bl.message,
             bl.created_at, bl.expires_at, rc.distance_km,
             (rc.seen_at is not null) as seen, rp.body as reply
        from public.blast_recipients rc
        join public.blasts bl on bl.id = rc.blast_id
        join public.businesses biz
          on biz.id::text = rc.business_id and biz.owner_id::text = uid::text
        left join public.blast_replies rp
          on rp.blast_id = rc.blast_id and rp.business_id = rc.business_id
       where bl.expires_at > now()
       order by bl.created_at desc
       limit 50
    ) x
  ), '[]'::jsonb);
end $$;

create or replace function public.blast_mark_seen()
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  update public.blast_recipients rc set seen_at = now()
   where rc.seen_at is null
     and rc.business_id in (select b.id::text from public.businesses b where b.owner_id::text = uid::text);
end $$;

-- ---------- business owner: reply once to a blast ----------
create or replace function public.reply_blast(p_blast uuid, p_business text, p_body text)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); v_body text; v_n int;
begin
  if uid is null then raise exception 'login_required'; end if;
  v_body := btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  if char_length(v_body) not between 1 and 300 then raise exception 'bad_reply'; end if;
  if public.board_offensive(v_body) is not null then raise exception 'offensive'; end if;

  if not exists (
    select 1
      from public.blast_recipients rc
      join public.blasts bl on bl.id = rc.blast_id and bl.expires_at > now()
      join public.businesses biz on biz.id::text = rc.business_id
     where rc.blast_id = p_blast and rc.business_id = p_business
       and biz.owner_id::text = uid::text
  ) then raise exception 'not_found'; end if;

  insert into public.blast_replies (blast_id, business_id, body)
  values (p_blast, p_business, v_body)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'already_replied'; end if;

  update public.blast_recipients set seen_at = coalesce(seen_at, now())
   where blast_id = p_blast and business_id = p_business;
end $$;

-- ---------- business owner: where am I based? ----------
-- The businesses I own, and the postcode area each one has set (null = not set).
create or replace function public.my_business_places()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('business_id', b.id::text, 'name', b.name, 'label', bp.label)
                     order by b.name)
      from public.businesses b
      left join public.blast_business_places bp on bp.business_id = b.id::text
     where b.owner_id::text = uid::text
  ), '[]'::jsonb);
end $$;

-- Set where a business is based. Pass a null label to clear it
-- (a business with no location receives every request in its category).
create or replace function public.set_business_place(
  p_business text, p_label text, p_lat double precision, p_lng double precision
) returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid := auth.uid(); v_label text := upper(btrim(coalesce(p_label, '')));
begin
  if uid is null then raise exception 'login_required'; end if;
  if not exists (select 1 from public.businesses b
                  where b.id::text = p_business and b.owner_id::text = uid::text) then
    raise exception 'not_found';
  end if;
  if v_label = '' then
    delete from public.blast_business_places where business_id = p_business;
    return;
  end if;
  if v_label !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?$'
     or p_lat is null or p_lng is null
     or p_lat not between 49 and 61 or p_lng not between -9 and 2 then
    raise exception 'bad_location';
  end if;
  insert into public.blast_business_places (business_id, label, lat, lng)
  values (p_business, v_label, p_lat, p_lng)
  on conflict (business_id) do update
    set label = excluded.label, lat = excluded.lat, lng = excluded.lng, updated_at = now();
end $$;

-- ---------- only logged-in users can call these ----------
revoke all on function public.blast_status()                         from public, anon;
revoke all on function public.send_blast(text, text[], text, text, double precision, double precision) from public, anon;
revoke all on function public.my_blasts()                            from public, anon;
revoke all on function public.blast_inbox()                          from public, anon;
revoke all on function public.blast_mark_seen()                      from public, anon;
revoke all on function public.reply_blast(uuid, text, text)          from public, anon;
revoke all on function public.my_business_places()                   from public, anon;
revoke all on function public.set_business_place(text, text, double precision, double precision) from public, anon;
grant execute on function public.blast_status()                       to authenticated;
grant execute on function public.send_blast(text, text[], text, text, double precision, double precision) to authenticated;
grant execute on function public.my_blasts()                          to authenticated;
grant execute on function public.blast_inbox()                        to authenticated;
grant execute on function public.blast_mark_seen()                    to authenticated;
grant execute on function public.reply_blast(uuid, text, text)        to authenticated;
grant execute on function public.my_business_places()                 to authenticated;
grant execute on function public.set_business_place(text, text, double precision, double precision) to authenticated;

-- Optional tidy-up (only if pg_cron is enabled): drop blasts a month after they expire.
-- select cron.schedule('blast-cleanup', '0 4 * * *',
--   $$delete from public.blasts where expires_at < now() - interval '30 days'$$);
