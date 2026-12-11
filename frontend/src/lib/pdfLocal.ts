import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { buildColumns, dataRows, detectHeaderRow, type LocalParsedGroup } from './importParser'
import {
  ocrCanvas, ocrImageFile, ocrTextFromLines,
  type OcrLine, type OcrPageResult, type OcrProgress,
} from './ocr'

export interface LocalPdfField {
  label: string
  value: string
  kind: 'id' | 'date' | 'amount' | 'text'
  confidence: number
}

export interface LocalPdfDocument {
  pageCount: number
  pagesWithText: number
  pagesScanned: number[]
  pagesOcred: number[]
  tableCount: number
  textLength: number
  fields: LocalPdfField[]
  text?: string
  ocrConfidence?: number
  ocrEngine?: 'tesseract'
}

export interface LocalPdfGroup extends LocalParsedGroup {
  source: 'table' | 'text' | 'ocr' | 'lines' | 'empty'
  confidence: number
  pageNumber: number
  tableNumber?: number
  textPreview?: string
}

export interface LocalPdfResult {
  fileName: string
  format: 'pdf' | 'image'
  groups: LocalPdfGroup[]
  document: LocalPdfDocument
}

type TextItemLike = { str: string; transform: number[]; width: number; height: number }
type TextLine = { y: number; height: number; items: TextItemLike[]; cells: string[] }

const HEADER_ALIASES = new Set(
  ('invoice inv no number date amount total qty quantity value vendor supplier surveyor contract po ' +
    'description desc item product rate price tax ntn remarks status tanker trip volume temperature dip ' +
    'draft survey loading unloading location period month year')
    .split(' ')
    .map((value) => value.replace(/[^a-z0-9]/g, '')),
)

const OCR_PAGE_CAP = 24
const OCR_SCALE = 3

function median(values: number[]): number {
  if (values.length === 0) return 10
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 10
}

function lineCells(items: TextItemLike[]): string[] {
  if (items.length === 0) return []
  const sorted = [...items].sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0))
  const gapLimit = Math.max(4.5, median(sorted.map((item) => Math.abs(item.height || 10))) * 0.55)
  const cells: string[] = []
  let current = ''
  let previousEnd = Number.NEGATIVE_INFINITY
  for (const item of sorted) {
    const text = item.str.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const x = item.transform[4] ?? 0
    const gap = x - previousEnd
    if (current && gap > gapLimit) {
      cells.push(current)
      current = text
    } else {
      current = current ? `${current} ${text}` : text
    }
    previousEnd = x + Math.max(0, item.width || 0)
  }
  if (current) cells.push(current)
  return cells
}

function groupLines(items: TextItemLike[]): TextLine[] {
  if (items.length === 0) return []
  const tolerance = Math.max(2, median(items.map((item) => Math.abs(item.height || 10))) * 0.4)
  const buckets: Array<{ y: number; items: TextItemLike[] }> = []
  for (const item of items) {
    const y = item.transform[5] ?? 0
    const bucket = buckets.find((candidate) => Math.abs(candidate.y - y) <= tolerance)
    if (bucket) bucket.items.push(item)
    else buckets.push({ y, items: [item] })
  }
  buckets.sort((a, b) => b.y - a.y)
  return buckets
    .map((bucket) => ({
      y: bucket.y,
      height: median(bucket.items.map((item) => Math.abs(item.height || 10))),
      items: bucket.items,
      cells: lineCells(bucket.items),
    }))
    .filter((line) => line.cells.length > 0)
}

function splitBlocks(lines: TextLine[]): TextLine[][] {
  if (lines.length === 0) return []
  const gapLimit = Math.max(20, median(lines.map((line) => line.height)) * 2.4)
  const blocks: TextLine[][] = []
  let current: TextLine[] = []
  for (const line of lines) {
    const previous = current[current.length - 1]
    if (previous && previous.y - line.y > gapLimit) {
      if (current.length > 0) blocks.push(current)
      current = []
    }
    current.push(line)
  }
  if (current.length > 0) blocks.push(current)
  return blocks.filter((block) => block.length >= 2 && Math.max(...block.map((line) => line.cells.length)) >= 2)
}

