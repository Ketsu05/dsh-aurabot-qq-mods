// 欠账本的数据层：读写 JSON、增删改、渲染成给人看的文字。不碰 api，方便单测。

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { duePhrase, overdueDays, shortDue, ymd } from './parse.mjs'

export const DEBTS_FILE = 'debts.json'
export const DRAWS_FILE = 'draws.json'

const emptyDebts = () => ({ seq: 0, items: [] })
const emptyDraws = () => ({ seq: 0, items: [] })

async function readJson(path, fallback) {
  try {
    const text = await readFile(path, 'utf8')
    const data = JSON.parse(text)
    return data && typeof data === 'object' ? data : fallback
  } catch (error) {
    return fallback
  }
}

async function writeJson(path, data) {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, JSON.stringify(data, null, 2), 'utf8')
}

export const debtsPath = (dir) => join(dir, DEBTS_FILE)
export const drawsPath = (dir) => join(dir, DRAWS_FILE)

export const loadDebts = (dir) => readJson(debtsPath(dir), emptyDebts())
export const saveDebts = (dir, data) => writeJson(debtsPath(dir), data)
export const loadDraws = (dir) => readJson(drawsPath(dir), emptyDraws())
export const saveDraws = (dir, data) => writeJson(drawsPath(dir), data)

/** 新欠一条。due 是 Date。 */
export function addDebt(data, { who, what, due, now = new Date(), chatId = '' }) {
  const next = { seq: Number(data.seq) || 0 }
  next.seq = next.seq + 1
  const item = {
    id: next.seq,
    who: String(who).trim(),
    what: String(what).trim(),
    due: ymd(due),
    promisedAt: new Date(now).toISOString(),
    chatId: String(chatId || ''),
    status: 'open',
  }
  next.items = [...(data.items || []), item]
  return { data: next, item }
}

/** 还欠着的，按到期日升序（早的在前）。 */
export function openDebts(data) {
  return (data.items || [])
    .filter((item) => item.status === 'open')
    .sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.id - b.id)
}

/** 按人筛。who 为空就当全部。 */
export function filterByWho(items, who) {
  const key = String(who || '').trim()
  if (!key) return items
  return items.filter((item) => String(item.who).includes(key))
}

/** 清掉第 index 条（1 起，对着列表里看到的编号）。 */
export function completeDebt(data, index, now = new Date()) {
  const sorted = openDebts(data)
  const target = sorted[Number(index) - 1]
  if (!target) return { ok: false, message: `没有第 ${index} 条` }
  const items = (data.items || []).map((item) =>
    item.id === target.id ? { ...item, status: 'done', doneAt: new Date(now).toISOString() } : item)
  return { ok: true, data: { ...data, items }, item: target }
}

/** 改第 index 条：改事、改人、改到期日。 */
export function updateDebt(data, index, patch = {}, now = new Date()) {
  const sorted = openDebts(data)
  const target = sorted[Number(index) - 1]
  if (!target) return { ok: false, message: `没有第 ${index} 条` }
  const next = { ...target }
  if (patch.what != null && String(patch.what).trim()) next.what = String(patch.what).trim()
  if (patch.who != null && String(patch.who).trim()) next.who = String(patch.who).trim()
  if (patch.due instanceof Date) next.due = ymd(patch.due)
  next.updatedAt = new Date(now).toISOString()
  const items = (data.items || []).map((item) => (item.id === target.id ? next : item))
  return { ok: true, data: { ...data, items }, item: next }
}

/** 记一行画稿。 */
export function addDraw(data, { desc = '', path = '', ratio = '', now = new Date(), chatId = '' }) {
  const seq = (Number(data.seq) || 0) + 1
  const item = {
    id: seq,
    at: new Date(now).toISOString(),
    desc: String(desc || '').trim(),
    path: String(path || ''),
    ratio: String(ratio || ''),
    chatId: String(chatId || ''),
  }
  return { data: { seq, items: [...(data.items || []), item] }, item }
}

/** 最近 n 条，新的在前。 */
export function recentDraws(data, n = 5) {
  return [...(data.items || [])].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, Math.max(1, Number(n) || 5))
}

/** 关键词找人话，找说明、路径、比例。 */
export function searchDraws(data, keyword, n = 10) {
  const key = String(keyword || '').trim().toLowerCase()
  if (!key) return recentDraws(data, n)
  return [...(data.items || [])]
    .filter((item) => `${item.desc} ${item.path} ${item.ratio}`.toLowerCase().includes(key))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, Math.max(1, Number(n) || 10))
}

/** 条目裁到最近 keep 条，避免文件无限长。 */
export function trimDraws(data, keep = 500) {
  const limit = Math.max(10, Number(keep) || 500)
  const items = data.items || []
  if (items.length <= limit) return data
  return { ...data, items: items.slice(items.length - limit) }
}

const fmtDay = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '?'
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 「/欠账」那种列表。 */
export function renderList(items, now = new Date()) {
  if (!items.length) return '没欠着的。'
  const lines = items.map((item, i) => {
    const over = overdueDays(item.due, now)
    const mark = over > 0 ? ' · ' : ' · '
    return `${i + 1}. ${item.who}：${item.what}${mark}${duePhrase(item.due, now)}`
  })
  return [`还欠着 ${items.length} 条：`, ...lines, '（/清了 编号 清掉，/改 编号 新内容 改）'].join('\n')
}

/** 每天那一条汇总：按过期天数排，过期的排前面并写明欠了几天。 */
export function renderDigest(items, now = new Date()) {
  const open = openDebts({ items })
  if (!open.length) return ''
  const withDays = open.map((item) => ({ item, over: overdueDays(item.due, now) }))
    .sort((a, b) => b.over - a.over || a.item.id - b.item.id)
  const overdue = withDays.filter((x) => x.over > 0).length
  const head = overdue ? `欠账：${open.length} 条没清，${overdue} 条过期了` : `欠账：${open.length} 条没清`
  const lines = withDays.map(({ item }) => `· ${item.who}：${item.what}（${shortDue(item.due, now)}）`)
  return [head, ...lines].join('\n')
}

/** 「/画稿」那几行。 */
export function renderDraws(items) {
  if (!items.length) return '台账里还没有画稿。'
  return items.map((item) => {
    const desc = item.desc || '（无说明）'
    const bits = [`${fmtDay(item.at)} ${desc}`]
    if (item.ratio) bits.push(item.ratio)
    if (item.path) bits.push(item.path)
    return bits.join('｜')
  }).join('\n')
}

/**
 * 面板要的数据：能直接 JSON 出去，不用面板自己算日期。
 * 编号和 /欠账 看到的一致（没清的那份列表里的顺序）。
 */
export function panelState(debtData, drawData, now = new Date(), drawLimit = 30) {
  const open = openDebts(debtData)
  return {
    debts: open.map((item, i) => ({
      index: i + 1,
      who: item.who,
      what: item.what,
      due: item.due,
      over: overdueDays(item.due, now),
      phrase: shortDue(item.due, now),
    })),
    draws: recentDraws(drawData || { items: [] }, drawLimit).map((item) => ({
      at: item.at,
      desc: item.desc || '（无说明）',
      ratio: item.ratio || '',
      path: item.path || '',
    })),
    stats: {
      open: open.length,
      overdue: open.filter((item) => overdueDays(item.due, now) > 0).length,
      draws: (drawData && drawData.items ? drawData.items.length : 0),
    },
  }
}
