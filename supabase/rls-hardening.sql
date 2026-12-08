-- RLS hardening for production.
-- The backend uses the service-role key (bypasses RLS).
-- The frontend anon key is only used for Auth; it should read no tables directly.
-- Run this AFTER schema.sql in the Supabase SQL editor.
-- Safe to re-run: policies are dropped before create.

alter table public.roles enable row level security;
alter table public.profiles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.users enable row level security;
alter table public.vendors enable row level security;
alter table public.vendor_emails enable row level security;
alter table public.products enable row level security;
alter table public.contracts enable row level security;
alter table public.contract_services enable row level security;
alter table public.service_matrix enable row level security;
alter table public.cost_elements enable row level security;
alter table public.invoices enable row level security;
alter table public.po_versions enable row level security;
alter table public.po_history enable row level security;
alter table public.audit_log enable row level security;
alter table public.notifications enable row level security;
alter table public.app_settings enable row level security;
alter table public.import_logs enable row level security;
alter table public.import_batches enable row level security;
alter table public.import_folders enable row level security;
alter table public.import_files enable row level security;
alter table public.comparisons enable row level security;
alter table public.comparison_results enable row level security;
alter table public.discrepancy_emails enable row level security;
alter table public.followup_emails enable row level security;

-- No permissive policies are created on purpose:
-- anon/authenticated roles get zero table access, all data flows
-- through the backend API which uses the service-role key.
--
-- Exception: the frontend reads the signed-in user's own profile
-- (name/role) directly, so allow self-read on profiles only.

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (id = auth.uid());

alter table public.invoice_services enable row level security;
revoke all on public.invoice_services from anon, authenticated;
