-- -------------------------------------------------------------
-- Secure import library: custom folders + validated file records
-- Run once in the Supabase SQL Editor. Idempotent.
-- File bytes live in the private "import-files" Storage bucket;
-- the database stores only validated metadata and a SHA-256 checksum.
-- -------------------------------------------------------------

create table if not exists public.import_folders (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  parent_id   uuid references public.import_folders(id) on delete restrict,
  path        text not null unique,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create unique index if not exists import_folders_parent_name_uidx
  on public.import_folders (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table if not exists public.import_files (
  id              uuid primary key default gen_random_uuid(),
  folder_id       uuid references public.import_folders(id) on delete restrict,
  name            text not null,
  original_name   text not null,
  import_type     text not null default 'other' check (import_type in ('invoices','contracts','vendors','other')),
  format          text not null check (format in ('csv','xlsx','pdf')),
  mime_type       text not null,
  size_bytes      bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  checksum_sha256 text not null check (checksum_sha256 ~ '^[a-f0-9]{64}$'),
  row_count       integer not null default 0 check (row_count >= 0),
  column_count    integer not null default 0 check (column_count >= 0),
  status          text not null default 'validated' check (status in ('validated')),
  validation      jsonb not null default '{}'::jsonb,
  storage_path    text not null unique,
  uploaded_by     uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now()
);

create index if not exists import_files_folder_idx on public.import_files (folder_id, created_at desc);
create index if not exists import_files_checksum_idx on public.import_files (checksum_sha256);

alter table public.import_folders enable row level security;
alter table public.import_files enable row level security;
grant all on public.import_folders to service_role;
grant all on public.import_files to service_role;

-- Private bucket. The backend creates it on demand too.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'import-files',
  'import-files',
  false,
  20971520,
  array[
    'text/csv',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated policies: uploads and downloads flow through the
-- backend service role. Downloads use short-lived signed URLs.