function splitOcrBlocks(lines: OcrLine[]): TextLine[][] {
  if (lines.length === 0) return []
  const tableLines = lines.filter((line) => line.cells.length >= 2)
  if (tableLines.length < 2) return []
  const gapLimit = Math.max(24, median(tableLines.map((line) => line.height)) * 8)
  const blocks: OcrLine[][] = []
  let current: OcrLine[] = []
  for (const line of tableLines) {
    const previous = current[current.length - 1]
    if (previous && line.y - previous.y > gapLimit) {
      if (current.length > 0) blocks.push(current)
      current = []
    }
    current.push(line)
  }
  if (current.length > 0) blocks.push(current)
  return blocks
    .filter((block) => block.length >= 2)
    .map((block) => block.map((line) => ({ y: line.y, height: line.height, items: [], cells: line.cells })))
}

function inferColumns(matrix: string[][]): string[] {
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  const used = new Set<string>()
  return Array.from({ length: width }, (_, index) => {
    const values = matrix.map((row) => String(row[index] ?? '').trim()).filter(Boolean)
    const ratio = (test: (value: string) => boolean) => (values.length ? values.filter(test).length / values.length : 0)
    let name = `Column ${index + 1}`
    if (values.length > 0) {
      if (ratio((value) => /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(value)) >= 0.6) name = 'Invoice Date'
      else if (ratio((value) => /^[-(]?\s*(?:rs\.?|pkr)?\s*[\d,]+\.?\d*\s*\)?$/i.test(value)) >= 0.7) name = 'Amount'
      else if (ratio((value) => /^(?:inv|bill|invoice)[-_/\s]?[a-z0-9]/i.test(value)) >= 0.6) name = 'Invoice No'
      else if (ratio((value) => /^[a-z]{2,5}[-/][a-z0-9]{2,5}[-/]\d+/i.test(value)) >= 0.6) name = 'Contract No'
      else if (ratio((value) => /(?:ltd|limited|llc|inc|corp|company|services|surveyors|inspections|enterprises|traders|industries)/i.test(value)) >= 0.5) name = 'Vendor'
      else if (values.reduce((sum, value) => sum + value.length, 0) / values.length >= 18) name = 'Description'
    }
    if (used.has(name)) {
      if (name === 'Vendor') name = 'Description'
      else if (name === 'Description') name = `Text ${index + 1}`
      else name = `${name} ${index + 1}`
    }
    used.add(name)
    return name
  })
}

function confidenceFor(rows: number, cols: number, hasKnownHeader: boolean, warnings: string[], ocr = false, ocrConfidence = 0.75): number {
  const base = (ocr ? 0.3 + Math.min(1, Math.max(0, ocrConfidence)) * 0.35 : 0.48) + (hasKnownHeader ? 0.14 : 0) + Math.min(rows / 30, 0.2) + Math.min(cols / 10, 0.12)
  const value = base - (warnings.length > 0 ? 0.08 : 0)
  return Math.round(Math.min(0.97, Math.max(0.15, value)) * 100) / 100
}

function matrixFromBlock(block: TextLine[]): string[][] | null {
  const items = block.flatMap((line) => line.items).filter((item) => item.str.trim())
  if (items.length < 4) return null
  const height = median(items.map((item) => Math.abs(item.height || 10)))
  const rowGap = Math.max(20, height * 1.7)
  const sorted = [...items].sort((a, b) => (b.transform[5] ?? 0) - (a.transform[5] ?? 0))
  const bands: TextItemLike[][] = []
  let current: TextItemLike[] = []
  let previousY: number | null = null
  for (const item of sorted) {
    const y = item.transform[5] ?? 0
    if (previousY !== null && previousY - y > rowGap && current.length > 0) {
      bands.push(current)
      current = []
    }
    current.push(item)
    previousY = y
  }
  if (current.length > 0) bands.push(current)
  if (bands.length < 2) return null

  const tolerance = Math.max(18, height * 1.4)
  const anchors: number[] = []
  for (const item of items) {
    const x = item.transform[4] ?? 0
    if (!anchors.some((anchor) => Math.abs(anchor - x) <= tolerance)) anchors.push(x)
  }
  anchors.sort((a, b) => a - b)
  if (anchors.length < 2) return null

  return bands.map((band) => {
    const cells = Array.from({ length: anchors.length }, () => '')
    const fragments = Array.from({ length: anchors.length }, () => [] as string[])
    for (const item of band) {
      const text = item.str.replace(/\s+/g, ' ').trim()
      if (!text) continue
      const x = item.transform[4] ?? 0
      let best = 0
      let bestDistance = Infinity
      anchors.forEach((anchor, index) => {
        const distance = Math.abs(anchor - x)
        if (distance < bestDistance) { bestDistance = distance; best = index }
      })
      fragments[best]!.push(text)
    }
    fragments.forEach((parts, index) => {
      if (parts.length === 0) return
      const compact = parts.every((part) => /^[A-Z0-9][A-Z0-9./-]*$/.test(part))
      cells[index] = compact ? parts.join('') : parts.join(' ')
    })
    return cells
  })
}

