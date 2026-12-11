export type FormulaValue = number | string | boolean | null

export class FormulaError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
    this.name = 'FormulaError'
  }
}

export interface FormulaContext {
  row: Record<string, unknown>
  rows: Array<Record<string, unknown>>
  columns: string[]
  rowIndex: number
}

export interface FormulaColumnDef {
  id: string
  name: string
  formula: string
  format?: 'auto' | 'number' | 'percent' | 'text' | 'date'
}

export interface CompiledFormula {
  source: string
  references: string[]
  functions: string[]
  evaluate: (context: FormulaContext) => FormulaValue
}

type TokenType = 'number' | 'string' | 'identifier' | 'column' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof'
interface Token { type: TokenType; value: string; pos: number }
type Node =
  | { type: 'literal'; value: FormulaValue }
  | { type: 'column'; name: string }
  | { type: 'unary'; op: string; arg: Node }
  | { type: 'binary'; op: string; left: Node; right: Node }
  | { type: 'call'; name: string; args: Node[] }

const ERROR = { div: '#DIV/0!', value: '#VALUE!', name: '#NAME?', na: '#N/A', num: '#NUM!', parse: '#ERROR!' } as const
function fail(code: string, message?: string): never { throw new FormulaError(code, message) }

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  const src = source.trim().replace(/^=/, '')
  while (index < src.length) {
    const ch = src[index]!
    if (/\s/.test(ch)) { index += 1; continue }
    if (ch === '(') { tokens.push({ type: 'lparen', value: ch, pos: index }); index += 1; continue }
    if (ch === ')') { tokens.push({ type: 'rparen', value: ch, pos: index }); index += 1; continue }
    if (ch === ',') { tokens.push({ type: 'comma', value: ch, pos: index }); index += 1; continue }
    if (ch === '[') {
      const close = src.indexOf(']', index + 1)
      if (close < 0) fail(ERROR.parse, 'Missing closing ] for a column reference')
      tokens.push({ type: 'column', value: src.slice(index + 1, close).trim(), pos: index })
      index = close + 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      let value = ''
      index += 1
      while (index < src.length) {
        const next = src[index]!
        if (next === quote) {
          if (src[index + 1] === quote) { value += quote; index += 2; continue }
          index += 1
          break
        }
        value += next
        index += 1
      }
      tokens.push({ type: 'string', value, pos: index })
      continue
    }
    if (/[0-9.]/.test(ch)) {
      const match = src.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)
      if (!match) fail(ERROR.parse, 'Invalid number')
      tokens.push({ type: 'number', value: match[0], pos: index })
      index += match[0].length
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = src.slice(index).match(/^[A-Za-z_][A-Za-z0-9_.]*/)
      if (!match) fail(ERROR.parse, 'Invalid identifier')
      tokens.push({ type: 'identifier', value: match[0], pos: index })
      index += match[0].length
      continue
    }
    const two = src.slice(index, index + 2)
    if (two === '<=' || two === '>=' || two === '<>') { tokens.push({ type: 'op', value: two, pos: index }); index += 2; continue }
    if ('+-*/^&%=<>'.includes(ch)) { tokens.push({ type: 'op', value: ch, pos: index }); index += 1; continue }
    fail(ERROR.parse, `Unexpected character "${ch}" at position ${index + 1}`)
  }
  tokens.push({ type: 'eof', value: '', pos: src.length })
  return tokens
}

class Parser {
  private tokens: Token[]
  private index = 0
  constructor(source: string) { this.tokens = tokenize(source) }
  parse(): Node {
    const node = this.parseExpression()
    if (this.peek().type !== 'eof') fail(ERROR.parse, `Unexpected token "${this.peek().value}"`)
    return node
  }
  private peek(): Token { return this.tokens[this.index] ?? { type: 'eof', value: '', pos: 0 } }
  private take(): Token { const token = this.peek(); this.index += 1; return token }
  private match(type: TokenType, value?: string): boolean { const token = this.peek(); return token.type === type && (value === undefined || token.value === value) }
  private expect(type: TokenType, value?: string): Token { if (!this.match(type, value)) fail(ERROR.parse, `Expected ${value ?? type} but found "${this.peek().value}"`); return this.take() }
  private parseExpression(): Node { return this.parseComparison() }
  private parseComparison(): Node {
    let left = this.parseConcat()
    while (this.peek().type === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(this.peek().value)) {
      const op = this.take().value
      left = { type: 'binary', op, left, right: this.parseConcat() }
    }
    return left
  }
  private parseConcat(): Node {
    let left = this.parseAdditive()
    while (this.match('op', '&')) { this.take(); left = { type: 'binary', op: '&', left, right: this.parseAdditive() } }
    return left
  }
  private parseAdditive(): Node {
    let left = this.parseMultiplicative()
    while (this.peek().type === 'op' && ['+', '-'].includes(this.peek().value)) {
      const op = this.take().value
      left = { type: 'binary', op, left, right: this.parseMultiplicative() }
    }
    return left
  }
  private parseMultiplicative(): Node {
    let left = this.parsePower()
    while (this.peek().type === 'op' && ['*', '/'].includes(this.peek().value)) {
      const op = this.take().value
      left = { type: 'binary', op, left, right: this.parsePower() }
    }
    return left
  }
  private parsePower(): Node {
    let left = this.parseUnary()
    while (this.match('op', '^')) { this.take(); left = { type: 'binary', op: '^', left, right: this.parseUnary() } }
    return left
  }
  private parseUnary(): Node {
    if (this.peek().type === 'op' && ['+', '-'].includes(this.peek().value)) {
      const op = this.take().value
      return { type: 'unary', op, arg: this.parseUnary() }
    }
    return this.parsePostfix()
  }
  private parsePostfix(): Node {
    let node = this.parsePrimary()
    while (this.match('op', '%')) { this.take(); node = { type: 'unary', op: '%', arg: node } }
    return node
  }
  private parsePrimary(): Node {
    const token = this.peek()
    if (token.type === 'number') { this.take(); return { type: 'literal', value: Number(token.value) } }
    if (token.type === 'string') { this.take(); return { type: 'literal', value: token.value } }
    if (token.type === 'column') { this.take(); return { type: 'column', name: token.value } }
    if (token.type === 'identifier') {
      this.take()
      const upper = token.value.toUpperCase()
      if (this.match('lparen')) {
        this.take()
        const args: Node[] = []
        if (!this.match('rparen')) {
          args.push(this.parseExpression())
          while (this.match('comma')) { this.take(); args.push(this.parseExpression()) }
        }
        this.expect('rparen')
        return { type: 'call', name: upper, args }
      }
      if (upper === 'TRUE') return { type: 'literal', value: true }
      if (upper === 'FALSE') return { type: 'literal', value: false }
      if (upper === 'NULL' || upper === 'BLANK') return { type: 'literal', value: null }
      fail(ERROR.name, `Unknown name "${token.value}". Put column names in [brackets] and functions with ().`)
    }
    if (this.match('lparen')) { this.take(); const node = this.parseExpression(); this.expect('rparen'); return node }
    fail(ERROR.parse, `Unexpected token "${token.value}"`)
  }
}

