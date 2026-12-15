create table if not exists ops_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
