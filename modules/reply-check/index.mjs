// 异常回复自检：把她说过的话跟她当时的处境对一对，找出「说不清」的那几条。
//
// 她常会回一句没人接得住的话——只有动作没有内容、指着不存在的东西说、答非所问、
// 复读，或者后台刚炸过她却像没事人。这些话散在聊天流水和插件日志里，事后没人能
// 一口指出是哪一条、为什么说不清。这个模块就干这个：读日志目录和聊天流水，逐条
// 打分，用中文写清「这句哪里不对」。不联网，不改她的回复，只做体检。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { audit, digest, threads } from './lib/autopsy.mjs'
import { createCache } from './lib/cache.mjs'
import { logDays, readDay } from './lib/logscan.mjs'

export default {
  id: 'reply-check',
  name: '异常回复自检',
  version: '0.1.0',
  api: 1,
  description: '读插件日志和聊天流水，找出她说过但说不清、没人接得住的话，并写清楚原因。',
  category: 'manage',
  tags: ['自检', '日志', '排障'],
  platforms: ['qq'],
  author: 'aurabot-mods',
  license: 'MIT',
  homepage: 'https://github.com/aureth-labs/dsh-aurabot-qq-mods/tree/main/modules/reply-check',
  capabilities: ['filesystem', 'plugin-internals'],
  defaults: {
    enabled: true,
    watch: true,
    notifyOwner: false,
    minScore: 4,
    windowMin: 3,
    days: 1,
    limit: 10,
  },
  settings: [
    { key: 'enabled', label: '启用自检', type: 'switch', hint: '关掉后命令和工具都会回「关着呢」，面板上仍然可以手动体检' },
    { key: 'watch', label: '实时看守', type: 'switch', hint: '她每说一句就顺手打一次分，命中阈值时写进模块日志' },
    { key: 'notifyOwner', label: '命中后提醒主人', type: 'switch', hint: '实时看守命中时给主人私聊发一条摘要（默认关）' },
    { key: 'minScore', label: '可疑分阈值', type: 'number', min: 1, max: 12, step: 1, hint: '分越高越像说不清，默认 4' },
    { key: 'windowMin', label: '关联日志的时间窗（分钟）', type: 'number', min: 1, max: 30, step: 1, hint: '回复前后这么多分钟里的 warn/error 算「后台同时出了故障」' },
    { key: 'days', label: '默认回溯天数', type: 'number', min: 1, max: 14, step: 1, hint: '命令不带参数时体检几天' },
    { key: 'limit', label: '每次最多列几条', type: 'number', min: 1, max: 50, step: 1 },
  ],
  panel: 'panel.js',
  navGroup: 'market',

  setup(api) {
    const here = dirname(fileURLToPath(import.meta.url))
    // api.dataDir() 是 plugins-data/aurabot/modules-data/reply-check，往上两层就是 plugins-data/aurabot
    const base = (() => {
      try {
        return resolve(api.dataDir(), '..', '..')
      } catch (error) {
        return here
      }
    })()
    const logsDir = join(base, 'logs')
    const chatDir = join(base, 'chatlog')
    const cache = createCache(api.dataDir())
    const log = api.log
    const seen = new Map() // chatId → 她最近说过的话（实时看守判断复读用）
    const cfg = () => api.settings() || {}

    const clamp = (value, fallback, min, max) => {
      const n = Number(value)
      if (!Number.isFinite(n)) return fallback
      return Math.min(max, Math.max(min, n))
    }
    const today = () => {
      const d = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }

    /** 某天的聊天流水：先问宿主要，要不到再自己读 jsonl。 */
    const chatRows = (day) => {
      try {
        const rows = api.core?.hub?.chatLogOf?.(day)
        if (Array.isArray(rows) && rows.length) return { rows, from: 'hub' }
      } catch (error) {
        /* 宿主这条线不通就退回读文件 */
      }
      const file = join(chatDir, `${day}.jsonl`)
      if (!existsSync(file)) return { rows: [], from: 'none' }
      try {
        const rows = []
        for (const line of readFileSync(file, 'utf8').split('\n')) {
          if (!line.trim()) continue
          try {
            rows.push(JSON.parse(line))
          } catch (error) {
            /* 坏行跳过 */
          }
        }
        return { rows, from: 'file' }
      } catch (error) {
        return { rows: [], from: 'error', error: String(error?.message || error) }
      }
    }

    /** 体检最近几天，返回并落盘一份报告。 */
    const run = (opts = {}) => {
      const c = cfg()
      const days = clamp(opts.days ?? c.days, 1, 1, 14)
      const have = logDays(logsDir)
      const picked = have.slice(-days)
      const dayList = picked.length ? picked : [today()]
      const replies = []
      const problems = []
      const meta = []
      for (const day of dayList) {
        const file = readDay(logsDir, day, { tailBytes: 4 * 1024 * 1024 })
        const chat = chatRows(day)
        const said = threads(chat.rows)
        meta.push({
          day,
          chatSource: chat.from,
          chatRows: chat.rows.length,
          logLines: file.lines.length,
          logSends: file.sends.length,
          missing: Boolean(file.missing),
        })
        const known = new Set(said.map((r) => r.reply))
        // 日志里的发送行是实际发出去的原文；流水里没记上的用它们补齐，免得漏掉真说过的话
        for (const send of file.sends) {
          if (known.has(send.text)) continue
          replies.push({ chatId: send.chatId, t: send.t, reply: send.text, trigger: '', prevReplies: [], sameTextCount: 1, source: 'log' })
        }
        replies.push(...said.map((r) => ({ ...r, source: 'chatlog' })))
        problems.push(...file.problems)
      }
      const report = audit({
        replies,
        problems,
        windowMin: clamp(opts.windowMin ?? c.windowMin, 3, 1, 30),
        minScore: clamp(opts.minScore ?? c.minScore, 4, 1, 12),
        limit: clamp(opts.limit ?? c.limit, 10, 1, 50),
      })
      const out = {
        at: Date.now(),
        days: dayList,
        meta,
        ...report,
        summary: digest(dayList[dayList.length - 1] || today(), report),
      }
      cache.write(out)
      return out
    }

    const stamp = (t) => {
      const d = new Date(Number(t) || Date.now())
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    /** 报告转成能发到 QQ 的中文。 */
    const render = (report, full = false) => {
      if (!report || !Array.isArray(report.items)) return '还没有体检记录，先发「自检」跑一次。'
      const lines = [report.summary]
      const show = full ? report.items : report.items.slice(0, 5)
      for (const it of show) {
        lines.push('')
        lines.push(`${stamp(it.t)} · ${it.chatId || '未知会话'} · 分 ${it.score}`)
        lines.push(`她说：「${String(it.reply).slice(0, 80)}」`)
        if (it.trigger) lines.push(`上一句：「${String(it.trigger).slice(0, 80)}」`)
        for (const hit of it.hits) lines.push(` · ${hit.label}：${hit.detail}`)
        if (it.backend && it.backend.length) {
          const b = it.backend[0]
          lines.push(` · 同期日志：${b.area} ${b.level} ${String(b.text).slice(0, 80)}`)
        }
      }
      if (!full && report.items.length > show.length) lines.push(`\n（还有 ${report.items.length - show.length} 条，用「自检 全部」看全）`)
      return lines.join('\n')
    }

    /** 实时看守：她每说一句，按当下的处境打分。 */
    const inspect = (row) => {
      const c = cfg()
      if (c.enabled === false || c.watch === false) return null
      const chatId = String(row.chatId || '')
      const text = String(row.text || '')
      if (!text.trim()) return null
      const list = seen.get(chatId) || []
      let problems = []
      try {
        problems = (api.core?.logger?.recent?.(200) || []).filter((e) => e && (e.level === 'warn' || e.level === 'error'))
      } catch (error) {
        problems = []
      }
      const item = {
        chatId,
        t: Number(row.t) || Date.now(),
        reply: text,
        trigger: list.length ? String(list[list.length - 1].text || '') : '',
        prevReplies: list.slice(-3).map((x) => x.text),
        sameTextCount: list.filter((x) => String(x.text) === text).length + 1,
      }
      const report = audit({ replies: [item], problems, windowMin: c.windowMin, minScore: c.minScore, limit: 1 })
      list.push({ text, t: item.t })
      while (list.length > 8) list.shift()
      seen.set(chatId, list)
      if (!report.items.length) return null
      const hit = report.items[0]
      log.info(`「${text.slice(0, 30)}」分 ${hit.score}：${hit.hits.map((h) => h.label).join('、')}`)
      if (c.notifyOwner) {
        const owner = String(api.core?.identity?.owner?.() || '')
        if (owner) {
          const why = hit.hits.map((h) => `· ${h.label}：${h.detail}`).join('\n')
          api.sendText(`private:${owner}`, `自检：刚有一句可能没头没脑\n她说：「${text.slice(0, 60)}」\n${why}`)
        }
      }
      return hit
    }

    api.on('chat/log', (row) => {
      if (!row || String(row.who) !== 'bot') return
      inspect(row)
    })

    api.command({
      name: '自检',
      aliases: ['回复自检', 'replycheck'],
      desc: '体检她最近的回复，列出说不清的几句和原因。参数可写天数，或写「全部」',
      run: async (arg) => {
        const text = String(arg || '').trim()
        if (cfg().enabled === false) return '自检关着呢。'
        const full = /^(全部|所有|all)$/i.test(text)
        const days = /^\d+$/.test(text) ? Number(text) : undefined
        try {
          return render(run({ days, limit: full ? 50 : undefined }), full)
        } catch (error) {
          log.warn(`体检失败：${error?.message || error}`)
          return `体检没跑起来：${error?.message || error}`
        }
      },
    })

    api.tool(({ chat, sessionId }) => {
      if (!chat || chat.kind === 'system') return []
      // 只给主人用：这一轮说话的人必须全是主人
      const allOwner = api.core?.hub?.turnSendersAllOwner?.(sessionId)
      if (!allOwner && !api.isOwner?.(chat.userId)) return []
      return api.defineTool({
        name: 'reply_selfcheck',
        description: '查她自己最近说过的话里有没有说不清、没人接得住的（只有动作没内容、指代没着落、答非所问、复读、后台故障时硬回）。主人问「你刚才那句什么意思」或怀疑回复没头没脑时用。',
        properties: {
          days: { type: 'number', description: '回溯几天，不写就按模块设置' },
          chatId: { type: 'string', description: '只看某个会话，例如 private:123456 或 group:789' },
        },
        execute: async ({ days, chatId }) => {
          try {
            const report = run({ days, limit: 20 })
            const items = chatId ? report.items.filter((it) => it.chatId === String(chatId)) : report.items
            if (!items.length) return { ok: true, message: `看了 ${report.checked} 条，没有明显说不清的。` }
            const lines = items.slice(0, 5).map((it) => `「${String(it.reply).slice(0, 50)}」→ ${it.hits.map((h) => `${h.label}（${h.detail}）`).join('；')}`)
            return { ok: true, message: `看了 ${report.checked} 条，${items.length} 条说不清：\n${lines.join('\n')}` }
          } catch (error) {
            return { ok: false, message: `自检没跑起来：${error?.message || error}` }
          }
        },
      })
    })

    api.rule(() => '你能给自己做回复体检：主人问「刚才那句什么意思」或怀疑回复没头没脑时，用 reply_selfcheck 查。')

    api.route(
      '/report',
      async (req) => {
        const q = api.core?.http?.query?.(req) || {}
        if (q.run === '1' || q.run === 'true') {
          try {
            return { ok: true, report: run({ days: q.days ? Number(q.days) : undefined }) }
          } catch (error) {
            return { ok: false, message: String(error?.message || error) }
          }
        }
        return {
          ok: true,
          report: cache.read(),
          dirs: { base, logsDir, chatDir, days: logDays(logsDir).slice(-7) },
          tips: '每天体检一次即可；「实时看守」开着时会在日志里留下命中记录。',
        }
      },
      { access: 'panel' },
    )

    api.every(6 * 60 * 60 * 1000, () => {
      const c = cfg()
      if (c.enabled === false || c.watch === false) return
      try {
        run({ days: 1 })
      } catch (error) {
        log.warn(`定时体检失败：${error?.message || error}`)
      }
    }, 'reply-check-sweep')

    api.onDispose(() => seen.clear())

    log.info(`自检待命，日志目录：${logsDir}`)
    return {
      run,
      render,
      get last() {
        return cache.read()
      },
    }
  },
}
