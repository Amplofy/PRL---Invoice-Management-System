import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Copy, FlaskConical, Layers, Plus, Save, ScanLine, Trash2 } from 'lucide-react'
import { apiPut } from '../../lib/api'
import GlassCard from '../ui/GlassCard'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import Toggle from '../ui/Toggle'
import { useToast } from '../ui/Toast'
import { emitCrossModule } from '../../lib/store'
import type { Product, ServiceMatrixRow } from '../../lib/invoice'
import { INVOICE_FIELD_LABELS, extractInvoiceFromText, type InvoiceFieldKey } from '../../lib/invoiceExtraction'
import type { InvoiceLabelField } from '../../lib/invoiceText'
import {
  INVOICE_TEMPLATE_SETTING_KEY,
  emptyInvoiceTemplate,
  emptyServiceRule,
  invoiceTemplateSettings,
  parseInvoiceTemplateLibrary,
  templateDefaultsFromMatrix,
  type InvoiceServiceColumnKey,
  type InvoiceTemplate,
  type InvoiceTemplateDefaults,
  type InvoiceTemplateLibrary,
} from '../../lib/invoiceTemplates'

interface Setting {
  key: string
  value: string
}

interface VendorLite {
  id: string
  name: string
}

const FIELD_ALIAS_DEFS: Array<{ key: InvoiceLabelField; label: string; placeholder: string }> = [
  { key: 'invoice_no', label: 'Invoice number', placeholder: 'Invoice No, Bill Ref, Inv #' },
  { key: 'invoice_date', label: 'Invoice date', placeholder: 'Invoice Date, Bill Date, Dated' },
  { key: 'contract_no', label: 'Contract / PO', placeholder: 'Contract No, PO No, Work Order' },
  { key: 'vendor_name', label: 'Vendor / surveyor', placeholder: 'Vendor, Surveyor, Billed By' },
  { key: 'amount', label: 'Invoice amount', placeholder: 'Grand Total, Net Payable, Amount' },
  { key: 'subtotal', label: 'Subtotal', placeholder: 'Sub Total, Taxable Amount' },
  { key: 'tax', label: 'Tax', placeholder: 'Sales Tax, GST, VAT' },
  { key: 'service_from', label: 'Service from', placeholder: 'Service From, Period Start' },
  { key: 'service_to', label: 'Service to', placeholder: 'Service To, Period End' },
  { key: 'service_period', label: 'Service period', placeholder: 'Service Period, Billing Month' },
  { key: 'tanker_name', label: 'Tanker', placeholder: 'Tanker, Vessel, Ship' },
  { key: 'trips', label: 'Trips', placeholder: 'No. of Trips, Voyages' },
  { key: 'item_no', label: 'Item number', placeholder: 'Item No, Item Code' },
  { key: 'location', label: 'Location', placeholder: 'Location, Port, Berth' },
  { key: 'description', label: 'Description', placeholder: 'Description, Particulars, Nature of Service' },
  { key: 'remarks', label: 'Remarks', placeholder: 'Remarks, Notes, Comments' },
]

const COLUMN_ALIAS_DEFS: Array<{ key: InvoiceServiceColumnKey; label: string; placeholder: string }> = [
  { key: 'description', label: 'Service description', placeholder: 'Particulars, Nature of Service' },
  { key: 'item_no', label: 'Item number', placeholder: 'Item, Item Code' },
  { key: 'amount', label: 'Line amount', placeholder: 'Gross, Value, Amount' },
  { key: 'service_from', label: 'Service from', placeholder: 'From, Start' },
  { key: 'service_to', label: 'Service to', placeholder: 'To, End' },
  { key: 'service_period', label: 'Service period', placeholder: 'Period, Billing Month' },
  { key: 'tanker_name', label: 'Tanker', placeholder: 'Vessel, Ship' },
  { key: 'trips', label: 'Trips', placeholder: 'Trips, Voyages' },
  { key: 'location', label: 'Location', placeholder: 'Port, Berth, Site' },
  { key: 'product', label: 'Product', placeholder: 'Product, Commodity' },
  { key: 't1', label: 'Type 1', placeholder: 'Type, Main service' },
  { key: 't2', label: 'Type 2', placeholder: 'Service group' },
  { key: 't3', label: 'Type 3', placeholder: 'Detail' },
  { key: 'cost_element', label: 'Cost element', placeholder: 'Cost Element, GL Code' },
]

