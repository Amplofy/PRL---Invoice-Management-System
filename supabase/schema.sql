-- =============================================================
-- PRL-EOMS Database Schema
-- Pakistan Refinery Limited - Enterprise Operations Management
-- Run in Supabase SQL Editor
-- =============================================================

-- -------------------------------------------------------------
-- Roles (created before profiles, which references roles)
-- -------------------------------------------------------------
create table if not exists public.roles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text not null default '',
  color       text not null default '#60a5fa',
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Profiles (linked to Supabase auth.users)
-- -------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text not null default '',
  role_id     uuid references public.roles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Permissions
-- -------------------------------------------------------------
create table if not exists public.permissions (
  id          text primary key,
  name        text not null,
  category    text not null default 'General'
);

-- -------------------------------------------------------------
-- Role-Permission mapping
-- -------------------------------------------------------------
create table if not exists public.role_permissions (
  role_id       uuid not null references public.roles(id) on delete cascade,
  permission_id text not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- -------------------------------------------------------------
-- Users (application users)
-- -------------------------------------------------------------
create table if not exists public.users (
  id          uuid primary key default gen_random_uuid(),
  username    text not null unique,
  full_name   text not null,
  email       text not null unique,
  role_id     uuid references public.roles(id),
  auth_id     uuid references auth.users(id) on delete set null,
  status      text not null default 'active' check (status in ('active','inactive')),
  last_login  timestamptz,
  failed_login_count integer not null default 0,
  locked_until timestamptz,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Vendors / Surveyors
-- -------------------------------------------------------------
create table if not exists public.vendors (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  email       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.vendor_emails (
  id          uuid primary key default gen_random_uuid(),
  vendor_id   uuid not null references public.vendors(id) on delete cascade,
  email       text not null,
  label       text not null default 'surveyor',
  is_primary  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (vendor_id, email)
);

-- -------------------------------------------------------------
-- Products
-- -------------------------------------------------------------
create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null unique,
  category    text not null default 'General',
  unit        text not null default '',
  description text not null default '',
  status      text not null default 'Active' check (status in ('Active','Inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Contracts
-- -------------------------------------------------------------
create table if not exists public.contracts (
  id          uuid primary key default gen_random_uuid(),
  contract_no text not null unique,
  vendor_id   uuid not null references public.vendors(id) on delete restrict,
  service     text not null,
  start_date  date not null,
  end_date    date not null,
  value       numeric(18,2) not null default 0 check (value >= 0),
  status      text not null default 'Open' check (status in ('Open','Closed','Expiring','Expired')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Service Matrix
-- -------------------------------------------------------------
create table if not exists public.service_matrix (
  id              uuid primary key default gen_random_uuid(),
  t1              text not null,
  t2              text not null,
  t3              text not null,
  product_id      uuid references public.products(id) on delete restrict,
  cost_element    text not null,
  tanker_required boolean not null default false,
  trips           boolean not null default false,
  locations       text[] not null default '{}'::text[]
);

create table if not exists public.contract_services (
  id                 uuid primary key default gen_random_uuid(),
  contract_id        uuid not null references public.contracts(id) on delete cascade,
  service_matrix_id  uuid not null references public.service_matrix(id) on delete restrict,
  product_id         uuid references public.products(id) on delete restrict,
  t1                 text not null,
  t2                 text,
  t3                 text,
  unique (contract_id, service_matrix_id)
);

-- -------------------------------------------------------------
-- Cost Elements
-- -------------------------------------------------------------
create table if not exists public.cost_elements (
  code        text primary key,
  name        text not null,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Invoices
-- -------------------------------------------------------------
create table if not exists public.invoices (
  id              uuid primary key default gen_random_uuid(),
  serial_no       text,
  processing_date date,
  contract_id     uuid references public.contracts(id) on delete restrict,
  invoice_no      text not null,
  invoice_date    date,
  t1              text,
  t2              text,
  t3              text,
  product_id      uuid references public.products(id) on delete restrict,
  product         text,
  location        text,
  tanker_name     text,
  trips           integer,
  item_no         text,
  cost_element    text,
  service_from    date,
  service_to      date,
  amount          numeric(18,2) not null default 0 check (amount >= 0),
  status          text not null default 'Pending' check (status in ('Pending','Approved','Rejected','Draft','Void','Paid')),
  approved_by     text,
  approved_date   timestamptz,
  approved_amount numeric(18,2),
  first_approved_by   text,
  first_approved_at   timestamptz,
  second_approved_by  text,
  second_approved_at  timestamptz,
  remarks         text,
  row_version     integer not null default 1,
  created_at      timestamptz not null default now(),
  created_by      text,
  updated_at      timestamptz not null default now(),
  updated_by      text
);

-- -------------------------------------------------------------
-- Invoice service lines (multi-service invoices)
-- -------------------------------------------------------------
create table if not exists public.invoice_services (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.invoices(id) on delete cascade,
  line_no      integer not null default 1,
  t1           text not null,
  t2           text,
  t3           text,
  product_id   uuid references public.products(id) on delete restrict,
  product      text,
  location     text,
  tanker_name  text,
  trips        integer,
  cost_element text,
  service_from date,
  service_to   date,
  amount       numeric(18,2) not null default 0 check (amount >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (invoice_id, line_no)
);

create index if not exists idx_invoice_services_invoice
  on public.invoice_services (invoice_id, line_no);

-- -------------------------------------------------------------
-- Payment Order versions
-- -------------------------------------------------------------
create table if not exists public.po_versions (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null unique references public.invoices(id) on delete cascade,
  serial_no    text not null,
  generated_at timestamptz not null default now(),
  generated_by text,
  status       text not null default 'Generated' check (status in ('Generated','Cleared','Rejected')),
  amount       numeric(18,2) not null default 0 check (amount >= 0),
  finance_approved_by text,
  finance_approved_at timestamptz,
  finance_remarks     text,
  released_amount     numeric(18,2),
  released_by         text,
  released_at         timestamptz,
  released_via        text check (released_via is null or released_via in ('cheque', 'bank_transfer', 'rtgs', 'other')),
  release_reference   text
);

-- -------------------------------------------------------------
-- Payment Order history (finance decisions and payment releases)
-- -------------------------------------------------------------
create table if not exists public.po_history (
  id          uuid primary key default gen_random_uuid(),
  po_id       uuid not null references public.po_versions(id) on delete cascade,
  invoice_id  uuid references public.invoices(id) on delete set null,
  action      text not null,
  actor       text,
  amount      numeric(18,2),
  remarks     text,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Audit log
-- -------------------------------------------------------------
create table if not exists public.audit_log (
  id          uuid primary key default gen_random_uuid(),
  timestamp   timestamptz not null default now(),
  user_email  text,
  action      text not null,
  entity_type text,
  entity_id   text,
  summary     text
);

-- -------------------------------------------------------------
-- Notifications
-- -------------------------------------------------------------
create table if not exists public.notifications (
  id      uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  type    text not null default 'info',
  title   text not null,
  message text,
  read    boolean not null default false,
  time    timestamptz not null default now()
);

-- -------------------------------------------------------------
-- App settings (email templates, thresholds)
-- -------------------------------------------------------------
create table if not exists public.app_settings (
  key        text primary key,
  value      text not null default '',
  updated_at timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Import logs
-- -------------------------------------------------------------
create table if not exists public.import_logs (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references auth.users(id) on delete set null,
  type          text not null,
  file_name     text,
  rows_parsed   integer not null default 0,
  rows_imported integer not null default 0,
  status        text not null default 'completed',
  created_at    timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Import batches (admin approval workflow)
-- -------------------------------------------------------------
create table if not exists public.import_batches (
  id             uuid primary key default gen_random_uuid(),
  import_type    text not null check (import_type in ('invoices','contracts','vendors')),
  file_name      text not null default '',
  total_rows     integer not null default 0,
  duplicate_rows integer not null default 0,
  status         text not null default 'pending' check (status in ('pending','approved','rejected')),
  mode           text not null default 'append' check (mode in ('append','overwrite')),
  rows           jsonb not null default '[]',
  conflicts      jsonb not null default '[]',
  submitted_by   text not null default '',
  decided_by     text,
  decided_at     timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists import_batches_status_idx
  on public.import_batches (status, created_at desc);

grant all on public.import_batches to service_role;

-- -------------------------------------------------------------
-- Secure import library (folders + validated file metadata)
-- File bytes live in the private import-files Storage bucket.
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
grant all on public.import_folders to service_role;
grant all on public.import_files to service_role;

-- -------------------------------------------------------------
-- Comparisons
-- -------------------------------------------------------------
create table if not exists public.comparisons (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references auth.users(id) on delete set null,
  base_file_name     text not null,
  compare_file_name  text not null,
  join_key           text not null,
  columns            jsonb not null default '[]',
  tolerance          numeric(10,4) not null default 0,
  status             text not null default 'completed',
  created_at         timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Comparison results
-- -------------------------------------------------------------
create table if not exists public.comparison_results (
  id            uuid primary key default gen_random_uuid(),
  comparison_id uuid not null references public.comparisons(id) on delete cascade,
  kind          text not null check (kind in ('mismatch','missing_in_compare','missing_in_base')),
  key_value     text not null,
  column_name   text,
  base_value    text,
  compare_value text,
  resolved      boolean not null default false
);

-- -------------------------------------------------------------
-- Discrepancy emails
-- -------------------------------------------------------------
create table if not exists public.discrepancy_emails (
  id            uuid primary key default gen_random_uuid(),
  comparison_id uuid references public.comparisons(id) on delete cascade,
  vendor_id     uuid references public.vendors(id) on delete set null,
  recipient     text,
  subject       text,
  body          text,
  status        text not null default 'sent',
  sent_at       timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Follow-up emails
-- -------------------------------------------------------------
create table if not exists public.followup_emails (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.invoices(id) on delete cascade,
  vendor_id  uuid references public.vendors(id) on delete set null,
  recipient  text,
  subject    text,
  body       text,
  status     text not null default 'sent',
  sent_at    timestamptz not null default now()
);

-- -------------------------------------------------------------
-- Indexes
-- -------------------------------------------------------------
create index if not exists idx_invoices_contract on public.invoices(contract_id);
create index if not exists idx_invoices_status on public.invoices(status);
create index if not exists idx_vendors_name on public.vendors(name);
create index if not exists idx_vendor_emails_vendor on public.vendor_emails(vendor_id);
create unique index if not exists idx_vendor_emails_one_primary on public.vendor_emails(vendor_id) where is_primary;
create index if not exists idx_products_name on public.products(name);
create unique index if not exists idx_products_name_lower on public.products (lower(name));
create index if not exists idx_products_status on public.products(status);
create index if not exists idx_service_matrix_product on public.service_matrix(product_id);
create index if not exists idx_contract_services_product on public.contract_services(product_id);
create index if not exists idx_invoices_product on public.invoices(product_id);
create index if not exists idx_contracts_vendor on public.contracts(vendor_id);
create index if not exists idx_contract_services_contract on public.contract_services(contract_id);
create index if not exists idx_comparison_results_cmp on public.comparison_results(comparison_id);
create index if not exists idx_audit_timestamp on public.audit_log(timestamp);
create index if not exists idx_invoices_invoice_date on public.invoices(invoice_date desc);
create index if not exists idx_invoices_service_from on public.invoices(service_from desc);
create index if not exists idx_invoices_updated_at on public.invoices(updated_at desc);
create index if not exists idx_contracts_status_end on public.contracts(status, end_date);
create index if not exists idx_audit_action_timestamp on public.audit_log(action, timestamp desc);
create index if not exists idx_audit_entity on public.audit_log(entity_type, entity_id);
create index if not exists idx_po_versions_invoice on public.po_versions(invoice_id);
create index if not exists idx_po_versions_status on public.po_versions(status);
create index if not exists idx_po_history_po on public.po_history(po_id);
create index if not exists idx_po_history_created on public.po_history(created_at);
