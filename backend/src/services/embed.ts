export function firstEmbed<T>(value: T | T[] | null | undefined): T | null {
  if (value == null) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

export function vendorsAsList(vendors: unknown): Array<Record<string, unknown>> {
  if (vendors == null) return []
  if (Array.isArray(vendors)) return vendors.filter(Boolean) as Array<Record<string, unknown>>
  if (typeof vendors === 'object') return [vendors as Record<string, unknown>]
  return []
}

export function normalizeContractEmbed(contracts: unknown): Record<string, unknown> | null {
  const c = firstEmbed(contracts as Record<string, unknown> | Record<string, unknown>[] | null)
  if (!c) return null
  return { ...c, vendors: vendorsAsList(c.vendors) }
}

export function normalizeInvoiceServices(invoice: Record<string, unknown>): Array<Record<string, unknown>> {
  const rows = Array.isArray(invoice.invoice_services)
    ? (invoice.invoice_services as Array<Record<string, unknown>>)
    : []
  if (rows.length) {
    return [...rows]
      .map((row) => ({ ...row, line_no: Number(row.line_no ?? 1), amount: Number(row.amount ?? 0) }))
      .sort((a, b) => Number(a.line_no) - Number(b.line_no))
  }
  if (!invoice.t1) return []
  return [
    {
      line_no: 1,
      t1: invoice.t1,
      t2: invoice.t2 ?? null,
      t3: invoice.t3 ?? null,
      product_id: invoice.product_id ?? null,
      product: invoice.product ?? null,
      location: invoice.location ?? null,
      tanker_name: invoice.tanker_name ?? null,
      trips: invoice.trips ?? null,
      cost_element: invoice.cost_element ?? null,
      service_from: invoice.service_from ?? null,
      service_to: invoice.service_to ?? null,
      amount: Number(invoice.amount ?? 0),
    },
  ]
}

export function normalizeInvoiceEmbed(invoices: unknown): Record<string, unknown> | null {
  const inv = firstEmbed(invoices as Record<string, unknown> | Record<string, unknown>[] | null)
  if (!inv) return null
  return {
    ...inv,
    contracts: normalizeContractEmbed(inv.contracts),
    services: normalizeInvoiceServices(inv),
  }
}

export function vendorNameOf(source: unknown, empty = 'Unknown'): string {
  const contract = normalizeContractEmbed(
    (source as { contracts?: unknown } | null)?.contracts ?? source,
  )
  const name = String(vendorsAsList(contract?.vendors)[0]?.name ?? '').trim()
  return name || empty
}
