create table if not exists projects (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  name text not null,
  instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists sessions (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  project_id text,
  title text not null,
  mode text not null default 'auto',
  model text,
  temporary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id text primary key,
  session_id text not null,
  owner_sub text not null,
  stage text not null,
  role text not null,
  content text not null default '',
  meta text not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists artifacts (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  session_id text,
  kind text not null,
  title text not null,
  mime text not null,
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists files (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  session_id text not null,
  path text not null,
  mime text not null,
  content text not null,
  updated_at timestamptz not null default now()
);

create unique index if not exists files_owner_path on files (owner_sub, stage, session_id, path);

create table if not exists memories (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  project_id text,
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists skills (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  name text not null,
  instructions text not null,
  created_at timestamptz not null default now()
);

create table if not exists schedules (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  title text not null,
  prompt text not null,
  interval_minutes integer not null,
  enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists settings (
  owner_sub text not null,
  stage text not null,
  memory_enabled boolean not null default true,
  custom_instructions text not null default '',
  primary key (owner_sub, stage)
);

create table if not exists computer_runs (
  id text primary key,
  owner_sub text not null,
  stage text not null,
  session_id text,
  kind text not null,
  command text not null,
  output text not null,
  created_at timestamptz not null default now()
);

create index if not exists sessions_owner on sessions (owner_sub, stage, updated_at desc);
create index if not exists messages_session on messages (session_id, created_at);
create index if not exists artifacts_owner on artifacts (owner_sub, stage, created_at desc);
create index if not exists memories_owner on memories (owner_sub, stage, created_at desc);
