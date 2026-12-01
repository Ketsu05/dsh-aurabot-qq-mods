// 待机说明（idle-state）—— 让她能回答「你现在是在待机还是休眠」。
//
// 她以前答不上来：那些「她为什么不说话」的原因分散在好几个模块里
// （插件总开关、安全模式、试运行、QQ 网关、静音、生理模块睡觉、
// 主动搭话的安静时段、中枢是否正在跑上一轮、目的引擎的排程与每日上限），
// 她自己看不到，只能凭印象答「我在呢」或者干脆含糊过去。
//
// 这个模块只做三件事，全部是**只读**：
//   1. 被问到「你是不是待机 / 休眠 / 怎么不说话」时，把真实状态拼一句塞进本轮上下文
//   2. 给她一个 standby_state 工具，想查就查
//   3. 主人可以用 /待机 直接问，面板也能看到同一份判定
//
// 不写任何模块的数据、不改它们的行为、不联网、不落盘。
// 因此 capabilities 只有 plugin-internals（读 api.core）和 plugin-config（只读 api.config）。
// 纯判定逻辑在 lib/state.mjs，是纯函数，可以单测。

import { formatDuration, looksLikeStateQuestion, resolve, spokenText } from './lib/state.mjs'

const MINUTE = 60_000

/** 网关客户端在不同版本里把 state 同时做成方法和 getter，两种都认。 */
function gatewayStateOf(onebot) {
  if (!onebot) return ''
  try {
    const v = onebot.state
    if (typeof v === 'function') return String(v() || '')
    return String(v || '')
  } catch {
    return ''
  }
}

