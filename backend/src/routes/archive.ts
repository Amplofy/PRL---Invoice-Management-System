import { Router, type NextFunction, type Request, type Response } from 'express'
import { authRequired, requireRole } from '../middleware/auth.js'
import { archiveUpload } from '../middleware/upload.js'
import { audit } from '../services/auditService.js'
import {
  canSaveArchive,
  canViewArchive,
  loadArchiveSettings,
  resolveArchiveAccess,
  saveArchiveSettings,
  type ArchiveAccess,
} from '../services/archiveSettings.js'
import {
  browseArchive,
  createArchiveFolder,
  openArchiveFile,
  saveArchiveFiles,
} from '../services/archiveStore.js'
import type { AuthedRequest } from '../types/index.js'

export const archiveRouter = Router()

function archiveAccessRequired(required: 'view' | 'save') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = (req as AuthedRequest).user
      const settings = await loadArchiveSettings()
      const access: ArchiveAccess = resolveArchiveAccess(settings, user)
      if (!canViewArchive(access) || (required === 'save' && !canSaveArchive(access))) {
        res.status(403).json({ error: required === 'save' ? 'You do not have permission to save archive files.' : 'You do not have permission to view the archive.' })
        return
      }
      res.locals.archiveSettings = settings
      res.locals.archiveAccess = access
      next()
    } catch (error) {
      next(error)
    }
  }
}

archiveRouter.get('/admin/settings', authRequired, requireRole('admin'), async (_req, res, next) => {
  try {
    const settings = await loadArchiveSettings()
    res.json({ settings })
  } catch (error) {
    next(error)
  }
})

archiveRouter.put('/admin/settings', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    const settings = await saveArchiveSettings(req.body, user)
    res.json({ settings })
  } catch (error) {
    next(error)
  }
})

archiveRouter.get('/config', authRequired, async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    const settings = await loadArchiveSettings()
    const access = resolveArchiveAccess(settings, user)
    res.json({
      rootLabel: canViewArchive(access) ? settings.rootLabel : '',
      path: '',
      canView: canViewArchive(access),
      canSave: canSaveArchive(access),
      allowLocalSave: settings.allowLocalSave,
      access,
    })
  } catch (error) {
    next(error)
  }
})

archiveRouter.get('/browse', authRequired, archiveAccessRequired('view'), async (req, res, next) => {
  try {
    res.json(await browseArchive(req.query.path))
  } catch (error) {
    next(error)
  }
})

archiveRouter.post('/folders', authRequired, archiveAccessRequired('save'), async (req, res, next) => {
  try {
    const user = (req as AuthedRequest).user
    const folder = await createArchiveFolder({ parentPath: req.body?.parentPath, name: req.body?.name })
    await audit('archive.folder_created', 'archive_folder', null, folder.path, user.email ?? user.id)
    res.status(201).json({ folder })
  } catch (error) {
    next(error)
  }
})

archiveRouter.post(
  '/files',
  authRequired,
  archiveAccessRequired('save'),
  archiveUpload.array('files', 12),
  async (req, res, next) => {
    try {
      const user = (req as AuthedRequest).user
      const files = (req.files as Express.Multer.File[] | undefined) ?? []
      const saved = await saveArchiveFiles({
        files: files.map((file) => ({ buffer: file.buffer, originalname: file.originalname })),
        folderPath: req.body?.folderPath,
        meta: {
          serialNo: req.body?.serialNo,
          invoiceNo: req.body?.invoiceNo,
          reportNo: req.body?.reportNo,
          entryDate: req.body?.entryDate,
        },
      })
      await audit(
        'archive.files_saved',
        'archive_folder',
        null,
        `${saved.files.length} file(s) · ${saved.folderPath || 'root'} · ${saved.files.map((file) => file.name).join(', ')}`,
        user.email ?? user.id,
      )
      res.status(201).json(saved)
    } catch (error) {
      next(error)
    }
  }
)

archiveRouter.get('/file', authRequired, archiveAccessRequired('view'), async (req, res, next) => {
  try {
    const file = await openArchiveFile(req.query.path)
    res.setHeader('Content-Type', file.contentType)
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.setHeader('Content-Length', String(file.sizeBytes))
    res.setHeader('Content-Disposition', `inline; filename="${file.name.replace(/[\r\n"\\]/g, '_')}"`)
    file.stream.on('error', next)
    file.stream.pipe(res)
  } catch (error) {
    next(error)
  }
})
