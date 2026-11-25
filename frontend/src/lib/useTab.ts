import { useState } from 'react'

export function useTab(initial: string): [string, (id: string) => void] {
  const [active, setActive] = useState(initial)
  return [active, setActive]
}
