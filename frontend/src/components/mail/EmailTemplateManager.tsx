import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, FilePlus2, Mail, Pencil, Search, Trash2 } from 'lucide-react'
import Modal from '../ui/Modal'
import Button from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { useToast } from '../ui/Toast'
import {
  MERGE_FIELDS,
  SAMPLE_MERGE_DATA,
  blankTemplate,
  newTemplateId,
  renderMerge,
  templateIssues,
  type EmailKind,
  type EmailTemplate,
} from '../../lib/emailTemplates'
import { saveEmailTemplates } from '../../lib/emailTemplateStore'

interface EmailTemplateManagerProps {
  open: boolean
  onClose: () => void
  templates: EmailTemplate[]
  onSaved: (templates: EmailTemplate[]) => void
  initialKind?: EmailKind
}

const KIND_LABEL: Record<EmailKind, string> = {
  followup: 'Follow-up',
  discrepancy: 'Discrepancy',
  general: 'General',
}

export default function EmailTemplateManager({
  open,
  onClose,
  templates,
  onSaved,
  initialKind = 'followup',
}: EmailTemplateManagerProps) {
  const toast = useToast()
  const [list, setList] = useState<EmailTemplate[]>(templates)
  const [draft, setDraft] = useState<EmailTemplate | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const subjectRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setList(templates)
    setDraft(null)
    setError('')
    setDeletingId(null)
  }, [open, templates])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return list
    return list.filter((template) =>
      `${template.label} ${template.subject} ${template.kind}`.toLowerCase().includes(needle),
    )
  }, [list, query])

  const preview = useMemo(() => {
    if (!draft) return null
    return {
      subject: renderMerge(draft.subject, SAMPLE_MERGE_DATA).trim(),
      body: renderMerge(draft.body, SAMPLE_MERGE_DATA),
    }
  }, [draft])

  const startNew = () => {
    setError('')
    setDraft(blankTemplate(initialKind))
  }

  const startDuplicate = (template: EmailTemplate) => {
    setError('')
    setDraft({
      ...template,
      id: newTemplateId(),
      label: `${template.label} copy`,
      custom: true,
      updatedAt: undefined,
    })
  }

  const insertToken = (token: string, target: 'subject' | 'body') => {
    if (!draft) return
    const field = target === 'subject' ? subjectRef.current : bodyRef.current
    const value = target === 'subject' ? draft.subject : draft.body
    const start = field?.selectionStart ?? value.length
    const end = field?.selectionEnd ?? value.length
    const nextValue = `${value.slice(0, start)}{{${token}}}${value.slice(end)}`
    setDraft({ ...draft, [target]: nextValue })
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + token.length + 4, start + token.length + 4)
    })
  }

  const persist = async (next: EmailTemplate[], successMessage: string) => {
    setSaving(true)
    setError('')
    try {
      const saved = await saveEmailTemplates(next)
      setList(saved)
      onSaved(saved)
      toast.success(successMessage)
      return saved
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally {
      setSaving(false)
    }
  }

  const saveDraft = async () => {
    if (!draft) return
    const issues = templateIssues(draft)
    if (issues.length) {
      setError(issues.join(' '))
      return
    }
    const next = [
      ...list.filter((template) => template.id !== draft.id),
      {
        ...draft,
        label: draft.label.trim(),
        custom: true,
        updatedAt: new Date().toISOString(),
      },
    ].sort((a, b) => a.label.localeCompare(b.label))
    const saved = await persist(next, 'Email template saved')
    if (saved) setDraft(null)
  }

  const remove = async (template: EmailTemplate) => {
    const saved = await persist(
      list.filter((item) => item.id !== template.id),
      'Email template deleted',
    )
    if (saved) {
      setDeletingId(null)
      if (draft?.id === template.id) setDraft(null)
    }
  }

  const close = () => {
    setDraft(null)
    setError('')
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={<span className="flex items-center gap-2"><Mail size={17} /> Email templates</span>}
      maxWidth="72rem"
      footer={<Button variant="ghost" onClick={close}>Close</Button>}
    >
      <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button variant="primary" size="sm" onClick={startNew}>
              <FilePlus2 size={14} /> New template
            </Button>
          </div>
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              className="input pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates…"
            />
          </div>
          <div className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
            {filtered.map((template) => (
              <div
                key={template.id}
                className={`rounded-xl border p-2.5 transition ${draft?.id === template.id ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_9%,transparent)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]'}`}
              >
                <button
                  type="button"
                  className="block w-full text-left"
                  onClick={() => { setError(''); setDraft({ ...template }) }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{template.label}</span>
                    <span className="badge badge-purple shrink-0">{KIND_LABEL[template.kind]}</span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-[var(--text-muted)]">{template.subject || 'No subject'}</span>
                </button>
                <div className="mt-2 flex justify-end gap-1">
                  <button type="button" className="btn btn-ghost btn-sm" title="Duplicate" onClick={() => startDuplicate(template)}>
                    <Copy size={13} />
                  </button>
                  {deletingId === template.id ? (
                    <>
                      <button type="button" className="btn btn-danger btn-sm" disabled={saving} onClick={() => void remove(template)}>Delete</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeletingId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-ghost btn-sm" title="Delete" onClick={() => setDeletingId(template.id)}>
                      <Trash2 size={13} className="text-[var(--danger)]" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--text-muted)]">
                {list.length === 0 ? 'No custom templates yet. Create one to reuse later.' : 'No templates match your search.'}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0">
          {draft ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
                <Field label="Template name">
                  <input className="input" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
                </Field>
                <Field label="Use for">
                  <Select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as EmailKind })}>
                    <option value="followup">Follow-up</option>
                    <option value="discrepancy">Discrepancy</option>
                    <option value="general">General</option>
                  </Select>
                </Field>
              </div>
              <Field label="Subject">
                <input
                  ref={subjectRef}
                  className="input"
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  placeholder="PRL — pending invoice follow-up ({{invoiceNo}})"
                />
              </Field>
              <Field label="Message body" hint="Plain text. Use {{tokens}} to merge invoice or comparison values.">
                <textarea
                  ref={bodyRef}
                  className="input min-h-[15rem] font-mono text-xs"
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  placeholder="Dear {{vendorName}},&#10;&#10;…"
                />
              </Field>
              <div>
                <div className="mb-2 text-xs font-semibold text-[var(--text-dim)]">Insert merge field</div>
                <div className="flex flex-wrap gap-1.5">
                  {MERGE_FIELDS.map((field) => (
                    <button
                      key={field.key}
                      type="button"
                      className="chip"
                      title={`Insert {{${field.key}}}`}
                      onClick={() => insertToken(field.key, 'body')}
                    >
                      {field.label}
                    </button>
                  ))}
                </div>
              </div>
              {error && <div className="rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] px-3 py-2 text-xs text-[var(--danger)]">{error}</div>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => { setDraft(null); setError('') }}>Cancel</Button>
                <Button variant="primary" onClick={() => void saveDraft()} disabled={saving}>
                  <Pencil size={14} /> {saving ? 'Saving…' : 'Save template'}
                </Button>
              </div>
              {preview && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Preview with sample data</div>
                  <div className="text-sm font-semibold">{preview.subject || 'No subject'}</div>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-sans text-xs text-[var(--text-dim)]">{preview.body || 'No message body'}</pre>
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-[20rem] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] p-8 text-center">
              <Mail size={28} className="mb-3 text-[var(--text-muted)]" />
              <div className="text-sm font-semibold">Select a template to edit</div>
              <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">
                Create reusable follow-up or discrepancy messages, preview the merge fields, and keep them for future sends.
              </p>
              <Button className="mt-4" size="sm" onClick={startNew}>
                <FilePlus2 size={14} /> Create a template
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
