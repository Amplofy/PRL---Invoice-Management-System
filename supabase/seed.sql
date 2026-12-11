-- =============================================================
-- PRL-EOMS Seed Data
-- Roles, permissions, settings, sample vendors + contracts
-- Run after schema.sql in Supabase SQL Editor
-- =============================================================

-- -------------------------------------------------------------
-- Permissions
-- -------------------------------------------------------------
insert into public.permissions (id, name, category) values
  ('invoice.view',        'View Invoices',          'Invoices'),
  ('invoice.create',      'Create Invoices',        'Invoices'),
  ('invoice.update',      'Update Invoices',        'Invoices'),
  ('invoice.delete',      'Delete Invoices',        'Invoices'),
  ('invoice.approve',     'Approve Invoices',       'Invoices'),
  ('invoice.reject',      'Reject Invoices',        'Invoices'),
  ('po.generate',         'Generate Payment Orders','Invoices'),
  ('po.approve',          'Approve Payment Orders', 'Finance'),
  ('contract.view',       'View Contracts',         'Contracts'),
  ('contract.create',     'Create Contracts',       'Contracts'),
  ('contract.update',     'Update Contracts',       'Contracts'),
  ('contract.delete',     'Delete Contracts',       'Contracts'),
  ('vendor.manage',       'Manage Vendors',         'Contracts'),
  ('import.data',         'Import Data',            'Data'),
  ('compare.data',        'Compare Documents',      'Data'),
  ('followup.send',       'Send Follow-up Emails',  'Data'),
  ('reports.view',        'View Reports',           'Reports'),
  ('audit.view',          'View Audit Log',         'Reports'),
  ('users.manage',        'Manage Users',           'Administration'),
  ('roles.manage',        'Manage Roles',           'Administration'),
  ('settings.manage',     'Manage Settings',        'Administration')
on conflict (id) do nothing;

-- -------------------------------------------------------------
-- Roles
-- -------------------------------------------------------------
insert into public.roles (id, name, description, color) values
  ('00000000-0000-0000-0000-000000000001', 'admin',     'Full system access', '#60a5fa'),
  ('00000000-0000-0000-0000-000000000002', 'approver',  'Review and approve invoices', '#34d399'),
  ('00000000-0000-0000-0000-000000000003', 'processor', 'Create and process invoices', '#f472b6'),
  ('00000000-0000-0000-0000-000000000004', 'viewer',    'Read-only access', '#94a3b8'),
  ('00000000-0000-0000-0000-000000000005', 'auditor',   'Reports and audit access', '#fbbf24'),
  ('00000000-0000-0000-0000-000000000006', 'finance',   'Final pay-order approval and payment release', '#22d3ee')
on conflict (id) do nothing;

-- -------------------------------------------------------------
-- Role-Permission mapping
-- -------------------------------------------------------------
-- admin: all permissions
insert into public.role_permissions (role_id, permission_id)
select '00000000-0000-0000-0000-000000000001', id from public.permissions
on conflict do nothing;

-- approver
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000002', 'invoice.view'),
  ('00000000-0000-0000-0000-000000000002', 'invoice.approve'),
  ('00000000-0000-0000-0000-000000000002', 'invoice.reject'),
  ('00000000-0000-0000-0000-000000000002', 'contract.view'),
  ('00000000-0000-0000-0000-000000000002', 'reports.view'),
  ('00000000-0000-0000-0000-000000000002', 'compare.data'),
  ('00000000-0000-0000-0000-000000000002', 'followup.send')
on conflict do nothing;

-- processor
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000003', 'invoice.view'),
  ('00000000-0000-0000-0000-000000000003', 'invoice.create'),
  ('00000000-0000-0000-0000-000000000003', 'invoice.update'),
  ('00000000-0000-0000-0000-000000000003', 'contract.view'),
  ('00000000-0000-0000-0000-000000000003', 'reports.view'),
  ('00000000-0000-0000-0000-000000000003', 'compare.data'),
  ('00000000-0000-0000-0000-000000000003', 'followup.send')
on conflict do nothing;

-- viewer
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000004', 'invoice.view'),
  ('00000000-0000-0000-0000-000000000004', 'contract.view')
on conflict do nothing;

-- auditor
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000005', 'invoice.view'),
  ('00000000-0000-0000-0000-000000000005', 'contract.view'),
  ('00000000-0000-0000-0000-000000000005', 'reports.view'),
  ('00000000-0000-0000-0000-000000000005', 'audit.view'),
  ('00000000-0000-0000-0000-000000000005', 'compare.data')
on conflict do nothing;

