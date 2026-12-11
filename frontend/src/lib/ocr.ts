import { createWorker, OEM, PSM } from 'tesseract.js'

export interface OcrBbox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrWord {
  text: string
  confidence: number
  bbox: OcrBbox
}

export interface OcrLine {
  text: string
  cells: string[]
  words: OcrWord[]
  confidence: number
  y: number
  height: number
}

export interface OcrPageResult {
  text: string
  words: OcrWord[]
  lines: OcrLine[]
  confidence: number
  warnings: string[]
}

export interface OcrProgress {
  status: string
  progress: number
  page?: number
  pageCount?: number
}

type WorkerLike = Awaited<ReturnType<typeof createWorker>>

let workerPromise: Promise<WorkerLike> | null = null
let progressSink: ((progress: OcrProgress) => void) | null = null

function supportsSimd(): boolean {
  try {
    // Minimal valid WebAssembly module containing a v128 instruction.
    const bytes = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
      253, 15, 253, 98, 11,
    ])
    return WebAssembly.validate(bytes)
  } catch {
    return false
  }
}

async function getWorker(): Promise<WorkerLike> {
  if (!workerPromise) {
    workerPromise = createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: '/ocr/worker.min.js',
      corePath: supportsSimd()
        ? '/ocr/tesseract-core-simd-lstm.wasm.js'
        : '/ocr/tesseract-core-lstm.wasm.js',
      langPath: '/ocr',
      workerBlobURL: false,
      gzip: true,
      logger: (message) => {
        progressSink?.({ status: message.status, progress: message.progress })
      },
    })
      .then(async (worker) => {
        await worker.setParameters({
          tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        })
        return worker
      })
      .catch((error) => {
        workerPromise = null
        throw new Error(
          `OCR engine could not start. ${error instanceof Error ? error.message : 'Check the local OCR assets.'}`,
        )
      })
  }
  return workerPromise
}

export async function terminateOcr(): Promise<void> {
  const pending = workerPromise
  workerPromise = null
  if (pending) {
    try {
      const worker = await pending
      await worker.terminate()
    } catch {
      // worker never started
    }
  }
}

function flattenWords(page: {
  blocks?: Array<{
    paragraphs?: Array<{ lines?: Array<{ words?: OcrWord[] }> }>
  }> | null
  words?: OcrWord[]
}): OcrWord[] {
  if (Array.isArray(page.words) && page.words.length > 0) return page.words
  const out: OcrWord[] = []
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          if (word.text?.trim()) out.push(word)
        }
      }
    }
  }
  return out
}

function median(values: number[]): number {
  if (values.length === 0) return 10
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 10
}

/** Group OCR words into visual lines and split them into table-like cells. */
export function wordsToLines(words: OcrWord[]): OcrLine[] {
  if (words.length === 0) return []
  const heights = words.map((word) => Math.max(1, word.bbox.y1 - word.bbox.y0))
  const tolerance = Math.max(3, median(heights) * 0.45)
  const buckets: Array<{ y: number; words: OcrWord[] }> = []
  for (const word of words) {
    const y = (word.bbox.y0 + word.bbox.y1) / 2
    const bucket = buckets.find((candidate) => Math.abs(candidate.y - y) <= tolerance)
    if (bucket) bucket.words.push(word)
    else buckets.push({ y, words: [word] })
  }

  return buckets
    .sort((a, b) => a.y - b.y)
    .map((bucket) => {
      const sorted = [...bucket.words].sort((a, b) => a.bbox.x0 - b.bbox.x0)
      const height = median(sorted.map((word) => Math.max(1, word.bbox.y1 - word.bbox.y0)))
      const gapLimit = Math.max(7, height * 0.8)
      const cells: string[] = []
      let current = ''
      let previousEnd = Number.NEGATIVE_INFINITY
      for (const word of sorted) {
        const gap = word.bbox.x0 - previousEnd
        if (current && gap > gapLimit) {
          cells.push(current)
          current = word.text.trim()
        } else {
          current = current ? `${current} ${word.text.trim()}` : word.text.trim()
        }
        previousEnd = word.bbox.x1
      }
      if (current) cells.push(current)
      return {
        text: cells.join('\t'),
        cells,
        words: sorted,
        confidence: sorted.reduce((sum, word) => sum + word.confidence, 0) / Math.max(1, sorted.length),
        y: bucket.y,
        height,
      }
    })
    .filter((line) => line.cells.length > 0)
}

function linesFromText(text: string): OcrLine[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const cells = line.split(/\t| {2,}/).map((cell) => cell.trim()).filter(Boolean)
      return {
        text: cells.join('\t'),
        cells: cells.length ? cells : [line],
        words: [],
        confidence: 0,
        y: index,
        height: 10,
      }
    })
}

function resultFromRecognition(
  data: { text?: string; confidence?: number; blocks?: unknown; words?: OcrWord[] },
  page?: number,
  pageCount?: number,
): OcrPageResult {
  const words = flattenWords(data as Parameters<typeof flattenWords>[0])
  const lines = words.length > 0 ? wordsToLines(words) : linesFromText(data.text ?? '')
  const average =
    words.length > 0
      ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
      : (data.confidence ?? 0)
  const confidence = Math.round(Math.max(0, Math.min(100, average))) / 100
  const warnings: string[] = []
  if (confidence > 0 && confidence < 0.65) {
    warnings.push(
      `Low OCR confidence (${Math.round(confidence * 100)}%)${page ? ` on page ${page}` : ''}. Check the scan or re-upload a clearer image.`,
    )
  }
  if ((data.text ?? '').trim().length === 0) {
    warnings.push('OCR found no readable text. The image may be blank, rotated, or too low-resolution.')
  }
  if (page && pageCount && pageCount > 1) {
    warnings.push(`OCR read page ${page} of ${pageCount}.`)
  }
  return { text: data.text ?? '', words, lines, confidence, warnings }
}

async function recognize(
  image: HTMLCanvasElement | File | Blob,
  onProgress?: (progress: OcrProgress) => void,
  page?: number,
  pageCount?: number,
): Promise<OcrPageResult> {
  const worker = await getWorker()
  progressSink = (progress) => onProgress?.({ ...progress, page, pageCount })
  try {
    const result = await worker.recognize(image, {}, { text: true, blocks: true })
    return resultFromRecognition(result.data as unknown as Parameters<typeof resultFromRecognition>[0], page, pageCount)
  } finally {
    progressSink = null
  }
}

export async function ocrCanvas(
  canvas: HTMLCanvasElement,
  onProgress?: (progress: OcrProgress) => void,
  page?: number,
  pageCount?: number,
): Promise<OcrPageResult> {
  return recognize(canvas, onProgress, page, pageCount)
}

const MAX_IMAGE_SIDE = 2400

export async function ocrImageFile(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrPageResult> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser cannot prepare the image for OCR.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return recognize(canvas, onProgress)
  } finally {
    bitmap.close()
  }
}

export function ocrLinesToMatrix(lines: OcrLine[]): string[][] {
  const width = Math.max(1, ...lines.map((line) => line.cells.length))
  return lines.map((line) => {
    const cells = [...line.cells]
    while (cells.length < width) cells.push('')
    return cells
  })
}

export function ocrTextFromLines(lines: OcrLine[]): string {
  return lines.map((line) => line.cells.join('\t')).join('\n')
}
