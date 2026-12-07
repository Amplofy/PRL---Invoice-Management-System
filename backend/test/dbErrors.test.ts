import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicDbError } from '../src/services/dbErrors.js'

test('publicDbError maps common Postgres failures without leaking details', () => {
  assert.equal(
    publicDbError({ code: '23505', message: 'duplicate key value violates unique constraint vendors_name_key' }, 'Save failed.'),
    'A record with these values already exists.',
  )
  assert.equal(
    publicDbError({ code: '23503', message: 'violates foreign key constraint invoices_contract_id_fkey' }, 'Save failed.'),
    'A related record is missing or still in use.',
  )
  assert.equal(
    publicDbError({ code: '23502', message: 'null value in column "name"' }, 'Save failed.'),
    'A required field is missing.',
  )
  assert.equal(
    publicDbError({ code: '23514', message: 'violates check constraint' }, 'Save failed.'),
    'A value is outside the allowed range.',
  )
  assert.equal(
    publicDbError({ code: '22P02', message: 'invalid input syntax for type uuid' }, 'Save failed.'),
    'One of the values has an invalid format.',
  )
})

test('publicDbError uses the route fallback for unknown and empty errors', () => {
  assert.equal(publicDbError({ code: 'XX000', message: 'internal detail' }, 'Vendor not found'), 'Vendor not found')
  assert.equal(publicDbError(null, 'Vendor not found'), 'Vendor not found')
  assert.equal(publicDbError({ code: 'PGRST116', message: 'no rows' }, 'Contract not found'), 'Contract not found')
})
