// 日志读取：只读插件自己写的 aurabot-YYYY-MM-DD.log，不修改、不删除。
// 日志行的格式由插件 src/core/logger.js 决定：`2026-12-01 18:13:00 [debug] [snowluma] 正文`，
// 「她说了什么」再嵌一层 SnowLuma 的 OneBot 行：`… [OneBot] 私聊 123456 | 发送：正文`。
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LINE = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2}) \[([a-z]+)\] \[([^\]]+)\] ?([\s\S]*)$/
const SEND = /\[OneBot\]\s*(私聊|群聊|群消息|群)\s*(\d+)\s*\|\s*发送：([\s\S]*)$/
const DAY_FILE = /^aurabot-(\d{4}-\d{2}-\d{2})\.log$/

/** 日志目录里有哪些天（升序）。 */
export function logDays(dir) {
  try {
    return readdirSync(dir)
      .map((name) => (name.match(DAY_FILE) || [])[1])
      .filter(Boolean)
      .sort()
  } catch (error) {
    return []
  }
}

export function logFileOf(dir, day) {
  return join(dir, `aurabot-${day}.log`)
}

/** 把一行日志拆成结构化记录；不是日志行（比如 SnowLuma 自己的多行输出）返回 null。 */
export function parseLine(line) {
  const m = String(line || '').match(LINE)
  if (!m) return null
  const [, day, hh, mm, ss, level, area, text] = m
  const t = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), Number(hh), Number(mm), Number(ss)).getTime()
  return { day, t, level, area, text }
}

/**
 * 把日志里夹带的脚手架痕迹去掉再判断。
 * `<future-mark …></future-mark>` 是调试用的流式标记，不该算进「她说了什么」。
 */
export function cleanText(text) {
  return String(text == null ? '' : text)
    .replace(/<future-mark\b[^>]*>(?:<\/future-mark>)?/g, '')
    .replace(/<\/(?:future-mark|voice|sticker)>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** 一行日志是不是「她发出去的话」。是的话给出会话和正文。 */
export function parseSend(log) {
  if (!log || !log.text) return null
  const m = log.text.match(SEND)
  if (!m) return null
  const kind = m[1] === '私聊' ? 'private' : 'group'
  return {
    t: log.t,
    day: log.day,
    level: log.level,
    area: log.area,
    chatId: `${kind}:${m[2]}`,
    text: cleanText(m[3]),
  }
}

/**
 * 读一天的日志，只取需要的部分（默认只读文件尾部，避免几 MB 的日志全塞进内存）。
 * @param {string} dir 日志目录
 * @param {string} day YYYY-MM-DD
 * @param {{ tailBytes?: number }} [opts]
 */
export function readDay(dir, day, opts = {}) {
  const file = logFileOf(dir, day)
  if (!existsSync(file)) return { day, file, missing: true, lines: [], sends: [], problems: [] }
  const tailBytes = Math.max(64 * 1024, Number(opts.tailBytes) || 2 * 1024 * 1024)
  let text = ''
  try {
    const size = statSync(file).size
    const start = Math.max(0, size - tailBytes)
    const buf = Buffer.alloc(Math.max(0, size - start))
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, buf.length, start)
    } finally {
      closeSync(fd)
    }
    text = buf.toString('utf8')
    if (start > 0) text = text.slice(text.indexOf('\n') + 1) // 首行可能被切断，丢掉
  } catch (error) {
    return { day, file, missing: false, error: String(error?.message || error), lines: [], sends: [], problems: [] }
  }
  const lines = []
  const sends = []
  const problems = []
  for (const raw of text.split('\n')) {
    const log = parseLine(raw)
    if (!log) continue
    lines.push(log)
    if (log.level === 'warn' || log.level === 'error') problems.push(log)
    const send = parseSend(log)
    if (send) sends.push(send)
  }
  return { day, file, missing: false, lines, sends, problems }
}

/** 一个时间点附近（毫秒）后台报过的 warning / error。 */
export function problemsNear(problems, t, windowMs = 60_000) {
  const w = Math.max(0, Number(windowMs) || 0)
  return (problems || []).filter((p) => Math.abs(Number(p.t) - Number(t)) <= w)
}
