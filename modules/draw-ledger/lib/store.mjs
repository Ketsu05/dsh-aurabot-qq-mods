// 画账的存盘：一条一行的 jsonl，只追加。改过的记新行，旧行标作废。

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const FILE = 'draws.jsonl'

export const fileOf = (dir) => join(dir, FILE)

const pad = (n) => String(n).padStart(2, '0')

export function stamp(date = new Date()) {
  const d = new Date(date)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 一行一条；坏行直接跳过，不让一条烂数据把整本账弄挂。 */
export function parseLines(text) {
  const out = []
  for (const line of String(text || '').split(/\r?\n/u)) {
    const t = line.trim()
    if (!t) continue
    try {
      const item = JSON.parse(t)
      if (item && typeof item === 'object' && item.scene !== undefined) out.push(item)
    } catch (error) {
      // 跳过坏行
    }
  }
  return out
}

export async function loadAll(dir) {
  try {
    const text = await readFile(fileOf(dir), 'utf8')
    return parseLines(text)
  } catch (error) {
    return []
  }
}

export async function append(dir, entry) {
  await mkdir(dir, { recursive: true })
  await appendFile(fileOf(dir), JSON.stringify(entry) + '\n', 'utf8')
  return entry
}

/** 整体重写（只用于把某条标成作废）。 */
export async function rewrite(dir, items) {
  await mkdir(dir, { recursive: true })
  await writeFile(fileOf(dir), items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
}

export const nextId = (items) => (items.reduce((max, x) => Math.max(max, Number(x.id) || 0), 0) || 0) + 1

export function makeEntry({ scene, outfit = '', light = '', path = '', note = '', at = new Date(), id }) {
  return {
    id: Number(id) || 0,
    at: new Date(at).toISOString(),
    scene: String(scene).trim(),
    outfit: String(outfit || '').trim(),
    light: String(light || '').trim(),
    path: String(path || '').trim(),
    note: String(note || '').trim(),
    status: 'ok',
  }
}

/** 按日期倒序，带作废的也给你（查的时候要看得见哪版作废）。 */
export function sorted(items) {
  return [...items].sort((a, b) => String(b.at).localeCompare(String(a.at)) || Number(b.id) - Number(a.id))
}

/** 关键词查：空格分开，全部命中才算（画面 / 衣服 / 光 / 备注 / 路径）。 */
export function search(items, keyword, limit = 5) {
  const keys = String(keyword || '').trim().toLowerCase().split(/\s+/u).filter(Boolean)
  if (!keys.length) return sorted(items).slice(0, limit)
  return sorted(items).filter((item) => {
    const hay = `${item.scene} ${item.outfit} ${item.light} ${item.note} ${item.path}`.toLowerCase()
    return keys.every((k) => hay.includes(k))
  }).slice(0, limit)
}

/** 某套衣服画过的所有。 */
export function byOutfit(items, outfit, limit = 50) {
  const key = String(outfit || '').trim().toLowerCase()
  if (!key) return []
  return sorted(items).filter((item) => String(item.outfit).toLowerCase().includes(key)).slice(0, limit)
}

const day = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '?'
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 一条一行的人话：#3 12-02 巷子里的雨夜｜白衬衫+黑高腰裙｜右侧低暖灯｜C:/p/1.png */
export function line(item, { withId = true } = {}) {
  const bits = []
  if (withId) bits.push(`#${item.id}`)
  bits.push(day(item.at))
  bits.push(item.scene || '（没写画面）')
  if (item.outfit) bits.push(item.outfit)
  if (item.light) bits.push(item.light)
  if (item.path) bits.push(item.path)
  const body = bits.join('｜')
  return item.status === 'void' ? `${body}（作废）` : body
}

export function renderList(items) {
  if (!items.length) return '画账里还没有。'
  return items.map((x) => line(x)).join('\n')
}
