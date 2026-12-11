import { cp, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const out = path.join(root, 'public', 'ocr')
const assets = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm', 'tesseract-core-simd-lstm.wasm'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
]

await mkdir(out, { recursive: true })
for (const [from, to] of assets) {
  const source = path.join(root, from)
  const target = path.join(out, to)
  try {
    const info = await stat(source)
    if (!info.isFile()) throw new Error('not a file')
    await cp(source, target)
  } catch {
    console.error(`[ocr] Missing ${from}. Run npm install before building.`)
    process.exitCode = 1
  }
}
