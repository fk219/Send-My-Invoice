-- Clarity SaaS schema (PostgreSQL).
-- Every business row is scoped by user_id; the API always filters by the
-- authenticated session's user. There is no cross-tenant read path.

create table if not exists users (
  id uuid primary key,
  email text not null unique,
  password_hash text not null,
  name text not null default '',
  email_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The verification column arrived after the first accounts. Add it and mark
-- only the accounts that predate it as verified, exactly once.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'email_verified_at'
  ) then
    alter table users add column email_verified_at timestamptz;
    update users set email_verified_at = now() where email_verified_at is null;
  end if;
end $$;

alter table users alter column email_verified_at drop default;
alter table users alter column email_verified_at drop not null;

create table if not exists auth_tokens (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('verify_email', 'reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists auth_tokens_user_idx on auth_tokens(user_id, kind);
create index if not exists auth_tokens_expiry_idx on auth_tokens(expires_at);

-- Fixed-window counters shared by every serverless instance. Keys include the
-- window start and a hash of the caller identity, so rows expire by key age.
create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null,
  hits integer not null default 0
);

create index if not exists rate_limits_window_idx on rate_limits(window_start);

create table if not exists sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists sessions_user_idx on sessions(user_id);
create index if not exists sessions_expiry_idx on sessions(expires_at);

create table if not exists profiles (
  user_id uuid primary key references users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists clients (
  id text not null,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  email text not null default '',
  address text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists clients_user_idx on clients(user_id, created_at desc);

create table if not exists invoices (
  id text not null,
  user_id uuid not null references users(id) on delete cascade,
  client_id text,
  number text not null,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'paid', 'overdue', 'partial')),
  issue_date date not null,
  due_date date not null,
  currency text not null default 'USD',
  total_cents integer not null default 0,
  balance_cents integer not null default 0,
  data jsonb not null,
  public_token text,
  public_share_created_at timestamptz,
  last_reminded_at timestamptz,
  reminder_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  unique (user_id, number)
);

alter table invoices add column if not exists public_token text;
alter table invoices add column if not exists public_share_created_at timestamptz;
alter table invoices add column if not exists last_reminded_at timestamptz;
alter table invoices add column if not exists reminder_count integer not null default 0;
create unique index if not exists invoices_public_token_idx
  on invoices(public_token) where public_token is not null;

create index if not exists invoices_user_idx on invoices(user_id, created_at desc);
create index if not exists invoices_status_idx on invoices(user_id, status);
create index if not exists invoices_client_idx on invoices(client_id);

create table if not exists recurring_invoices (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  source_invoice_id text not null,
  frequency text not null check (frequency in ('weekly', 'monthly', 'quarterly')),
  next_run_date date not null,
  active boolean not null default true,
  last_run_at timestamptz,
  last_generated_invoice_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source_invoice_id)
);

create index if not exists recurring_invoices_due_idx
  on recurring_invoices(next_run_date) where active = true;

create table if not exists workspace_members (
  owner_id uuid not null references users(id) on delete cascade,
  member_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, member_id),
  unique (member_id)
);

create index if not exists workspace_members_owner_idx on workspace_members(owner_id);

create table if not exists workspace_invites (
  id uuid primary key,
  owner_id uuid not null references users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('editor', 'viewer')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists workspace_invites_pending_idx
  on workspace_invites(owner_id, lower(email)) where accepted_at is null;
create index if not exists workspace_invites_owner_idx on workspace_invites(owner_id);

create table if not exists invoice_reminders (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  invoice_id text not null,
  kind text not null default 'manual' check (kind in ('manual', 'auto')),
  offset_days integer,
  sent_at timestamptz not null default now(),
  resend_id text,
  status text not null default 'sent',
  error text,
  foreign key (user_id, invoice_id) references invoices(user_id, id) on delete cascade
);

drop index if exists invoice_reminders_auto_idx;
create unique index if not exists invoice_reminders_auto_owner_idx
  on invoice_reminders(user_id, invoice_id, offset_days) where kind = 'auto';
create index if not exists invoice_reminders_invoice_idx
  on invoice_reminders(user_id, invoice_id, sent_at desc);
create index if not exists invoice_reminders_resend_idx
  on invoice_reminders(resend_id) where resend_id is not null;

alter table invoice_reminders add column if not exists last_event text;
alter table invoice_reminders add column if not exists last_event_at timestamptz;
alter table invoice_reminders add column if not exists checked_at timestamptz;

create table if not exists email_events (
  id text primary key,
  user_id uuid,
  invoice_id text,
  resend_id text,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (user_id, invoice_id) references invoices(user_id, id) on delete cascade
);

create index if not exists email_events_resend_idx on email_events(resend_id);
create index if not exists email_events_invoice_idx
  on email_events(user_id, invoice_id, created_at desc);
