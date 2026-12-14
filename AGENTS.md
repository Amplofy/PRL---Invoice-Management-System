# PRL-EOMS — Repository Notes

Pakistan Refinery Ltd Enterprise Operations & Management Suite.

## Layout

- `frontend/` — Vite + React 19 + TypeScript + Tailwind 4. Demo mode uses `src/lib/mockApi.ts`; live mode calls the Express API.
- `backend/` — Express 5 + TypeScript API. Supabase for data/auth, Resend for email.
- `supabase/` — schema, RLS hardening, seed and migration SQL.

## Commands

```bash
# frontend
cd frontend && npm run dev -- --host 0.0.0.0 --port 12000
cd frontend && npm run build && npm run lint && npm test

# backend
cd backend && npm run typecheck && npm test
```

## Conventions and invariants

- Table columns use `useColumnVisibility(storageKey, defs)` from `frontend/src/lib/columns.ts`.
  Each def has a `priority`; `COLUMN_BREAKPOINTS` auto-hides lower-priority columns on narrow viewports.
  Defaults should be core columns only (priority 1, plus priority 2 at >=1200px). Bump the storage-key
  suffix whenever defaults or widths change, otherwise saved layouts keep the old wide table.
  Use `col.show(key)` for both headers and cells, and add `action-cell` to the action column. Keep its background transparent so the icons sit on the row surface.
- Editable tables expose an explicit pencil/edit button in the action column. Rows also keep
  `className="row-clickable"`, `tabIndex={0}`, Enter/Space handling, and `onClick`; child action buttons
  must `stopPropagation()`.
  Tables use fixed layout at desktop widths; below 640px they keep a 720px minimum and scroll horizontally.
- Brand assets are served from `frontend/public/brand/` and resolved through `frontend/src/lib/assets.ts`.
- Spreadsheet parsing uses ExcelJS on both sides. Legacy `.xls` is intentionally rejected; ask users to save as `.xlsx`.
  Uploads are capped (20 MB, 100k rows, 200 columns) and `.xlsx` parsing is async.
- File uploads go through `backend/src/middleware/upload.ts`; do not add inline multer instances.
- Rate limits live in `backend/src/middleware/rateLimit.ts`. Set `UPSTASH_REDIS_REST_URL` and
  `UPSTASH_REDIS_REST_TOKEN` to share fixed-window counters across instances; without them the limiter
  falls back to process memory.
- `backend/src/services/loginLockout.ts` has sync in-memory functions and `*Shared` async variants.
  Auth routes use the shared variants, which fall back to memory when Upstash is not configured.
- `Popover` keeps its panel open when the scroll originates inside the panel (menu lists, date picker),
  and closes on outside scroll. Do not reintroduce a global scroll-close without this check.
- `frontend/.oxlintrc.json` disables `react/set-state-in-effect`: route pages intentionally set loading
  state while fetching in effects. Keep the remaining React compiler rules enabled.
- Audit-log reads use `limit`/`offset` and return `total`/`hasMore`; keep the Load older control working.
- Run `supabase/performance_indexes.sql` on existing databases for invoice date/status/audit indexes.
- Imported files are validated by `backend/src/services/importValidation.ts` before any Storage or DB write, then stored in the private `import-files` bucket through `importLibrary.ts`.
- Data Import always reaches the Detect step. At Detect the user chooses **Import data** (worksheet -> map -> review) or **Save file as-is**. Save-as-is offers **This device** (browser download with the generated name) or **Server archive** (original bytes into the configured root, no rows imported). Keep the archive choice there, not on Upload.
- Data Import is dynamic: `frontend/src/lib/importDetect.ts` scores every worksheet against every target
  schema, picks the target/header row/columns, and the mapping page lets the user override target, sheet,
  header row and field mapping. Layout templates persist per `type + header signature` in localStorage.
- Demo mode (`frontend/src/lib/mockApi.ts`) persists `app_settings` in localStorage under
  `prl-eoms-mock-settings`; keep it free of secrets and bump/clear the key if the seed shape changes.
