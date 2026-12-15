alter table ops_operators add column if not exists username text;

create unique index if not exists ops_operators_username_key
  on ops_operators (lower(username))
  where username is not null and username <> '';

create table if not exists ops_sessions (
  token text primary key,
  operator_id text not null,
  created_at timestamptz not null default now()
);
