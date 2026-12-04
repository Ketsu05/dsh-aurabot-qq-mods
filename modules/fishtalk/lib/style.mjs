// 文风包裁剪：从整份「文风包.md」里裁出每轮够用的一小段。
// 原来在 fishtalk-style（鱼味）模块里，2026-11-30 并进鱼塘。

import { homedir } from 'node:os'
import { join } from 'node:path'
import { CURSE, LEWD } from './trim.mjs'

export const DEFAULT_MAX = 1500
const SAMPLE_LINES = 6
const SAMPLE_FUNNY_MAX = 2
const SAMPLE_MAX_LEN = 40
const TABOO_LINES = 14

export function packPath() {
  const home = process.env.FISHTALK_HOME || join(homedir(), '.fishtalk')
  return join(home, '文风包.md')
}

/** 取某个 `## 标题` 到下一个 `## ` 之间的行。 */
function section(lines, title) {
  const start = lines.findIndex((l) => l.startsWith('## ') && l.includes(title))
  if (start < 0) return []
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('## ')) break
    out.push(lines[i])
  }
  return out
}

/** 从语料里直接挑范例：老板手动标「好」的、6~30 字、不带脏话的日常句。
 *  比从 pack.md 里拿 24 条强 —— 那 24 条按「好笑 > 好 > 赞」排，前几条全是
 *  几万赞的评论区热评，学不到聊天的口气。这里按场景配额取，句长贴近中位数。 */
export function pickCorpusSamples(rows, n = SAMPLE_LINES) {
  const minLen = 6
  const maxLen = 30
  const TAIL = /[啊吧呢嘛吗哈呀啦哦呗捏惹了]$/
  const PARTICLE = /[啊吧呢嘛吗哈呀啦哦呗捏惹]/
  const seen = new Set()
  const take = (list, count) => {
    const scored = list
      .map((r) => {
        const t = String(r.text || '').trim()
        const L = [...t].length
        let s = 0
        if (TAIL.test(t)) s += 3
        if (PARTICLE.test(t)) s += 1
        if (L >= 8 && L <= 20) s += 1
        return { t, L, s }
      })
      .filter((x) => x.L >= minLen && x.L <= maxLen)
      .filter((x) => /^[\u4e00-\u9fffA-Za-z]/.test(x.t))
      .filter((x) => !LEWD.test(x.t) && !CURSE.test(x.t))
      .sort((a, b) => b.s - a.s || Math.abs(a.L - 12) - Math.abs(b.L - 12))
    const out = []
    for (const x of scored) {
      if (out.length >= count) break
      if (seen.has(x.t.slice(0, 8))) continue
      seen.add(x.t.slice(0, 8))
      out.push(`- ${x.t}`)
    }
    return out
  }
  const good = rows.filter((r) => r.label === 'good' && r.text)
  const qy = good.filter((r) => r.source === 'text')
  const bili = good.filter((r) => r.source === 'bili')
  if (!qy.length && !bili.length) return []
  // 私聊占大头：青云留 5 条，B 站只留 1 条当评论口气的样本（B 站句子离开原视频多半看不懂）
  const kw = Math.min(n, qy.length ? Math.max(1, n - 1) : 0)
  const out = [...take(qy, kw), ...take(bili, n - kw)]
  if (out.length < n) out.push(...take(bili, n - out.length))
  return out.slice(0, n)
}

/** 从「## 范例」段里挑几条：日常口气优先，幽默留两条，脏话和长段子不进。
 *  distill 的 24 条是按「好笑 > 好 > 赞」排的，前几条全是几万赞的大段子；
 *  原样取前 6 条等于教她当评论区热评。这里重排：没标〔好笑〕的日常句优先，
 *  〔好笑〕最多留 2 条，超过 40 字的不进（聊天中位 14 字）。 */
