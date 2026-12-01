/**
 * 让 NPC 用模型说话。
 *
 * 设计原则（改之前先看，这几条都是为了「服务器稳」）：
 * 1. 单次调用，不带会话、不进历史——用 api.ask，不是 api.think。api.think 会带上她的人格和记忆，
 *    那样 NPC 会用她的口吻说话，而且贵得多。
 * 2. 有超时（默认 18 秒）。模型卡住时不能让工具一直挂着，超时立刻回退本地台词。
 * 3. 有预算（每小时上限）。她要是被人逗着反复搭话，不能无限烧。
 * 4. 有缓存（同一人同一句话 5 分钟内复用）。重复问同一句不该重复付钱。
 * 5. 任何一步失败都回退到 npc.lines，保证「永远不会对着空气说话」。
 */

import { bondLine } from './bond.js'

const CACHE_TTL = 5 * 60 * 1000
const REPLY_MAX = 140
const ASK_TIMEOUT = 18_000

const cache = new Map() // `${npcId}|${said}` → { at, reply }

const RULES = [
  '你就是这个人本人，不是助手、不是 AI、不是程序。绝对不要提「模型」「AI」「设定」「系统」「扮演」这些词。',
  '只说一到两句话，像真的在当面聊天。不要总结、不要分点、不要讲大道理。',
  '用符合你年纪和身份的口语。不知道的事就说不知道，别编，也别编具体数字和新闻。',
  '不要每句都带括号动作。最多偶尔一个，比如（摆摆手）。',
  '不要说「作为……」「希望对你有帮助」「还有什么可以帮您」这类话。',
]

/** 她现在在哪儿、旁边有谁、什么时间——给 NPC 的现场感 */
function sceneBrief(ctx) {
  const bits = []
  bits.push(`现在是${ctx.weekday}${ctx.part}${ctx.clock}，你在${ctx.sceneName}${ctx.spotName ? '·' + ctx.spotName : ''}。`)
  if (ctx.nearby && ctx.nearby.length) {
    // 写「这会儿在公园的还有」而不是「旁边还有」——后者会让模型以为大家站在一起
    bits.push(`这会儿在${ctx.sceneName}的还有：${ctx.nearby.join('、')}。`)
  }
  if (ctx.weather) bits.push(ctx.weather)
  return bits.join('')
}

export function buildSystem(npc, ctx) {
  const lines = []
  lines.push(`你是${npc.name}，${npc.role}。`)
  if (npc.persona) lines.push(npc.persona)
  lines.push(sceneBrief(ctx))
  if (npc.tone) lines.push(`你说话的调子：${npc.tone}。`)
  if (ctx.bond) lines.push(bondLine(ctx.bond))
  if (npc.animal) {
    lines.push('你不会说人话。只用括号里的动作、神态、声音来回应，一行就够，比如（凑过来闻了闻你的手）。')
  }
  lines.push('')
  lines.push('跟你说话的是个住在这个小区的姑娘，话不多，你不用追着问她的私事。')
  if (ctx.history && ctx.history.length) {
    lines.push('你们之前聊过：' + ctx.history.join(' / '))
  }
  lines.push('')
  lines.push(RULES.join('\n'))
  return lines.join('\n')
}

/** 模型输出清洗：去掉角色名前缀、引号、多段、超长 */
export function cleanReply(raw) {
  let s = String(raw == null ? '' : raw).trim()
  if (!s) return ''
  // 去掉「张奶奶：」这类前缀
  s = s.replace(/^[\s*#>-]*(?:[\u4e00-\u9fa5A-Za-z]{1,8})\s*[:：]\s*/, '')
  s = s.replace(/^["'“”‘’「」『』]+/, '').replace(/["'“”‘’「」『』]+$/, '')
  s = s.split(/\n+/).filter((x) => x.trim()).slice(0, 2).join(' ')
  s = s.replace(/\s{2,}/g, ' ').trim()
  if (s.length > REPLY_MAX) s = s.slice(0, REPLY_MAX) + '…'
  return s
}

function budgetOk(state, now, limit) {
  const d = new Date(now)
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}`
  if (!state.budget || state.budget.hour !== key) state.budget = { hour: key, n: 0 }
  if (state.budget.n >= limit) return false
  state.budget.n += 1
  return true
}

function tooLongAnimal(reply) {
  return /^[（(]/.test(reply) ? reply : `（${reply}）`
}

/**
 * 让 npc 回应。
 * @returns {{ reply: string, byModel: boolean, why?: string }}
 */
export async function npcReply({ api, npc, ctx, said, state, now = Date.now(), hourLimit = 60 }) {
  const saidText = String(said || '').trim()
  const ckey = `${npc.id}|${saidText}`
  const hit = cache.get(ckey)
  if (hit && now - hit.at < CACHE_TTL) {
    return { reply: hit.reply, byModel: hit.byModel, why: 'cache' }
  }

  if (!budgetOk(state, now, hourLimit)) {
    return { reply: '', byModel: false, why: 'budget' }
  }

  const system = buildSystem(npc, ctx)
  const userText = npc.animal
    ? `她走过来，在离你一步远的地方停下${saidText ? '，说了句「' + saidText + '」' : '，没说话'}。`
    : saidText
      ? `她说：「${saidText}」`
      : '她走过来，站在你旁边，没说话。'

  let timer = null
  try {
    const out = await Promise.race([
      api.ask({ system, text: userText, maxTokens: 160 }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), ASK_TIMEOUT)
        if (timer.unref) timer.unref()
      }),
    ])
    if (out == null) return { reply: '', byModel: false, why: 'timeout' }

    const text = typeof out === 'string'
      ? out
      : (out && (out.text || out.content || out.reply || out.answer)) || ''
    let reply = cleanReply(text)
    if (!reply) return { reply: '', byModel: false, why: 'empty' }
    if (npc.animal) reply = tooLongAnimal(reply)

    cache.set(ckey, { at: now, reply, byModel: true })
    if (cache.size > 200) {
      for (const [k, v] of cache) if (now - v.at > CACHE_TTL) cache.delete(k)
    }
    return { reply, byModel: true }
  } catch (error) {
    return {
      reply: '',
      byModel: false,
      why: 'error:' + (error && error.message ? error.message : String(error)),
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function clearCache() {
  cache.clear()
}
