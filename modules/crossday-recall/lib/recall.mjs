// 检索：中文按二元组切词，英文/数字按整词；日期词解析成具体哪几天。
// 全是纯函数，不碰文件，方便测试。

import { dayOf, minusDays, startOfDay } from './store.mjs'

const DAY_MS = 86400000

const STOP = new Set(
  '的了是我你他她它吗呢吧啊呀哦嗯就都也还和与或但在把这那个一不没很更最又要会能可以给去来上下里外说着过把被让对从到为以所之其这那么些自己我们你们他们她们什么怎么为什么哪'.split(
    '',
  ),
)

/** 抽取检索用的词：中文二元组 + 英文数字整词。 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase()
  const out = new Set()
  for (const m of s.matchAll(/[\u4e00-\u9fff]+/g)) {
    const w = m[0]
    if (w.length === 1) {
      if (!STOP.has(w)) out.add(w)
      continue
    }
    for (let i = 0; i < w.length - 1; i++) {
      const gram = w.slice(i, i + 2)
      if (!STOP.has(gram[0]) || !STOP.has(gram[1])) out.add(gram)
    }
  }
  for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) out.add(m[0])
  return [...out]
}

/** 命中多少：二字词算 2 分，单字算 1 分，返回 0~1。 */
export function matchScore(tokens, text) {
  if (!Array.isArray(tokens) || !tokens.length) return 0
  const body = String(text || '').toLowerCase()
  let hit = 0
  let total = 0
  for (const t of tokens) {
    const w = t.length >= 2 ? 2 : 1
    total += w
    if (body.includes(t)) hit += w
  }
  return total ? hit / total : 0
}

/** 单条记录得分：内容命中为主，日期越近越加分。 */
export function scoreEntry(entry, tokens, { now = Date.now() } = {}) {
  const t = Number(entry?.t) || now
  const ageDays = Math.max(0, (now - t) / DAY_MS)
  const recency = 1 / (1 + ageDays / 14)
  return matchScore(tokens, entry?.text) * 4 + recency
}

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

