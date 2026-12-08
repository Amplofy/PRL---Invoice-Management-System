import { spawn } from 'node:child_process'
import { unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PDFParse } from 'pdf-parse'
import {
  matrixToRecords,
  pickBestGroup,
  scoreGroup,
  splitRepeatedHeaderTables,
  textToMatrix,
  trimTableEdges,
  uniqueGroupName,
} from './parseTable.js'

export interface PdfField {
  label: string
  value: string
  kind: 'id' | 'date' | 'amount' | 'text'
  confidence: number
}

export interface PdfDocumentInfo {
  pageCount: number
  pagesWithText: number
  pagesScanned: number[]
  pagesOcred: number[]
  tableCount: number
  textLength: number
  fields: PdfField[]
}

export interface ParsedPage {
  name: string
  rows: Record<string, unknown>[]
  warnings?: string[]
  source?: 'table' | 'text' | 'ocr' | 'lines' | 'empty'
  confidence?: number
  pageNumber?: number
  tableNumber?: number
  textPreview?: string
}

const FIELD_RULES: Array<{ label: string; kind: PdfField['kind']; test: RegExp }> = [
  { label: 'Invoice no', kind: 'id', test: /invoice\s*(?:no\.?|number|num|#|id)(?=\s|[:#-]|$)/i },
  { label: 'Invoice date', kind: 'date', test: /(?:invoice\s*)?date/i },
  { label: 'Service period', kind: 'date', test: /(?:service|period|month)\b/i },
  { label: 'Contract / PO', kind: 'id', test: /(?:contract|agreement|purchase\s*order|\bpo\b)/i },
  { label: 'Vendor / surveyor', kind: 'text', test: /(?:vendor|supplier|surveyor|contractor|party|billed\s*by)/i },
  { label: 'Amount', kind: 'amount', test: /(?:grand\s*total|total\s*amount|amount\s*due|total|amount|value)/i },
  { label: 'Tax / NTN', kind: 'text', test: /(?:tax|ntn|gst|sales\s*tax)/i },
  { label: 'Remarks', kind: 'text', test: /(?:remarks?|notes?|description)/i },
]

/**
 * Pull the human-readable fields a reviewer expects from an invoice, survey
 * ticket or statement. Prefers "Label: value" lines, then falls back to a
 * conservative inline match. Kept deliberately narrow to avoid inventing data.
 */
export function extractPdfFields(text: string): PdfField[] {
  const out: PdfField[] = []
  const seen = new Set<string>()
  const push = (field: PdfField) => {
    const value = field.value.replace(/\s+/g, ' ').trim().replace(/[;,]$/, '')
    if (!value || value.length > 160) return
    if (/^(?:page\b|amount|date|qty|quantity|description|invoice\s*no\.?)$/i.test(value)) return
    const key = field.label.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push({ ...field, value })
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.length > 220) continue
    const kv = line.match(/^([A-Za-z][A-Za-z0-9 /&()#._-]{2,42})\s*[:\-]\s*(.+)$/)
    if (!kv) continue
    const label = kv[1]!.trim()
    const value = kv[2]!.trim()
    if (/page\b/i.test(label) || /^tax\s*invoice$/i.test(label)) continue
    const rule = FIELD_RULES.find((r) => r.test.test(label))
    if (!rule || !value) continue
    push({ label: rule.label, kind: rule.kind, value, confidence: 0.92 })
  }

  const inline: Array<{ label: string; kind: PdfField['kind']; re: RegExp }> = [
    {
      label: 'Invoice no',
      kind: 'id',
      re: /\binvoice\s*(?:no\.?|number|num|#)\s*[:\-]?\s*((?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]{2,})/i,
    },
    {
      label: 'Contract / PO',
      kind: 'id',
      re: /\b(?:contract|purchase\s*order|\bpo)\s*(?:no\.?|number|num|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/_-]{2,})/i,
    },
    {
      label: 'Amount',
      kind: 'amount',
      re: /\b(?:grand\s*total|total\s*amount|amount\s*due|total)\s*[:\-]?\s*(?:Rs\.?|PKR|USD|\$)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    },
    {
      label: 'Invoice date',
      kind: 'date',
      re: /\b(?:invoice\s*)?date\s*[:\-]?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}-\d{2}-\d{2})/i,
    },
  ]

  for (const rule of inline) {
    const m = text.match(rule.re)
    if (m?.[1]) push({ label: rule.label, kind: rule.kind, value: m[1], confidence: 0.72 })
  }

  return out.slice(0, 12)
}

const SCAN_TEXT_MIN = 40
const OCR_PAGE_CAP = 12
const MAX_TABLES_PER_PAGE = 8

let tesseractAvailable: boolean | null = null

async function hasTesseract(): Promise<boolean> {
  if (tesseractAvailable !== null) return tesseractAvailable
  const ok = await new Promise<boolean>((resolve) => {
    const p = spawn('tesseract', ['--version'])
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0))
  })
  tesseractAvailable = ok
  return ok
}