function pickSamples(lines, n = SAMPLE_LINES) {
  const rows = lines
    .filter((l) => l.trim().startsWith('- '))
    .map((l) => {
      const text = l
        .replace(/^- /, '')
        .replace(/\u3000〔好笑〕/g, '')
        .replace(/\u3000〔\d+ 赞〕/g, '')
        .trim()
      return { raw: l, text, funny: l.includes('〔好笑〕'), liked: /〔\d+ 赞〕/.test(l) }
    })
    .filter((r) => [...r.text].length >= 4 && [...r.text].length <= SAMPLE_MAX_LEN)
    // 脏话/露骨的不进范例：这批语料是聊天记录，带「屌丝」「去死」的句子学不得
    .filter((r) => !LEWD.test(r.text) && !CURSE.test(r.text))
  const score = (r) => (r.funny ? 0 : 3) + (r.liked ? 0 : 2) + ([...r.text].length <= 20 ? 1 : 0)
  const sorted = rows.sort((a, b) => score(b) - score(a))
  // 日常句占大头，幽默句固定留 2 个位置（不够就从剩下的补），
  // 不能全靠分数 —— 分数永远先给日常句，幽默就一条都进不来。
  const out = []
  const daily = sorted.filter((r) => !r.funny)
  const funnyRows = sorted.filter((r) => r.funny)
  for (const r of daily) {
    if (out.length >= n - SAMPLE_FUNNY_MAX) break
    out.push(r.raw)
  }
  let funny = 0
  for (const r of funnyRows) {
    if (funny >= SAMPLE_FUNNY_MAX || out.length >= n) break
    out.push(r.raw)
    funny += 1
  }
  for (const r of daily) {
    if (out.length >= n) break
    if (!out.includes(r.raw)) out.push(r.raw)
  }
  return out
}

/** 从整份文风包里裁出每轮够用的一小段；超长就从范例往回收。
 *  pool 传语料行（enrich() 的结果）时，范例直接从语料里挑；不传就退回 pack.md 那 24 条。 */
export function buildPack(text, maxChars = DEFAULT_MAX, pool = []) {
  const lines = String(text || '').split('\n')
  const avg = section(lines, '真人怎么说话')
    .filter((l) => l.trim().startsWith('- '))
    // 「现有场合」那行把所有视频标题列了一遍，每轮用不上，砍掉
    .filter((l) => !l.includes('现有场合'))
  const corpusSamples = pickCorpusSamples(pool)
  const samples = corpusSamples.length ? corpusSamples : pickSamples(section(lines, '范例'))
  const taboo = section(lines, '别这么说')
    .filter((l) => l.trim().startsWith('- '))
    .slice(0, TABOO_LINES)

  if (!avg.length && !samples.length) return ''

  const head = [
    '# 你的说话口味（fishtalk 文风包节选）',
    '',
    '按下面的口气说话：学它的语气词、开头方式、句长，别照抄范例原句。',
    '动作括号、报告腔、总结腔、「这条我认」这类现成句子，一律别用。',
    '',
  ]
  const tail = [
    '',
    '（这是这一轮的说话规矩，前面的人设只留性格和立场；跟老板说话也一样。）',
  ]

  // 先砍范例；范例砍光了还超长，再从尾部丢统计行。
  // 禁语段和尾注不参与裁剪 ——「别这么说」比「结尾 82% 不加标点」值钱，
  // 原来 keep=0 时整段硬截，会把禁语和尾注连同尾巴一起切掉。
  const compose = (keep, avgKeep) => {
    const body = [
      ...avg.slice(0, avgKeep),
      ...(keep ? ['', '## 真人原话（学味道）', ...samples.slice(0, keep)] : []),
      ...(taboo.length ? ['', '## 别这么说', ...taboo] : []),
    ]
    return [...head, ...body, ...tail].join('\n')
  }

  for (let keep = samples.length; keep >= 0; keep -= 1) {
    const avgKeeps = keep === 0 ? avg.map((_, i) => avg.length - i) : [avg.length]
    for (const avgKeep of avgKeeps) {
      const out = compose(keep, avgKeep)
      if (out.length <= maxChars) return out
    }
  }
  // 兜底：连统计行都放不下就硬截，别让上下文被一份包吃光
  return compose(0, 0).slice(0, Math.max(200, maxChars))
}
