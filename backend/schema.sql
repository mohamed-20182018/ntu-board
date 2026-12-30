-- the Board: database schema (Postgres). Safe to run more than once.

create table if not exists users (
  id                text primary key,
  email             text not null unique,
  name              text not null,
  type              text not null check (type in ('student', 'business')),
  password_hash     text not null,
  bio               text not null default '',
  avatar_id         text,
  email_verified_at timestamptz,
  is_admin          boolean not null default false,
  created_at        timestamptz not null default now()
);

-- Login sessions. Only a SHA-256 hash of the cookie value is stored.
create table if not exists sessions (
  token_hash text primary key,
  user_id    text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user on sessions(user_id);

-- One-time links for email verification and password reset. Only a hash is stored.
create table if not exists auth_tokens (
  token_hash text primary key,
  user_id    text not null references users(id) on delete cascade,
  purpose    text not null check (purpose in ('verify', 'reset')),
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists auth_tokens_user on auth_tokens(user_id, purpose);
-- For sign-up links: the password hash chosen in that sign-up, applied when the link is opened (see backend/app.js).
alter table auth_tokens add column if not exists data text;

create table if not exists uploads (
  id         text primary key,
  owner_id   text references users(id) on delete cascade,
  purpose    text not null check (purpose in ('avatar', 'banner', 'photo')),
  url        text not null,
  bytes      integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists listings (
  id          text primary key,
  kind        text not null check (kind in ('services', 'socs')),
  owner_id    text references users(id) on delete cascade,
  status      text not null default 'live' check (status in ('live', 'pending', 'removed')),
  name        text not null,
  cat         text not null,
  sub         text,
  area        text,
  descr       text not null,
  meta        jsonb not null default '[]',
  contact     text not null,
  menu        jsonb not null default '[]',
  policy      text,
  sections    jsonb not null default '[]',
  avatar_id   text,
  banner_id   text,
  photo_ids   jsonb not null default '[]',
  promoted    boolean not null default false,
  example     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists listings_kind on listings(kind, status);
create index if not exists listings_owner on listings(owner_id);

create table if not exists reviews (
  id         text primary key,
  listing_id text not null references listings(id) on delete cascade,
  user_id    text references users(id) on delete set null,
  author     text not null,
  rating     integer not null check (rating between 1 and 5),
  text       text not null,
  verified   boolean not null default true,
  example    boolean not null default false,
  created_at timestamptz not null default now(),
  unique (listing_id, user_id)
);

create table if not exists threads (
  id              text primary key,
  listing_id      text not null references listings(id) on delete cascade,
  client_id       text not null references users(id) on delete cascade,
  completed       boolean not null default false,
  unread_client   integer not null default 0,
  unread_business integer not null default 0,
  created_at      timestamptz not null default now(),
  unique (listing_id, client_id)
);

-- Read receipts and "typing…": when each side last read the chat and last typed in it.
alter table threads add column if not exists client_read_at     timestamptz;
alter table threads add column if not exists business_read_at   timestamptz;
alter table threads add column if not exists client_typing_at   timestamptz;
alter table threads add column if not exists business_typing_at timestamptz;

create table if not exists messages (
  seq         bigserial primary key,
  id          text not null unique,
  thread_id   text not null references threads(id) on delete cascade,
  sender      text not null check (sender in ('client', 'business', 'system')),
  text        text not null,
  late_fee_id text,
  created_at  timestamptz not null default now()
);
create index if not exists messages_thread on messages(thread_id, seq);

create table if not exists appointments (
  user_id    text not null references users(id) on delete cascade,
  listing_id text not null references listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create table if not exists late_fees (
  id         text primary key,
  user_id    text not null references users(id) on delete cascade,
  listing_id text not null references listings(id) on delete cascade,
  thread_id  text references threads(id) on delete set null,
  amount     numeric(6,2) not null check (amount > 0 and amount <= 100),
  minutes    integer,
  status     text not null default 'unpaid' check (status in ('unpaid', 'paid', 'waived')),
  created_at timestamptz not null default now()
);
create index if not exists late_fees_user on late_fees(user_id);

create table if not exists reports (
  id          text primary key,
  thread_id   text references threads(id) on delete cascade,
  reporter_id text references users(id) on delete set null,
  reason      text not null default '',
  created_at  timestamptz not null default now()
);

-- What admins told a listing's owner: warnings, take-downs, refusals and pages put back.
create table if not exists notices (
  id         text primary key,
  user_id    text not null references users(id) on delete cascade,
  listing_id text not null references listings(id) on delete cascade,
  kind       text not null check (kind in ('warning', 'takedown', 'declined', 'restored')),
  text       text not null default '',
  created_at timestamptz not null default now(),
  seen_at    timestamptz
);
create index if not exists notices_user on notices(user_id, created_at);
create index if not exists notices_listing on notices(listing_id);

-- Rate limits. Keys are hashed so no email addresses or IPs are stored here.
create table if not exists rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  count        integer not null default 0
);

-- Editing listings, hiding a page, and emails about new messages.
-- draft: the owner's changes waiting for an admin ({..., declined: true} once turned down). rev changes on every save,
-- so an admin can only approve the exact version they looked at.
alter table listings add column if not exists draft jsonb;
alter table listings add column if not exists rev text;
alter table listings drop constraint if exists listings_status_check;
alter table listings add constraint listings_status_check check (status in ('live', 'pending', 'removed', 'closed'));
alter table notices drop constraint if exists notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('warning', 'takedown', 'declined', 'restored', 'approved', 'edit_approved', 'edit_declined'));
alter table users add column if not exists email_messages boolean not null default true;
alter table threads add column if not exists client_here_at timestamptz;
alter table threads add column if not exists business_here_at timestamptz;
alter table threads add column if not exists client_mailed_at timestamptz;
alter table threads add column if not exists business_mailed_at timestamptz;
