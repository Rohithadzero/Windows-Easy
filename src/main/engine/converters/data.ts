import { promises as fs } from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import * as yaml from 'js-yaml'
import { XMLBuilder, XMLParser } from 'fast-xml-parser'
import { baseOf, extOf, uniquePath } from '../util'
import type { Ctx } from '../types'
import { convertWithLibreOffice } from './office'

type Row = Record<string, unknown>
type Sheets = { name: string; rows: Row[] }[]

const TABULAR_IN = new Set(['csv', 'tsv', 'xlsx', 'xls', 'ods'])

/** Flatten nested objects into dotted keys so they fit in a table. */
function flatten(obj: unknown, prefix = '', out: Row = {}): Row {
  if (obj === null || typeof obj !== 'object') {
    out[prefix || 'value'] = obj
    return out
  }
  if (Array.isArray(obj) && obj.every((v) => v === null || typeof v !== 'object')) {
    out[prefix || 'value'] = obj.join(', ')
    return out
  }
  for (const [k, v] of Object.entries(obj as Row)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v !== null && typeof v === 'object') flatten(v, key, out)
    else out[key] = v
  }
  return out
}

/** Turn arbitrary JSON/YAML/XML data into one or more tables. */
function toSheets(data: unknown): Sheets {
  const asRows = (v: unknown): Row[] => (Array.isArray(v) ? v.map((x) => flatten(x)) : [flatten(v)])
  if (Array.isArray(data)) return [{ name: 'Sheet1', rows: asRows(data) }]
  if (data && typeof data === 'object') {
    const entries = Object.entries(data as Row)
    // { users: [...], orders: [...] } → a sheet per array
    const arrays = entries.filter(([, v]) => Array.isArray(v) && (v as unknown[]).some((x) => x && typeof x === 'object'))
    if (arrays.length) return arrays.map(([k, v]) => ({ name: k.slice(0, 31), rows: asRows(v) }))
    // single wrapper object (common for XML: { root: { item: [...] } })
    if (entries.length === 1 && entries[0][1] && typeof entries[0][1] === 'object') return toSheets(entries[0][1])
  }
  return [{ name: 'Sheet1', rows: asRows(data) }]
}

function sheetsFromWorkbook(wb: XLSX.WorkBook): Sheets {
  return wb.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json<Row>(wb.Sheets[name], { defval: '' }) }))
}

function workbookFromSheets(sheets: Sheets): XLSX.WorkBook {
  const wb = XLSX.utils.book_new()
  for (const s of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s.rows), s.name || 'Sheet1')
  return wb
}

async function read(input: string): Promise<{ sheets?: Sheets; tree?: unknown; wb?: XLSX.WorkBook }> {
  const ext = extOf(input)
  if (TABULAR_IN.has(ext)) {
    const buf = await fs.readFile(input)
    const wb =
      ext === 'csv' || ext === 'tsv'
        ? XLSX.read(buf.toString('utf8').replace(/^﻿/, ''), { type: 'string', FS: ext === 'tsv' ? '\t' : undefined, raw: false })
        : XLSX.read(buf, { type: 'buffer', cellDates: true })
    return { wb, sheets: sheetsFromWorkbook(wb) }
  }
  const text = (await fs.readFile(input, 'utf8')).replace(/^﻿/, '')
  if (ext === 'json') return { tree: JSON.parse(text) }
  if (ext === 'yaml' || ext === 'yml') return { tree: yaml.load(text) }
  if (ext === 'xml') return { tree: new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' }).parse(text) }
  throw new Error(`Unsupported data format: .${ext}`)
}

const treeOf = (src: { sheets?: Sheets; tree?: unknown }) => {
  if (src.tree !== undefined) return src.tree
  const s = src.sheets!
  return s.length === 1 ? s[0].rows : Object.fromEntries(s.map((x) => [x.name, x.rows]))
}

export async function convertData(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  if (fmt === 'pdf') return convertWithLibreOffice(input, 'pdf', ctx)
  const src = await read(input)
  ctx.progress(0.5)
  const dir = ctx.outDir ?? path.dirname(input)
  const name = baseOf(input)
  const write = async (ext: string, data: string | Buffer, suffix = '') => {
    const out = await uniquePath(dir, name + suffix, ext)
    await fs.writeFile(out, data)
    return out
  }
  const sheets = src.sheets ?? toSheets(src.tree)

  switch (fmt) {
    case 'csv':
    case 'tsv': {
      const sep = fmt === 'tsv' ? '\t' : ','
      const nonEmpty = sheets.filter((s) => s.rows.length)
      const list = nonEmpty.length ? nonEmpty : sheets.slice(0, 1)
      const outs: string[] = []
      for (const s of list) {
        const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(s.rows), { FS: sep })
        // BOM so Excel opens UTF-8 correctly
        outs.push(await write(fmt, '﻿' + csv, list.length > 1 ? ` - ${s.name}` : ''))
      }
      return outs
    }
    case 'xlsx': {
      const wb = workbookFromSheets(sheets)
      return [await write('xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer)]
    }
    case 'json':
      return [await write('json', JSON.stringify(treeOf(src), null, 2))]
    case 'yaml':
    case 'yml':
      return [await write('yaml', yaml.dump(treeOf(src), { lineWidth: 120, noRefs: true }))]
    case 'xml': {
      let tree = treeOf(src)
      if (Array.isArray(tree)) tree = { rows: { row: tree } }
      else if (tree && typeof tree === 'object' && Object.keys(tree).length !== 1) tree = { root: tree }
      const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@', format: true, indentBy: '  ' })
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + builder.build(sanitizeXmlKeys(tree))
      return [await write('xml', xml)]
    }
  }
  throw new Error(`Can't convert to .${fmt}`)
}

/** XML element names can't contain spaces or start with digits. */
function sanitizeXmlKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sanitizeXmlKeys)
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(
      Object.entries(v as Row).map(([k, x]) => [k.startsWith('@') ? k : k.replace(/[^\w.-]/g, '_').replace(/^(\d)/, '_$1') || '_', sanitizeXmlKeys(x)])
    )
  }
  return v
}
