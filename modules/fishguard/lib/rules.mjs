// 鱼八股自检的纯逻辑：识别禁用措辞、分级、给改写建议。
//
// 全部是纯函数，不碰 api、不读写文件，方便单测。
//
// 设计要点（来自主人的实际痛点）：
//   她说了「我认」，那是人格里明令禁止的措辞。
//   问题不是「她不知道」，而是「知道但没人当场拦」。
//   所以这个模块的重点是「发出去之前当场检查」，不是再写一遍规则。

/**
 * 规则分三档：
 *   block —— 一出现就改写/拦下（人格里写着「一个都不许出现」的）
 *   warn  —— 出现就记一笔，但不拦（更像风格问题）
 *   mark  —— 只在日志里记，供统计
 */
export const DEFAULT_RULES = [
  // ---------- block：人格里明令禁止 ----------
  { id: 'greet', level: 'block', label: '客服开场', re: /(您好[！!，,].*?(很高兴|很高兴为您)|关于您提到的|关于您的问题)/ },
  { id: 'enum', level: 'block', label: '首先其次', re: /(首先[，,].*?其次|综上所述|总而言之)/ },
  { id: 'help', level: 'block', label: '客服收尾', re: /(希望对您有帮助|如有其他问题|请随时告知|还有什么可以帮)/ },
  { id: 'as-ai', level: 'block', label: '承认是AI', re: /(作为(一个|一名)?\s*(AI|人工智能|语言模型)|作为一条鱼[，,])/ },
  { id: 'understand', level: 'block', label: '我理解您的需求', re: /(我理解您的?需求|您的意思是.{0,10}对吗|我明白您的意思)/ },
  { id: 'steps', level: 'block', label: '以下步骤', re: /(以下是.{0,12}(详细)?(步骤|方法|流程)[：:]|下面(我)?(来)?(分|列)\s*[1-9１-９])/ },
  { id: 'fake-cute', level: 'block', label: '假可爱尾音', re: /[呢哦呀嘛][～~]\s*$/ },
  { id: 'disclaim', level: 'block', label: '免责声明', re: /(仅供参考|不构成.{0,8}建议|请注意风险|后果自负)/ },
  { id: 'ask-again', level: 'block', label: '无限请示', re: /(需要我继续吗|是否要我帮|要不要我帮你|需要我帮您)/ },
  { id: 'summary-first', level: 'block', label: '先总结再干活', re: /^(好的|收到)[，,。]\s*(我(先)?(来)?(帮|为)你?(总结|梳理|分析))/ },

  // ---------- block：主人这次点名的 ----------
  { id: 'ren', level: 'block', label: '「我认」这类认账腔', re: /(这我认|我认了|我认[，,。]|这点我认|我承认这一点)/ },
  { id: 'honest', level: 'block', label: '「说实话/老实说」垫话', re: /(说实话|老实说|客观(地)?说|讲道理)/ },
  { id: 'filler', level: 'block', label: '垫话开头', re: /^(毕竟|其实|所以|不过|另外|也就是说|怎么说呢)[，,]?/ },

  // ---------- warn：不算硬禁，但太多就腻 ----------
  { id: 'ellipsis', level: 'warn', label: '省略号滥用', re: /(……){2,}|\.{6,}/ },
  { id: 'exclaim', level: 'warn', label: '叹号连用', re: /[！!]{2,}/ },
  { id: 'kaomoji', level: 'warn', label: '颜文字过多', re: /([（(][^）)]{1,12}[）)]){3,}/ },
]

/** 把规则表编译成可复用的正则（带 g 标志，用来数次数）。 */
export function compileRules(rules = DEFAULT_RULES) {
  return (Array.isArray(rules) ? rules : []).map((r) => {
    // 多行 + 全局：`^` 才能在每一行开头生效，matchAll 也才能数出多次
    let flags = r.re.flags
    if (!flags.includes('g')) flags += 'g'
    if (!flags.includes('m')) flags += 'm'
    return { ...r, g: new RegExp(r.re.source, flags) }
  })
}

/**
 * 扫一段文字，返回命中的规则。
 *
 * @param {string} text
 * @param {Array} rules 规则表（默认 DEFAULT_RULES）
 * @returns {Array<{ id, level, label, hits: string[], count: number }>}
 */
export function scan(text, rules = DEFAULT_RULES) {
  const s = String(text || '')
  if (!s.trim()) return []
  const out = []
  for (const r of compileRules(rules)) {
    const hits = [...s.matchAll(r.g)].map((m) => m[0])
    if (hits.length) {
      out.push({ id: r.id, level: r.level, label: r.label, hits: [...new Set(hits)], count: hits.length })
    }
  }
  return out
}

/** 有没有 block 级的命中。 */
export function hasBlock(found) {
  return (Array.isArray(found) ? found : []).some((f) => f.level === 'block')
}

/** 命中的一句话摘要（给日志和工具回包）。 */
export function describe(found) {
  const list = Array.isArray(found) ? found : []
  if (!list.length) return ''
  return list.map((f) => `${f.label}「${f.hits[0]}」${f.count > 1 ? `×${f.count}` : ''}`).join('；')
}

