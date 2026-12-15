create table if not exists ops_operators (
  id text primary key,
  email text unique not null,
  name text not null,
  role text not null default 'member',
  password_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ops_projects (
  id text primary key,
  name text not null,
  owner_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists ops_chats (
  id text primary key,
  project_id text not null,
  owner_id text not null,
  title text not null,
  report text,
  run_id text,
  created_at timestamptz not null default now()
);

create table if not exists ops_messages (
  id text primary key,
  chat_id text not null,
  role text not null,
  content text not null,
  payload jsonb,
  created_at timestamptz not null default now()
);

create table if not exists ops_emails (
  id text primary key,
  to_email text not null,
  subject text not null,
  body text not null,
  related_run_id text,
  status text not null,
  created_at timestamptz not null default now()
);

create table if not exists ops_approval_tokens (
  token text primary key,
  run_id text not null,
  plan_hash text not null,
  used_at timestamptz
);
