-- =============================================================
-- Security and financial-control hardening
-- Run once on an existing database after schema.sql / seed.sql.
-- Idempotent: safe to re-run.
-- =============================================================

-- Two-person approval state
alter table public.invoices add column if not exists first_approved_by text;
alter table public.invoices add column if not exists first_approved_at timestamptz;
alter table public.invoices add column if not exists second_approved_by text;
alter table public.invoices add column if not exists second_approved_at timestamptz;

-- Dedicated audit-log permission; reports.view alone must not expose the log.
insert into public.permissions (id, name, category)
values ('audit.view', 'View Audit Log', 'Reports')
on conflict (id) do nothing;

insert into public.role_permissions (role_id, permission_id)
values ('00000000-0000-0000-0000-000000000005', 'audit.view')
on conflict do nothing;

-- Keep the admin role complete after adding new permissions.
insert into public.role_permissions (role_id, permission_id)
select '00000000-0000-0000-0000-000000000001', id from public.permissions
on conflict do nothing;

-- Restore access that was previously implicit for operational roles now that
-- the API enforces these permissions.
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000002', 'compare.data'),
  ('00000000-0000-0000-0000-000000000002', 'followup.send'),
  ('00000000-0000-0000-0000-000000000003', 'compare.data'),
  ('00000000-0000-0000-0000-000000000003', 'followup.send'),
  ('00000000-0000-0000-0000-000000000005', 'compare.data')
on conflict do nothing;

-- Settings that were previously UI-only.
insert into public.app_settings (key, value) values
  ('auto_approve_limit', '0'),
  ('require_second_approval', 'false'),
  ('po_auto_generate', 'true'),
  ('notify_on_submit', 'true')
on conflict (key) do nothing;

-- Indexes used by hot API paths
create index if not exists idx_users_auth_id on public.users(auth_id);
create index if not exists idx_users_status on public.users(status);
create index if not exists idx_invoices_invoice_no on public.invoices(invoice_no);
create index if not exists idx_invoices_created_at on public.invoices(created_at desc);
create index if not exists idx_role_permissions_permission on public.role_permissions(permission_id);

-- The browser never queries these tables directly; every read/write goes
-- through the Express API with the service-role key. Lock the public schema
-- down so a leaked anon key cannot read invoices, users, or settings.
do $$
declare
  tbl record;
begin
  for tbl in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', tbl.tablename);
    execute format('revoke all on public.%I from anon, authenticated', tbl.tablename);
  end loop;
end $$;

revoke all on all sequences in schema public from anon, authenticated;
