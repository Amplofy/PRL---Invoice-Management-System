-- =============================================================
-- Invoice service lines
-- Run once on an existing database after products.sql / seed.sql.
-- Idempotent: safe to re-run.
-- =============================================================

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

-- Backfill one service line for every existing single-service invoice.
insert into public.invoice_services (
  invoice_id, line_no, t1, t2, t3, product_id, product, location,
  tanker_name, trips, cost_element, service_from, service_to, amount
)
select
  i.id, 1, coalesce(i.t1, ''), i.t2, i.t3, i.product_id, i.product, i.location,
  i.tanker_name, i.trips, i.cost_element, i.service_from, i.service_to, i.amount
from public.invoices i
where coalesce(i.t1, '') <> ''
  and not exists (
    select 1 from public.invoice_services s where s.invoice_id = i.id
  );

update public.invoice_services s
set product_id = i.product_id,
    product = coalesce(nullif(s.product, ''), i.product)
from public.invoices i
where s.invoice_id = i.id
  and s.product_id is null
  and i.product_id is not null;

alter table public.invoice_services enable row level security;
revoke all on public.invoice_services from anon, authenticated;
