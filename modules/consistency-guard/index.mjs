// 一致感守卫 —— 压低私聊里三类口语错：
//   A. 人称/归属接反：把对方原话里的「你家/你那边/我看」原样抄进自己嘴里
//   B. 动作主体安错、催已经做完的事（对方说吃饱了还叫他去吃）
//   C. 一条消息里堆好几个动作、前后状态打架
//
// 分层做法（纯模块、不改核心）：
//   · 规则层：api.rule 每轮把视角转换 / 主体对齐 / 一步一条提醒塞进私聊规则
//   · 快照层：chat/log 维护短期事实（主人是否已吃饱/做完、双方最近原话），带 TTL
//   · 兜底层：reply 钩子只对高置信项动手——照搬的观察主语、过时的催吃饭小句；
//     归属名词反了这类纯文本判不准的，只记日志告警，不硬改，避免把对的改反。
//
// 边界：自然语言生成的长尾指代（省略主语、隐喻、跨句指代）规则兜不全；
// 本模块负责把高频、模式明确的错压下去，不承诺零出错。

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const TTL_MS = 30 * 60_000 // 短期事实半小时过期

// 主人说自己已经吃完/做完/到了这类完成态
const FED_RE = /(吃饱了|吃完了|吃过了|吃过饭|忙完了|做完了|搞定了|睡了|起来了|到家了|下班了)/
// 催对方去吃饭的小句
const EAT_PROMPT_RE = /(你先去吃你的|你先去吃|你去吃|记得吃口热乎|记得吃|别又不吃|吃了没|吃饭没|你吃了吗|快去吃|先去吃|去吃饭)/

// 删掉催吃饭的小句：先按句末标点切段，段内再按逗号/分号切小句，
// 只删命中的小句，保住同句里的正常内容；最后收掉首尾残留标点。
function dropStaleEat(text) {
  const parts = String(text).split(/(?<=[。！？!?…\n])/)
  const keptSegs = parts.map((seg) => {
    const clauses = seg.split(/([，,；;])/)
    return clauses.filter((c) => !EAT_PROMPT_RE.test(c)).join('')
  })
  return keptSegs.join('')
    .replace(/^[，,。！？!?；;、\s]+/, '')
    .replace(/[，,。！？!?；;、\s]+$/, '')
    .trim()
}