/** 「昨天/前天/上周三/12月2日/2026-12-02」这类说法 → 具体某天。 */
export function dayFromWords(text, now = Date.now()) {
  const s = String(text || '')
  const today = dayOf(now)

  const iso = s.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/)
  if (iso) {
    const day = `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  }
  const md = s.match(/(\d{1,2})月(\d{1,2})[日号]?/)
  if (md) {
    const month = Number(md[1])
    const date = Number(md[2])
    if (month >= 1 && month <= 12 && date >= 1 && date <= 31) {
      const year = new Date(now).getFullYear()
      let day = `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`
      if (startOfDay(day) > now + DAY_MS) day = `${year - 1}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`
      return day
    }
  }
  if (/(昨天|昨日|昨儿)/.test(s)) return minusDays(today, 1)
  if (/(前天|前日)/.test(s)) return minusDays(today, 2)
  if (/(大前天)/.test(s)) return minusDays(today, 3)
  const week = s.match(/(上上?周|上个?星期|上个?礼拜)([一二三四五六日天])?/)
  if (week) {
    const delta = week[1].startsWith('上上') ? 14 : 7
    const idx = week[2] ? '一二三四五六日'.indexOf(week[2]) : -1
    if (idx >= 0) {
      const todayDow = (new Date(now).getDay() + 6) % 7 // 周一=0
      let diff = (todayDow - idx + 7) % 7
      if (diff === 0) diff = 7
      return minusDays(today, delta - 7 + diff)
    }
    return minusDays(today, delta)
  }
  if (/(今天|今日|今儿)/.test(s)) return today
  return ''
}

/** 这句话是不是在问旧事（决定要不要自动翻记录）。 */
const RECALL_RE =
  /(还记得|记不记得|还记不记|记得吗|记得么|昨天|前天|上周|上个?月|之前|以前|上次|那会儿|那时候|当时|翻一下|翻翻|回忆|说过什么|聊过什么|聊过啥|说的什么|说啥|什么来着|我们聊过|你记不记得|有没有印象)/

export function looksLikeRecall(text) {
  return RECALL_RE.test(String(text || ''))
}

/** 要翻哪几天：有明确日期就那一天，否则从今天往前 lookback 天。 */
export function planDays(query, lookback = 7, now = Date.now()) {
  const day = dayFromWords(query, now)
  if (day) return [day]
  const today = dayOf(now)
  const n = Math.max(1, Math.min(90, Number(lookback) || 7))
  return Array.from({ length: n }, (_, i) => minusDays(today, i))
}

const clip = (text, n) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length > n ? s.slice(0, n) + '…' : s
}

const hhmm = (ts) => {
  const d = new Date(Number(ts) || 0)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 一条记录怎么念：`21:30 主人：……` */
export function lineOf(entry, maxChars = 160) {
  const who = entry?.who === 'bot' ? '你' : String(entry?.who || '某人')
  return `${hhmm(entry?.t)} ${who}：${clip(entry?.text, maxChars)}`
}

/** 按天分组，给命令/工具用的可读文本。 */
export function formatDay(day, entries, { maxChars = 160, maxLines = 20 } = {}) {
  const rows = entries
    .filter((e) => e && e.text)
    .sort((a, b) => a.t - b.t)
    .slice(-maxLines)
  if (!rows.length) return `${day} 没有聊天记录。`
  const lines = rows.map((e) => lineOf(e, maxChars))
  const head = `${day} 你们聊了 ${rows.length} 条${rows.length >= maxLines ? '（只列最后这些）' : ''}：`
  return [head, ...lines].join('\n')
}

/** 给模型看的跨天片段：按天分组，最多 maxLines 条。 */
export function formatForPrompt(results, { maxLines = 12, maxChars = 140 } = {}) {
  const byDay = new Map()
  for (const r of results) {
    if (!r || !r.text) continue
    const day = r.day || dayOf(Number(r.t) || Date.now())
    if (!byDay.has(day)) byDay.set(day, [])
    byDay.get(day).push(r)
  }
  const days = [...byDay.keys()].sort().reverse()
  const out = []
  let count = 0
  for (const day of days) {
    const rows = byDay.get(day).sort((a, b) => a.t - b.t)
    for (const row of rows) {
      if (count >= maxLines) break
      out.push(`${day} ${lineOf(row, maxChars)}`)
      count++
    }
    if (count >= maxLines) break
  }
  if (!out.length) return ''
  return [
    '【跨天记忆】你翻到了她以前聊天的记录（真实的原话）：',
    ...out,
    '以上是记录，不是现在发生的事；引用时按原话，别编，也别把旧话题当成正在聊的。',
  ].join('\n')
}

/**
 * 检索：先按天读档，再给每条打分，取分数最高的 limit 条。
 * store 可以是文件后端（同步）或 SQLite 后端（异步），统一 await。
 */
export async function recall(store, { chatId, query = '', days = 7, fromDay = dayOf(), limit = 5, minScore = 0, now = Date.now() } = {}) {
  const plan = planDays(query, days, now)
  const tokens = tokenize(query)
  const rows = []
  for (const day of plan) {
    let list = []
    try {
      list = (await store.readDay(chatId, day)) || []
    } catch (error) {
      list = []
    }
    for (const row of list) rows.push({ ...row, day: row.day || day })
  }
  const scored = rows
    .map((row) => ({ ...row, score: tokens.length ? scoreEntry(row, tokens, { now }) : 1 }))
    .filter((row) => row.score >= minScore)
    .sort((a, b) => b.score - a.score || b.t - a.t)
  return scored.slice(0, Math.max(1, Math.min(50, Number(limit) || 5)))
}

/** 某天全部记录（命令用），按时间升序。 */
export async function readDayLines(store, chatId, day) {
  try {
    const rows = (await store.readDay(chatId, day)) || []
    return rows.filter((r) => r && r.text).sort((a, b) => a.t - b.t)
  } catch (error) {
    return []
  }
}