- Email templates: built-ins live in `frontend/src/lib/emailTemplates.ts`; custom templates persist in
  `app_settings.email_templates` via `/api/email-templates`. The shared manager is
  `frontend/src/components/mail/EmailTemplateManager.tsx`. Do not hard-code template lists in pages.
- Payment-order templates: `frontend/src/lib/poTemplates.ts` parses/serializes the `po_templates` library and
  `po_template_default`/`po_template` fallbacks. The editor is `frontend/src/components/admin/PoTemplatePanel.tsx`;
  Payment Orders selects a config per print. PO serials come from `backend/src/services/poSerial.ts` using
  `po_serial_prefix`/`po_serial_pattern`.
- Invoice auto-fill is local-only by default: `frontend/src/lib/invoiceText.ts` parses amounts/dates/labels,
  `frontend/src/lib/invoiceExtraction.ts` scores fields, matches contracts/services and reports anomalies,
  and `frontend/src/components/invoice/InvoiceDocumentScanner.tsx` owns upload/review. Keep service-table
  line amounts out of the invoice-total candidates; derive the total from the service lines when no total
  label exists. Scanned files are only sent to the record-keeping archive when the user explicitly clicks
  **Save source documents**.
- Record-keeping archive: `backend/src/services/archiveStore.ts` writes source documents into the root
  from `archive_settings` (default `ARCHIVE_ROOT`/`ARCHIVE_LABEL`, or a mounted network share) with paths
  confined to that root. `backend/src/routes/archive.ts` exposes config/browse/create/upload/preview plus
  admin-only `/admin/settings`; `frontend/src/components/archive/ArchiveDestinationPanel.tsx` is shared by
  Data Import and the invoice scanner. File names are built by `archiveNaming.ts` on both sides as
  `serial-invoice-report.ext` (entry date is the fallback when all three are blank); never accept a
  client-supplied path or file name.
- Archive access is admin-managed in `archive_settings` (`backend/src/services/archiveSettings.ts`):
  root path/label, default role access, per-role access and per-user overrides (`none`/`view`/`save`), and
  whether local downloads are allowed. Admins always have save access. The UI is the **Archive & access**
  tab in Administration. Enforce access in the archive routes, not only in the UI.
- Vendor invoice variants live in `app_settings` under `invoice_extraction_templates`. The admin editor is
  `frontend/src/components/admin/InvoiceTemplatePanel.tsx`; it maps custom field labels, table columns,
  service defaults and service wording rules per vendor. A vendor may have many variants. The scanner
  selects a variant by vendor, match phrases and file-name patterns, then uses its aliases before the
  built-in defaults. Keep the variant schema normalised in `frontend/src/lib/invoiceTemplates.ts`.
- Data Studio (`frontend/src/pages/DataStudioPage.tsx`) is the single local-analysis module. It extracts CSV/TSV/XLSX/JSON/TXT/MD/HTML/DOCX/PDF/images, reshapes imported tables (header row, data start, first column, transpose), profiles columns, joins/compares tables with mapped columns, pivots, charts and runs Excel-style formula columns. Session state persists in `sessionStorage` (`prl-eoms-power-graph`); do not upload user files or add server persistence for them.

## Security baseline

- `npm audit --omit=dev` reports six moderate `glob@7` advisories pulled transitively by
  ExcelJS/archiver in both packages. The non-breaking fix is unavailable and the vulnerable path is not
  reachable from imported workbook data. Recheck when ExcelJS updates its archiver dependency.
- Security headers are set in `backend/src/app.ts`, `frontend/public/_headers`, and `netlify.toml`.
  The production CSP uses `script-src 'self'`; never add inline `<script>` to generated print HTML.
  `printWhenReady()` in `frontend/src/lib/printWindow.ts` prints from the opener window instead.
- DB errors returned to clients go through `publicDbError()` in `backend/src/services/dbErrors.ts`.
  Do not return raw PostgREST `error.message` in a 4xx response.
- Non-fatal DB failures use `logDbError(context, error)`; it logs the Postgres code, not row values.
- Never log or commit `.env` values or Supabase service-role keys.