async function ocrPng(png: Uint8Array): Promise<string> {
  const file = path.join(tmpdir(), `prl-ocr-${Date.now()}-${Math.random().toString(16).slice(2)}.png`)
  await writeFile(file, Buffer.from(png))
  try {
    return await new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      const errChunks: Buffer[] = []
      const p = spawn('tesseract', [file, 'stdout', '--psm', '6', '-l', 'eng', '-c', 'preserve_interword_spaces=1'])
      const timer = setTimeout(() => {
        p.kill()
        reject(new Error('OCR timed out'))
      }, 45000)
      p.stdout.on('data', (d: Buffer) => chunks.push(d))
      p.stderr.on('data', (d: Buffer) => errChunks.push(d))
      p.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      p.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'))
        else reject(new Error(Buffer.concat(errChunks).toString('utf8').trim() || `tesseract exit ${code}`))
      })
    })
  } finally {
    await unlink(file).catch(() => undefined)
  }
}

function recordsFromMatrix(matrix: string[][]): Record<string, unknown>[] {
  const trimmed = trimTableEdges(matrix)
  const rows = matrixToRecords(trimmed)
  if (rows.length > 0) return rows
  return []
}

function groupsFromMatrix(matrix: string[][]): Record<string, unknown>[][] {
  const tables = splitRepeatedHeaderTables(matrix).slice(0, MAX_TABLES_PER_PAGE)
  const out: Record<string, unknown>[][] = []
  for (const table of tables) {
    const rows = recordsFromMatrix(table)
    if (rows.length > 0) out.push(rows)
  }
  return out
}

function recordsFromText(text: string): Record<string, unknown>[] {
  const groups = groupsFromMatrix(textToMatrix(text))
  if (groups.length > 0) return groups.flat()
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.map((l) => ({ line: l }))
}

function looksScanned(text: string): boolean {
  return text.replace(/\s+/g, ' ').trim().length < SCAN_TEXT_MIN
}

/**
 * Extracts tabular rows from a PDF. Prefers drawn tables, then tab-separated
 * text (handles uneven columns). Falls back to one-column lines.
 */
export async function parsePdf(buffer: Buffer): Promise<Record<string, unknown>[]> {
  const groups = await parsePdfGroups(buffer)
  const best = pickBestGroup(groups.filter((g) => g.rows.length > 0))
  if (best) return best.rows
  return groups.flatMap((g) => g.rows)
}

/**
 * One group per page (and extra groups when a page has several tables) so the
 * user can pick exactly which pages to compare. Empty / image-only pages stay
 * in the list with a warning instead of disappearing.
 */
export async function parsePdfGroups(buffer: Buffer): Promise<ParsedPage[]> {
  return (await parsePdfBundle(buffer)).groups
}

function pageConfidence(source: ParsedPage['source'], rows: number, cols: number, warned: boolean): number {
  const base = source === 'table' ? 0.62 : source === 'ocr' ? 0.5 : source === 'text' ? 0.44 : 0.22
  const value = base + Math.min(rows / 40, 0.18) + Math.min(cols / 10, 0.12) - (warned ? 0.08 : 0)
  return Math.round(Math.min(0.98, Math.max(0.1, value)) * 100) / 100
}

/**
 * Parse a PDF into table/page groups plus document-level insights: page count,
 * scan/OCR coverage, extraction method, confidence and detected invoice fields.
 */
