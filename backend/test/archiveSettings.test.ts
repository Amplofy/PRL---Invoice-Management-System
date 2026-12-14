import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canSaveArchive,
  canViewArchive,
  defaultArchiveSettings,
  parseArchiveSettings,
  resolveArchiveAccess,
} from '../src/services/archiveSettings.js'

test('archive settings normalize roles, users and access levels', () => {
  const settings = parseArchiveSettings({
    rootPath: '/srv/prl-records',
    rootLabel: 'Records',
    defaultAccess: 'view',
    allowLocalSave: false,
    roles: { viewer: 'view', processor: 'save', bad: 'write' },
    users: { 'auth-1': 'none', 'user@example.com': 'save' },
  })
  assert.equal(settings.rootPath, '/srv/prl-records')
  assert.equal(settings.rootLabel, 'Records')
  assert.equal(settings.defaultAccess, 'view')
  assert.equal(settings.allowLocalSave, false)
  assert.equal(settings.roles.viewer, 'view')
  assert.equal(settings.roles.processor, 'save')
  assert.equal(settings.roles.bad, 'none')
  assert.equal(settings.users['auth-1'], 'none')
  assert.equal(parseArchiveSettings({ allowLocalSave: 'false' }).allowLocalSave, false)
})

test('archive access uses user override, then role, then default', () => {
  const settings = {
    ...defaultArchiveSettings(),
    defaultAccess: 'view' as const,
    roles: { processor: 'save' as const, viewer: 'view' as const },
    users: { 'auth-1': 'none' as const, 'user@example.com': 'save' as const },
  }
  assert.equal(resolveArchiveAccess(settings, { id: 'admin', role: 'admin', permissions: [] }), 'save')
  assert.equal(resolveArchiveAccess(settings, { id: 'auth-1', role: 'processor', permissions: [] }), 'none')
  assert.equal(resolveArchiveAccess(settings, { id: 'auth-2', role: 'processor', permissions: [] }), 'save')
  assert.equal(resolveArchiveAccess(settings, { id: 'auth-3', role: 'viewer', permissions: [] }), 'view')
  assert.equal(resolveArchiveAccess(settings, { id: 'auth-4', role: 'auditor', permissions: [] }), 'view')
  assert.equal(resolveArchiveAccess(settings, { id: 'auth-5', role: 'viewer', email: 'USER@example.com', permissions: [] }), 'save')
  assert.equal(resolveArchiveAccess(settings, undefined), 'none')
})

test('archive access helpers separate view and save', () => {
  assert.equal(canViewArchive('view'), true)
  assert.equal(canViewArchive('save'), true)
  assert.equal(canViewArchive('none'), false)
  assert.equal(canSaveArchive('save'), true)
  assert.equal(canSaveArchive('view'), false)
})