-- finance: last decision on payment orders, then release to surveyor.
-- Never grant invoice.create / invoice.update / invoice.delete to this role.
insert into public.role_permissions (role_id, permission_id) values
  ('00000000-0000-0000-0000-000000000006', 'invoice.view'),
  ('00000000-0000-0000-0000-000000000006', 'contract.view'),
  ('00000000-0000-0000-0000-000000000006', 'reports.view'),
  ('00000000-0000-0000-0000-000000000006', 'po.approve')
on conflict do nothing;

-- -------------------------------------------------------------
-- App settings
-- -------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('followup_template', 'Dear {{vendorName}},\n\nThis is a courteous reminder that the following invoice(s) against contract {{contractNo}} are currently pending with Pakistan Refinery Limited:\n\n{{invoiceList}}\n\nWe would appreciate your prompt attention so that processing may continue. Please do not hesitate to contact us should you require any clarification.\n\nKind regards,\nPRL Finance Department'),
  ('discrepancy_template', 'Dear {{vendorName}},\n\nDuring reconciliation of {{baseFileName}} against {{compareFileName}}, the following discrepancy was identified for key {{keyValue}}:\n\n{{discrepancyList}}\n\nWe request you to review and confirm the correct figures at your earliest convenience.\n\nKind regards,\nPRL Finance Department'),
  ('maximum_invoice_amount', '2500000'),
  ('expiring_threshold_days', '60'),
  ('financial_year', '2026-27'),
  ('cost_center', '11369'),
  ('duplicate_check', 'true'),
  ('future_date_allowed', 'false'),
  ('enable_audit', 'true'),
  ('auto_approve_limit', '0'),
  ('require_second_approval', 'false'),
  ('po_auto_generate', 'true'),
  ('notify_on_submit', 'true'),
  ('fy_accrual_overrides', '[]'),
  ('email_templates', '[]'),
  ('po_template_default', 'standard'),
  ('po_serial_prefix', 'PO-'),
  ('po_serial_pattern', '{prefix}{timestamp}')
on conflict (key) do nothing;

-- -------------------------------------------------------------
-- Sample vendors
-- -------------------------------------------------------------
insert into public.vendors (id, name, email) values
  ('00000000-0000-0000-0000-000000000101', 'M/s Abdul Moiz Enterprises', 'surveyor1@example.com'),
  ('00000000-0000-0000-0000-000000000102', 'M/s Karachi Surveyors',       'surveyor2@example.com'),
  ('00000000-0000-0000-0000-000000000103', 'M/s Delta Marine Services',   'surveyor3@example.com')
on conflict (id) do nothing;

insert into public.vendor_emails (vendor_id, email, label, is_primary) values
  ('00000000-0000-0000-0000-000000000101', 'surveyor1@example.com', 'surveyor', true),
  ('00000000-0000-0000-0000-000000000101', 'billing@abdulmoiz.example', 'billing', false),
  ('00000000-0000-0000-0000-000000000102', 'surveyor2@example.com', 'surveyor', true),
  ('00000000-0000-0000-0000-000000000102', 'ops@karachisurveyors.example', 'ops', false),
  ('00000000-0000-0000-0000-000000000103', 'surveyor3@example.com', 'surveyor', true)
on conflict (vendor_id, email) do nothing;

insert into public.products (id, code, name, category, unit, description) values
  ('00000000-0000-0000-0000-000000000501', 'SUR-DRAFT', 'Draft Survey',       'Surveying',         'survey', 'Draft survey product used for inward marine surveys'),
  ('00000000-0000-0000-0000-000000000502', 'SUR-QTY',   'Quantity Survey',    'Surveying',         'survey', 'Quantity survey product used for inward marine surveys'),
  ('00000000-0000-0000-0000-000000000503', 'TH-LOAD',   'Tanker Loading',     'Tanker Handling',   'trip',   'Tanker loading product used for outward handling'),
  ('00000000-0000-0000-0000-000000000504', 'TH-UNLOAD', 'Tanker Unloading',   'Tanker Handling',   'trip',   'Tanker unloading product used for outward handling'),
  ('00000000-0000-0000-0000-000000000505', 'SM-DIP',    'Tank Dipping',       'Stock Measurement', 'survey', 'Tank dipping product used for storage measurement'),
  ('00000000-0000-0000-0000-000000000506', 'SM-LINE',   'Line Survey',        'Stock Measurement', 'survey', 'Line survey product used for storage measurement')
on conflict do nothing;

insert into public.cost_elements (code, name) values
  ('SUR', 'Surveying'),
  ('THL', 'Tanker Handling'),
  ('SM', 'Stock Measurement'),
  ('MISC', 'Miscellaneous')
