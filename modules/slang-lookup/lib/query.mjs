// 从聊天里认出「这是在问一个梗 / 黑话」并把要查的词抽出来。
//
// 全部是纯函数：不联网、不读写文件、不碰 api，方便单测。
// 设计原则：宁可漏判也不误判——误判会让她在普通闲聊里突然开始查词，
// 既浪费请求也显得莫名其妙。

/** 句子里用来断句的标点。抽词只在最后一个分句里找，避免把整段话当成词。 */
const SPLIT = /[，。！？；：、,.!?;:\n\r]+/

/**
 * 求解释的问法。每条都要能取出「要查的东西」。
 * 顺序有意义：更具体的（是什么梗）排在更泛的（是什么）前面。
 */
const PATTERNS = [
  /^(.{2,24}?)(?:是|算|属于)?(?:什么|啥)梗[啊呀呢吗？?]*$/,
  /^(.{2,24}?)(?:这个|那个)?(?:梗|黑话|说法)(?:是)?(?:什么|啥)(?:意思|梗)?[啊呀呢吗？?]*$/,
  /^(.{2,24}?)(?:是|到底|究竟)(?:谁|啥|什么)(?:啊|呀|呢|吗)?[？?]*$/,
  /^(.{2,24}?)(?:是)?(?:什么|啥)(?:意思|含义)[啊呀呢吗？?]*$/,
  /^(.{2,24}?)(?:是什么|啥是|是啥)意思[啊呀呢吗？?]*$/,
  /^(.{2,24}?)(?:出自|来自|哪来|哪儿来|哪里来)(?:的|哪)?[？?]*$/,
  /^(?:不懂|不理解|没听懂|看不懂|求解释|求科普|解释一下|说说)[:：\s]*(.{2,24})$/,
  /^(.{2,24}?)(?:是什么|是啥)[？?]*$/,
]

/** 抽出来的词里要去掉的头尾噪声。 */
const LEAD = /^(?:这个|那个|就是|那个叫|叫做|所谓的|请问|问一下|问下|你知道|你懂|听说|好像|刚说的|刚才说的)\s*/
const TAIL = /(?:这个梗|那个梗|的梗|梗|这个词|这个词儿|这个词是什么意思|是什么|是啥|什么意思|啥意思|是谁|是谁啊|的来历|的出处|怎么来的|是什么东西|什么玩意|啥玩意)+$/

/** 明显不是名词的尾巴，抽出来也是废话。 */
const STOP = new Set(['什么', '啥', '谁', '这个', '那个', '意思', '东西', '玩意', '梗', '黑话', '说法', '词'])

const pad = (s) => String(s ?? '').trim()

/**
 * 判断这句话是不是在求解释，并抽出要查的词。
 *
 * @param {string} text 原始消息
 * @returns {{ query: string, pattern: string } | null}
 *   query 为空串表示「是在问，但没抽出可查的词」——调用方应放弃，不要拿整句话去搜。
 */
export function extractQuery(text) {
  const raw = pad(text)
  if (!raw || raw.length > 120) return null

  // 只看最后一个分句：前面的往往是上下文，真正要问的在句尾。
  const parts = raw.split(SPLIT).map(pad).filter(Boolean)
  if (!parts.length) return null
  const candidates = [parts[parts.length - 1], ...parts.slice(0, -1).reverse()]

  for (const seg of candidates) {
    for (const re of PATTERNS) {
      const m = re.exec(seg)
      if (!m) continue
      const q = clean(m[1])
      if (!q) return { query: '', pattern: re.source }
      return { query: q, pattern: re.source }
    }
  }
  return null
}

/** 去掉头尾噪声、去掉末尾标点；不够像词就返回空串。 */
export function clean(word) {
  let w = pad(word)
  w = w.replace(/^[「『"'（(【\[]+/, '').replace(/[」』"'）)】\]]+$/, '')
  w = w.replace(LEAD, '')
  // 反复剥尾巴，处理「XX这个梗是什么意思」这种叠加
  for (let i = 0; i < 3; i++) {
    const next = w.replace(TAIL, '').trim()
    if (next === w) break
    w = next
  }
  w = w.replace(/[？?！!。，,、~～\s]+$/g, '').trim()
  if (w.length < 2 || w.length > 24) return ''
  if (STOP.has(w)) return ''
  return w
}

/**
 * 给查询词生成几个变体，按优先级排。
 * 中文梗常见的写法差异：带「的」/不带、全角/半角、书名号、多余空格。
 */
export function variantsOf(query) {
  const q = clean(query)
  if (!q) return []
  const out = [q]
  const push = (v) => { const s = pad(v); if (s && s.length >= 2 && s.length <= 24 && !out.includes(s)) out.push(s) }
  push(q.replace(/\s+/g, ''))
  push(q.replace(/的/g, ''))
  push(q.replace(/[「」『』《》"'']/g, ''))
  return out.slice(0, 4)
}

/** 是不是一个像样的词（给命令参数做校验用）。 */
export function looksLikeTerm(word) {
  const w = pad(word)
  return w.length >= 1 && w.length <= 40
}

/** 归一化：去空白、标点、书名号、「的」，转小写。用来做宽松包含比较。 */
export function normalizeForMatch(text) {
  return pad(text)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[「」『』《》〈〉"'`''""·・,，。.、!！?？:：;；\-_/\\|()（）\[\]【】~～]/g, '')
    .replace(/的/g, '')
}

/**
 * 词条标题和查询词的相关度，分三档。
 *
 *   'match'  —— 归一化后互相包含，最可信
 *   'likely' —— 查询里过半的二字片段出现在标题上（萌百分字召回的真条目常这样）
 *   ''       —— 不相关
 *
 * 为什么要分档：萌娘百科按字面分字召回，实测「dsh破甲」会带回「少女前线:Kord」，
 * 而「yyds」的条目名是「永远的神」，字面上跟查询毫无重合。
 * 一刀切会同时误杀真条目、放过噪声，所以按档给下游用。
 */
export function relevanceOf(term, { title, aliases = [] } = {}) {
  const q = normalizeForMatch(term)
  if (!q) return ''
  const cands = [title, ...(Array.isArray(aliases) ? aliases : [])]
    .map(normalizeForMatch)
    .filter((c) => c && c.length >= 2)
  if (!cands.length) return ''

  if (cands.some((c) => c.includes(q) || q.includes(c))) return 'match'

  // 宽松档：按 2 字滑窗切查询，看命中比例
  if (q.length < 4) return ''
  const grams = []
  for (let i = 0; i + 2 <= q.length; i++) grams.push(q.slice(i, i + 2))
  if (!grams.length) return ''
  const best = Math.max(...cands.map((c) => grams.filter((g) => c.includes(g)).length / grams.length))
  return best >= 0.5 ? 'likely' : ''
}

/** 是否至少算「可能相关」。 */
export function isRelevant(term, entry) {
  return relevanceOf(term, entry) !== ''
}

/**
 * 是不是纯拉丁字母的短缩写（yyds、awsl、ddys 这种）。
 *
 * 这类词的条目名往往和缩写毫无字面关系 ——「yyds」在萌百的条目叫「永远的神」，
 * 字面校验一定判成不相关。所以单独开一档：纯缩写时信任数据源自己的相关度排序，
 * 只取它排第一的那条，并标记成「可能相关」让模型自己判断。
 */
export function isLatinAbbrev(term) {
  const t = pad(term)
  return /^[a-z]{2,6}$/i.test(t)
}
