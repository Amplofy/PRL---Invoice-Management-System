import { Router } from 'express'
import { authRequired, requirePermission, requireRole, isAdminRole } from '../middleware/auth.js'
import { upload } from '../middleware/upload.js'
import { parseFile } from '../services/parse.js'
import {
  applyImportRows,
  assertImportWritable,
  createBatch,
  decideBatch,
  detectConflicts,
  listBatches,
  validateRows,
} from '../services/importService.js'
import { getSupabase } from '../config/supabase.js'
import { audit } from '../services/auditService.js'
import { hasMasterAccess } from '../services/masterAccess.js'
import {
  assertSafeImportRows,
  createImportFileLink,
  createImportFolder,
  deleteImportFile,
  deleteImportFolder,
  listImportLibrary,
  saveImportFile,
} from '../services/importLibrary.js'
import { sanitizeImportFileName, validateImportFile } from '../services/importValidation.js'
import type { AuthedRequest, ImportConfirmBody, ImportType } from '../types/index.js'

export const importRouter = Router()

function actorKey(req: AuthedRequest): string {
  return req.user?.id || req.user?.email || 'anon'
}

importRouter.post(
  '/parse',
  authRequired,
  requirePermission('import.data'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const type = (req.body?.type || 'invoices') as ImportType
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' })
        return
      }
      await validateImportFile({ buffer: req.file.buffer, originalname: req.file.originalname })
      const { rows } = await parseFile({
        buffer: req.file.buffer,
        originalname: req.file.originalname,
      })
      const preview = await validateRows(type, rows)
      const issues = preview
        .filter((r) => !r.valid)
        .map((r) => ({ row: r.index, message: r.errors.join('; ') }))
      res.json({
        type,
        fileName: req.file.originalname,
        preview,
        issues,
        totalRows: preview.length,
        validRows: preview.filter((r) => r.valid).length,
      })
    } catch (err) {
      next(err)
    }
  }
)

/**
 * Submit an import for processing.
 * - admin + zero duplicates (or admin + mode=overwrite) -> rows applied immediately
 * - duplicates present (append mode) or non-admin submitter -> stored as a
 *   pending batch that an admin must approve before anything touches the tables
 */
importRouter.post('/confirm', authRequired, requirePermission('import.data'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    const body = req.body as ImportConfirmBody
    const type = body.type || 'invoices'
    const rawRows: unknown = body.rows
    assertSafeImportRows(rawRows)
    const rows = rawRows
    const mode = body.mode === 'overwrite' ? 'overwrite' : 'append'
    const safeFileName = body.fileName ? sanitizeImportFileName(body.fileName) : ''
    await assertImportWritable(type, rows, actorKey(req as AuthedRequest), hasMasterAccess(req))

    const conflicts = await detectConflicts(type, rows)
    const isAdmin = isAdminRole(user.role)
    const autoApprove = isAdmin && (conflicts.length === 0 || mode === 'overwrite')

    let imported = 0
    let skipped = 0
    let updated = 0
    let batchId: string | undefined

    if (autoApprove) {
      const result = await applyImportRows(type, rows, user.id, mode === 'overwrite')
      imported = result.imported
      skipped = result.skipped
      updated = result.updated
      await getSupabase().from('import_logs').insert({
        user_id: user.id,
        type,
        rows_parsed: rows.length,
        rows_imported: imported,
        status: 'completed',
      })
      await audit(
        'import.confirmed',
        type,
        null,
        `imported ${imported}, updated ${updated} of ${rows.length} rows (${mode})`,
        user.email ?? user.id,
      )
    } else {
      const batch = await createBatch(
        type,
        rows,
        conflicts,
        safeFileName,
        user.email ?? user.id,
        mode,
      )
      batchId = batch.id
      await audit(
        'import.submitted',
        type,
        batchId ?? null,
        `${rows.length} rows, ${conflicts.length} duplicate(s), awaiting admin approval`,
        user.email ?? user.id,
      )
    }

    res.json({
      status: autoApprove ? 'approved' : 'pending',
      imported,
      skipped,
      updated,
      batchId,
      duplicates: conflicts.length,
      type,
    })
  } catch (err) {
    next(err)
  }
})

importRouter.get('/library', authRequired, requirePermission('import.data'), async (_req, res, next) => {
  try {
    res.json(await listImportLibrary())
  } catch (err) {
    next(err)
  }
})

importRouter.post('/folders', authRequired, requirePermission('import.data'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    const folder = await createImportFolder({
      name: String(req.body?.name ?? ''),
      parentId: req.body?.parentId ? String(req.body.parentId) : null,
      userId: user.id,
    })
    await audit('import.folder_created', 'import_folder', folder.id, folder.path, user.email ?? user.id)
    res.status(201).json({ folder })
  } catch (err) {
    next(err)
  }
})

importRouter.delete('/folders/:id', authRequired, requirePermission('import.data'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    await deleteImportFolder(String(req.params.id))
    await audit('import.folder_deleted', 'import_folder', String(req.params.id), 'folder deleted', user.email ?? user.id)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

importRouter.post(
  '/files',
  authRequired,
  requirePermission('import.data'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const user = (req as AuthedRequest).user
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' })
        return
      }
      const saved = await saveImportFile({
        buffer: req.file.buffer,
        originalname: req.file.originalname,
        folderId: req.body?.folderId ? String(req.body.folderId) : null,
        importType: req.body?.type ? String(req.body.type) : 'other',
        userId: user.id,
      })
      await audit(
        'import.file_validated',
        'import_file',
        saved.file.id,
        `${saved.file.name} · ${saved.validation.rowCount} rows · sha256 ${saved.validation.checksumSha256.slice(0, 12)}…`,
        user.email ?? user.id,
      )
      res.status(201).json(saved)
    } catch (err) {
      next(err)
    }
  }
)

importRouter.get('/files/:id/link', authRequired, requirePermission('import.data'), async (req, res, next) => {
  try {
    res.json({ url: await createImportFileLink(String(req.params.id)) })
  } catch (err) {
    next(err)
  }
})

importRouter.delete('/files/:id', authRequired, requirePermission('import.data'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    await deleteImportFile(String(req.params.id))
    await audit('import.file_deleted', 'import_file', String(req.params.id), 'validated file deleted', user.email ?? user.id)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

importRouter.get('/batches', authRequired, requireRole('admin'), async (_req, res, next) => {
  try {
    const batches = await listBatches()
    res.json({ batches })
  } catch (err) {
    next(err)
  }
})

importRouter.post(
  '/batches/:id/decide',
  authRequired,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const user = (req as AuthedRequest).user
      const decision = req.body?.decision === 'reject' ? 'rejected' : 'approved'
      const overwrite = req.body?.overwrite === true
      const batch = await decideBatch(
        String(req.params.id),
        decision,
        user.email ?? user.id,
        overwrite,
        hasMasterAccess(req),
        actorKey(req as AuthedRequest),
      )
      if (!batch) {
        res.status(404).json({ error: 'Batch not found' })
        return
      }
      await audit(
        decision === 'approved' ? 'import.batch_approved' : 'import.batch_rejected',
        batch.import_type,
        batch.id,
        `batch ${batch.total_rows} rows, ${batch.duplicate_rows} duplicate(s)${overwrite ? ', overwrite mode' : ''}`,
        user.email ?? user.id,
      )
      res.json({ batch })
    } catch (err) {
      next(err)
    }
  }
)
