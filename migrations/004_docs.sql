-- Document store used when MongoDB is not configured (same collections as Mongo).
create table if not exists ops_docs (
  collection text not null,
  id text not null,
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create index if not exists ops_docs_collection_idx on ops_docs (collection);