function tableFromBlock(block: TextLine[], ocr = false, ocrConfidence = 0.75): {
  rows: Record<string, unknown>[]
  columns: string[]
  confidence: number
  warnings: string[]
} | null {
  const width = Math.max(...block.map((line) => line.cells.length))
  if (width < 2) return null
  const matrix = (!ocr && matrixFromBlock(block)) || block.map((line) => {
    const cells = [...line.cells]
    while (cells.length < width) cells.push('')
    return cells
  })
  const headerIdx = detectHeaderRow(matrix, HEADER_ALIASES)
  const headerCells = matrix[headerIdx] ?? []
  const known = headerCells.filter((cell) => HEADER_ALIASES.has(String(cell).toLowerCase().replace(/[^a-z0-9]/g, ''))).length >= 2
  const firstRow = matrix[0] ?? []
  const firstRowDataLike =
    firstRow.filter((cell) => {
      const value = String(cell).trim()
      return /^[-(]?\s*(?:rs\.?|pkr)?\s*[\d,]+\.?\d*\s*\)?$/i.test(value) || /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(value)
    }).length >= 2
  const warnings: string[] = []
  let rows: Record<string, unknown>[]
  let columns: string[]
  if (!known) {
    const dataMatrix = firstRowDataLike ? matrix : matrix.slice(headerIdx + 1)
    columns = inferColumns(dataMatrix)
    rows = dataMatrix.map((row) => {
      const record: Record<string, unknown> = {}
      columns.forEach((column, index) => { record[column] = row[index] ?? '' })
      return record
    })
    warnings.push(
      firstRowDataLike
        ? 'No header row was found, so column names were inferred from the data. Check the mapping.'
        : 'The header could not be read, so column names were inferred from the data. Check the mapping.',
    )
  } else {
    rows = dataRows(matrix, headerIdx)
    columns = buildColumns(matrix, headerIdx, []).map((column) => column.key)
  }
  if (rows.length === 0) return null
  if (columns.length < 3) warnings.push('Only a few columns were detected on this table.')
  return { rows, columns, confidence: confidenceFor(rows.length, columns.length, known, warnings, ocr, ocrConfidence), warnings }
}

