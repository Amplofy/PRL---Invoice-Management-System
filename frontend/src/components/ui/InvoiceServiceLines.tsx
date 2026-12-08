import { Layers, Plus, Trash2 } from 'lucide-react'
import {
  catalogLocations,
  emptyInvoiceServiceDraft,
  matrixRowFor,
  productOptions,
  serviceDraftTotal,
  type InvoiceServiceDraft,
  type ServiceMatrixRow,
} from '../../lib/invoice'
import { formatMoney } from '../../lib/format'
import Button from './Button'
import ServiceSelects from './ServiceSelects'

interface InvoiceServiceLinesProps {
  services: InvoiceServiceDraft[]
  matrix: ServiceMatrixRow[]
  contractId: string
  onChange: (services: InvoiceServiceDraft[]) => void
  issues?: Record<string, string>
  disabled?: boolean
}

function issueSlice(issues: Record<string, string>, index: number): Record<string, string> {
  const prefix = `services.${index}.`
  const out: Record<string, string> = {}
  for (const [field, message] of Object.entries(issues)) {
    if (field.startsWith(prefix)) out[field.slice(prefix.length)] = message
  }
  return out
}

export default function InvoiceServiceLines({
  services,
  matrix,
  contractId,
  onChange,
  issues = {},
  disabled = false,
}: InvoiceServiceLinesProps) {
  const update = (index: number, patch: Partial<InvoiceServiceDraft>) => {
    onChange(
      services.map((service, i) => {
        if (i !== index) return service
        const next = { ...service, ...patch }
        const choices = productOptions(matrix, next.t1, next.t2, next.t3)
        if (choices.length === 1) {
          next.product_id = choices[0]!.value
          next.product = choices[0]!.label
        } else if (!choices.some((choice) => choice.value === next.product_id)) {
          next.product_id = ''
          next.product = ''
        }
        const row = matrixRowFor(matrix, next.t1, next.t2, next.t3, next.product_id)
        if (row) {
          next.cost_element = row.cost_element ?? ''
          if (!row.tanker_required) next.tanker_name = ''
          if (!row.trips) next.trips = ''
        }
        const locations = catalogLocations(row)
        if (!locations.some((value) => value.toLowerCase() === (next.location ?? '').trim().toLowerCase())) {
          next.location = locations.length === 1 ? locations[0]! : ''
        }
        return next
      }),
    )
  }
  const remove = (index: number) => {
    if (services.length === 1) return
    onChange(services.filter((_, i) => i !== index))
  }
  const total = serviceDraftTotal(services)

  return (
    <div className="space-y-3">
      {services.map((service, index) => (
        <div
          key={`service-${index}`}
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <Layers size={13} />
              Service {index + 1}
            </div>
            {services.length > 1 && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '0.35rem 0.55rem' }}
                aria-label={`Remove service ${index + 1}`}
                onClick={() => remove(index)}
                disabled={disabled}
              >
                <Trash2 size={13} className="text-[var(--danger)]" />
              </button>
            )}
          </div>
          <ServiceSelects
            matrix={matrix}
            contractId={contractId}
            value={service}
            onChange={(patch) => update(index, patch)}
            issues={issueSlice(issues, index)}
            disabled={disabled}
          />
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onChange([...services, emptyInvoiceServiceDraft()])}
          disabled={disabled}
        >
          <Plus size={14} /> Add service
        </Button>
        <span className="text-xs text-[var(--text-muted)]">
          Invoice total: <b className="text-[var(--text-dim)]">Rs {formatMoney(total)}</b>
        </span>
      </div>
    </div>
  )
}
