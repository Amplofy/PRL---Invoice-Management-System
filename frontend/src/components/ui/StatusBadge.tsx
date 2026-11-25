import type { BadgeTone } from '../../lib/statusTone'


const TONE_MAP: Record<BadgeTone, string> = {
  ok: 'badge-ok',
  warn: 'badge-warn',
  err: 'badge-err',
  info: 'badge-info',
  neutral: 'badge-neutral',
  purple: 'badge-purple',
}

interface StatusBadgeProps {
  tone: BadgeTone
  children: React.ReactNode
  title?: string
}

export default function StatusBadge({ tone, children, title }: StatusBadgeProps) {
  return (
    <span className={`badge ${TONE_MAP[tone]}`} title={title}>
      {children}
    </span>
  )
}
