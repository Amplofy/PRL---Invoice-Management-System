import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ArrowDown, ArrowUp, Eye, FileText, Layers, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { apiPut } from '../../lib/api'
import GlassCard from '../ui/GlassCard'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { useToast } from '../ui/Toast'
import { emitCrossModule } from '../../lib/store'
import {
  DEFAULT_PO_CONFIG,
  PO_PLACEHOLDERS,
  openPaymentOrderPrint,
  samplePoPrint,
  type PoTemplateConfig,
} from '../../lib/poBlueprint'
import {
  newPoTemplateId,
  parsePoTemplateLibrary,
  poTemplateById,
  poTemplateSettings,
  type PoTemplateLibrary,
} from '../../lib/poTemplates'

interface Setting {
  key: string
  value: string
}

function PoTextInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <Field label={label}>
      <input className="input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  )
}

function PoSlot({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <Select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— none —</option>
        {PO_PLACEHOLDERS.map((token) => (
          <option key={token.token} value={token.token}>{`${token.description} — {{${token.token}}}`}</option>
        ))}
      </Select>
    </Field>
  )
}

export default function PoTemplatePanel({
  settings,
  setSettings,
}: {
  settings: Setting[]
  setSettings: Dispatch<SetStateAction<Setting[]>>
}) {
  const toast = useToast()
  const stored = settings.find((setting) => setting.key === 'po_template')?.value
  const storedLibrary = settings.find((setting) => setting.key === 'po_templates')?.value
  const storedDefault = settings.find((setting) => setting.key === 'po_template_default')?.value
  const storedState = useMemo(
    () => parsePoTemplateLibrary(storedLibrary, stored),
    [storedLibrary, stored],
  )
  const [library, setLibrary] = useState<PoTemplateLibrary>(() => storedState)
  const [activeId, setActiveId] = useState(() => storedState.defaultId)
  const [config, setConfig] = useState<PoTemplateConfig>(() => poTemplateById(storedState, storedState.defaultId).config)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const parsed = parsePoTemplateLibrary(storedLibrary, stored)
    const next = storedDefault && parsed.templates.some((template) => template.id === storedDefault)
      ? { ...parsed, defaultId: storedDefault }
      : parsed
    setLibrary(next)
    setActiveId(next.defaultId)
    setConfig(poTemplateById(next, next.defaultId).config)
  }, [storedLibrary, stored, storedDefault])

  const active = poTemplateById(library, activeId)
  const withConfig = (nextConfig: PoTemplateConfig = config): PoTemplateLibrary => ({
    ...library,
    templates: library.templates.map((template) =>
      template.id === activeId ? { ...template, config: nextConfig } : template,
    ),
  })
  const patch = (p: Partial<PoTemplateConfig>) => setConfig((current) => ({ ...current, ...p }))
  const patchColumns = (p: Partial<PoTemplateConfig['columns']>) =>
    setConfig((current) => ({ ...current, columns: { ...current.columns, ...p } }))
  const setRow = (index: number, p: Partial<PoTemplateConfig['rows'][number]>) =>
    setConfig((current) => ({ ...current, rows: current.rows.map((row, i) => (i === index ? { ...row, ...p } : row)) }))
  const addRow = () => setConfig((current) => ({ ...current, rows: [...current.rows, { caption: 'New line', placeholder: 'invoiceLine', enabled: true }] }))
  const removeRow = (index: number) => setConfig((current) => ({ ...current, rows: current.rows.filter((_, i) => i !== index) }))
  const moveRow = (index: number, direction: -1 | 1) =>
    setConfig((current) => {
      const target = index + direction
      if (target < 0 || target >= current.rows.length) return current
      const rows = [...current.rows]
      ;[rows[index], rows[target]] = [rows[target], rows[index]]
      return { ...current, rows }
    })
  const setSignatory = (index: number, value: string) =>
    setConfig((current) => {
      const signatories = [...current.signatories]
      while (signatories.length < 4) signatories.push('')
      signatories[index] = value
      return { ...current, signatories }
    })

  const selectTemplate = (id: string) => {
    const committed = withConfig()
    setLibrary(committed)
    setActiveId(id)
    setConfig(poTemplateById(committed, id).config)
  }

  const renameActive = (name: string) => {
    const committed = withConfig()
    setLibrary({
      ...committed,
      templates: committed.templates.map((template) =>
        template.id === activeId ? { ...template, name } : template,
      ),
    })
  }

  const addTemplate = () => {
    const committed = withConfig()
    const profile = {
      id: newPoTemplateId(),
      name: `Payment order ${committed.templates.length + 1}`,
      description: '',
      config: DEFAULT_PO_CONFIG,
    }
    setLibrary({ ...committed, templates: [...committed.templates, profile] })
    setActiveId(profile.id)
    setConfig(profile.config)
  }

  const duplicateTemplate = () => {
    const committed = withConfig()
    const profile = {
      id: newPoTemplateId(),
      name: `${active.name} copy`,
      description: active.description,
      config,
    }
    setLibrary({ ...committed, templates: [...committed.templates, profile] })
    setActiveId(profile.id)
    setConfig(profile.config)
  }

  const deleteTemplate = () => {
    if (library.templates.length <= 1) {
      toast.warning('Keep one template', 'At least one payment-order template is required.')
      return
    }
    const committed = withConfig()
    const remaining = committed.templates.filter((template) => template.id !== activeId)
    const nextDefault = committed.defaultId === activeId ? remaining[0]!.id : committed.defaultId
    const next = { templates: remaining, defaultId: nextDefault }
    setLibrary(next)
    setActiveId(nextDefault)
    setConfig(poTemplateById(next, nextDefault).config)
  }

  const makeDefault = () => setLibrary({ ...withConfig(), defaultId: activeId })

  const save = async () => {
    setSaving(true)
    const committed = withConfig()
    try {
      await apiPut('/api/settings', { settings: poTemplateSettings(committed) })
      setSettings((previous) => {
        const next = [...previous]
        for (const entry of poTemplateSettings(committed)) {
          const index = next.findIndex((setting) => setting.key === entry.key)
          if (index >= 0) next[index] = { ...next[index], value: entry.value }
          else next.push(entry)
        }
        return next
      })
      setLibrary(committed)
      toast.success('Payment-order templates saved')
      emitCrossModule('setting', 'update')
    } catch (e) {
      toast.error('Save failed', (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const preview = () => {
    const { order, extras } = samplePoPrint()
    openPaymentOrderPrint(order, extras, JSON.stringify(config))
  }

  const dirty = JSON.stringify(withConfig()) !== JSON.stringify(storedState)

  return (
    <div className="space-y-5">
      <GlassCard className="p-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold">
              <FileText size={16} className="text-[var(--accent)]" /> Payment-order template library
            </div>
            <p className="mt-1 max-w-2xl text-xs text-[var(--text-muted)]">
              Keep separate forms for different payment types, choose the default, and switch the print form per payment order.
            </p>
          </div>
          {dirty && <span className="badge badge-warn">Unsaved changes</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Field label="Template">
            <Select className="input" value={activeId} onChange={(e) => selectTemplate(e.target.value)}>
              {library.templates.map((template) => (
                <option key={template.id} value={template.id}>{template.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Name">
            <input className="input" value={active.name} onChange={(e) => renameActive(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={addTemplate}><Plus size={14} /> New</Button>
            <Button variant="ghost" size="sm" onClick={duplicateTemplate}><Layers size={14} /> Duplicate</Button>
            <Button variant="ghost" size="sm" onClick={deleteTemplate}><Trash2 size={14} className="text-[var(--danger)]" /> Delete</Button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
          <span>Default for new prints: <b className="text-[var(--text)]">{poTemplateById(library, library.defaultId).name}</b></span>
          <Button variant="ghost" size="sm" disabled={library.defaultId === activeId} onClick={makeDefault}>
            Make active template default
          </Button>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <FileText size={16} className="text-[var(--accent)]" /> {active.name}
          </div>
          {dirty && <span className="badge badge-warn">Unsaved changes</span>}
        </div>
        <p className="mb-5 text-xs text-[var(--text-muted)]">
          Choose which value prints in each slot, adjust labels, rows, signatories and page density — no code required.
        </p>

        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-dim)]">Header</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <PoTextInput label="Title" value={config.title} onChange={(value) => patch({ title: value })} />
          <PoTextInput label="Company name" value={config.company} onChange={(value) => patch({ company: value })} />
          <PoTextInput label="Doc. label" value={config.docLabel} onChange={(value) => patch({ docLabel: value })} />
          <PoSlot label="Doc. value" value={config.docPlaceholder} onChange={(value) => patch({ docPlaceholder: value })} />
          <PoTextInput label="PO label" value={config.poLabel} onChange={(value) => patch({ poLabel: value })} />
          <PoSlot label="PO value" value={config.poPlaceholder} onChange={(value) => patch({ poPlaceholder: value })} />
        </div>

        <div className="mt-6 mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-dim)]">Payment &amp; party</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <PoTextInput label="Pay label" value={config.payLabel} onChange={(value) => patch({ payLabel: value })} />
          <PoTextInput label="Cash label" value={config.cashLabel} onChange={(value) => patch({ cashLabel: value })} />
          <PoTextInput label="Cheque label" value={config.chequeLabel} onChange={(value) => patch({ chequeLabel: value })} />
          <PoSlot label="Payment note" value={config.notePlaceholder} onChange={(value) => patch({ notePlaceholder: value })} />
          <PoTextInput label="To label" value={config.toLabel} onChange={(value) => patch({ toLabel: value })} />
          <PoSlot label="Payee" value={config.vendorPlaceholder} onChange={(value) => patch({ vendorPlaceholder: value })} />
          <PoTextInput label="Date label" value={config.dateLabel} onChange={(value) => patch({ dateLabel: value })} />
          <PoSlot label="Date value" value={config.datePlaceholder} onChange={(value) => patch({ datePlaceholder: value })} />
          <PoTextInput label="Sum label" value={config.sumLabel} onChange={(value) => patch({ sumLabel: value })} />
          <PoSlot label="Sum value" value={config.sumPlaceholder} onChange={(value) => patch({ sumPlaceholder: value })} />
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-dim)]">Description lines</div>
        <p className="mb-3 text-xs text-[var(--text-muted)]">Each line prints a caption plus the chosen value, in order. Reorder with the arrows.</p>
        <div className="space-y-2">
          {config.rows.map((row, index) => (
            <div key={index} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[auto_1fr_1fr_auto]">
              <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  className="cursor-pointer accent-[var(--accent)]"
                  checked={row.enabled !== false}
                  onChange={(e) => setRow(index, { enabled: e.target.checked })}
                />
                Show
              </label>
              <input className="input" value={row.caption} placeholder="Caption" onChange={(e) => setRow(index, { caption: e.target.value })} />
              <Select className="input" value={row.placeholder} onChange={(e) => setRow(index, { placeholder: e.target.value })}>
                {PO_PLACEHOLDERS.map((token) => (
                  <option key={token.token} value={token.token}>{token.description}</option>
                ))}
              </Select>
              <div className="flex justify-end gap-1">
                <button type="button" className="btn btn-ghost btn-sm" disabled={index === 0} onClick={() => moveRow(index, -1)} aria-label="Move up">
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={index === config.rows.length - 1} onClick={() => moveRow(index, 1)} aria-label="Move down">
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeRow(index)} aria-label="Remove line">
                  <Trash2 size={14} className="text-[var(--danger)]" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="mt-3" onClick={addRow}>
          <Plus size={14} /> Add line
        </Button>

        <div className="mt-6 mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-dim)]">Grid headings</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <PoTextInput label="Description heading" value={config.columns.lead} onChange={(value) => patchColumns({ lead: value })} />
          <PoTextInput label="Order Number heading" value={config.columns.orderNumber} onChange={(value) => patchColumns({ orderNumber: value })} />
          <PoTextInput label="Vendor No. heading" value={config.columns.vendorNo} onChange={(value) => patchColumns({ vendorNo: value })} />
          <PoTextInput label="Cost Center heading" value={config.columns.costCenter} onChange={(value) => patchColumns({ costCenter: value })} />
          <PoTextInput label="Cost Element heading" value={config.columns.costElement} onChange={(value) => patchColumns({ costElement: value })} />
          <PoTextInput label="Cheque No. heading" value={config.columns.chequeNo} onChange={(value) => patchColumns({ chequeNo: value })} />
          <PoTextInput label="Amount heading" value={config.columns.amount} onChange={(value) => patchColumns({ amount: value })} />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <PoSlot label="Order Number value" value={config.orderNumberField} onChange={(value) => patch({ orderNumberField: value })} />
          <PoSlot label="Cost Center value" value={config.costCenterField} onChange={(value) => patch({ costCenterField: value })} />
          <PoSlot label="Cost Element value" value={config.costElementField} onChange={(value) => patch({ costElementField: value })} />
          <PoSlot label="Amount value" value={config.amountField} onChange={(value) => patch({ amountField: value })} />
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-dim)]">Footer &amp; remarks</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <PoTextInput key={index} label={`Signatory ${index + 1}`} value={config.signatories[index] ?? ''} onChange={(value) => setSignatory(index, value)} />
          ))}
          <PoTextInput label="TOTAL label" value={config.totalLabel} onChange={(value) => patch({ totalLabel: value })} />
          <PoSlot label="TOTAL value" value={config.totalPlaceholder} onChange={(value) => patch({ totalPlaceholder: value })} />
          <PoTextInput label="Received text" value={config.receivedText} onChange={(value) => patch({ receivedText: value })} />
          <PoTextInput label="Payee label" value={config.payeeLabel} onChange={(value) => patch({ payeeLabel: value })} />
          <PoTextInput label="Remarks label" value={config.remarksLabel} onChange={(value) => patch({ remarksLabel: value })} />
          <PoTextInput label="Form code" value={config.fdLabel} onChange={(value) => patch({ fdLabel: value })} />
          <Field label="Row height (px, 0 = auto)">
            <input
              className="input"
              inputMode="numeric"
              value={config.rowHeight ? String(config.rowHeight) : ''}
              onChange={(e) => patch({ rowHeight: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
            />
          </Field>
          <Field label="Font size (px, 0 = default)">
            <input
              className="input"
              inputMode="numeric"
              value={config.fontSize ? String(config.fontSize) : ''}
              onChange={(e) => patch({ fontSize: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })}
            />
          </Field>
        </div>
        <div className="mt-4">
          <Field label="Remarks text">
            <textarea className="input min-h-16 text-xs" value={config.remarksText} onChange={(e) => patch({ remarksText: e.target.value })} />
          </Field>
        </div>
      </GlassCard>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setConfig(DEFAULT_PO_CONFIG)}>
          <RotateCcw size={15} /> Restore default
        </Button>
        <Button variant="ghost" onClick={preview}>
          <Eye size={15} /> Preview
        </Button>
        <Button variant="primary" onClick={save} disabled={saving}>
          <Save size={15} /> {saving ? 'Saving…' : 'Save templates'}
        </Button>
      </div>
    </div>
  )
}
