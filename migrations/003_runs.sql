-- Persist runs so email and console approvals survive process restarts.
create table if not exists ops_runs (
  run_id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

-- Member-requested user changes wait for an admin (one-shot).
create table if not exists ops_operator_requests (
  id text primary key,
  email text not null,
  name text not null,
  role text not null,
  requested_by text not null,
  status text not null default 'pending',
  decided_by text,
  created_at timestamptz not null default now()
);