function listValue(value: string[] | undefined): string {
  return (value ?? []).join(', ')
}

function splitList(value: string): string[] {
  return [...new Set(value.split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean))]
}

function valueLabel(field: InvoiceFieldKey, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'amount' || field === 'subtotal' || field === 'tax') return `Rs ${Number(value).toLocaleString('en-PK')}`
  return String(value)
}

export default function InvoiceTemplatePanel({
  settings,
  setSettings,
  vendors,
  matrix,
  products,
}: {
  settings: Setting[]
  setSettings: Dispatch<SetStateAction<Setting[]>>
  vendors: VendorLite[]
  matrix: ServiceMatrixRow[]
  products: Product[]
}) {
  const toast = useToast()
  const stored = settings.find((setting) => setting.key === INVOICE_TEMPLATE_SETTING_KEY)?.value ?? ''
  const storedLibrary = useMemo(() => parseInvoiceTemplateLibrary(stored), [stored])
  const [library, setLibrary] = useState<InvoiceTemplateLibrary>(storedLibrary)
  const [activeId, setActiveId] = useState(storedLibrary.templates[0]?.id ?? '')
  const [saving, setSaving] = useState(false)
  const [testText, setTestText] = useState('')
  const [testResult, setTestResult] = useState<ReturnType<typeof extractInvoiceFromText> | null>(null)
  const [matrixPick, setMatrixPick] = useState('')

  useEffect(() => {
    setLibrary(storedLibrary)
    setActiveId((current) => (storedLibrary.templates.some((template) => template.id === current) ? current : storedLibrary.templates[0]?.id ?? ''))
  }, [storedLibrary])

  const active = library.templates.find((template) => template.id === activeId) ?? library.templates[0] ?? null
  const dirty = JSON.stringify(library) !== JSON.stringify(storedLibrary)

  const patchActive = (patch: Partial<InvoiceTemplate>) => {
    if (!active) return
    setLibrary((current) => ({
      ...current,
      templates: current.templates.map((template) => (template.id === active.id ? { ...template, ...patch } : template)),
    }))
  }

  const patchDefaults = (patch: Partial<InvoiceTemplateDefaults>) => {
    if (!active) return
    patchActive({ defaults: { ...active.defaults, ...patch } })
  }

  const patchFieldAlias = (field: InvoiceLabelField, value: string) => {
    if (!active) return
    patchActive({ fieldAliases: { ...active.fieldAliases, [field]: splitList(value) } })
  }

  const patchColumnAlias = (field: InvoiceServiceColumnKey, value: string) => {
    if (!active) return
    patchActive({ columnAliases: { ...active.columnAliases, [field]: splitList(value) } })
  }

  const patchRule = (id: string, patch: Partial<InvoiceTemplate['serviceRules'][number]>) => {
    if (!active) return
    patchActive({ serviceRules: active.serviceRules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)) })
  }

  const addTemplate = () => {
    const vendor = vendors[0]
    const template = emptyInvoiceTemplate(`Variant ${library.templates.length + 1}`, vendor?.id ?? '', vendor?.name ?? '')
    setLibrary((current) => ({ ...current, templates: [...current.templates, template] }))
    setActiveId(template.id)
    setTestResult(null)
  }

  const duplicateTemplate = () => {
    if (!active) return
    const copy: InvoiceTemplate = {
      ...active,
      id: emptyInvoiceTemplate().id,
      name: `${active.name} copy`,
      serviceRules: active.serviceRules.map((rule) => ({ ...rule, id: emptyServiceRule().id })),
    }
    setLibrary((current) => ({ ...current, templates: [...current.templates, copy] }))
    setActiveId(copy.id)
    setTestResult(null)
  }

  const deleteTemplate = () => {
    if (!active) return
    const remaining = library.templates.filter((template) => template.id !== active.id)
    setLibrary({ ...library, templates: remaining })
    setActiveId(remaining[0]?.id ?? '')
    setTestResult(null)
  }

  const applyMatrixDefaults = () => {
    const row = matrix.find((entry) => entry.id === matrixPick)
    if (!row) return
    patchDefaults(templateDefaultsFromMatrix(row))
  }

  const save = async () => {
    setSaving(true)
    try {
      const entries = invoiceTemplateSettings(library)
      await apiPut('/api/settings', { settings: entries })
      setSettings((previous) => {
        const next = [...previous]
        for (const entry of entries) {
          const index = next.findIndex((setting) => setting.key === entry.key)
          if (index >= 0) next[index] = { ...next[index], value: entry.value }
          else next.push(entry)
        }
        return next
      })
      toast.success('Invoice variants saved')
      emitCrossModule('setting', 'update')
    } catch (error) {
      toast.error('Save failed', (error as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const test = () => {
    if (!active || !testText.trim()) {
      toast.warning('Add sample text', 'Paste a sample invoice or OCR text first.')
      return
    }
    const result = extractInvoiceFromText(testText, {
      contracts: [],
      matrix,
      templates: [{ ...active, enabled: true }],
      vendorId: active.vendorId || null,
    })
    setTestResult(result)
  }

  if (!active) {
    return (
      <GlassCard className="p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--accent)]">
            <ScanLine size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">Invoice variants</div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Map each surveyor’s invoice layout once. One vendor can have several variants; the scanner picks the best match from the vendor, phrases and file name.
            </p>
            <Button className="mt-3" size="sm" onClick={addTemplate}><Plus size={14} /> Add first variant</Button>
          </div>
        </div>
      </GlassCard>
    )
  }

  return (
    <div className="space-y-5">
      <GlassCard className="p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold">
              <Layers size={16} className="text-[var(--accent)]" /> Vendor invoice variants
            </div>
            <p className="mt-1 max-w-3xl text-xs text-[var(--text-muted)]">
              Each variant maps a surveyor’s labels and table columns to the invoice fields. Keep several variants per vendor for different invoice formats, then let the scanner choose the best one.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {dirty && <span className="badge badge-warn">Unsaved changes</span>}
            <Button size="sm" variant="primary" onClick={save} disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save variants'}</Button>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="Variant">
            <Select className="input" value={active.id} onChange={(event) => { setActiveId(event.target.value); setTestResult(null) }}>
              {library.templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
            </Select>
          </Field>
          <Field label="Variant name">
            <input className="input" value={active.name} onChange={(event) => patchActive({ name: event.target.value })} />
          </Field>
          <Field label="Vendor / surveyor">
            <Select
              className="input"
              value={active.vendorId}
              onChange={(event) => {
                const vendor = vendors.find((entry) => entry.id === event.target.value)
                patchActive({ vendorId: event.target.value, vendorName: vendor?.name ?? '' })
              }}
            >
              <option value="">General — all vendors</option>
              {vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
            </Select>
          </Field>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <Field label="Description" hint="Shown in the scanner when this variant matches.">
            <input className="input" value={active.description} onChange={(event) => patchActive({ description: event.target.value })} placeholder="e.g. Karachi Surveyors tanker loading invoice" />
          </Field>
          <Field label="Priority" hint="Higher wins when two variants match equally.">
            <input className="input" type="number" value={active.priority} onChange={(event) => patchActive({ priority: Number(event.target.value) || 0 })} />
          </Field>
          <div className="flex items-end gap-2 pb-1">
            <Toggle checked={active.enabled} onChange={(enabled) => patchActive({ enabled })} label="Enabled" />
            <Button variant="ghost" size="sm" onClick={addTemplate}><Plus size={14} /> New</Button>
            <Button variant="ghost" size="sm" onClick={duplicateTemplate}><Copy size={14} /> Duplicate</Button>
            <Button variant="ghost" size="sm" onClick={deleteTemplate}><Trash2 size={14} className="text-[var(--danger)]" /> Delete</Button>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <Field label="Match phrases" hint="One per line or comma-separated. Any phrase in the document text scores this variant.">
            <textarea className="input" rows={2} value={active.matchPhrases.join(', ')} onChange={(event) => patchActive({ matchPhrases: splitList(event.target.value) })} placeholder="Draft Survey, Tanker Loading, Karachi Surveyors" />
          </Field>
          <Field label="File-name patterns" hint="Wildcards allowed, e.g. *karachi*.pdf or *survey*.">
            <textarea className="input" rows={2} value={active.fileNamePatterns.join(', ')} onChange={(event) => patchActive({ fileNamePatterns: splitList(event.target.value) })} placeholder="*karachi*.pdf, *survey*" />
          </Field>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <details open>
          <summary className="cursor-pointer text-sm font-bold">Field labels</summary>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Add every wording this surveyor uses for each field. Default wording still works; these are extra aliases.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {FIELD_ALIAS_DEFS.map((field) => (
              <Field key={field.key} label={field.label}>
                <textarea className="input" rows={2} value={listValue(active.fieldAliases[field.key])} onChange={(event) => patchFieldAlias(field.key, event.target.value)} placeholder={field.placeholder} />
              </Field>
            ))}
          </div>
        </details>
      </GlassCard>

      <GlassCard className="p-6">
        <details>
          <summary className="cursor-pointer text-sm font-bold">Table columns</summary>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Map the spreadsheet or OCR table headings this surveyor uses. Column aliases are used for service lines.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {COLUMN_ALIAS_DEFS.map((field) => (
              <Field key={field.key} label={field.label}>
                <textarea className="input" rows={2} value={listValue(active.columnAliases[field.key])} onChange={(event) => patchColumnAlias(field.key, event.target.value)} placeholder={field.placeholder} />
              </Field>
            ))}
          </div>
        </details>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold">Variant defaults</div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">Used when the document does not name the service. They never override a service matched from the catalog.</p>
          </div>
          <div className="flex items-end gap-2">
            <Select className="input min-w-[14rem]" value={matrixPick} onChange={(event) => setMatrixPick(event.target.value)}>
              <option value="">Pick a service matrix row…</option>
              {matrix.map((row) => (
                <option key={row.id} value={row.id}>{`${row.t1} / ${row.t2 ?? ''} / ${row.t3 ?? ''}${row.product_name ? ` — ${row.product_name}` : ''}`}</option>
              ))}
            </Select>
            <Button size="sm" variant="ghost" onClick={applyMatrixDefaults} disabled={!matrixPick}>Use row</Button>
          </div>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Type 1"><input className="input" value={active.defaults.t1} onChange={(event) => patchDefaults({ t1: event.target.value })} /></Field>
          <Field label="Type 2"><input className="input" value={active.defaults.t2} onChange={(event) => patchDefaults({ t2: event.target.value })} /></Field>
          <Field label="Type 3"><input className="input" value={active.defaults.t3} onChange={(event) => patchDefaults({ t3: event.target.value })} /></Field>
          <Field label="Product">
            <Select
              className="input"
              value={active.defaults.product_id}
              onChange={(event) => {
                const product = products.find((entry) => entry.id === event.target.value)
                patchDefaults({ product_id: event.target.value, product: product?.name ?? '' })
              }}
            >
              <option value="">— none —</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
            </Select>
          </Field>
          <Field label="Location"><input className="input" value={active.defaults.location} onChange={(event) => patchDefaults({ location: event.target.value })} /></Field>
          <Field label="Cost element"><input className="input" value={active.defaults.cost_element} onChange={(event) => patchDefaults({ cost_element: event.target.value })} /></Field>
          <Field label="Default tanker"><input className="input" value={active.defaults.tanker_name} onChange={(event) => patchDefaults({ tanker_name: event.target.value })} /></Field>
          <Field label="Default trips"><input className="input" value={active.defaults.trips} onChange={(event) => patchDefaults({ trips: event.target.value })} /></Field>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold">Service wording rules</div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">Optional. Match a phrase from the line item and send it to a specific service, even when the vendor uses its own wording.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => patchActive({ serviceRules: [...active.serviceRules, emptyServiceRule()] })}><Plus size={14} /> Add rule</Button>
        </div>
        <div className="mt-3 space-y-3">
          {active.serviceRules.length === 0 && <p className="text-xs text-[var(--text-muted)]">No wording rules. The service catalog and variant defaults are used.</p>}
          {active.serviceRules.map((rule) => (
            <div key={rule.id} className="rounded-xl border border-[var(--border)] p-3">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))_auto]">
                <input className="input" value={rule.match} onChange={(event) => patchRule(rule.id, { match: event.target.value })} placeholder="Vendor wording, e.g. Tanker Lighterage" />
                <input className="input" value={rule.t1} onChange={(event) => patchRule(rule.id, { t1: event.target.value })} placeholder="Type 1" />
                <input className="input" value={rule.t2} onChange={(event) => patchRule(rule.id, { t2: event.target.value })} placeholder="Type 2" />
                <input className="input" value={rule.t3} onChange={(event) => patchRule(rule.id, { t3: event.target.value })} placeholder="Type 3" />
                <button type="button" className="btn btn-ghost" aria-label="Remove rule" onClick={() => patchActive({ serviceRules: active.serviceRules.filter((entry) => entry.id !== rule.id) })}><Trash2 size={14} className="text-[var(--danger)]" /></button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-4">
                <input className="input" value={rule.product_id} onChange={(event) => patchRule(rule.id, { product_id: event.target.value })} placeholder="Product ID" />
                <input className="input" value={rule.location} onChange={(event) => patchRule(rule.id, { location: event.target.value })} placeholder="Location" />
                <input className="input" value={rule.cost_element} onChange={(event) => patchRule(rule.id, { cost_element: event.target.value })} placeholder="Cost element" />
                <input className="input" value={rule.trips} onChange={(event) => patchRule(rule.id, { trips: event.target.value })} placeholder="Trips" />
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold"><FlaskConical size={15} className="text-[var(--accent)]" /> Test this variant</div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">Paste sample invoice or OCR text. The test uses only this variant and the current service catalog.</p>
          </div>
          <Button size="sm" onClick={test} disabled={!testText.trim()}>Test variant</Button>
        </div>
        <textarea className="input mt-3" rows={5} value={testText} onChange={(event) => setTestText(event.target.value)} placeholder="Invoice No: INV-2026-1001&#10;Surveyor: M/s Karachi Surveyors&#10;Txn Amount: 125,000&#10;..." />
        {testResult && (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
              Variant: <b>{testResult.template?.name ?? 'not matched'}</b>
              {testResult.template?.vendorName ? ` · ${testResult.template.vendorName}` : ''}
              {' · '}confidence {Math.round(testResult.confidence * 100)}%
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {(Object.keys(INVOICE_FIELD_LABELS) as InvoiceFieldKey[]).map((field) => (
                <div key={field} className="rounded-lg border border-[var(--border)] px-3 py-2">
                  <div className="text-[0.62rem] font-bold uppercase tracking-wider text-[var(--text-muted)]">{INVOICE_FIELD_LABELS[field]}</div>
                  <div className="truncate text-xs font-semibold">{valueLabel(field, testResult.fields[field])}</div>
                </div>
              ))}
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              {testResult.services.length} service line{testResult.services.length === 1 ? '' : 's'} detected
              {testResult.services[0] ? ` · first: ${testResult.services[0].t1 || '—'} / ${testResult.services[0].t2 || '—'} / ${testResult.services[0].t3 || '—'} · Rs ${testResult.services[0].amount || '0'}` : ''}
            </div>
          </div>
        )}
      </GlassCard>
    </div>
  )
}