function walk(node: Node, visit: (node: Node) => void) {
  visit(node)
  if (node.type === 'unary') walk(node.arg, visit)
  else if (node.type === 'binary') { walk(node.left, visit); walk(node.right, visit) }
  else if (node.type === 'call') node.args.forEach((arg) => walk(arg, visit))
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value)
}

function toNumber(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'boolean') return value ? 1 : 0
  const text = String(value).replace(/\u00a0/g, ' ').replace(/[,\s]/g, '').replace(/^[^\d.+-]+/, '').replace(/[^\d.]+$/, '')
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : 0
}

function numericOrNull(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const text = String(value).replace(/\u00a0/g, ' ').replace(/\b(?:rs|pkr|usd|inr|sar|aed)\b\.?/gi, '').replace(/[$€£¥₹,]/g, '').trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  const text = toText(value).trim().toLowerCase()
  if (text === 'true' || text === 'yes' || text === 'y') return true
  if (text === 'false' || text === 'no' || text === 'n' || text === '') return false
  return Boolean(text)
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'number' && value > 20000 && value < 80000) return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000)
  const text = toText(value).trim()
  if (!text) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const date = new Date(text.length <= 10 ? `${text}T00:00:00Z` : text)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)
  if (dmy) {
    const year = Number(dmy[3]!.length === 2 ? `20${dmy[3]}` : dmy[3])
    const date = new Date(Date.UTC(year, Number(dmy[2]) - 1, Number(dmy[1])))
    return Number.isNaN(date.getTime()) ? null : date
  }
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