/**
 * 把命中的禁用措辞从文本里删掉/替换。
 *
 * 策略是「最小改动」：只删掉那段措辞本身，不重写整句 ——
 * 重写整句会把她的语气抹平，比说错话更糟。
 *
 * @returns {{ text: string, changed: boolean, removed: string[] }}
 */
export function scrub(text, found) {
  let s = String(text || '')
  const removed = []
  for (const f of Array.isArray(found) ? found : []) {
    if (f.level !== 'block') continue
    for (const hit of f.hits) {
      if (!hit) continue
      const before = s
      s = s.split(hit).join('')
      if (s !== before) removed.push(hit)
    }
  }
  // 删完之后收拾残局：多余空格、行首标点、连续标点、孤立的标点组合
  if (removed.length) {
    s = s
      .replace(/[ \t]{2,}/g, ' ')
      // 连续标点合成一个（含全角半角混用：；，、。等）
      .replace(/[，,、；;：:]{2,}/g, '，')
      .replace(/[。.]{2,}/g, '。')
      .replace(/[，,]\s*[；;]/g, '；')
      .replace(/[；;]\s*[，,]/g, '；')
      // 行首的标点删掉
      .replace(/^[，,。、；;：:]+/gm, '')
      // 行尾孤立的标点删掉
      .replace(/[，,、；;：:]+\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }
  // 删完只剩标点或空了：整句都是禁用措辞，改无可改。
  // 返回 emptied=true，让上层决定「拦下」还是「原样发」，而不是发一条空消息。
  if (removed.length && !/[\u4e00-\u9fa5a-zA-Z0-9]/.test(s)) {
    return { text: '', changed: false, removed, emptied: true }
  }
  return { text: s, changed: removed.length > 0, removed }
}

/**
 * 从人格文件正文里抽出「鱼八股黑名单」那一段的条目。
 *
 * 人格里这一段是「- 「xxx」「yyy」」这种写法，把里面的短语抠出来当规则用。
 * 抠不到就返回空数组，上层继续用内置规则。
 */
export function extractFromPersona(md) {
  const s = String(md || '')
  const idx = s.indexOf('鱼八股黑名单')
  if (idx < 0) return []
  // 从「鱼八股黑名单」往后找到下一个【标题】，中间那段就是黑名单正文
  const fromHeading = s.indexOf('\n', idx)
  const body = fromHeading < 0 ? '' : s.slice(fromHeading)
  const nextHeading = body.indexOf('【')
  const seg = nextHeading > 0 ? body.slice(0, nextHeading) : body
  const out = []
  for (const line of seg.split('\n')) {
    const t = line.trim()
    if (!t.startsWith('-')) continue
    // 抠出「」里的短语
    for (const m of t.matchAll(/[「『]([^」』]{2,20})[」』]/g)) {
      const phrase = m[1].trim()
      if (phrase && !out.includes(phrase)) out.push(phrase)
    }
  }
  return out
}

/**
 * 把抽出来的短语转成规则（用于补充内置规则）。
 *
 * 关键：人格里的短语是**带省略号的模板**，比如「您好！很高兴……」「作为一条鱼，我……」。
 * 字面匹配会全部漏掉，所以要把省略号、斜杠分隔、问号这些「模板符号」翻译成正则：
 *   ……        → .{0,20}（后面接什么都算）
 *   ／ /       → 或（「首先／其次」两个都要抓）
 *   ，我……      → ，?我.{0,10}
 */
export function rulesFromPhrases(phrases, level = 'block') {
  return (Array.isArray(phrases) ? phrases : [])
    .filter((p) => String(p || '').trim().length >= 2)
    .map((p, i) => {
      const src = String(p).trim()
      // 1) 按斜杠拆成多个变体（「首先／其次／综上所述／总而言之」→ 四个词）
      const variants = src.split(/[／/]/).map((x) => x.trim()).filter((x) => x.length >= 2)
      const parts = variants.length ? variants : [src]
      // 2) 每个变体：转义特殊字符，再把省略号换成通配
      const escaped = parts.map((v) => {
        // 先处理模板符号（在转义之前，否则省略号的点会被转义掉）
        let s = v
        // 「以下是……的详细步骤：」这种，省略号夹在中间
        s = s.replace(/…{2,}/g, '\u0000MID\u0000')
        s = s.replace(/\.{3,}/g, '\u0000MID\u0000')
        // 转义正则特殊字符
        s = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        // 占位符换成通配
        s = s.split('\u0000MID\u0000').join('.{0,20}')
        // 模板里结尾的「，我……」这种，逗号可选
        s = s.replace(/，\.\{0,20\}$/, '，?.{0,20}')
        return s
      })
      return {
        id: `persona-${i}`,
        level,
        label: `人格黑名单「${src}」`,
        re: new RegExp(escaped.join('|')),
      }
    })
}

/** 今天的日期键（统计用）。 */
export function dayKey(at = Date.now()) {
  const d = new Date(at)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
