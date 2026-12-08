-- -------------------------------------------------------------
-- Query indexes for invoice/report/audit workloads.
-- Run once in the Supabase SQL Editor. Idempotent.
-- -------------------------------------------------------------

create index if not exists idx_invoices_invoice_date
  on public.invoices (invoice_date desc);

create index if not exists idx_invoices_service_from
  on public.invoices (service_from desc);

create index if not exists idx_invoices_updated_at
  on public.invoices (updated_at desc);

create index if not exists idx_contracts_status_end
  on public.contracts (status, end_date);

create index if not exists idx_audit_action_timestamp
  on public.audit_log (action, timestamp desc);

create index if not exists idx_audit_entity
  on public.audit_log (entity_type, entity_id);
