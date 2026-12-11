-- Seed the settings used by the email and payment-order template libraries.
-- Safe to re-run; existing values are never overwritten.

insert into public.app_settings (key, value) values
  ('email_templates', '[]'),
  ('po_template_default', 'standard'),
  ('po_serial_prefix', 'PO-'),
  ('po_serial_pattern', '{prefix}{timestamp}')
on conflict (key) do nothing;
