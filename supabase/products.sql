-- =============================================================
-- Product catalog
-- Run once on an existing database after schema.sql / seed.sql.
-- Idempotent: safe to re-run.
-- =============================================================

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

alter table public.service_matrix
  add column if not exists product_id uuid references public.products(id) on delete restrict;

alter table public.contract_services
  add column if not exists product_id uuid references public.products(id) on delete restrict;

alter table public.invoices
  add column if not exists product_id uuid references public.products(id) on delete restrict;
alter table public.invoices
  add column if not exists product text;

create index if not exists idx_products_name on public.products(name);
do $$
begin
  if not exists (
    select 1 from public.products group by lower(name) having count(*) > 1
  ) then
    execute 'create unique index if not exists idx_products_name_lower on public.products (lower(name))';
  end if;
end $$;
create index if not exists idx_products_status on public.products(status);
create index if not exists idx_service_matrix_product on public.service_matrix(product_id);
create index if not exists idx_contract_services_product on public.contract_services(product_id);
create index if not exists idx_invoices_product on public.invoices(product_id);

insert into public.products (id, code, name, category, unit, description) values
  ('00000000-0000-0000-0000-000000000501', 'SUR-DRAFT',  'Draft Survey',       'Surveying',         'survey', 'Draft survey product used for inward marine surveys'),
  ('00000000-0000-0000-0000-000000000502', 'SUR-QTY',    'Quantity Survey',    'Surveying',         'survey', 'Quantity survey product used for inward marine surveys'),
  ('00000000-0000-0000-0000-000000000503', 'TH-LOAD',    'Tanker Loading',     'Tanker Handling',   'trip',   'Tanker loading product used for outward handling'),
  ('00000000-0000-0000-0000-000000000504', 'TH-UNLOAD',  'Tanker Unloading',   'Tanker Handling',   'trip',   'Tanker unloading product used for outward handling'),
  ('00000000-0000-0000-0000-000000000505', 'SM-DIP',     'Tank Dipping',       'Stock Measurement', 'survey', 'Tank dipping product used for storage measurement'),
  ('00000000-0000-0000-0000-000000000506', 'SM-LINE',    'Line Survey',        'Stock Measurement', 'survey', 'Line survey product used for storage measurement')
on conflict do nothing;

update public.service_matrix sm
set product_id = p.id
from public.products p
where sm.product_id is null
  and (
    (sm.t1 = 'Inward'  and sm.t2 = 'Surveying'         and sm.t3 = 'Draft Survey'      and p.code = 'SUR-DRAFT') or
    (sm.t1 = 'Inward'  and sm.t2 = 'Surveying'         and sm.t3 = 'Quantity Survey'   and p.code = 'SUR-QTY') or
    (sm.t1 = 'Outward' and sm.t2 = 'Tanker Handling'   and sm.t3 = 'Loading'           and p.code = 'TH-LOAD') or
    (sm.t1 = 'Outward' and sm.t2 = 'Tanker Handling'   and sm.t3 = 'Unloading'         and p.code = 'TH-UNLOAD') or
    (sm.t1 = 'Storage' and sm.t2 = 'Stock Measurement' and sm.t3 = 'Tank Dipping'      and p.code = 'SM-DIP') or
    (sm.t1 = 'Storage' and sm.t2 = 'Stock Measurement' and sm.t3 = 'Line Survey'       and p.code = 'SM-LINE')
  );

update public.contract_services cs
set product_id = sm.product_id
from public.service_matrix sm
where cs.product_id is null
  and cs.service_matrix_id = sm.id
  and sm.product_id is not null;

update public.invoices i
set product_id = sm.product_id,
    product = p.name
from public.service_matrix sm
join public.products p on p.id = sm.product_id
where i.product_id is null
  and i.t1 = sm.t1
  and coalesce(i.t2, '') = coalesce(sm.t2, '')
  and coalesce(i.t3, '') = coalesce(sm.t3, '')
  and (
    select count(distinct sm2.product_id)
    from public.service_matrix sm2
    where sm2.t1 = sm.t1
      and coalesce(sm2.t2, '') = coalesce(sm.t2, '')
      and coalesce(sm2.t3, '') = coalesce(sm.t3, '')
      and sm2.product_id is not null
  ) = 1;

alter table public.products enable row level security;
revoke all on public.products from anon, authenticated;
