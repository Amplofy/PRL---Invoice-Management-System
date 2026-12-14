import path from 'node:path'
import multer from 'multer'
import { UnsupportedFormatError } from './error.js'

const ALLOWED_EXTENSIONS = new Set(['.csv', '.xlsx', '.pdf'])
const ARCHIVE_EXTENSIONS = new Set([
  '.csv', '.xlsx', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff',
  '.docx', '.html', '.json', '.md', '.txt',
])

/**
 * Shared memory upload guard: one file, 20 MB, known spreadsheet/PDF extensions.
 * The parser re-checks the extension, so this is the first of two gates.
 */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 1,
    fields: 20,
    fieldNameSize: 100,
    fieldSize: 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      callback(
        new UnsupportedFormatError(
          ext === '.xls'
            ? 'Legacy .xls files are not supported for security reasons. Save the workbook as .xlsx and try again.'
            : `Unsupported file format "${ext}". Supported: .csv, .xlsx, .pdf`,
        ),
      )
      return
    }
    callback(null, true)
  },
})


/** Record-keeping archive accepts the source documents the scanner can read. */
export const archiveUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 12,
    fields: 20,
    fieldNameSize: 100,
    fieldSize: 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (!ARCHIVE_EXTENSIONS.has(ext)) {
      callback(new UnsupportedFormatError(`Unsupported archive file format "${ext || 'unknown'}".`))
      return
    }
    callback(null, true)
  },
})