export default {
  id: 'consistency-guard',
  name: '一致感守卫',
  version: '1.0.0',
  api: 1,
  description: '压低人称归属接反、动作主体安错、一条多步堆叠：规则提醒 + 出站兜底 + 短期事实快照',
  defaults: {
    enabled: true,
    fixCopySubject: true,   // 删掉照搬过来的「我看」观察主语
    dropStaleEat: true,    // 对方已吃饱的 TTL 内，删掉催吃饭的小句
    watchPossessive: true, // 归属名词疑似接反时记日志告警（不硬改）
  },
  settings: [
    { key: 'enabled', label: '启用', type: 'switch' },
    { key: 'fixCopySubject', label: '剥离照搬的「我看」', type: 'switch', hint: '对方说「我看…」，她复述时把「我看」这个主语去掉，只留内容' },
    { key: 'dropStaleEat', label: '删掉过时的催吃饭', type: 'switch', hint: '对方半小时内说过吃饱/吃完，她再催吃饭就删掉那句' },
    { key: 'watchPossessive', label: '归属反例记日志', type: 'switch', hint: '疑似把「你家/我家」说反时写日志点名，不自动改写' },
  ],

  setup(api) {
    const S = () => ({ ...api.defaults, ...api.settings() })
    const log = (m) => { try { api.log.info(m) } catch {} }
    const warn = (m) => { try { api.log.warn(m) } catch {} }

    // ---------- 短期事实快照（内存为主，落盘防重启丢） ----------
    const facts = new Map()
    let file = ''
    try {
      const dir = api.dataDir()
      file = join(dir, 'facts.json')
      if (existsSync(file)) {
        const raw = JSON.parse(readFileSync(file, 'utf8'))
        for (const [k, v] of Object.entries(raw || {})) facts.set(k, v)
      }
    } catch (error) { /* 读不回就空起点，不影响启动 */ }

    const persist = () => {
      try {
        const dir = api.dataDir()
        mkdirSync(dir, { recursive: true })
        writeFileSync(file, JSON.stringify(Object.fromEntries(facts)), 'utf8')
      } catch {}
    }
    const freshAt = (at) => Number(at) > 0 && Date.now() - Number(at) < TTL_MS

    // 流水落盘后维护快照：user 完成态、双方最近原话
    api.on('chat/log', (rec) => {
      try {
        if (!rec?.chatId || !rec.text) return
        const e = facts.get(rec.chatId) || {}
        if (rec.who === 'bot') {
          e.lastBotText = rec.text
        } else {
          e.lastUserText = rec.text
          if (FED_RE.test(rec.text)) {
            e.ownerFedAt = Date.now()
            warn(`一致感：记下主人已完成（${String(rec.text).slice(0, 20)}）`)
          }
        }
        facts.set(rec.chatId, e)
        persist()
      } catch {}
    })

    // ---------- 规则层：每轮私聊提醒视角/主体/一步一条 ----------
    api.rule((kind) => {
      const s = S()
      if (!s.enabled || kind === 'social') return ''
      return [
        '【回话对齐】',
        '- 接话先分清归属：说你自己这边用「我家/我这边/我那边」，指主人才用「你家/你那边」；别把对方原话里的「你家」「我看」原样抄进自己嘴里。',
        '- 动作主体别安错：谁在吃饭、谁在洗碗、谁困了，先对上当前说话人；对方已经说吃饱、做完的事，别再催第二遍。',
        '- 一条只说当前正在做的这一步；后面打算做什么下一轮再说，别在一条里堆好几个动作、把先后顺序挤在一起。',
      ].join('\n')
    })

    // ---------- 兜底层：拆条之前改文本（只动高置信项） ----------
    api.on('reply', (text, { chatId, userText } = {}) => {
      const s = S()
      if (!s.enabled) return undefined
      if (!chatId || chatId.startsWith('group:')) return undefined // 群聊语境复杂，不碰
      if (typeof text !== 'string' || !text.trim()) return undefined

      let out = text
      let changed = false

      // 1) 照搬的观察主语「我看」：对方原话里有「我看」，她复述时把句首「我看」剥掉
      if (s.fixCopySubject && /我看/.test(String(userText || ''))) {
        const next = out.replace(/(^|[\n。！？!?，,；;])我看(?=[^\n])/g, '$1')
        if (next !== out) { out = next; changed = true }
      }

      // 2) 过时催吃饭：主人在 TTL 内说过吃饱/吃完，删掉催吃饭的小句
      if (s.dropStaleEat) {
        const e = facts.get(chatId)
        if (e && freshAt(e.ownerFedAt)) {
          const next = dropStaleEat(out)
          if (next !== out) {
            out = next
            changed = true
            warn('一致感：删掉了过时的催吃饭小句')
          }
        }
      }

      // 3) 归属名词疑似接反：只记日志，不硬改（纯文本判不准，避免误伤）
      if (s.watchPossessive) {
        if (/(你家|你那边|你这边)/.test(out) && /(你家|你那边|你这边)/.test(String(userText || ''))) {
          warn(`一致感：疑似归属接反｜主人：${String(userText).slice(0, 30)}｜回复：${out.slice(0, 40)}`)
        }
      }

      if (!changed) return undefined
      if (!out.trim()) return undefined // 清空就交回上层，不发空句
      log(`一致感：改写 ${text.length} → ${out.length} 字`)
      return out
    })

    // ---------- 拆条之后：单条多动作堆叠只观察记录 ----------
    api.on('reply/items', (items, { chatId } = {}) => {
      const s = S()
      if (!s.enabled || !Array.isArray(items)) return undefined
      for (const it of items) {
        if (it?.kind !== 'text') continue
        const v = String(it.value || '')
        const seq = (v.match(/先|再|然后|接着|随后|完了|吃完|涮完|喝完|睡醒/g) || []).length
        if (seq >= 4) warn(`一致感：单条多动作堆叠（${seq} 个时序词）：${v.slice(0, 40)}`)
      }
      return undefined
    })

    // ---------- 面板/调试接口 ----------
    api.route('/state', () => ({
      ok: true,
      enabled: !!S().enabled,
      ttlMin: TTL_MS / 60_000,
      chats: [...facts.keys()],
      facts: Object.fromEntries(facts),
    }))

    log('一致感守卫就位')
    return {}
  },
}
