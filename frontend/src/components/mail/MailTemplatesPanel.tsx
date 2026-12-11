import { useEffect, useState } from 'react'
import { FileText, Mail, Pencil, Plus } from 'lucide-react'
import GlassCard from '../ui/GlassCard'
import Button from '../ui/Button'
import { useToast } from '../ui/Toast'
import EmailTemplateManager from './EmailTemplateManager'
import { EMAIL_TEMPLATES, type EmailTemplate } from '../../lib/emailTemplates'
import { loadEmailTemplates } from '../../lib/emailTemplateStore'

export default function MailTemplatesPanel() {
  const toast = useToast()
  const [templates, setTemplates] = useState<EmailTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [managerOpen, setManagerOpen] = useState(false)

  useEffect(() => {
    loadEmailTemplates()
      .then(setTemplates)
      .catch((e) => toast.error('Could not load email templates', (e as Error).message))
      .finally(() => setLoading(false))
  }, [toast])

  return (
    <>
      <GlassCard className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold">
              <Mail size={16} className="text-[var(--accent)]" /> Email templates
            </div>
            <p className="mt-1 max-w-2xl text-xs text-[var(--text-muted)]">
              Create reusable follow-up and discrepancy messages with merge fields. Custom templates are stored centrally and
              appear in the Follow-ups composer for every authorised user.
            </p>
          </div>
          <Button variant="primary" onClick={() => setManagerOpen(true)}>
            <Plus size={15} /> Manage templates
          </Button>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            <div className="text-xs text-[var(--text-muted)]">Loading templates…</div>
          ) : templates.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-xs text-[var(--text-muted)]">
              No custom templates yet. Built-in templates remain available until you create your own.
            </div>
          ) : (
            templates.map((template) => (
              <button
                key={template.id}
                type="button"
                className="rounded-xl border border-[var(--border)] p-3 text-left transition hover:bg-[var(--surface-hover)]"
                onClick={() => setManagerOpen(true)}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{template.label}</span>
                  <span className="badge badge-purple shrink-0">{template.kind}</span>
                </span>
                <span className="mt-1 block truncate text-xs text-[var(--text-muted)]">{template.subject || 'No subject'}</span>
                <span className="mt-2 flex items-center gap-1 text-[11px] text-[var(--accent)]">
                  <Pencil size={11} /> Edit
                </span>
              </button>
            ))
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-muted)]">
          <FileText size={13} />
          {EMAIL_TEMPLATES.length} built-in templates · {templates.length} custom template{templates.length === 1 ? '' : 's'}
        </div>
      </GlassCard>

      <EmailTemplateManager
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        templates={templates}
        onSaved={setTemplates}
        initialKind="followup"
      />
    </>
  )
}
