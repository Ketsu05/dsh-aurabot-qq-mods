// 跨天记忆：把每天的聊天存成日档，问「昨天还记得什么」时按日期和关键词翻出原话。
// 入口只放定义和接线，存储与检索分别放在 lib/store.mjs、lib/recall.mjs。

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createFileStore, createSqliteStore, dayOf, DAY_RE, minusDays, normalizeRow } from './lib/store.mjs'
import {
  dayFromWords,
  formatDay,
  formatForPrompt,
  looksLikeRecall,
  planDays,
  readDayLines,
  recall,
  scoreEntry,
  tokenize,
} from './lib/recall.mjs'

const DAY_MS = 86400000
const MAX_IMPORT_FILES = 400

const toInt = (value, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const clip = (text, n) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  return s.length > n ? s.slice(0, n) + '…' : s
}

export default {
  id: 'crossday-recall',
  name: '跨天记忆',
  version: '1.0.0',
  api: 1,

  defaults: {
    enabled: true,
    storeDir: '',
    keepDays: 90,
    dbPath: '',
    scope: 'owner',
    injectPrompt: true,
    lookbackDays: 7,
    maxResults: 5,
    promptLines: 12,
    importChatlog: true,
    importDays: 30,
  },

  settings: [
    { key: 'enabled', label: '开着跨天记忆', type: 'switch', hint: '关了就既不记也不翻' },
    { key: 'storeDir', label: '日档目录', type: 'text', hint: '留空 = 模块数据目录下的 archive/' },
    { key: 'keepDays', label: '保留天数', type: 'number', min: 0, max: 3650, hint: '0 = 永久保留；清理只在启动和每 6 小时跑一次' },
    { key: 'dbPath', label: '改用 SQLite 文件', type: 'text', hint: '留空 = 每天一个 .jsonl；填 .sqlite 路径就全放一个库（自动注入只在 jsonl 模式下生效）' },
    { key: 'scope', label: '记哪些聊天', type: 'text', hint: 'owner = 只记主人私聊；all = 私聊和群聊都记' },
    { key: 'injectPrompt', label: '她问到过去时自动翻', type: 'switch', hint: '关掉也还能用 /记忆 命令和 crossday_recall 工具' },
    { key: 'lookbackDays', label: '默认往前翻几天', type: 'number', min: 1, max: 90 },
    { key: 'maxResults', label: '每次翻几条', type: 'number', min: 1, max: 20 },
    { key: 'promptLines', label: '塞进上下文最多几行', type: 'number', min: 1, max: 40 },
    { key: 'importChatlog', label: '启动时导入插件聊天流水', type: 'switch', hint: '第一次装可以把之前的档补进来，导入过的不重复导' },
    { key: 'importDays', label: '导入往前多少天', type: 'number', min: 1, max: 365 },
  ],

  setup(api) {
    const cfg = () => {
      const s = api.settings() || {}
      return {
        enabled: s.enabled !== false,
        storeDir: String(s.storeDir || '').trim(),
        keepDays: clamp(toInt(s.keepDays, 90), 0, 3650),
        dbPath: String(s.dbPath || '').trim(),
        scope: String(s.scope || 'owner').trim().toLowerCase() === 'all' ? 'all' : 'owner',
        injectPrompt: s.injectPrompt !== false,
        lookbackDays: clamp(toInt(s.lookbackDays, 7), 1, 90),
        maxResults: clamp(toInt(s.maxResults, 5), 1, 20),
        promptLines: clamp(toInt(s.promptLines, 12), 1, 40),
        importChatlog: s.importChatlog !== false,
        importDays: clamp(toInt(s.importDays, 30), 1, 365),
      }
    }

    // ---------- 状态与小工具 ----------

    const stateFile = () => join(api.dataDir(), 'state.json')
    function loadState() {
      try {
        const raw = JSON.parse(readFileSync(stateFile(), 'utf8'))
        return {
          ownerChats: Array.isArray(raw?.ownerChats) ? raw.ownerChats.map(String) : [],
          imported: Array.isArray(raw?.imported) ? raw.imported.map(String) : [],
        }
      } catch (error) {
        return { ownerChats: [], imported: [] }
      }
    }
    const state = loadState()
    function saveState() {
      try {
        mkdirSync(api.dataDir(), { recursive: true })
        writeFileSync(stateFile(), JSON.stringify(state), 'utf8')
      } catch (error) {
        api.log.warn(`存状态失败：${error.message}`)
      }
    }

    let fileStore = null
    let sqliteStore = null
    function storeOf() {
      const c = cfg()
      if (c.dbPath) {
        if (!sqliteStore) {
          sqliteStore = createSqliteStore({
            file: () => cfg().dbPath,
            keepDays: () => cfg().keepDays,
            log: api.log,
          })
        }
        return sqliteStore
      }
      if (!fileStore) {
        fileStore = createFileStore({
          root: () => cfg().storeDir || join(api.dataDir(), 'archive'),
          keepDays: () => cfg().keepDays,
          log: api.log,
        })
      }
      return fileStore
    }

    const isPrivate = (chatId) => String(chatId || '').startsWith('private:')
    const isSystem = (chatId) => String(chatId || '').startsWith('system:')

    /** 这条流水要不要记：总开关、范围、去掉后台会话和空话。 */
    function keepRow(row) {
      const c = cfg()
      if (!c.enabled) return false
      if (!row || row.forgottenAt) return false
      const item = normalizeRow(row)
      if (!item) return false
      const chatId = String(row.chatId)
      if (isSystem(chatId)) return false
      if (c.scope === 'all') return true
      if (!isPrivate(chatId)) return false
      if (row.who !== 'bot') {
        if (!state.ownerChats.includes(chatId)) {
          state.ownerChats.push(chatId)
          saveState()
        }
        return true
      }
      return state.ownerChats.includes(chatId)
    }

    function remember(row) {
      try {
        const result = storeOf().append(row)
        if (result && result.then) {
          result.catch((error) => api.log.warn(`写日档失败：${error.message}`))
        }
      } catch (error) {
        api.log.warn(`写日档失败：${error.message}`)
      }
    }

    // ---------- 落盘 ----------

    api.on('chat/log', (row) => {
      if (!keepRow(row)) return
      remember(row)
    })

    // ---------- 自动翻 ----------

    function pickSync(chatId, query, c) {
      if (fileStore === null && c.dbPath) return []
      const store = storeOf()
      if (typeof store.readDay !== 'function' || store.kind !== 'jsonl') return []
      const plan = planDays(query, c.lookbackDays)
      const tokens = tokenize(query)
      const rows = []
      for (const day of plan) {
        for (const row of store.readDay(chatId, day)) rows.push({ ...row, day: row.day || day })
      }
      if (!rows.length) return []
      const scored = rows.map((row) => ({ ...row, score: tokens.length ? scoreEntry(row, tokens) : 1 }))
      scored.sort((a, b) => b.score - a.score || b.t - a.t)
      return scored.slice(0, c.maxResults)
    }

    api.on('prompt', (content, info) => {
      const c = cfg()
      if (!c.enabled || !c.injectPrompt) return
      if (!Array.isArray(content)) return
      const chatId = String(info?.chat?.chatId || '')
      if (!chatId || isSystem(chatId)) return
      const query = String(info?.queryText || '')
      if (!looksLikeRecall(query)) return
      let picked = []
      try {
        picked = pickSync(chatId, query, c)
      } catch (error) {
        api.log.warn(`翻旧档失败：${error.message}`)
      }
      if (!picked.length) return
      const text = formatForPrompt(picked, { maxLines: c.promptLines })
      if (text) content.push({ type: 'text', text })
    })

    // ---------- 导入插件的聊天流水 ----------

    function chatlogDir() {
      return resolve(api.dataDir(), '..', '..', 'chatlog')
    }

    function importableRows(days, scope) {
      const dir = chatlogDir()
      if (!existsSync(dir)) return []
      let names = []
      try {
        names = readdirSync(dir)
          .filter((name) => name.endsWith('.jsonl') && DAY_RE.test(name.slice(0, 10)))
          .sort()
          .slice(-Math.min(MAX_IMPORT_FILES, days))
      } catch (error) {
        return []
      }
      const rows = []
      for (const name of names) {
        let raw = ''
        try {
          raw = readFileSync(join(dir, name), 'utf8')
        } catch (error) {
          continue
        }
        for (const line of raw.split('\n')) {
          if (!line.trim()) continue
          let row = null
          try {
            row = JSON.parse(line)
          } catch (error) {
            continue
          }
          if (!row || !row.chatId || !row.text) continue
          if (scope === 'owner') {
            if (!String(row.chatId).startsWith('private:')) continue
            if (String(row.chatId) === 'private:' && row.who === 'bot') continue
            if (row.who !== 'bot' && !state.ownerChats.includes(String(row.chatId))) {
              state.ownerChats.push(String(row.chatId))
            }
          }
          const normalized = normalizeRow({ ...row, t: Number(row.t) })
          if (!normalized) continue
          rows.push(row)
        }
      }
      return rows
    }

    async function importHistory(verbose = false) {
      const c = cfg()
      if (!c.importChatlog) return verbose ? '导入开关关着，没导。' : ''
      const rows = importableRows(c.importDays, c.scope)
      if (!rows.length) return verbose ? '插件聊天流水里没东西可导。' : ''
      let added = 0
      for (const row of rows) {
        const key = `${dayOf(Number(row.t))}|${String(row.chatId)}|${Number(row.t)}`
        if (state.imported.includes(key)) continue
        try {
          const result = storeOf().append(row)
          if (result && result.then) await result
          state.imported.push(key)
          added++
        } catch (error) {
          api.log.warn(`导入失败：${error.message}`)
        }
      }
      // 只留最近 20 万条去重键，防止状态文件无限长
      if (state.imported.length > 200000) state.imported = state.imported.slice(-200000)
      saveState()
      api.log.info(`跨天记忆：导入 ${added} 条（扫了 ${rows.length} 条流水）`)
      return verbose ? `补档完成：扫了 ${rows.length} 条，新导入 ${added} 条。` : ''
    }

    async function cleanup() {
      try {
        const result = await storeOf().cleanup()
        if (result.removed) api.log.info(`跨天记忆：清掉 ${result.removed} 个过期的日档`)
        return result
      } catch (error) {
        api.log.warn(`清理旧档失败：${error.message}`)
        return { removed: 0 }
      }
    }

    // ---------- 命令 ----------

    async function statusText() {
      const c = cfg()
      const info = await storeOf().stats()
      const lines = [
        `跨天记忆：${c.enabled ? '开着' : '关着'}${c.scope === 'all' ? '（私聊+群聊）' : '（只记主人私聊）'}`,
        `存储：${info.kind === 'sqlite' ? info.file : info.root}`,
        `范围：${info.from || '还没记录'} ~ ${info.to || ''}，${info.chats} 个聊天，${info.entries ?? info.files} 天/条`,
        `保留 ${c.keepDays || '永久'} 天；自动翻 ${c.injectPrompt ? '开' : '关'}，默认往前 ${c.lookbackDays} 天，每次 ${c.maxResults} 条`,
      ]
      return lines.join('\n')
    }

    async function searchText(chatId, rest) {
      const c = cfg()
      const m = String(rest || '').match(/^(.*?)(?:\s+(\d+))?$/)
      const query = String(m?.[1] || '').trim()
      const days = m?.[2] ? clamp(Number(m[2]), 1, 365) : c.lookbackDays
      if (!query) return '用法：/记忆 搜 关键词 [天数]'
      const hits = await recall(storeOf(), { chatId, query, days, limit: c.maxResults })
      if (!hits.length) return `最近 ${days} 天没翻到和「${query}」有关的记录。`
      return formatForPrompt(hits, { maxLines: c.promptLines }).replace(/^【跨天记忆】/, '【翻到的旧聊天】')
    }

    api.command({
      name: '记忆',
      aliases: ['recall', 'jyt'],
      desc: '翻以前的聊天：/记忆 昨天、/记忆 2026-12-02、/记忆 搜 火锅 30、/记忆 状态、/记忆 导入、/记忆 清理',
      async run(arg, msg) {
        const c = cfg()
        if (!c.enabled) return '跨天记忆关着，先在面板里打开。'
        const chatId = String(msg?.chatId || '')
        if (!chatId) return '拿不到当前聊天，先别翻。'
        const text = String(arg || '').trim()
        if (/^(状态|status|情况)$/i.test(text)) return statusText()
        if (/^(导入|import|补档)$/i.test(text)) return importHistory(true)
        if (/^(清理|purge|删旧)$/i.test(text)) {
          const r = await cleanup()
          return r.removed ? `清掉了 ${r.removed} 个过期日档。` : '没有要清的。'
        }
        const search = text.match(/^(?:搜|搜索|找|查|find)\s*(.+)$/i)
        if (search) return searchText(chatId, search[1])
        const day = dayFromWords(text) || dayOf(Date.now() - DAY_MS)
        const rows = await readDayLines(storeOf(), chatId, day)
        return formatDay(day, rows, { maxLines: 20 })
      },
    })

    // ---------- 工具 ----------

    api.tool(({ chat }) => {
      if (!chat || chat.kind === 'system') return []
      if (!cfg().enabled) return []
      return api.defineTool({
        name: 'crossday_recall',
        description:
          '翻她以前的聊天记录。主人问「昨天还记得什么」「前天聊了啥」「上次说的那个」或者提到以前的某件事时，先用它按日期或关键词翻一遍，再照原话回答；没翻到就说没找到，别编。',
        properties: {
          query: { type: 'string', description: '要找的关键词或话题，比如「火锅」「那个游戏」；不知道就留空' },
          date: { type: 'string', description: '具体哪一天，YYYY-MM-DD；不填就按 days 往前翻' },
          days: { type: 'number', description: '往前翻几天，默认用面板设置' },
        },
        required: [],
        execute: async ({ query = '', date = '', days = 0 }, info) => {
          const c = cfg()
          const chatId = String(chat.chatId)
          if (date) {
            if (!DAY_RE.test(String(date))) return { ok: false, message: '日期要写成 YYYY-MM-DD。' }
            const rows = await readDayLines(storeOf(), chatId, String(date))
            return { ok: true, message: formatDay(String(date), rows, { maxLines: 24 }) }
          }
          const n = days ? clamp(toInt(days, c.lookbackDays), 1, 365) : c.lookbackDays
          const hits = await recall(storeOf(), { chatId, query: String(query || ''), days: n, limit: c.maxResults })
          if (!hits.length) {
            return { ok: true, message: `最近 ${n} 天没翻到${query ? `和「${query}」有关的` : ''}记录。` }
          }
          return { ok: true, message: formatForPrompt(hits, { maxLines: c.promptLines }) }
        },
      })
    })

    // ---------- 面板/调试路由 ----------

    api.route('/state', async () => {
      const info = await storeOf().stats()
      return {
        ok: true,
        settings: cfg(),
        stats: info,
        ownerChats: state.ownerChats,
        imported: state.imported.length,
      }
    })

    api.route('/search', async (req) => {
      const c = cfg()
      let params
      try {
        params = new URL(String(req?.url || ''), 'http://localhost').searchParams
      } catch (error) {
        params = new URLSearchParams()
      }
      const q = params.get('q') || params.get('query') || ''
      const days = params.get('days') || ''
      const chatId = String(params.get('chat') || '')
      if (!chatId) return { ok: false, message: '要带 ?chat=private:123' }
      const n = days ? clamp(toInt(days, c.lookbackDays), 1, 365) : c.lookbackDays
      const hits = await recall(storeOf(), { chatId, query: String(q), days: n, limit: 20 })
      return { ok: true, count: hits.length, hits }
    })

    api.route('/import', async () => ({ ok: true, message: await importHistory(true) }))

    api.route('/purge', async () => {
      const r = await cleanup()
      return { ok: true, removed: r.removed }
    })

    // ---------- 规则与定时 ----------

    api.rule(() => {
      if (!cfg().enabled) return ''
      return '你有跨天记忆：主人问「昨天还记得什么」「之前聊过什么」这类话时，先用 crossday_recall 工具翻记录（可以给日期或关键词），照着当时原话回答；翻不到就说没翻到，别拿现在的印象编以前的事。'
    })

    api.later(5000, () => {
      importHistory(false).catch((error) => api.log.warn(`补档失败：${error.message}`))
      cleanup().catch(() => {})
    })

    api.every(6 * 3600 * 1000, async () => {
      try {
        await importHistory(false)
        await cleanup()
      } catch (error) {
        api.log.warn(`定时维护失败：${error.message}`)
      }
    }, '跨天记忆维护')

    api.onDispose(() => {
      saveState()
      try {
        sqliteStore?.close?.()
      } catch (error) {
        // 关不上不影响退出
      }
    })
  },
}
