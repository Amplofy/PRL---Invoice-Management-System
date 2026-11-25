import { Radio } from 'lucide-react'
import { timeAgo } from '../../lib/format'
import { useLiveSync } from '../../lib/useLiveSync'

interface LivePillProps {
  label?: string
  showAge?: boolean
  className?: string
}

export default function LivePill({ label = 'Live', showAge = true, className = '' }: LivePillProps) {
  const { last, tick } = useLiveSync()

  return (
    <span
      className={`live-pill ${className}`}
      title={last ? `Workspace updated ${timeAgo(new Date(last))}` : 'Workspace is connected'}
    >
      <span className="live-pill-dot" key={tick} aria-hidden />
      <Radio size={11} className="live-pill-icon" aria-hidden />
      <span className="live-pill-label">{label}</span>
      {showAge && (
        <span className="live-pill-age" aria-live="polite">
          {last ? timeAgo(new Date(last)) : 'in sync'}
        </span>
      )}
    </span>
  )
}
