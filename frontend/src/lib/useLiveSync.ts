import { useEffect, useState } from 'react'
import { subscribeDomain } from './notify'

/**
 * Tracks domain mutations so the UI can acknowledge that the workspace is
 * live. The tick also advances on a timer so relative timestamps stay fresh.
 */
export function useLiveSync(): { last: number | null; tick: number } {
  const [last, setLast] = useState<number | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(
    () =>
      subscribeDomain(() => {
        setLast(Date.now())
        setTick((value) => value + 1)
      }),
    [],
  )

  useEffect(() => {
    const id = window.setInterval(() => setTick((value) => value + 1), 15_000)
    return () => window.clearInterval(id)
  }, [])

  return { last, tick }
}