function isoDate(date: Date): string { return date.toISOString().slice(0, 10) }
function excelSerial(date: Date): number { return Math.floor((date.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000) }
function columnValues(name: string, context: FormulaContext): unknown[] { return context.rows.map((row) => rowValue(row, name)) }
function columnNumbers(name: string, context: FormulaContext): number[] { return columnValues(name, context).map(numericOrNull).filter((value): value is number => value !== null) }

function rowValue(row: Record<string, unknown>, name: string): unknown {
  if (name in row) return row[name]
  const key = Object.keys(row).find((candidate) => candidate.toLowerCase() === name.toLowerCase())
  return key ? row[key] : null
}

function compareValues(left: unknown, right: unknown): number {
  const leftNumber = numericOrNull(left)
  const rightNumber = numericOrNull(right)
  if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber
  const leftDate = parseDate(left)
  const rightDate = parseDate(right)
  if (leftDate && rightDate) return leftDate.getTime() - rightDate.getTime()
  return toText(left).localeCompare(toText(right), undefined, { sensitivity: 'base', numeric: true })
}

function criteriaMatcher(criteria: unknown): (value: unknown) => boolean {
  if (typeof criteria === 'number') return (value) => numericOrNull(value) === criteria
  const text = toText(criteria).trim()
  const opMatch = text.match(/^(<=|>=|<>|>|<|=)\s*(.*)$/)
  if (opMatch) {
    const op = opMatch[1]!
    const operand = opMatch[2]!
    const number = numericOrNull(operand)
    const date = parseDate(operand)
    return (value) => {
      const cmp = number !== null ? (numericOrNull(value) ?? NaN) - number : date ? (parseDate(value)?.getTime() ?? NaN) - date.getTime() : compareValues(value, operand)
      if (Number.isNaN(cmp)) return false
      if (op === '>') return cmp > 0
      if (op === '<') return cmp < 0
      if (op === '>=') return cmp >= 0
      if (op === '<=') return cmp <= 0
      if (op === '<>') return cmp !== 0
      return cmp === 0
    }
  }
  if (text.includes('*') || text.includes('?')) {
    const pattern = new RegExp(`^${text.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i')
    return (value) => pattern.test(toText(value))
  }
  return (value) => toText(value).toLowerCase() === text.toLowerCase()
}

function formatNumber(value: number, format: string): string {
  const decimals = (format.split('.')[1] ?? '').replace(/[^0#]/g, '').length
  const fixed = value.toFixed(decimals)
  if (!format.includes(',')) return fixed
  const [whole, fraction] = fixed.split('.')
  const grouped = (whole ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction ? `${grouped}.${fraction}` : grouped
}

function formatValue(value: unknown, format: string): string {
  if (value === null || value === undefined) return ''
  if (/%/.test(format)) return `${formatNumber(toNumber(value) * 100, format.replace(/%/g, ''))}%`
  if (/[ymd]/i.test(format)) {
    const date = parseDate(value)
    if (!date) return toText(value)
    return format
      .replace(/yyyy/gi, String(date.getUTCFullYear()))
      .replace(/yy/gi, String(date.getUTCFullYear()).slice(-2))
      .replace(/mmmm/gi, date.toLocaleString('en', { month: 'long', timeZone: 'UTC' }))
      .replace(/mmm/gi, date.toLocaleString('en', { month: 'short', timeZone: 'UTC' }))
      .replace(/mm/gi, String(date.getUTCMonth() + 1).padStart(2, '0'))
      .replace(/m/gi, String(date.getUTCMonth() + 1))
      .replace(/dd/gi, String(date.getUTCDate()).padStart(2, '0'))
      .replace(/d/gi, String(date.getUTCDate()))
  }
  return formatNumber(toNumber(value), format || '#,##0')
}

function aggregateValues(args: Node[], context: FormulaContext): unknown[] {
  const values: unknown[] = []
  for (const arg of args) {
    if (arg.type === 'column') values.push(...columnValues(arg.name, context))
    else values.push(evalNode(arg, context))
  }
  return values
}
function aggregateNumbers(args: Node[], context: FormulaContext): number[] {
  return aggregateValues(args, context).map(numericOrNull).filter((value): value is number => value !== null)
}
function argNode(args: Node[], index: number): Node | null { return args[index] ?? null }
function requireColumn(node: Node | null): string {
  if (!node || node.type !== 'column') fail(ERROR.value, 'This function needs a [Column] reference')
  return node.name
}

function callFunction(name: string, args: Node[], context: FormulaContext): FormulaValue {
  const evaluate = (index: number): FormulaValue => { const node = argNode(args, index); return node ? evalNode(node, context) : null }
  const text = (index: number) => toText(evaluate(index))
  const num = (index: number) => toNumber(evaluate(index))
  switch (name) {
    case 'SUM': return aggregateNumbers(args, context).reduce((sum, value) => sum + value, 0)
    case 'PRODUCT': return aggregateNumbers(args, context).reduce((product, value) => product * value, 1)
    case 'AVERAGE': { const values = aggregateNumbers(args, context); if (!values.length) fail(ERROR.div); return values.reduce((sum, value) => sum + value, 0) / values.length }
    case 'MIN': { const values = aggregateNumbers(args, context); return values.length ? Math.min(...values) : 0 }
    case 'MAX': { const values = aggregateNumbers(args, context); return values.length ? Math.max(...values) : 0 }
    case 'COUNT': return aggregateNumbers(args, context).length
    case 'COUNTA': return aggregateValues(args, context).filter((value) => toText(value).trim() !== '').length
    case 'COUNTBLANK': return aggregateValues(args, context).filter((value) => toText(value).trim() === '').length
    case 'MEDIAN': { const values = aggregateNumbers(args, context).sort((a, b) => a - b); if (!values.length) fail(ERROR.num); const middle = Math.floor(values.length / 2); return values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2 }
    case 'STDEV': case 'STDEV.S': { const values = aggregateNumbers(args, context); if (values.length < 2) fail(ERROR.div); const mean = values.reduce((sum, value) => sum + value, 0) / values.length; return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)) }
    case 'VAR': case 'VAR.S': { const values = aggregateNumbers(args, context); if (values.length < 2) fail(ERROR.div); const mean = values.reduce((sum, value) => sum + value, 0) / values.length; return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1) }
    case 'SUMIF': { const range = requireColumn(argNode(args, 0)); const test = criteriaMatcher(evaluate(1)); const sumRange = argNode(args, 2)?.type === 'column' ? requireColumn(argNode(args, 2)) : range; return context.rows.reduce((sum, row) => test(rowValue(row, range)) ? sum + (numericOrNull(rowValue(row, sumRange)) ?? 0) : sum, 0) }
    case 'COUNTIF': { const range = requireColumn(argNode(args, 0)); const test = criteriaMatcher(evaluate(1)); return context.rows.filter((row) => test(rowValue(row, range))).length }
    case 'AVERAGEIF': { const range = requireColumn(argNode(args, 0)); const test = criteriaMatcher(evaluate(1)); const sumRange = argNode(args, 2)?.type === 'column' ? requireColumn(argNode(args, 2)) : range; const values = context.rows.filter((row) => test(rowValue(row, range))).map((row) => numericOrNull(rowValue(row, sumRange))).filter((value): value is number => value !== null); if (!values.length) fail(ERROR.div); return values.reduce((sum, value) => sum + value, 0) / values.length }
    case 'ROUND': return Math.round(num(0) * 10 ** num(1)) / 10 ** num(1)
    case 'ROUNDUP': { const factor = 10 ** num(1); return Math.ceil(num(0) * factor) / factor }
    case 'ROUNDDOWN': { const factor = 10 ** num(1); return Math.floor(num(0) * factor) / factor }
    case 'INT': return Math.floor(num(0))
    case 'TRUNC': return Math.trunc(num(0))
    case 'ABS': return Math.abs(num(0))
    case 'SIGN': return Math.sign(num(0))
    case 'SQRT': if (num(0) < 0) fail(ERROR.num); return Math.sqrt(num(0))
    case 'POWER': return num(0) ** num(1)
    case 'MOD': if (num(1) === 0) fail(ERROR.div); return num(0) % num(1)
    case 'CEILING': return Math.ceil(num(0) / (num(1) || 1)) * (num(1) || 1)
    case 'FLOOR': return Math.floor(num(0) / (num(1) || 1)) * (num(1) || 1)
    case 'EXP': return Math.exp(num(0))
    case 'LN': return Math.log(num(0))
    case 'LOG': return Math.log(num(0)) / Math.log(num(1) || 10)
    case 'LOG10': return Math.log10(num(0))
    case 'PI': return Math.PI
    case 'RAND': return Math.random()
    case 'RANDBETWEEN': return Math.floor(Math.random() * (num(1) - num(0) + 1)) + num(0)
    case 'IF': return toBoolean(evaluate(0)) ? evaluate(1) : evaluate(2)
    case 'IFS': { for (let index = 0; index + 1 < args.length; index += 2) if (toBoolean(evaluate(index))) return evaluate(index + 1); return null }
    case 'IFERROR': try { return evaluate(0) } catch (error) { if (error instanceof FormulaError) return evaluate(1); throw error }
    case 'IFNA': try { return evaluate(0) } catch (error) { if (error instanceof FormulaError && error.code === ERROR.na) return evaluate(1); throw error }
    case 'AND': return args.every((_, index) => toBoolean(evaluate(index)))
    case 'OR': return args.some((_, index) => toBoolean(evaluate(index)))
    case 'NOT': return !toBoolean(evaluate(0))
    case 'XOR': return args.filter((_, index) => toBoolean(evaluate(index))).length % 2 === 1
    case 'SWITCH': { const target = evaluate(0); for (let index = 1; index + 1 < args.length; index += 2) if (compareValues(target, evaluate(index)) === 0) return evaluate(index + 1); return args.length % 2 === 0 ? evaluate(args.length - 1) : null }
    case 'ISBLANK': return toText(evaluate(0)).trim() === ''
    case 'ISNUMBER': return numericOrNull(evaluate(0)) !== null
    case 'ISTEXT': return typeof evaluate(0) === 'string' && toText(evaluate(0)).trim() !== ''
    case 'ISERROR': try { evaluate(0); return false } catch { return true }
    case 'ISNA': try { evaluate(0); return false } catch (error) { return error instanceof FormulaError && error.code === ERROR.na }
    case 'NA': fail(ERROR.na)
    case 'CONCAT': case 'CONCATENATE': return args.map((_, index) => text(index)).join('')
    case 'TEXTJOIN': { const delimiter = text(0); const ignoreEmpty = toBoolean(evaluate(1)); const values = args.slice(2).flatMap((arg) => arg.type === 'column' ? columnValues(arg.name, context) : [evalNode(arg, context)]); return values.map(toText).filter((value) => !ignoreEmpty || value !== '').join(delimiter) }
    case 'LEFT': return text(0).slice(0, Math.max(0, num(1)))
    case 'RIGHT': return num(1) > 0 ? text(0).slice(-num(1)) : ''
    case 'MID': return text(0).slice(Math.max(0, num(1) - 1), Math.max(0, num(1) - 1) + Math.max(0, num(2)))
    case 'LEN': return text(0).length
    case 'LOWER': return text(0).toLowerCase()
    case 'UPPER': return text(0).toUpperCase()
    case 'PROPER': return text(0).replace(/\w\S*/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    case 'TRIM': return text(0).replace(/\s+/g, ' ').trim()
    case 'CLEAN': return text(0).split('').filter((character) => character.charCodeAt(0) >= 32).join('')
    case 'SUBSTITUTE': return text(0).split(text(1)).join(text(2))
    case 'REPLACE': { const source = text(0); const start = Math.max(1, num(1)); return source.slice(0, start - 1) + text(3) + source.slice(start - 1 + Math.max(0, num(2))) }
    case 'FIND': { const found = text(1).indexOf(text(0)); if (found < 0) fail(ERROR.value); return found + 1 }
    case 'SEARCH': { const found = text(1).toLowerCase().indexOf(text(0).toLowerCase()); if (found < 0) fail(ERROR.value); return found + 1 }
    case 'EXACT': return text(0) === text(1)
    case 'REPT': return text(0).repeat(Math.max(0, num(1)))
    case 'CHAR': return String.fromCharCode(num(0))
    case 'CODE': return text(0).charCodeAt(0) || 0
    case 'VALUE': case 'NUMBERVALUE': return num(0)
    case 'TEXT': return formatValue(evaluate(0), text(1))
    case 'DATE': return isoDate(new Date(Date.UTC(num(0), num(1) - 1, num(2))))
    case 'DATEVALUE': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return excelSerial(date) }
    case 'YEAR': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return date.getUTCFullYear() }
    case 'MONTH': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return date.getUTCMonth() + 1 }
    case 'DAY': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return date.getUTCDate() }
    case 'WEEKDAY': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return date.getUTCDay() + 1 }
    case 'WEEKNUM': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86_400_000 / 7) + 1 }
    case 'TODAY': return isoDate(new Date())
    case 'NOW': return new Date().toISOString()
    case 'EDATE': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + num(1), date.getUTCDate()))) }
    case 'EOMONTH': { const date = parseDate(evaluate(0)); if (!date) fail(ERROR.value); return isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + num(1) + 1, 0))) }
    case 'DAYS': { const end = parseDate(evaluate(0)); const start = parseDate(evaluate(1)); if (!end || !start) fail(ERROR.value); return Math.round((end.getTime() - start.getTime()) / 86_400_000) }
    case 'DATEDIF': { const start = parseDate(evaluate(0)); const end = parseDate(evaluate(1)); if (!start || !end) fail(ERROR.value); const unit = text(2).toUpperCase(); if (unit === 'D') return Math.round((end.getTime() - start.getTime()) / 86_400_000); if (unit === 'M') return (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth(); if (unit === 'Y') return end.getUTCFullYear() - start.getUTCFullYear(); fail(ERROR.value, 'DATEDIF unit must be D, M or Y') }
    case 'SUMIFS': {
      const sumRange = requireColumn(argNode(args, 0))
      const tests: Array<{ range: string; test: (value: unknown) => boolean }> = []
      for (let index = 1; index + 1 < args.length; index += 2) tests.push({ range: requireColumn(argNode(args, index)), test: criteriaMatcher(evaluate(index + 1)) })
      return context.rows.reduce((sum, row) => tests.every((item) => item.test(rowValue(row, item.range))) ? sum + (numericOrNull(rowValue(row, sumRange)) ?? 0) : sum, 0)
    }
    case 'COUNTIFS': {
      const tests: Array<{ range: string; test: (value: unknown) => boolean }> = []
      for (let index = 0; index + 1 < args.length; index += 2) tests.push({ range: requireColumn(argNode(args, index)), test: criteriaMatcher(evaluate(index + 1)) })
      return context.rows.filter((row) => tests.every((item) => item.test(rowValue(row, item.range)))).length
    }
    case 'AVERAGEIFS': {
      const averageRange = requireColumn(argNode(args, 0))
      const tests: Array<{ range: string; test: (value: unknown) => boolean }> = []
      for (let index = 1; index + 1 < args.length; index += 2) tests.push({ range: requireColumn(argNode(args, index)), test: criteriaMatcher(evaluate(index + 1)) })
      const values = context.rows.filter((row) => tests.every((item) => item.test(rowValue(row, item.range)))).map((row) => numericOrNull(rowValue(row, averageRange))).filter((value): value is number => value !== null)
      if (!values.length) fail(ERROR.div)
      return values.reduce((sum, value) => sum + value, 0) / values.length
    }
    case 'MAXIFS': case 'MINIFS': {
      const valueRange = requireColumn(argNode(args, 0))
      const tests: Array<{ range: string; test: (value: unknown) => boolean }> = []
      for (let index = 1; index + 1 < args.length; index += 2) tests.push({ range: requireColumn(argNode(args, index)), test: criteriaMatcher(evaluate(index + 1)) })
      const values = context.rows.filter((row) => tests.every((item) => item.test(rowValue(row, item.range)))).map((row) => numericOrNull(rowValue(row, valueRange))).filter((value): value is number => value !== null)
      if (!values.length) fail(ERROR.num)
      return name === 'MAXIFS' ? Math.max(...values) : Math.min(...values)
    }
    case 'SUMPRODUCT': {
      const columns = args.map((arg) => requireColumn(arg))
      if (columns.length === 0) return 0
      return context.rows.reduce((sum, row) => sum + columns.reduce((product, column) => product * (numericOrNull(rowValue(row, column)) ?? 0), 1), 0)
    }
    case 'RANK': case 'RANK.EQ': {
      const target = toNumber(evaluate(0))
      const values = columnNumbers(requireColumn(argNode(args, 1)), context)
      const ascending = toBoolean(evaluate(2))
      const sorted = [...values].sort((a, b) => ascending ? a - b : b - a)
      const index = sorted.findIndex((value) => value === target)
      if (index < 0) fail(ERROR.na)
      return index + 1
    }
    case 'PERCENTILE': case 'PERCENTILE.INC': {
      const values = columnNumbers(requireColumn(argNode(args, 0)), context).sort((a, b) => a - b)
      const k = num(1)
      if (!values.length || k < 0 || k > 1) fail(ERROR.num)
      const position = (values.length - 1) * k
      const lower = Math.floor(position)
      const upper = Math.ceil(position)
      return values[lower]! + (values[upper]! - values[lower]!) * (position - lower)
    }
    case 'QUARTILE': case 'QUARTILE.INC': {
      const values = columnNumbers(requireColumn(argNode(args, 0)), context).sort((a, b) => a - b)
      const quart = Math.max(0, Math.min(4, num(1)))
      const k = quart / 4
      if (!values.length) fail(ERROR.num)
      const position = (values.length - 1) * k
      const lower = Math.floor(position)
      const upper = Math.ceil(position)
      return values[lower]! + (values[upper]! - values[lower]!) * (position - lower)
    }
    case 'STDEV.P': {
      const values = aggregateNumbers(args, context)
      if (!values.length) fail(ERROR.div)
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)
    }
    case 'VAR.P': {
      const values = aggregateNumbers(args, context)
      if (!values.length) fail(ERROR.div)
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length
      return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
    }
    case 'CORREL': {
      const xs = columnNumbers(requireColumn(argNode(args, 0)), context)
      const ys = columnNumbers(requireColumn(argNode(args, 1)), context)
      const length = Math.min(xs.length, ys.length)
      if (length < 2) fail(ERROR.div)
      const mx = xs.slice(0, length).reduce((sum, value) => sum + value, 0) / length
      const my = ys.slice(0, length).reduce((sum, value) => sum + value, 0) / length
      let numerator = 0, dx = 0, dy = 0
      for (let index = 0; index < length; index += 1) { const x = xs[index]! - mx; const y = ys[index]! - my; numerator += x * y; dx += x * x; dy += y * y }
      if (dx === 0 || dy === 0) fail(ERROR.div)
      return numerator / Math.sqrt(dx * dy)
    }
    case 'SLOPE': case 'INTERCEPT': case 'RSQ': case 'FORECAST': case 'FORECAST.LINEAR': {
      const ys = columnNumbers(requireColumn(argNode(args, 0)), context)
      const xs = columnNumbers(requireColumn(argNode(args, 1)), context)
      const length = Math.min(xs.length, ys.length)
      if (length < 2) fail(ERROR.div)
      const mx = xs.slice(0, length).reduce((sum, value) => sum + value, 0) / length
      const my = ys.slice(0, length).reduce((sum, value) => sum + value, 0) / length
      let numerator = 0, dx = 0, dy = 0
      for (let index = 0; index < length; index += 1) { const x = xs[index]! - mx; const y = ys[index]! - my; numerator += x * y; dx += x * x; dy += y * y }
      if (dx === 0) fail(ERROR.div)
      const slope = numerator / dx
      const intercept = my - slope * mx
      if (name === 'SLOPE') return slope
      if (name === 'INTERCEPT') return intercept
      if (name === 'RSQ') return dy === 0 ? fail(ERROR.div) : (numerator * numerator) / (dx * dy)
      return intercept + slope * toNumber(evaluate(2))
    }
    case 'VLOOKUP': case 'XLOOKUP': {
      const target = evaluate(0)
      const searchColumn = requireColumn(argNode(args, 1))
      const resultColumn = requireColumn(argNode(args, 2))
      const match = context.rows.find((row) => compareValues(rowValue(row, searchColumn), target) === 0)
      return match ? (rowValue(match, resultColumn) as FormulaValue) : fail(ERROR.na)
    }
    case 'TEXTBEFORE': { const value = text(0); const delimiter = text(1); const index = value.indexOf(delimiter); return index < 0 ? (args.length > 2 ? evaluate(2) : fail(ERROR.na)) : value.slice(0, index) }
    case 'TEXTAFTER': { const value = text(0); const delimiter = text(1); const index = value.indexOf(delimiter); return index < 0 ? (args.length > 2 ? evaluate(2) : fail(ERROR.na)) : value.slice(index + delimiter.length) }
    case 'LOOKUPVALUE': { const resultColumn = requireColumn(argNode(args, 0)); const searchColumn = requireColumn(argNode(args, 1)); const target = evaluate(2); const match = context.rows.find((row) => compareValues(rowValue(row, searchColumn), target) === 0); return match ? (rowValue(match, resultColumn) as FormulaValue) : null }
    case 'INDEX': { const column = requireColumn(argNode(args, 0)); return rowValue(context.rows[num(1) - 1] ?? {}, column) as FormulaValue }
    case 'MATCH': { const target = evaluate(0); const column = requireColumn(argNode(args, 1)); const index = context.rows.findIndex((row) => compareValues(rowValue(row, column), target) === 0); if (index < 0) fail(ERROR.na); return index + 1 }
    case 'CHOOSE': { const index = num(0); return index >= 1 && index < args.length ? evaluate(index) : fail(ERROR.value) }
    case 'ROW': return context.rowIndex + 1
    case 'COLUMN': return 1
    default: fail(ERROR.name, `Unsupported function "${name}"`)
  }
}

function evalNode(node: Node, context: FormulaContext): FormulaValue {
  switch (node.type) {
    case 'literal': return node.value
    case 'column': return rowValue(context.row, node.name) as FormulaValue
    case 'unary': {
      if (node.op === '%') return toNumber(evalNode(node.arg, context)) / 100
      const value = toNumber(evalNode(node.arg, context))
      return node.op === '-' ? -value : value
    }
    case 'binary': {
      if (node.op === '&') return `${toText(evalNode(node.left, context))}${toText(evalNode(node.right, context))}`
      if (node.op === '=') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) === 0
      if (node.op === '<>') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) !== 0
      if (node.op === '<') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) < 0
      if (node.op === '>') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) > 0
      if (node.op === '<=') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) <= 0
      if (node.op === '>=') return compareValues(evalNode(node.left, context), evalNode(node.right, context)) >= 0
      const left = toNumber(evalNode(node.left, context))
      const right = toNumber(evalNode(node.right, context))
      if (node.op === '+') return left + right
      if (node.op === '-') return left - right
      if (node.op === '*') return left * right
      if (node.op === '/') { if (right === 0) fail(ERROR.div); return left / right }
      if (node.op === '^') return left ** right
      fail(ERROR.value, `Unknown operator ${node.op}`)
    }
    case 'call': return callFunction(node.name, node.args, context)
  }
}

export function compileFormula(source: string): CompiledFormula {
  const ast = new Parser(source).parse()
  const references = new Set<string>()
  const functions = new Set<string>()
  walk(ast, (node) => {
    if (node.type === 'column') references.add(node.name)
    if (node.type === 'call') functions.add(node.name)
  })
  return { source, references: [...references], functions: [...functions], evaluate: (context) => evalNode(ast, context) }
}

export function evaluateFormula(source: string, context: FormulaContext): { value: FormulaValue; error?: string } {
  try { return { value: compileFormula(source).evaluate(context) } }
  catch (error) { return { value: null, error: error instanceof FormulaError ? error.code : (error as Error).message } }
}

export function validateFormula(source: string, columns: string[]): { ok: boolean; error?: string; references: string[]; functions: string[]; unknown: string[] } {
  try {
    const compiled = compileFormula(source)
    const known = new Set(columns.map((column) => column.toLowerCase()))
    const unknown = compiled.references.filter((reference) => !known.has(reference.toLowerCase()))
    return { ok: true, references: compiled.references, functions: compiled.functions, unknown }
  } catch (error) {
    return { ok: false, error: error instanceof FormulaError ? `${error.code} ${error.message}` : (error as Error).message, references: [], functions: [], unknown: [] }
  }
}

export function applyFormulaColumns(
  rows: Array<Record<string, unknown>>,
  columns: string[],
  definitions: FormulaColumnDef[],
): { rows: Array<Record<string, unknown>>; columns: string[]; errors: Array<{ column: string; row: number; message: string }>; types: Record<string, 'number' | 'date' | 'text'> } {
  if (definitions.length === 0) return { rows, columns, errors: [], types: {} }
  const working = rows.map((row) => ({ ...row }))
  const outputColumns = [...columns]
  const errors: Array<{ column: string; row: number; message: string }> = []
  const types: Record<string, 'number' | 'date' | 'text'> = {}
  for (const definition of definitions) {
    let compiled: CompiledFormula
    try { compiled = compileFormula(definition.formula) }
    catch (error) {
      errors.push({ column: definition.name, row: 1, message: error instanceof FormulaError ? error.message : (error as Error).message })
      working.forEach((row) => { row[definition.name] = '' })
      outputColumns.push(definition.name)
      continue
    }
    for (let rowIndex = 0; rowIndex < working.length; rowIndex += 1) {
      try {
        const value = compiled.evaluate({ row: working[rowIndex]!, rows: working, columns: outputColumns, rowIndex })
        working[rowIndex]![definition.name] = value
        if (rowIndex === 0 && value !== null && value !== undefined && value !== '') {
          if (typeof value === 'number') types[definition.name] = 'number'
          else if (/^\d{4}-\d{2}-\d{2}/.test(toText(value))) types[definition.name] = 'date'
          else types[definition.name] = 'text'
        }
      } catch (error) {
        working[rowIndex]![definition.name] = ''
        if (errors.filter((item) => item.column === definition.name).length < 3) errors.push({ column: definition.name, row: rowIndex + 1, message: error instanceof FormulaError ? error.code : (error as Error).message })
      }
    }
    outputColumns.push(definition.name)
  }
  return { rows: working, columns: outputColumns, errors, types }
}

export function formulaValueText(value: unknown, format: FormulaColumnDef['format'] = 'auto'): string {
  if (value === null || value === undefined || value === '') return ''
  if (format === 'percent') return `${formatNumber(toNumber(value) * 100, '#,##0.00')}%`
  if (format === 'number') return formatNumber(toNumber(value), '#,##0.00')
  if (format === 'date') { const date = parseDate(value); return date ? isoDate(date) : toText(value) }
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e6) / 1e6)
  return toText(value)
}

export const FORMULA_FUNCTIONS: Array<{ name: string; signature: string; group: string; description: string }> = [
  { name: 'SUM', signature: 'SUM([Amount], [Tax])', group: 'Math', description: 'Adds a column or values across the whole table.' },
  { name: 'AVERAGE', signature: 'AVERAGE([Amount])', group: 'Math', description: 'Mean of a column.' },
  { name: 'MIN', signature: 'MIN([Amount])', group: 'Math', description: 'Smallest value in a column.' },
  { name: 'MAX', signature: 'MAX([Amount])', group: 'Math', description: 'Largest value in a column.' },
  { name: 'COUNT', signature: 'COUNT([Amount])', group: 'Math', description: 'Counts numeric cells.' },
  { name: 'COUNTA', signature: 'COUNTA([Vendor])', group: 'Math', description: 'Counts non-empty cells.' },
  { name: 'COUNTIF', signature: 'COUNTIF([Status], "Paid")', group: 'Math', description: 'Counts rows matching a criterion.' },
  { name: 'SUMIF', signature: 'SUMIF([Vendor], [Vendor], [Amount])', group: 'Math', description: 'Sums rows matching a criterion.' },
  { name: 'AVERAGEIF', signature: 'AVERAGEIF([Status], "Paid", [Amount])', group: 'Math', description: 'Averages rows matching a criterion.' },
  { name: 'ROUND', signature: 'ROUND([Amount] * 1.1, 2)', group: 'Math', description: 'Rounds to a number of decimals.' },
  { name: 'ABS', signature: 'ABS([Amount])', group: 'Math', description: 'Absolute value.' },
  { name: 'IF', signature: 'IF([Amount] > 100000, "High", "Low")', group: 'Logic', description: 'Returns one value or another.' },
  { name: 'IFERROR', signature: 'IFERROR([Amount] / [Qty], 0)', group: 'Logic', description: 'Fallback when a formula fails.' },
  { name: 'AND', signature: 'AND([Amount] > 0, [Status] = "Paid")', group: 'Logic', description: 'True when every condition is true.' },
  { name: 'OR', signature: 'OR([Status] = "Paid", [Status] = "Approved")', group: 'Logic', description: 'True when any condition is true.' },
  { name: 'SWITCH', signature: 'SWITCH([Status], "Paid", 1, "Draft", 0, -1)', group: 'Logic', description: 'Maps values to results.' },
  { name: 'LEFT', signature: 'LEFT([Invoice No], 3)', group: 'Text', description: 'First characters of text.' },
  { name: 'RIGHT', signature: 'RIGHT([Invoice No], 4)', group: 'Text', description: 'Last characters of text.' },
  { name: 'MID', signature: 'MID([Invoice No], 4, 3)', group: 'Text', description: 'Characters from a position.' },
  { name: 'LEN', signature: 'LEN([Description])', group: 'Text', description: 'Length of text.' },
  { name: 'UPPER', signature: 'UPPER([Vendor])', group: 'Text', description: 'Uppercase text.' },
  { name: 'PROPER', signature: 'PROPER([Vendor])', group: 'Text', description: 'Title case text.' },
  { name: 'TRIM', signature: 'TRIM([Vendor])', group: 'Text', description: 'Removes extra spaces.' },
  { name: 'SUBSTITUTE', signature: 'SUBSTITUTE([Vendor], "Ltd", "Limited")', group: 'Text', description: 'Replaces text.' },
  { name: 'TEXTJOIN', signature: 'TEXTJOIN(" - ", TRUE, [Contract No], [Vendor])', group: 'Text', description: 'Joins values with a delimiter.' },
  { name: 'TEXT', signature: 'TEXT([Invoice Date], "yyyy-mm")', group: 'Text', description: 'Formats a value as text.' },
  { name: 'YEAR', signature: 'YEAR([Invoice Date])', group: 'Date', description: 'Year from a date.' },
  { name: 'MONTH', signature: 'MONTH([Invoice Date])', group: 'Date', description: 'Month number from a date.' },
  { name: 'DAY', signature: 'DAY([Invoice Date])', group: 'Date', description: 'Day of month.' },
  { name: 'DATEDIF', signature: 'DATEDIF([Start Date], [End Date], "D")', group: 'Date', description: 'Difference in days, months or years.' },
  { name: 'EOMONTH', signature: 'EOMONTH([Invoice Date], 0)', group: 'Date', description: 'Last day of a month.' },
  { name: 'TODAY', signature: 'TODAY()', group: 'Date', description: 'Today as an ISO date.' },
  { name: 'LOOKUPVALUE', signature: 'LOOKUPVALUE([Vendor], [Contract No], [Contract No])', group: 'Lookup', description: 'Find a value in another row of the same table.' },
  { name: 'INDEX', signature: 'INDEX([Amount], 3)', group: 'Lookup', description: 'Value at a row number.' },
  { name: 'MATCH', signature: 'MATCH("INV-001", [Invoice No], 0)', group: 'Lookup', description: 'Row number of a value.' },
  { name: 'SUMIFS', signature: 'SUMIFS([Amount], [Vendor], "Alpha", [Status], "Paid")', group: 'Math', description: 'Sums rows that match every condition.' },
  { name: 'COUNTIFS', signature: 'COUNTIFS([Status], "Paid", [Vendor], "Alpha")', group: 'Math', description: 'Counts rows that match every condition.' },
  { name: 'AVERAGEIFS', signature: 'AVERAGEIFS([Amount], [Vendor], "Alpha")', group: 'Math', description: 'Averages rows that match every condition.' },
  { name: 'MAXIFS', signature: 'MAXIFS([Amount], [Vendor], "Alpha")', group: 'Math', description: 'Largest value among matching rows.' },
  { name: 'MINIFS', signature: 'MINIFS([Amount], [Vendor], "Alpha")', group: 'Math', description: 'Smallest value among matching rows.' },
  { name: 'SUMPRODUCT', signature: 'SUMPRODUCT([Qty], [Rate])', group: 'Math', description: 'Multiplies columns row by row and sums the result.' },
  { name: 'RANK', signature: 'RANK([Amount], [Amount])', group: 'Math', description: 'Rank of the current value in a column.' },
  { name: 'PERCENTILE', signature: 'PERCENTILE([Amount], 0.9)', group: 'Math', description: 'Percentile of a numeric column.' },
  { name: 'QUARTILE', signature: 'QUARTILE([Amount], 3)', group: 'Math', description: 'Quartile of a numeric column.' },
  { name: 'STDEV.P', signature: 'STDEV.P([Amount])', group: 'Statistics', description: 'Population standard deviation.' },
  { name: 'VAR.P', signature: 'VAR.P([Amount])', group: 'Statistics', description: 'Population variance.' },
  { name: 'CORREL', signature: 'CORREL([Amount], [Qty])', group: 'Statistics', description: 'Correlation between two numeric columns.' },
  { name: 'SLOPE', signature: 'SLOPE([Amount], [Qty])', group: 'Statistics', description: 'Regression slope between two columns.' },
  { name: 'INTERCEPT', signature: 'INTERCEPT([Amount], [Qty])', group: 'Statistics', description: 'Regression intercept.' },
  { name: 'RSQ', signature: 'RSQ([Amount], [Qty])', group: 'Statistics', description: 'R-squared of a regression.' },
  { name: 'FORECAST', signature: 'FORECAST([Amount], [Qty], 10)', group: 'Statistics', description: 'Predict a value from a linear trend.' },
  { name: 'VLOOKUP', signature: 'VLOOKUP("INV-001", [Invoice No], [Vendor])', group: 'Lookup', description: 'Find a row by a key and return another column.' },
  { name: 'XLOOKUP', signature: 'XLOOKUP("INV-001", [Invoice No], [Vendor])', group: 'Lookup', description: 'Modern lookup by a key.' },
  { name: 'TEXTBEFORE', signature: 'TEXTBEFORE([Invoice No], "-")', group: 'Text', description: 'Text before a delimiter.' },
  { name: 'TEXTAFTER', signature: 'TEXTAFTER([Invoice No], "-")', group: 'Text', description: 'Text after a delimiter.' },
]