on conflict (code) do nothing;

insert into public.service_matrix (id, t1, t2, t3, product_id, cost_element, tanker_required, trips, locations) values
  ('00000000-0000-0000-0000-000000000401', 'Inward', 'Surveying', 'Draft Survey', '00000000-0000-0000-0000-000000000501', 'SUR', true, false, array['Keamari','Port Qasim']),
  ('00000000-0000-0000-0000-000000000402', 'Inward', 'Surveying', 'Quantity Survey', '00000000-0000-0000-0000-000000000502', 'SUR', false, false, '{}'::text[]),
  ('00000000-0000-0000-0000-000000000403', 'Outward', 'Tanker Handling', 'Loading', '00000000-0000-0000-0000-000000000503', 'THL', true, true, array['Keamari','Port Qasim']),
  ('00000000-0000-0000-0000-000000000404', 'Outward', 'Tanker Handling', 'Unloading', '00000000-0000-0000-0000-000000000504', 'THL', true, true, array['Keamari']),
  ('00000000-0000-0000-0000-000000000405', 'Storage', 'Stock Measurement', 'Tank Dipping', '00000000-0000-0000-0000-000000000505', 'SM', false, false, '{}'::text[]),
  ('00000000-0000-0000-0000-000000000406', 'Storage', 'Stock Measurement', 'Line Survey', '00000000-0000-0000-0000-000000000506', 'SM', false, false, '{}'::text[])
on conflict (id) do nothing;

-- -------------------------------------------------------------
-- Sample contracts
-- -------------------------------------------------------------
insert into public.contracts (id, contract_no, vendor_id, service, start_date, end_date, value, status) values
  ('00000000-0000-0000-0000-000000000201', 'BH-LD-26', '00000000-0000-0000-0000-000000000101', 'Surveying',          '2026-01-01', '2026-12-31', 5000000, 'Open'),
  ('00000000-0000-0000-0000-000000000202', 'TH-14-26', '00000000-0000-0000-0000-000000000102', 'Tanker Handling',    '2026-01-01', '2026-12-31', 8000000, 'Open'),
  ('00000000-0000-0000-0000-000000000203', 'SM-09-26', '00000000-0000-0000-0000-000000000103', 'Stock Measurement',  '2026-01-01', '2026-12-31', 3500000, 'Open'),
  ('00000000-0000-0000-0000-000000000204', 'OLD-21-22', '00000000-0000-0000-0000-000000000101', 'Surveying',         '2021-07-01', '2022-06-30', 1200000, 'Closed')
on conflict (id) do nothing;

insert into public.contract_services (contract_id, service_matrix_id, product_id, t1, t2, t3) values
  ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-000000000501', 'Inward', 'Surveying', 'Draft Survey'),
  ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000402', '00000000-0000-0000-0000-000000000502', 'Inward', 'Surveying', 'Quantity Survey'),
  ('00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000403', '00000000-0000-0000-0000-000000000503', 'Outward', 'Tanker Handling', 'Loading'),
  ('00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000404', '00000000-0000-0000-0000-000000000504', 'Outward', 'Tanker Handling', 'Unloading'),
  ('00000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-000000000405', '00000000-0000-0000-0000-000000000505', 'Storage', 'Stock Measurement', 'Tank Dipping'),
  ('00000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-000000000406', '00000000-0000-0000-0000-000000000506', 'Storage', 'Stock Measurement', 'Line Survey'),
  ('00000000-0000-0000-0000-000000000204', '00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-000000000501', 'Inward', 'Surveying', 'Draft Survey')
on conflict (contract_id, service_matrix_id) do nothing;

-- -------------------------------------------------------------
-- Default application users (create Supabase auth users with same email)
-- -------------------------------------------------------------
insert into public.users (id, username, full_name, email, role_id, status) values
  ('00000000-0000-0000-0000-000000000301', 'a.malik', 'Abdul Moiz',   'a.malik@prl.com.pk', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-000000000302', 'approver', 'S. Khan',      's.khan@prl.com.pk',  '00000000-0000-0000-0000-000000000002', 'active'),
  ('00000000-0000-0000-0000-000000000303', 'processor', 'R. Ahmed',    'r.ahmed@prl.com.pk', '00000000-0000-0000-0000-000000000003', 'active')
on conflict (id) do nothing;

-- Seed profiles for these users after their auth.users exist.
-- Create the auth users first, then map:
-- insert into public.profiles (id, full_name, role_id)
-- select au.id, 'Abdul Moiz', '00000000-0000-0000-0000-000000000001'
-- from auth.users au where au.email = 'a.malik@prl.com.pk'
-- on conflict (id) do nothing;
