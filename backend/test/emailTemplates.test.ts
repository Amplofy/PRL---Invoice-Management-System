import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEmailTemplates } from '../src/routes/emailTemplates.js'

test('returns an empty list for missing or invalid settings', () => {
  assert.deepEqual(parseEmailTemplates(null), [])
  assert.deepEqual(parseEmailTemplates('not json'), [])
  assert.deepEqual(parseEmailTemplates('{"templates":[]}'), [])
})

test('drops rows without an id or label, duplicate ids, and unknown kinds', () => {
  const raw = JSON.stringify([
    { id: 'a', kind: 'followup', label: 'Reminder', subject: 'S', body: 'B' },
    { id: 'a', kind: 'followup', label: 'Duplicate', subject: 'S', body: 'B' },
    { id: '', kind: 'followup', label: 'No id', subject: 'S', body: 'B' },
    { id: 'b', kind: 'followup', label: '', subject: 'S', body: 'B' },
    { id: 'c', kind: 'weird', label: 'General', subject: 'S', body: 'B' },
    null,
  ])
  const parsed = parseEmailTemplates(raw)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0]!.id, 'a')
  assert.equal(parsed[1]!.kind, 'general')
})

test('caps the stored list at 60 templates', () => {
  const raw = JSON.stringify(Array.from({ length: 65 }, (_, index) => ({
    id: `t-${index}`,
    kind: 'general',
    label: `Template ${index}`,
    subject: '',
    body: '',
  })))
  assert.equal(parseEmailTemplates(raw).length, 60)
})
