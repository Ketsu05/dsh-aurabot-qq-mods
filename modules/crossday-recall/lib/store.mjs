// 日档存储：按 <root>/<chat>/<YYYY-MM-DD>.jsonl 一行一条。
// 只做文件读写，不碰插件内部对象；root 由调用方每轮现算（设置改了不用重载）。

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86400000

const pad = (n) => String(n).padStart(2, '0')

/** 本地时区的 YYYY-MM-DD。 */
export function dayOf(ts = Date.now()) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 某天 0 点的本地时间戳。 */
export function startOfDay(day) {
  const [y, m, d] = String(day).split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

export function minusDays(day, n) {
  return dayOf(startOfDay(day) - n * DAY_MS)
}

/** chatId 里会有冒号，换成下划线当目录名。 */
export function chatKey(chatId) {
  return String(chatId || '').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'unknown'
}

export function chatIdOfKey(key) {
  const s = String(key || '')
  if (s.startsWith('private_')) return 'private:' + s.slice('private_'.length)
  if (s.startsWith('group_')) return 'group:' + s.slice('group_'.length)
  return s
}

export function normalizeRow(row) {
  if (!row || typeof row !== 'object') return null
  const text = String(row.text || '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const chatId = String(row.chatId || '')
  if (!chatId || chatId.startsWith('system:')) return null
  const t = Number(row.t)
  if (!Number.isFinite(t) || t <= 0) return null
  const who = String(row.who || '').trim() || '某人'
  return {
    t,
    day: dayOf(t),
    who,
    uid: row.uid === undefined || row.uid === null ? '' : String(row.uid),
    text: text.slice(0, 500),
  }
}

function readJsonl(file) {
  if (!existsSync(file)) return []
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    return []
  }
  const out = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row.text === 'string' && Number.isFinite(Number(row.t))) out.push(row)
    } catch (error) {
      // 半行（写到一半断电）跳过，不拖垮整天的档
    }
  }
  return out
}

/**
 * 文件后端。root 传函数，每次现算，改设置不用重载模块。
 * @param {{ root: () => string, keepDays: () => number, log?: object }} opts
 */
export function createFileStore({ root, keepDays, log }) {
  const dirOf = (chatId) => join(root(), chatKey(chatId))
  const fileOf = (chatId, day) => join(dirOf(chatId), `${day}.jsonl`)

  function append(row) {
    const item = normalizeRow(row)
    if (!item) return null
    const dir = dirOf(row.chatId)
    mkdirSync(dir, { recursive: true })
    appendFileSync(fileOf(row.chatId, item.day), JSON.stringify(item) + '\n', 'utf8')
    return { file: fileOf(row.chatId, item.day), item }
  }

  function readDay(chatId, day) {
    if (!DAY_RE.test(String(day))) return []
    return readJsonl(fileOf(chatId, day))
  }

  /** 某个聊天有哪些天的档（升序）。 */
  function listDays(chatId) {
    const dir = dirOf(chatId)
    if (!existsSync(dir)) return []
    try {
      return readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl') && DAY_RE.test(name.slice(0, 10)))
        .map((name) => name.slice(0, 10))
        .sort()
    } catch (error) {
      return []
    }
  }

  /** 存过哪些聊天。 */
  function listChats() {
    const dir = root()
    if (!existsSync(dir)) return []
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort()
    } catch (error) {
      return []
    }
  }

  /** 从 fromDay（含）起往前 days 天，按时间升序拼起来。 */
  function readRange(chatId, days, fromDay = dayOf()) {
    const out = []
    const n = Math.max(1, Math.min(400, Number(days) || 1))
    for (let i = 0; i < n; i++) {
      for (const row of readDay(chatId, minusDays(fromDay, i))) out.push({ ...row, day: row.day || minusDays(fromDay, i) })
    }
    return out.sort((a, b) => a.t - b.t)
  }

  function cleanup(now = Date.now()) {
    const days = Number(keepDays()) || 0
    if (days <= 0) return { removed: 0, keptDays: days }
    const cutoff = dayOf(now - days * DAY_MS)
    let removed = 0
    for (const key of listChats()) {
      const dir = join(root(), key)
      let names = []
      try {
        names = readdirSync(dir)
      } catch (error) {
        continue
      }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue
        const day = name.slice(0, 10)
        if (!DAY_RE.test(day) || day >= cutoff) continue
        try {
          rmSync(join(dir, name))
          removed++
        } catch (error) {
          log?.warn?.(`清理旧档失败：${name} ${error.message}`)
        }
      }
      try {
        if (!readdirSync(dir).length) rmSync(dir, { recursive: true })
      } catch (error) {
        // 目录删不掉就算了，下次再试
      }
    }
    return { removed, cutoff }
  }

  function stats() {
    const chats = listChats()
    let files = 0
    let bytes = 0
    let days = 0
    const oldest = []
    for (const key of chats) {
      const dir = join(root(), key)
      let names = []
      try {
        names = readdirSync(dir)
      } catch (error) {
        continue
      }
      const ds = names.filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, 10)).filter((d) => DAY_RE.test(d))
      files += ds.length
      days += ds.length
      for (const d of ds.sort()) oldest.push(d)
      try {
        for (const n of names) bytes += statSync(join(dir, n)).size
      } catch (error) {
        // 统计失败不影响主流程
      }
    }
    oldest.sort()
    return { kind: 'jsonl', root: root(), chats: chats.length, files, days, bytes, from: oldest[0] || '', to: oldest[oldest.length - 1] || '' }
  }

  return { kind: 'jsonl', append, readDay, listDays, listChats, readRange, cleanup, stats }
}

