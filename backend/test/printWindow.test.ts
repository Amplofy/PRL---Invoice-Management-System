import assert from 'node:assert/strict'
import { test } from 'node:test'
import { printWhenReady } from '../../frontend/src/lib/printWindow.js'

test('printWhenReady prints once after fonts resolve', async () => {
  let printed = 0
  let focused = 0
  const fakeWindow = {
    setTimeout,
    clearTimeout,
    focus() { focused += 1 },
    print() { printed += 1 },
    document: { fonts: { ready: Promise.resolve() } },
  }
  const previous = (globalThis as { window?: unknown }).window
  ;(globalThis as { window?: unknown }).window = fakeWindow
  try {
    printWhenReady(fakeWindow as unknown as Window, 1000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(printed, 1)
    assert.equal(focused, 1)
  } finally {
    ;(globalThis as { window?: unknown }).window = previous
  }
})
