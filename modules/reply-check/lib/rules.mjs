// 判定一条回复「哪里说不清」的规则。纯函数、不碰文件系统，方便单测。
// 每条规则只负责一件事：给一个分值 + 一句人话原因；总分由调用方决定要不要报出来。
//
// 规则不判断「说得对不对」——那要看模型；这里判断的是「这句话在她当时的处境里
// 有没有着落」：是不是只有动作没有内容、是不是指着不存在的东西说、是不是复读、
// 是不是后台刚炸过她却像没事人一样回了一句。

const ACTION = /（[^）]*）|\([^)]*\)|\[[^\]]*\]/g
const MEDIA = /^(?:\[(?:图片|表情|语音|视频|闪照|文件|卡片|合并转发)[^\]]*\]\s*)+$/
const PARTICLE = /^[嗯哦啊哈呀呢吧啦嘛咯噢诶欸哎嘿呵呜哇嘞呗呐]{1,4}$/
const PLACEHOLDER = /<voice>|<sticker:|<poke>|\$\{|\[object Object\]|\bundefined\b|\bNaN\b|\{\{\s*\w+\s*\}\}/
const PRONOUN = /这个|那个|那条|那件|这事|那事|这样|那样|刚才|上次|他|她|它/
const QUESTION = /[?？]|吗|呢|什么|怎么|为啥|为什么|哪|几|多少/
const TRUNCATED = /[，,、：:（(]$/

/** 整条回复就是一张图/一个表情/一条语音：没字不等于没内容。 */
export function isMediaOnly(text) {
  return MEDIA.test(String(text == null ? '' : text).trim())
}

/** 去掉动作括号、表情占位和标点，只留「字」。判断有没有实际内容用这个。 */
export function bare(text) {
  return String(text == null ? '' : text).replace(ACTION, '').replace(/[^\p{L}\p{N}]/gu, '')
}

/** 两字片段集合，用来算「这句和上一句有没有共同话题」。 */
export function bigrams(text) {
  const s = bare(text)
  const out = new Set()
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2))
  return out
}

export function overlap(a, b) {
  const x = bigrams(a)
  const y = bigrams(b)
  let n = 0
  for (const k of x) if (y.has(k)) n++
  return n
}

const has = (re, s) => re.test(String(s == null ? '' : s))

export const RULES = [
  {
    id: 'placeholder',
    weight: 5,
    label: '标签没渲染',
    why: '回复里还留着 <voice> 之类没展开的标签，发出去就是一串符号',
    test: ({ reply }) => (has(PLACEHOLDER, reply) ? '出现了没展开的标签或 undefined' : null),
  },
  {
    id: 'empty',
    weight: 4,
    label: '只有动作/语气，没有内容',
    why: '整句只是动作括号或省略号，对面问的话等于没答',
    test: ({ reply }) => {
      if (isMediaOnly(reply)) return null // 只发了一张图/一个表情，本来就不该有字
      const s = bare(reply)
      if (!s) return '把动作和标点去掉之后什么都不剩'
      if (PARTICLE.test(s)) return `只有语气词「${s}」，没有实际内容`
      return null
    },
  },
  {
    id: 'dangling',
    weight: 2,
    label: '指代没着落',
    why: '说的是「这个/那条/他」，但上一句里没有对应的东西',
    test: ({ reply, trigger }) => {
      const r = String(reply || '')
      if (bare(r).length < 2) return null
      if (!has(PRONOUN, r)) return null
      const t = bare(trigger)
      if (!t) return '这句用了指代词，可上一句根本没有内容可以指'
      if (overlap(r, trigger) === 0) return '指代词和上一句没有任何交集，不知道在说哪件事'
      return null
    },
  },
  {
    id: 'drift',
    weight: 2,
    label: '疑似答非所问',
    why: '对面问了一句话，回的话和那句话几乎不沾边',
    test: ({ reply, trigger }) => {
      const r = bare(reply)
      const t = bare(trigger)
      if (r.length < 4 || t.length < 4) return null
      if (!has(QUESTION, trigger)) return null
      if (overlap(reply, trigger) > 0) return null
      return '上一句是提问，回复里找不到任何和它相关的词'
    },
  },
  {
    id: 'echo',
    weight: 2,
    label: '复读',
    why: '把上一句几乎一模一样地又说了一遍',
    test: ({ reply, prevReplies = [] }) => {
      const r = bare(reply)
      if (r.length < 4) return null
      for (const p of prevReplies) {
        const q = bare(p)
        if (!q) continue
        if (q === r) return '和上一条回复一字不差'
        const n = overlap(reply, p)
        const small = Math.min(new Set(bigrams(reply)).size, new Set(bigrams(p)).size)
        if (small >= 4 && n / small >= 0.9) return '和上一条回复的重合度超过九成'
      }
      return null
    },
  },
  {
    id: 'repeat',
    weight: 1,
    label: '一句话反复出现',
    why: '同一句话在近期已经说了好几次',
    test: ({ reply, sameTextCount = 0 }) => (sameTextCount >= 3 && bare(reply).length >= 2 ? `近期同样的话出现了 ${sameTextCount} 次` : null),
  },
  {
    id: 'truncated',
    weight: 2,
    label: '话没说完',
    why: '结尾停在逗号或左括号上，像是被截断的',
    test: ({ reply }) => (has(TRUNCATED, String(reply || '').trim()) ? '结尾停在标点上，句子没结束' : null),
  },
  {
    id: 'backend',
    weight: 2,
    label: '后台同时出了故障',
    why: '回这句话的同一时间，日志里有警告或报错——她很可能没拿到真实结果',
    test: ({ backendEvents = [] }) => {
      const bad = backendEvents.filter((e) => e && (e.level === 'warn' || e.level === 'error'))
      if (!bad.length) return null
      const areas = [...new Set(bad.map((e) => e.area).filter(Boolean))].slice(0, 3)
      return `${areas.length ? areas.join('、') + ' ' : ''}在同一时间段报了 ${bad.length} 条问题`
    },
  },
]

/**
 * 算一条回复的可疑分。
 * @param {string} reply 她说出去的话
 * @param {object} ctx { trigger 上一句真人说的话, prevReplies 她之前几句, backendEvents 时间窗内的 warn/error, sameTextCount 同一句话近期出现次数 }
 * @returns {{ score: number, hits: {rule:string,weight:number,label:string,why:string,detail:string}[], verdict: string }}
 */
export function analyze(reply, ctx = {}) {
  const hits = []
  for (const rule of RULES) {
    let detail = null
    try {
      detail = rule.test({ ...ctx, reply })
    } catch (error) {
      detail = null
    }
    if (detail) hits.push({ rule: rule.id, weight: rule.weight, label: rule.label, why: rule.why, detail })
  }
  const score = hits.reduce((n, h) => n + h.weight, 0)
  return { score, hits, verdict: verdictOf(score, hits) }
}

function verdictOf(score, hits) {
  if (!hits.length) return 'ok'
  if (score >= 4) return 'bad'
  if (score >= 2) return 'warn'
  return 'note'
}