const FIELD_RULES: Array<{ label: string; kind: LocalPdfField['kind']; test: RegExp }> = [
  { label: 'Invoice no', kind: 'id', test: /invoice\s*(?:no\.?|number|num|#|id)(?=\s|[:#-]|$)/i },
  { label: 'Invoice date', kind: 'date', test: /(?:invoice\s*)?date/i },
  { label: 'Service period', kind: 'date', test: /(?:service|period|month)\b/i },
  { label: 'Contract / PO', kind: 'id', test: /(?:contract|agreement|purchase\s*order|\bpo\b)/i },
  { label: 'Vendor / surveyor', kind: 'text', test: /(?:vendor|supplier|surveyor|contractor|party|billed\s*by)/i },
  { label: 'Amount', kind: 'amount', test: /(?:grand\s*total|total\s*amount|amount\s*due|total|amount|value)/i },
  { label: 'Tax / NTN', kind: 'text', test: /(?:tax|ntn|gst|sales\s*tax)/i },
]

function extractFields(text: string): LocalPdfField[] {
  const out: LocalPdfField[] = []
  const seen = new Set<string>()
  const push = (field: LocalPdfField) => {
    const value = field.value.replace(/\s+/g, ' ').trim()
    const key = field.label.toLowerCase()
    if (!value || seen.has(key)) return
    if (/^(?:page\b|amount|date|qty|quantity|description|invoice\s*no\.?)$/i.test(value)) return
    seen.add(key)
    out.push({ ...field, value: value.slice(0, 160) })
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.length > 220) continue
    const kv = line.match(/^([A-Za-z][A-Za-z0-9 /&()#._-]{2,42})\s*[:-]\s*(.+)$/)
    if (!kv) continue
    if (/page\b/i.test(kv[1]!) || /^tax\s*invoice$/i.test(kv[1]!.trim())) continue
    const rule = FIELD_RULES.find((item) => item.test.test(kv[1]!))
    if (rule) push({ label: rule.label, kind: rule.kind, value: kv[2]!, confidence: 0.9 })
  }
  return out.slice(0, 16)
}

function fieldsFromGroups(groups: LocalPdfGroup[]): LocalPdfField[] {
  const out: LocalPdfField[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    const row = group.rows[0]
    if (!row) continue
    for (const column of group.columns) {
      const rule = FIELD_RULES.find((item) => item.test.test(column))
      if (!rule || seen.has(rule.label)) continue
      const value = String(row[column] ?? '').replace(/\s+/g, ' ').trim()
      if (!value) continue
      seen.add(rule.label)
      out.push({ label: rule.label, kind: rule.kind, value: value.slice(0, 160), confidence: 0.88 })
    }
  }
  return out
}

function mergeFields(primary: LocalPdfField[], secondary: LocalPdfField[]): LocalPdfField[] {
  const out = [...primary]
  const seen = new Set(out.map((field) => field.label.toLowerCase()))
  for (const field of secondary) {
    if (seen.has(field.label.toLowerCase())) continue
    seen.add(field.label.toLowerCase())
    out.push(field)
  }
  return out.slice(0, 16)
}

function tidyLigatures(text: string): string {
  return text.replace(/\b(\w{2,})\s+(fi|fl|ffi|ff)\s+(\w{2,})\b/gi, '$1$2$3')
}

function paragraphsFromLines(
  lines: Array<{ y: number; height: number; cells: string[] }>,
  pageNumber: number,
  ocrConfidence?: number,
): LocalPdfGroup | null {
  const usable = lines
    .filter((line) => line.cells.length === 1)
    .map((line) => ({ y: line.y, height: line.height || 10, text: tidyLigatures((ocrConfidence === undefined ? line.cells.join('') : line.cells.join(' ')).replace(/\s+/g, ' ').trim()) }))
    .filter((line) => {
      const words = line.text.split(/\s+/).filter(Boolean).length
      return !/^(?:page\s*)?\d{1,3}$/i.test(line.text) && (words >= 2 || line.text.length >= 25)
    })
    .sort((a, b) => a.y - b.y)
  if (usable.length === 0) return null
  const gapLimit = Math.max(18, median(usable.map((line) => line.height)) * 1.8)
  const paragraphs: string[] = []
  let current = ''
  let previousY: number | null = null
  for (const line of usable) {
    if (previousY !== null && Math.abs(line.y - previousY) > gapLimit && current) {
      paragraphs.push(current)
      current = ''
    }
    current = current ? `${current} ${line.text}` : line.text
    previousY = line.y
  }
  if (current) paragraphs.push(current)
  const rows = paragraphs.map((text) => ({
    Paragraph: text,
    Page: pageNumber,
    Words: text.split(/\s+/).filter(Boolean).length,
  }))
  if (rows.length === 0) return null
  return {
    name: `Page ${pageNumber} · paragraphs`,
    rowCount: rows.length,
    rows,
    columns: ['Paragraph', 'Page', 'Words'],
    warnings: ocrConfidence === undefined ? undefined : ['Text was read with OCR. Verify wording against the scan.'],
    source: 'text',
    confidence: ocrConfidence === undefined ? 0.9 : Math.max(0.2, Math.round(ocrConfidence * 100) / 100),
    pageNumber,
    textPreview: paragraphs.join('\n').slice(0, 900),
  }
}

function keyValuesGroup(fields: LocalPdfField[]): LocalPdfGroup | null {
  if (fields.length === 0) return null
  const rows = fields.map((field) => ({
    Field: field.label,
    Value: field.value,
    Kind: field.kind,
    Confidence: field.confidence,
  }))
  return {
    name: 'Document key values',
    rowCount: rows.length,
    rows,
    columns: ['Field', 'Value', 'Kind', 'Confidence'],
    warnings: ['Key/value fields are extracted from labels such as Invoice No, Date, Vendor and Amount.'],
    source: 'text',
    pageNumber: 0,
    confidence: Math.round((rows.reduce((sum, row) => sum + Number(row.Confidence), 0) / rows.length) * 100) / 100,
  }
}

function looksScanned(text: string): boolean {
  return text.replace(/\s+/g, ' ').trim().length < 40
}

function groupsFromOcr(pageNumber: number, ocr: OcrPageResult, warnings: string[]): LocalPdfGroup[] {
  const groups: LocalPdfGroup[] = []
  const blocks = splitOcrBlocks(ocr.lines)
  const used = new Set<string>()
  const name = (suffix?: string) => {
    const base = suffix ? `Page ${pageNumber} · ${suffix}` : `Page ${pageNumber}`
    let candidate = base
    let index = 2
    while (used.has(candidate)) candidate = `${base} (${index++})`
    used.add(candidate)
    return candidate
  }

  blocks.forEach((block, index) => {
    const table = tableFromBlock(block, true, ocr.confidence)
    if (!table) return
    groups.push({
      name: name(blocks.length > 1 ? `OCR table ${index + 1}` : 'OCR table'),
      rowCount: table.rows.length,
      rows: table.rows,
      columns: table.columns,
      warnings: [
        'Read with OCR from a scanned page. Verify columns and decimal points before relying on the result.',
        ...table.warnings,
        ...warnings,
      ],
      source: 'ocr',
      confidence: Math.min(table.confidence, ocr.confidence || table.confidence),
      pageNumber,
      tableNumber: blocks.length > 1 ? index + 1 : undefined,
      textPreview: ocrTextFromLines(ocr.lines).slice(0, 900),
    })
  })

  const fields = extractFields(ocr.text)
  if (groups.length === 0 || (groups.every((group) => group.rows.length < 2) && fields.length >= 2)) {
    if (fields.length >= 2) {
      groups.push({
        name: name('OCR fields'),
        rowCount: fields.length,
        rows: fields.map((field) => ({ Field: field.label, Value: field.value })),
        columns: ['Field', 'Value'],
        warnings: ['No reliable table was found, so OCR key/value fields are shown instead.'],
        source: 'ocr',
        confidence: Math.round(ocr.confidence * 100) / 100,
        pageNumber,
        textPreview: ocr.text.slice(0, 900),
      })
    }
  }

  if (groups.length === 0) {
    const lines = ocr.lines.map((line) => line.cells.join(' ')).filter(Boolean)
    groups.push({
      name: name(),
      rowCount: lines.length,
      rows: lines.map((line) => ({ line })),
      columns: ['line'],
      warnings: ['OCR found text but no table structure. Use Inspect to review the extracted lines.'],
      source: 'ocr',
      confidence: Math.max(0.15, Math.round(ocr.confidence * 100) / 100),
      pageNumber,
      textPreview: ocr.text.slice(0, 900),
    })
  }
  return groups
}

export async function parseLocalPdf(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<LocalPdfResult> {
  const buffer = await file.arrayBuffer()
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer) })
  const pdf = await task.promise

  try {
    const groups: LocalPdfGroup[] = []
    const scannedPages: number[] = []
    const pagesOcred: number[] = []
    const ocrScores: number[] = []
    const allText: string[] = []
    let pagesWithText = 0
    let ocrAttempts = 0

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const items: TextItemLike[] = content.items.flatMap((item) => {
        if (!('str' in item) || !item.str.trim()) return []
        return [{ str: item.str, transform: item.transform, width: item.width ?? 0, height: item.height ?? 10 }]
      })
      const lines = groupLines(items)
      const pageText = lines.map((line) => line.cells.join('\t')).join('\n')
      const scanned = looksScanned(pageText)
      let ocr: OcrPageResult | null = null
      const warnings: string[] = []

      if (scanned && ocrAttempts < OCR_PAGE_CAP) {
        ocrAttempts += 1
        try {
          const viewport = page.getViewport({ scale: OCR_SCALE })
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(viewport.width)
          canvas.height = Math.ceil(viewport.height)
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('This browser cannot render PDF pages for OCR.')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvas, canvasContext: ctx, viewport }).promise
          ocr = await ocrCanvas(canvas, onProgress, pageNumber, pdf.numPages)
          pagesOcred.push(pageNumber)
          ocrScores.push(ocr.confidence)
          warnings.push(...ocr.warnings)
        } catch (error) {
          warnings.push(`OCR could not read page ${pageNumber}: ${error instanceof Error ? error.message : 'unknown OCR error'}`)
        }
      } else if (scanned) {
        warnings.push(`Page ${pageNumber} is a scan. The OCR page limit is ${OCR_PAGE_CAP}.`)
      }

      if (pageText.trim()) {
        pagesWithText += 1
        allText.push(pageText)
      } else if (scanned) {
        scannedPages.push(pageNumber)
      }
      if (ocr?.text.trim()) allText.push(ocr.text)

      if (ocr) {
        groups.push(...groupsFromOcr(pageNumber, ocr, warnings))
        const paragraphs = paragraphsFromLines(ocr.lines, pageNumber, ocr.confidence)
        if (paragraphs) groups.push(paragraphs)
        continue
      }

      const blocks = splitBlocks(lines)
      const paragraphs = paragraphsFromLines(lines, pageNumber)
      if (paragraphs) groups.push(paragraphs)
      if (blocks.length === 0) {
        if (paragraphs) continue
        groups.push({
          name: `Page ${pageNumber}`,
          rowCount: 0,
          rows: [],
          columns: [],
          warnings: [
            pageText.trim()
              ? 'No table structure found on this page.'
              : 'No selectable text on this page. It may be a scan; OCR could not read it.',
            ...warnings,
          ],
          source: 'empty',
          confidence: 0.1,
          pageNumber,
          textPreview: pageText.slice(0, 600),
        })
        continue
      }

      blocks.forEach((block, index) => {
        const table = tableFromBlock(block)
        const preview = block.map((line) => line.cells.join('\t')).join('\n').slice(0, 600)
        if (!table) {
          groups.push({
            name: blocks.length > 1 ? `Page ${pageNumber} · table ${index + 1}` : `Page ${pageNumber}`,
            rowCount: 0,
            rows: [],
            columns: [],
            warnings: ['No readable rows found in this table block.'],
            source: 'lines',
            confidence: 0.2,
            pageNumber,
            tableNumber: blocks.length > 1 ? index + 1 : undefined,
            textPreview: preview,
          })
          return
        }
        groups.push({
          name: blocks.length > 1 ? `Page ${pageNumber} · table ${index + 1}` : `Page ${pageNumber}`,
          rowCount: table.rows.length,
          rows: table.rows,
          columns: table.columns,
          warnings: table.warnings.length ? [...table.warnings, ...warnings] : warnings.length ? warnings : undefined,
          source: 'table',
          confidence: table.confidence,
          pageNumber,
          tableNumber: blocks.length > 1 ? index + 1 : undefined,
          textPreview: preview,
        })
      })
    }

    const text = allText.join('\n')
    const fields = mergeFields(extractFields(text), fieldsFromGroups(groups))
    const keyValues = keyValuesGroup(fields)
    if (keyValues) groups.push(keyValues)
    return {
      fileName: file.name,
      format: 'pdf',
      groups,
      document: {
        pageCount: pdf.numPages,
        pagesWithText,
        pagesScanned: scannedPages,
        pagesOcred,
        tableCount: groups.filter((group) => group.rows.length > 0).length,
        textLength: text.replace(/\s+/g, ' ').trim().length,
        fields,
        text,
        ocrConfidence: ocrScores.length
          ? Math.round((ocrScores.reduce((sum, score) => sum + score, 0) / ocrScores.length) * 100) / 100
          : undefined,
        ocrEngine: pagesOcred.length ? 'tesseract' : undefined,
      },
    }
  } finally {
    await task.destroy()
  }
}

export async function parseLocalImage(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<LocalPdfResult> {
  const ocr = await ocrImageFile(file, onProgress)
  const groups = groupsFromOcr(1, ocr, ocr.warnings)
  const paragraphs = paragraphsFromLines(ocr.lines, 1, ocr.confidence)
  if (paragraphs) groups.push(paragraphs)
  const fields = mergeFields(extractFields(ocr.text), fieldsFromGroups(groups))
  const keyValues = keyValuesGroup(fields)
  if (keyValues) groups.push(keyValues)
  return {
    fileName: file.name,
    format: 'image',
    groups,
    document: {
      pageCount: 1,
      pagesWithText: 0,
      pagesScanned: [1],
      pagesOcred: [1],
      tableCount: groups.filter((group) => group.rows.length > 0).length,
      textLength: ocr.text.replace(/\s+/g, ' ').trim().length,
      fields,
      text: ocr.text,
      ocrConfidence: Math.round(ocr.confidence * 100) / 100,
      ocrEngine: 'tesseract',
    },
  }
}
