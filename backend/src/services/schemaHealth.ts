import { getSupabase } from '../config/supabase.js'

type Requirement = {
  object: string
  migration: string
  table: string
  column: string
}

const REQUIREMENTS: Requirement[] = [
  { object: 'po_versions table', migration: 'supabase/finance_po.sql', table: 'po_versions', column: 'id' },
  { object: 'po_history table', migration: 'supabase/finance_po.sql', table: 'po_history', column: 'id' },
  { object: 'vendor_emails table', migration: 'supabase/contract_services.sql', table: 'vendor_emails', column: 'id' },
  { object: 'contract_services table', migration: 'supabase/contract_services.sql', table: 'contract_services', column: 'id' },
  { object: 'po_versions.released_via', migration: 'supabase/sundry_accruals.sql', table: 'po_versions', column: 'released_via' },
  { object: 'po_versions.release_reference', migration: 'supabase/sundry_accruals.sql', table: 'po_versions', column: 'release_reference' },
  { object: 'service_matrix.locations', migration: 'supabase/service_locations.sql', table: 'service_matrix', column: 'locations' },
  { object: 'invoices.location', migration: 'supabase/service_locations.sql', table: 'invoices', column: 'location' },
  { object: 'products table', migration: 'supabase/products.sql', table: 'products', column: 'id' },
  { object: 'invoices.product_id', migration: 'supabase/products.sql', table: 'invoices', column: 'product_id' },
  { object: 'service_matrix.product_id', migration: 'supabase/products.sql', table: 'service_matrix', column: 'product_id' },
  { object: 'contract_services.product_id', migration: 'supabase/products.sql', table: 'contract_services', column: 'product_id' },
  { object: 'invoice_services table', migration: 'supabase/invoice_services.sql', table: 'invoice_services', column: 'id' },
  { object: 'import_batches table', migration: 'supabase/import_batches.sql', table: 'import_batches', column: 'id' },
  { object: 'import_folders table', migration: 'supabase/import_library.sql', table: 'import_folders', column: 'id' },
  { object: 'import_files table', migration: 'supabase/import_library.sql', table: 'import_files', column: 'id' },
  { object: 'invoices.first_approved_by', migration: 'supabase/security_hardening.sql', table: 'invoices', column: 'first_approved_by' },
  { object: 'invoices.second_approved_by', migration: 'supabase/security_hardening.sql', table: 'invoices', column: 'second_approved_by' },
  { object: 'users.failed_login_count', migration: 'supabase/user-modernization.sql', table: 'users', column: 'failed_login_count' },
  { object: 'users.locked_until', migration: 'supabase/user-modernization.sql', table: 'users', column: 'locked_until' },
]

type DbErrorLike = { code?: string | null; message?: string | null }

export type SchemaGap = { object: string; migration: string }
export type SchemaHealth = {
  ok: boolean
  missing: SchemaGap[]
  unknown: Array<SchemaGap & { code: string; message: string }>
}

function isMissingObject(error: DbErrorLike): boolean {
  if (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) return true
  return /does not exist|could not find the table|could not find the '.*' column/i.test(error.message ?? '')
}

export async function checkSchema(): Promise<SchemaHealth> {
  const supabase = getSupabase()
  const missing: SchemaGap[] = []
  const unknown: SchemaHealth['unknown'] = []

  await Promise.all(
    REQUIREMENTS.map(async (requirement) => {
      const { error } = await supabase
        .from(requirement.table)
        .select(requirement.column)
        .limit(1)
      if (!error) return
      const gap = { object: requirement.object, migration: requirement.migration }
      if (isMissingObject(error)) {
        missing.push(gap)
        return
      }
      unknown.push({ ...gap, code: error.code ?? 'unknown', message: error.message })
    }),
  )

  missing.sort((a, b) => a.migration.localeCompare(b.migration) || a.object.localeCompare(b.object))
  return { ok: missing.length === 0, missing, unknown }
}