export default {
  id: 'idle-state',
  name: '待机说明',
  version: '1.0.0',
  api: 1,
  description: '让她答得上「你现在是在待机还是休眠」：汇总开关、网关、睡觉、安静时段、排程的真实状态，说清自己为什么没动作',

  defaults: {
    enabled: true,
    idleMinutes: 30,
    injectOnAsk: true,
    injectAlways: false,
    awakeFrom: -1,
    awakeTo: -1,
    allowGuest: true,
  },

  settings: [
    {
      key: 'enabled',
      label: '启用待机说明',
      type: 'switch',
      hint: '关掉后她不查状态、不注入，被问到时只能凭印象答',
    },
    {
      key: 'idleMinutes',
      label: '多久没聊算待机（分钟）',
      type: 'number',
      min: 1,
      max: 1440,
      hint: '默认 30。距上次任何聊天超过这个时长，就判成「在线待机」而不是「醒着」',
    },
    {
      key: 'injectOnAsk',
      label: '被问到时自动说明',
      type: 'switch',
      hint: '默认开。识别到「待机 / 休眠 / 怎么不说话」这类问法，就把真实状态塞进这一轮上下文',
    },
    {
      key: 'injectAlways',
      label: '每轮都注入状态',
      type: 'switch',
      hint: '默认关。开着会每轮多占一点上下文，一般不用',
    },
    {
      key: 'awakeFrom',
      label: '醒着从几点开始',
      type: 'number',
      min: -1,
      max: 24,
      hint: '默认 -1 = 跟「主动搭话」页的醒着时间一致。填 0~24 则单独指定，用来算安静时段（休眠）',
    },
    {
      key: 'awakeTo',
      label: '醒着到几点结束',
      type: 'number',
      min: -1,
      max: 24,
      hint: '默认 -1 = 跟「主动搭话」页一致。注意 24 表示「醒到午夜」，不是全天；两个值相同才算全天醒着',
    },
    {
      key: 'allowGuest',
      label: '群里别人也能问',
      type: 'switch',
      hint: '默认开。关掉后只有主人私聊里才会说明状态，群里别人问就当她不知道',
    },
  ],

  setup(api) {
    const log = api.log

    /** 醒着窗口：设置里填了就用设置的，填 -1 就跟主动搭话页保持一致。 */
    function awakeWindow() {
      const s = api.settings()
      const cfg = api.config()
      const su = (cfg && cfg.speakUp) || {}
      const pick = (own, inherited, fallback) => {
        const n = Number(own)
        if (Number.isFinite(n) && n >= 0) return n
        const m = Number(inherited)
        return Number.isFinite(m) && m >= 0 ? m : fallback
      }
      return {
        awakeFrom: pick(s.awakeFrom, su.awakeFrom, 8),
        awakeTo: pick(s.awakeTo, su.awakeTo, 23),
      }
    }

    /** 生理模块：睡没睡、睡到哪一段、几点醒。模块没装 / 没开就当拿不到。 */
    function realLifeOf() {
      try {
        const rl = api.use('real-life')
        if (!rl || typeof rl.snapshot !== 'function') return null
        const snap = rl.snapshot()
        if (!snap) return null
        return {
          mode: String(snap.mode || ''),
          stage: String(snap.sleep?.stage?.label || snap.sleep?.stage?.stage || ''),
          wakeHm: String(snap.sleep?.plannedWakeHm || snap.sleepSchedule?.wakeAt || ''),
        }
      } catch (error) {
        log.debug?.('读生理模块状态失败：', error && error.message)
        return null
      }
    }

    /** 目的引擎：开关、今天说了几次、下一轮排到什么时候。 */
    function purposeOf() {
      const cfg = api.config()
      const ext = (cfg && cfg.ext && cfg.ext.purpose) || {}
      const out = {
        enabled: ext.enabled !== false && cfg?.enabled !== false,
        countToday: 0,
        dailyMax: 0,
        nextFireAt: 0,
        lastOutcome: '',
      }
      try {
        const p = api.use('purpose')
        const st = p && typeof p.state === 'function' ? p.state() : null
        if (st) {
          out.countToday = Number(st.countToday ?? st.count ?? 0) || 0
          out.nextFireAt = Number(st.nextFireAt) || 0
          out.lastOutcome = String(st.lastOutcome || '')
        }
        const su = (cfg && cfg.speakUp) || {}
        const dailyMax = Number(ext.maxPerDay ?? su.maxPerDay)
        out.dailyMax = Number.isFinite(dailyMax) && dailyMax > 0 ? dailyMax : 0
      } catch (error) {
        log.debug?.('读目的引擎状态失败：', error && error.message)
      }
      return out
    }

    /** 汇总一次判定。全部只读。 */
    function snapshot(chat, { inTurn = false } = {}) {
      const s = api.settings()
      const cfg = api.config()
      const core = api.core || {}
      const hub = core.hub || {}
      const chatId = chat?.chatId || ''
      const { awakeFrom, awakeTo } = awakeWindow()
      let busy = false
      try {
        busy = typeof hub.busy === 'function' ? Boolean(hub.busy()) : false
      } catch {}
      let muted = false
      try {
        muted = Boolean(chatId && core.mutes && typeof core.mutes.muted === 'function' && core.mutes.muted(chatId))
      } catch {}
      const result = resolve({
        now: Date.now(),
        enabled: cfg?.enabled !== false,
        safeMode: cfg?.safeMode === true,
        dryRun: cfg?.dryRun === true,
        gateway: gatewayStateOf(core.onebot),
        muted,
        busy,
        inTurn,
        lastChatAt: Number(hub.lastChatAt) || 0,
        lastOwnerChatAt: Number(hub.lastOwnerChatAt) || 0,
        idleMinutes: Number(s.idleMinutes) || 30,
        awakeFrom,
        awakeTo,
        purpose: purposeOf(),
        realLife: realLifeOf(),
      })
      return { ...result, chatId }
    }

    /** 一行紧凑的状态（给上下文注入和工具回包用）。 */
    function brief(chat, opts) {
      const r = snapshot(chat, opts)
      return { text: spokenText(r), state: r }
    }

    /** 这个会话该不该说明状态。 */
    function allowed(chat) {
      if (!api.settings().enabled) return false
      if (!chat) return false
      if (chat.kind === 'system') return false
      if (chat.kind === 'group' && !api.settings().allowGuest) {
        // 群里关掉「别人也能问」时，只有主人私聊能问；群里一律不说明
        return false
      }
      return true
    }

    // ---------- 1. 被问到时把真实状态塞进这一轮上下文 ----------
    api.on('prompt', (content, info) => {
      if (!allowed(info?.chat)) return content
      const s = api.settings()
      const asked = String(info?.queryText || '')
      const shouldInject = s.injectAlways === true || (s.injectOnAsk !== false && looksLikeStateQuestion(asked))
      if (!shouldInject) return content
      const { text } = brief(info.chat, { inTurn: true })
      return [...(Array.isArray(content) ? content : []), { type: 'text', text: `【我此刻的真实状态（程序读出来的，不是猜的）】${text}被问到自己是不是待机、休眠、怎么不说话时，照这个说，别编。` }]
    })

    // ---------- 2. 给她一个工具，想查就查 ----------
    api.tool(({ chat }) => {
      if (!allowed(chat)) return []
      return api.defineTool({
        name: 'standby_state',
        description: '查自己此刻到底是醒着、在线待机、睡着、安静时段休眠、断线，还是被静音；附上为什么。有人问「你是不是待机了」「你怎么不说话」时用。',
        properties: {},
        execute: async () => {
          const { text, state } = brief(chat, { inTurn: true })
          return {
            ok: true,
            message: `${text}（判定：${state.label}；距上次聊天 ${formatDuration(state.idleMinutes * MINUTE)}）`,
          }
        },
      })
    })

    // ---------- 3. 让她知道自己有这个本事 ----------
    api.rule(() => {
      if (!api.settings().enabled) return ''
      return [
        '你能说清自己此刻的运行状态：用 standby_state 工具查，别凭印象猜。',
        '状态分这几种：醒着、在线待机（没在做事也没在睡，只是没人说话）、睡着、安静时段休眠、断线、被静音、试运行、安全模式。',
        '别人问「你是不是待机了 / 休眠了 / 怎么不说话」，先用工具查再答，说清是哪一种、为什么、大概什么时候恢复。',
        '查不到就老实说查不到，不要编一个时间。',
      ].join('\n')
    })

    // ---------- 4. 主人可以直接问 ----------
    api.command({
      name: '待机',
      aliases: ['status', '状态'],
      desc: '看看她现在是在待机、休眠还是醒着，以及为什么',
      run: (arg, msg) => {
        if (!api.settings().enabled) return '待机说明是关的（面板「待机说明」页可以打开）'
        const chat = { chatId: msg?.chatId || '', kind: msg?.kind || '', userId: msg?.userId || '' }
        const r = snapshot(chat, { inTurn: true })
        const lines = [spokenText(r)]
        if (r.nextActionAt) {
          lines.push(`下次有动作：${new Date(r.nextActionAt).toLocaleString('zh-CN', { hour12: false })}`)
        }
        if (r.evidence.purposeLastOutcome) lines.push(`目的引擎上一轮：${r.evidence.purposeLastOutcome}`)
        return lines.join('\n')
      },
    })

    // ---------- 5. 面板接口（只读） ----------
    api.route('/status', async () => {
      const r = snapshot({ chatId: '', kind: 'private' })
      return { ok: true, text: spokenText(r), state: r }
    })

    // ---------- 启动日志 ----------
    const boot = snapshot({ chatId: '', kind: 'private' })
    const { awakeFrom, awakeTo } = awakeWindow()
    log.info(`待机说明启动：醒着 ${awakeFrom}~${awakeTo}（安静时段 ${boot.quiet.full ? '不启用' : `${boot.quiet.start}–${boot.quiet.end}`}），待机阈值 ${api.settings().idleMinutes} 分钟，当前判定：${boot.label}`)

    return {
      snapshot,
      text: (chat) => brief(chat).text,
      looksLikeStateQuestion,
    }
  },
}
