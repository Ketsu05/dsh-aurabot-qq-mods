// 把「她说过的话」和「她当时的处境」拼起来，逐条打分。
// 输入是两路数据：
//   1) 聊天流水（chatlog/YYYY-MM-DD.jsonl）——谁说了什么，最准的一条线；
//   2) 插件日志（logs/aurabot-YYYY-MM-DD.log）——她实际发出去的原文，以及同一时间后台有没有出事。
import { analyze, bare } from './rules.mjs'
import { cleanText, problemsNear } from './logscan.mjs'

/** 按会话把流水排成时间线，给每条她发的话配上「上一句是谁说的、说了什么」。 */
export function threads(rows) {
  const byChat = new Map()
  for (const row of rows || []) {
    const chatId = String(row?.chatId || '')
    if (!chatId) continue
    if (!byChat.has(chatId)) byChat.set(chatId, [])
    byChat.get(chatId).push(row)
  }
  const out = []
  for (const [chatId, list] of byChat) {
    const sorted = list.slice().sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0))
    const said = new Map() // 她说过的话 → 次数（判断复读）
    const recent = [] // 她最近几句
    for (let i = 0; i < sorted.length; i++) {
      const row = sorted[i]
      const isBot = String(row.who) === 'bot'
      const text = cleanText(row.text)
      if (isBot) {
        let trigger = null
        for (let k = i - 1; k >= 0; k--) {
          if (String(sorted[k].who) !== 'bot') {
            trigger = sorted[k]
            break
          }
        }
        const key = bare(text)
        const times = key ? (said.get(key) || 0) + 1 : 0
        if (key) said.set(key, times)
        out.push({
          chatId,
          t: Number(row.t) || 0,
          reply: text,
          trigger: trigger ? String(trigger.text || '') : '',
          triggerWho: trigger ? String(trigger.who || '') : '',
          prevReplies: recent.slice(-3),
          sameTextCount: times,
        })
        recent.push(text)
        if (recent.length > 6) recent.shift()
      }
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

/**
 * 体检：逐条算分，返回可疑的那些。
 * @param {{ replies: Array, problems?: Array, windowMin?: number, minScore?: number, limit?: number }} opts
 */
export function audit(opts = {}) {
  const replies = opts.replies || []
  const problems = opts.problems || []
  const windowMs = Math.max(5_000, (Number(opts.windowMin) || 3) * 60_000)
  const minScore = Math.max(1, Number(opts.minScore) || 3)
  const limit = Math.max(1, Number(opts.limit) || 20)
  const items = []
  for (const item of replies) {
    const backendEvents = problemsNear(problems, item.t, windowMs)
    const result = analyze(item.reply, {
      trigger: item.trigger,
      prevReplies: item.prevReplies,
      sameTextCount: item.sameTextCount,
      backendEvents,
    })
    if (result.score < minScore) continue
    items.push({
      ...item,
      score: result.score,
      verdict: result.verdict,
      hits: result.hits,
      backend: backendEvents.slice(0, 5).map((e) => ({ t: e.t, level: e.level, area: e.area, text: String(e.text || '').slice(0, 160) })),
    })
  }
  items.sort((a, b) => b.score - a.score || b.t - a.t)
  return {
    checked: replies.length,
    suspicious: items.length,
    items: items.slice(0, limit),
    rate: replies.length ? Math.round((items.length / replies.length) * 1000) / 10 : 0,
  }
}

/** 一天的多行小结，给她自己看/主人扫一眼。 */
export function digest(day, report) {
  const head = `${day} 自查：看了 ${report.checked} 条她说的话，${report.suspicious} 条说不清（${report.rate}%）。`
  const lines = report.items.slice(0, 5).map((it, i) => {
    const why = it.hits.map((h) => h.label).join('、')
    return `${i + 1}. [${it.chatId}] 「${String(it.reply).slice(0, 40)}」—— ${why}`
  })
  return [head, ...lines].join('\n')
}
