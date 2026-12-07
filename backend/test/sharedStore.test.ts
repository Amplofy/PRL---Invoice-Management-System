import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePipelineResults } from '../src/services/sharedStore.js'

test('parsePipelineResults unwraps Upstash pipeline rows', () => {
  assert.deepEqual(parsePipelineResults([{ result: 1 }, { result: '2' }, { result: null }]), [1, '2', null])
})

test('parsePipelineResults rejects a malformed or failed pipeline', () => {
  assert.throws(() => parsePipelineResults({ result: 1 }), /invalid pipeline/)
  assert.throws(() => parsePipelineResults([{ error: 'ERR' }]), /command failed/)
})