export async function parsePdfBundle(buffer: Buffer): Promise<{ groups: ParsedPage[]; document: PdfDocumentInfo }> {
  const parser = new PDFParse({ data: buffer })
  try {
    let total = 0
    try {
      const info = await parser.getInfo()
      total = info.total || 0
    } catch {
      /* some truncated PDFs still yield text */
    }

    let tablePages: Array<{ num: number; tables: string[][][] }> = []
    try {
      const tableRes = await parser.getTable()
      tablePages = tableRes.pages ?? []
      if (!total) total = tableRes.total || tablePages.length
    } catch {
      tablePages = []
    }

    let textPages: Array<{ num: number; text: string }> = []
    let fullText = ''
    try {
      const textRes = await parser.getText({
        cellSeparator: '\t',
        cellThreshold: 9,
        lineEnforce: true,
        lineThreshold: 5.2,
        pageJoiner: '',
      })
      textPages = textRes.pages ?? []
      fullText = textRes.text || ''
      if (!total) total = textRes.total || textPages.length
    } catch {
      textPages = []
    }

    if (!total) total = Math.max(tablePages.length, textPages.length, fullText ? 1 : 0)
    if (total < 1) {
      return {
        groups: [],
        document: {
          pageCount: 0,
          pagesWithText: 0,
          pagesScanned: [],
          pagesOcred: [],
          tableCount: 0,
          textLength: 0,
          fields: [],
        },
      }
    }

    const textByPage = new Map<number, string>()
    textPages.forEach((p) => textByPage.set(p.num, p.text || ''))
    if (textByPage.size === 0 && fullText) textByPage.set(1, fullText)

    const tablesByPage = new Map<number, string[][][]>()
    tablePages.forEach((p) => {
      if (p.tables?.length) tablesByPage.set(p.num, p.tables)
    })

    const scanNums: number[] = []
    for (let n = 1; n <= total; n++) {
      const hasTable = (tablesByPage.get(n) ?? []).some((t) => t.length > 1)
      if (!hasTable && looksScanned(textByPage.get(n) ?? '')) scanNums.push(n)
    }

    const ocrByPage = new Map<number, string>()
    if (scanNums.length > 0 && (await hasTesseract())) {
      try {
        const shots = await parser.getScreenshot({
          partial: scanNums.slice(0, OCR_PAGE_CAP),
          imageBuffer: true,
          imageDataUrl: false,
          scale: 2,
        })
        for (const shot of shots.pages ?? []) {
          try {
            ocrByPage.set(shot.pageNumber, await ocrPng(shot.data))
          } catch {
            /* keep the empty text layer */
          }
        }
      } catch {
        /* canvas/screenshot unavailable */
      }
    }

    const used = new Map<string, number>()
    const groups: ParsedPage[] = []

    for (let n = 1; n <= total; n++) {
      const warnings: string[] = []
      const tables = tablesByPage.get(n) ?? []
      const usableTables = tables.filter((t) => t.length > 0 && t.some((r) => r.some((c) => String(c ?? '').trim())))

      const pageGroups: Array<{ rows: Record<string, unknown>[] }> = []
      let source: ParsedPage['source'] = 'empty'

      if (usableTables.length > 0) {
        source = 'table'
        for (const table of usableTables) {
          const split = groupsFromMatrix(table)
          if (split.length > 0) pageGroups.push(...split.map((rows) => ({ rows })))
          else {
            const rows = recordsFromMatrix(table)
            if (rows.length > 0) pageGroups.push({ rows })
          }
        }
      }

      const ocrText = ocrByPage.get(n)?.trim() ?? ''
      const layerText = (textByPage.get(n) ?? '').trim()
      const sourceText = ocrText || layerText
      if (ocrText) warnings.push('Read with OCR (image/scan). Check columns if the scan is blurry.')
      else if (looksScanned(layerText)) {
        warnings.push('Little or no selectable text — this page may be a scan, photo, or colour photocopy.')
      }

      if (pageGroups.length === 0 && sourceText) {
        const fromText = groupsFromMatrix(textToMatrix(sourceText))
        if (fromText.length > 0) {
          pageGroups.push(...fromText.map((rows) => ({ rows })))
          source = ocrText ? 'ocr' : 'text'
        } else {
          pageGroups.push({ rows: recordsFromText(sourceText) })
          source = 'lines'
        }
      }

      pageGroups.sort((a, b) => scoreGroup(b.rows) - scoreGroup(a.rows))
      const emit = pageGroups.slice(0, MAX_TABLES_PER_PAGE)
      if (emit.length === 0) {
        groups.push({
          name: uniqueGroupName(`Page ${n}`, used),
          rows: [],
          warnings: warnings.length ? warnings : undefined,
          source: 'empty',
          confidence: 0.1,
          pageNumber: n,
          textPreview: sourceText.slice(0, 600),
        })
        continue
      }
      emit.forEach((g, ti) => {
        const name =
          emit.length > 1
            ? uniqueGroupName(`Page ${n} · table ${ti + 1}`, used)
            : uniqueGroupName(`Page ${n}`, used)
        const cols = Object.keys(g.rows[0] ?? {}).length
        const warned = warnings.some((w) => w.includes('Little') || w.includes('OCR'))
        groups.push({
          name,
          rows: g.rows,
          warnings: warnings.length ? [...warnings] : undefined,
          source,
          confidence: pageConfidence(source, g.rows.length, cols, warned),
          pageNumber: n,
          tableNumber: emit.length > 1 ? ti + 1 : undefined,
          textPreview: sourceText.slice(0, 600),
        })
      })
    }

    const pagesWithText = [...textByPage.values()].filter((t) => t.trim().length > 0).length
    const textLength = (fullText || [...textByPage.values()].join('\n')).replace(/\s+/g, ' ').trim().length
    return {
      groups,
      document: {
        pageCount: total,
        pagesWithText,
        pagesScanned: scanNums,
        pagesOcred: [...ocrByPage.keys()].sort((a, b) => a - b),
        tableCount: groups.filter((g) => g.rows.length > 0).length,
        textLength,
        fields: extractPdfFields(fullText || [...textByPage.values()].join('\n')),
      },
    }
  } finally {
    await parser.destroy()
  }
}