/**
 * SQLite 后端（可选）：一个文件、一个表，按 (chat, t, text) 去重。
 * 用 Node 自带的 node:sqlite，动态 import；老 Node 没有这个模块时由调用方降级。
 * @param {{ file: () => string, keepDays: () => number, log?: object }} opts
 */
export function createSqliteStore({ file, keepDays, log }) {
  let db = null
  let DatabaseSync = null
  let current = ''

  async function open() {
    const target = file()
    if (!target) throw new Error('dbPath 是空的')
    if (db && current === target) return db
    if (db) {
      try {
        db.close()
      } catch (error) {
        // 关不上就算了
      }
      db = null
    }
    if (!DatabaseSync) {
      const sqlite = await import('node:sqlite')
      DatabaseSync = sqlite.DatabaseSync
    }
    const { dirname } = await import('node:path')
    mkdirSync(dirname(target), { recursive: true })
    db = new DatabaseSync(target)
    db.exec(`
      CREATE TABLE IF NOT EXISTS entries (
        chat TEXT NOT NULL,
        day TEXT NOT NULL,
        t INTEGER NOT NULL,
        who TEXT,
        uid TEXT,
        text TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_entries_unique ON entries(chat, t, text);
      CREATE INDEX IF NOT EXISTS idx_entries_day ON entries(chat, day);
    `)
    current = target
    return db
  }

  async function append(row) {
    const item = normalizeRow(row)
    if (!item) return null
    const d = await open()
    const chat = String(row.chatId)
    d.prepare('INSERT OR IGNORE INTO entries (chat, day, t, who, uid, text) VALUES (?, ?, ?, ?, ?, ?)').run(
      chat,
      item.day,
      item.t,
      item.who,
      item.uid,
      item.text,
    )
    return { item }
  }

  async function readDay(chatId, day) {
    if (!DAY_RE.test(String(day))) return []
    const d = await open()
    return d.prepare('SELECT t, who, uid, text FROM entries WHERE chat = ? AND day = ? ORDER BY t').all(String(chatId), String(day))
  }

  async function listDays(chatId) {
    const d = await open()
    return d
      .prepare('SELECT DISTINCT day FROM entries WHERE chat = ? ORDER BY day')
      .all(String(chatId))
      .map((r) => String(r.day))
  }

  async function listChats() {
    const d = await open()
    return d.prepare('SELECT DISTINCT chat FROM entries ORDER BY chat').all().map((r) => String(r.chat))
  }

  async function readRange(chatId, days, fromDay = dayOf()) {
    const d = await open()
    const n = Math.max(1, Math.min(400, Number(days) || 1))
    const from = minusDays(fromDay, n - 1)
    return d
      .prepare('SELECT t, day, who, uid, text FROM entries WHERE chat = ? AND day >= ? ORDER BY t')
      .all(String(chatId), from)
  }

  async function cleanup(now = Date.now()) {
    const days = Number(keepDays()) || 0
    if (days <= 0) return { removed: 0, keptDays: days }
    const cutoff = dayOf(now - days * DAY_MS)
    const d = await open()
    const info = d.prepare('DELETE FROM entries WHERE day < ?').run(String(cutoff))
    return { removed: Number(info.changes) || 0, cutoff }
  }

  async function stats() {
    const d = await open()
    const row = d.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT chat) AS c, COUNT(DISTINCT day) AS ds, MIN(day) AS f, MAX(day) AS l FROM entries').get()
    return {
      kind: 'sqlite',
      file: file(),
      chats: Number(row?.c) || 0,
      files: Number(row?.ds) || 0,
      days: Number(row?.ds) || 0,
      entries: Number(row?.n) || 0,
      from: row?.f || '',
      to: row?.l || '',
    }
  }

  function close() {
    if (db) {
      try {
        db.close()
      } catch (error) {
        log?.warn?.(`关数据库失败：${error.message}`)
      }
      db = null
    }
  }

  return { kind: 'sqlite', append, readDay, listDays, listChats, readRange, cleanup, stats, close }
}
