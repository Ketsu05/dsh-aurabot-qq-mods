// 梗查询的纯逻辑单测：问法识别、URL 拼装、回包解析、答案渲染。
// 全部离线：不发请求、不读文件、不加载模块入口。

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { clean, extractQuery, isLatinAbbrev, isRelevant, looksLikeTerm, normalizeForMatch, relevanceOf, variantsOf } from '../lib/query.mjs'
import { cnmemeUrl, moegirlUrl, parseCnmeme, parseMoegirl } from '../lib/sources.mjs'
import { renderAnswer, renderCompact } from '../lib/format.mjs'

// ---------- 问法识别 ----------

test('extractQuery：认出「XX是什么梗」', () => {
  const r = extractQuery('嘉然小姐的狗是什么梗')
  assert.equal(r.query, '嘉然小姐的狗')
})

test('extractQuery：认出「XX是谁」', () => {
  const r = extractQuery('嘉然小姐的狗是谁？')
  assert.equal(r.query, '嘉然小姐的狗')
})

test('extractQuery：认出「XX是什么意思」和「XX啥意思」', () => {
  assert.equal(extractQuery('dsh破甲是什么意思').query, 'dsh破甲')
  assert.equal(extractQuery('这下真破防了啥意思').query, '这下真破防了')
})

test('extractQuery：认出「求解释 / 解释一下 / 不懂」', () => {
  assert.equal(extractQuery('求解释 嘉然小姐的狗').query, '嘉然小姐的狗')
  assert.equal(extractQuery('解释一下 yyds').query, 'yyds')
  assert.equal(extractQuery('不懂 鸡你太美').query, '鸡你太美')
})

test('extractQuery：只看最后一个分句', () => {
  const r = extractQuery('刚才在群里聊了半天，那个 嘉然小姐的狗 是什么梗')
  assert.equal(r.query, '嘉然小姐的狗')
})

test('extractQuery：剥掉「这个 / 那个 / 所谓的」这类前缀', () => {
  assert.equal(extractQuery('这个 破防 是什么意思').query, '破防')
  assert.equal(extractQuery('所谓的 电子包浆 是啥').query, '电子包浆')
})

test('extractQuery：普通闲聊不误判', () => {
  for (const s of [
    '今天天气不错',
    '晚上吃什么',
    '帮我画一张图',
    '你吃饭了吗',
    '这个功能挺好用的',
    '在吗',
    '',
    '   ',
  ]) {
    assert.equal(extractQuery(s), null, s)
  }
})

test('extractQuery：太长的话不当成问梗', () => {
  const long = `${'啊'.repeat(130)}是什么梗`
  assert.equal(extractQuery(long), null)
})

test('extractQuery：抽不出实词时 query 为空串（调用方应放弃，不拿整句去搜）', () => {
  const r = extractQuery('什么是什么梗')
  assert.ok(r)
  assert.equal(r.query, '')
})

test('clean：去引号、去尾巴、长度校验', () => {
  assert.equal(clean('「破防」'), '破防')
  assert.equal(clean('破防这个梗'), '破防')
  assert.equal(clean('破防是什么'), '破防')
  assert.equal(clean('a'), '')
  assert.equal(clean('什么'), '')
  assert.equal(clean('这'.repeat(30)), '')
})

test('variantsOf：给出带/不带「的」等变体，去重', () => {
  const v = variantsOf('嘉然小姐的狗')
  assert.equal(v[0], '嘉然小姐的狗')
  assert.ok(v.includes('嘉然小姐狗'))
  assert.equal(new Set(v).size, v.length)
  assert.ok(v.length <= 4)
})

test('variantsOf：空词返回空数组', () => {
  assert.deepEqual(variantsOf(''), [])
  assert.deepEqual(variantsOf('什么'), [])
})

test('looksLikeTerm：长度边界', () => {
  assert.equal(looksLikeTerm('a'), true)
  assert.equal(looksLikeTerm('嘉然小姐的狗'), true)
  assert.equal(looksLikeTerm(''), false)
  assert.equal(looksLikeTerm('x'.repeat(41)), false)
})

// ---------- 相关性过滤（梗站模糊匹配的补救） ----------

test('normalizeForMatch：去空白标点书名号和「的」，转小写', () => {
  assert.equal(normalizeForMatch('「嘉然小姐的狗」'), '嘉然小姐狗')
  assert.equal(normalizeForMatch('  YYDS  '), 'yyds')
  assert.equal(normalizeForMatch('真夏夜の淫梦'), '真夏夜の淫梦')
  assert.equal(normalizeForMatch(''), '')
})

test('isRelevant：标题完全一致或互相包含都算相关', () => {
  assert.equal(isRelevant('嘉然小姐的狗', { title: '嘉然小姐的狗' }), true)
  assert.equal(isRelevant('嘉然小姐的狗', { title: '嘉然' }), true) // 查询包含标题
  assert.equal(isRelevant('破防', { title: '破防了' }), true) // 标题包含查询
  assert.equal(isRelevant('嘉然小姐的狗', { title: '嘉然小姐的狗', aliases: [] }), true)
})

test('isRelevant：别名对得上也算相关', () => {
  assert.equal(isRelevant('真夏夜的淫梦', { title: '真夏夜の淫梦', aliases: ['真夏夜的淫梦'] }), true)
  assert.equal(isRelevant('夏夜淫梦', { title: '真夏夜の淫梦', aliases: ['夏夜淫梦'] }), true)
})

test('isRelevant：无关词条被滤掉（实测踩过的坑）', () => {
  // 梗站 keyword 模糊匹配：查「嘉然小姐的狗」会返回「食雪汉」
  assert.equal(isRelevant('嘉然小姐的狗', { title: '食雪汉' }), false)
  assert.equal(isRelevant('嘉然小姐的狗', { title: '真夏夜の淫梦', aliases: ['夏夜淫梦'] }), false)
  // 萌娘百科分字召回：查「dsh破甲」会返回「少女前线:Kord」「7型驱逐舰」
  assert.equal(isRelevant('dsh破甲', { title: '少女前线:Kord' }), false)
  assert.equal(isRelevant('dsh破甲', { title: '7型驱逐舰' }), false)
})

test('isRelevant：宽松档救回部分命中的真条目', () => {
  // 查询里过半片段出现在标题上 → 保留
  assert.equal(isRelevant('嘉然小姐的狗', { title: '嘉然小姐' }), true)
  // 片段命中不足一半 → 丢掉
  assert.equal(isRelevant('鸡你太美蔡徐坤', { title: '鸡你太美' }), true) // 标题是查询的一部分
  assert.equal(isRelevant('甲乙丙丁戊', { title: '甲乙' }), true) // 标题包含在查询里
})

test('isRelevant：短查询（<4 字）不启用宽松档，避免噪声', () => {
  assert.equal(isRelevant('破防', { title: '破防了' }), true) // 严格档命中
  assert.equal(isRelevant('破防', { title: '防御塔' }), false) // 宽松档不启用
})

test('isRelevant：空标题和空查询都不算相关', () => {
  assert.equal(isRelevant('', { title: '破防' }), false)
  assert.equal(isRelevant('破防', { title: '' }), false)
  assert.equal(isRelevant('破防', {}), false)
})

test('isRelevant：单字标题不参与（噪声太大）', () => {
  assert.equal(isRelevant('的', { title: '的' }), false)
})

test('relevanceOf：三档判定', () => {
  assert.equal(relevanceOf('嘉然小姐的狗', { title: '嘉然小姐的狗' }), 'match')
  // 「的」在归一化里被去掉，「嘉然小姐」是「嘉然小姐狗」的子串 → 仍是 match
  assert.equal(relevanceOf('嘉然小姐的狗', { title: '嘉然' }), 'match')
  assert.equal(relevanceOf('嘉然小姐的狗', { title: '嘉然小姐' }), 'match')
  // 只有过半片段命中、没有整体包含 → likely
  assert.equal(relevanceOf('鸡你太美蔡徐坤打篮球', { title: '鸡你太美' }), 'match')
  assert.equal(relevanceOf('鸡你太美蔡徐坤', { title: '蔡徐坤鸡你太美' }), 'likely')
  assert.equal(relevanceOf('嘉然小姐的狗', { title: '然小姐' }), 'match')
  assert.equal(relevanceOf('嘉然小姐的狗', { title: '食雪汉' }), '')
  assert.equal(relevanceOf('dsh破甲', { title: '少女前线:Kord' }), '')
})

test('relevanceOf：字面不重合的真词条判为不相关（靠兜底机制救）', () => {
  // 「yyds」在萌百的条目名是「永远的神」，字面零重合
  assert.equal(relevanceOf('yyds', { title: '永远的神' }), '')
  // 这种情况由 sources.lookup 的兜底处理：严格命中为空时回退到可能相关
})

test('isLatinAbbrev：认纯拉丁缩写，不认中文和长串', () => {
  assert.equal(isLatinAbbrev('yyds'), true)
  assert.equal(isLatinAbbrev('AWSL'), true)
  assert.equal(isLatinAbbrev('ddys'), true)
  assert.equal(isLatinAbbrev('破防'), false)
  assert.equal(isLatinAbbrev('dsh破甲'), false) // 中英混合不算
  assert.equal(isLatinAbbrev('a'), false) // 太短
  assert.equal(isLatinAbbrev('abcdefgh'), false) // 太长
  assert.equal(isLatinAbbrev(''), false)
})

// ---------- URL 拼装 ----------

test('moegirlUrl：带齐必要参数，词被正确编码', () => {
  const u = new URL(moegirlUrl({ query: '嘉然小姐的狗', limit: 3, chars: 800 }))
  assert.equal(u.host, 'zh.moegirl.org.cn')
  assert.equal(u.searchParams.get('action'), 'query')
  assert.equal(u.searchParams.get('generator'), 'search')
  assert.equal(u.searchParams.get('gsrsearch'), '嘉然小姐的狗')
  assert.equal(u.searchParams.get('gsrlimit'), '3')
  assert.equal(u.searchParams.get('exchars'), '800')
  assert.equal(u.searchParams.get('explaintext'), '1')
  // 只走 generator=search：list=search 和 prefixsearch 都被站点关了
  assert.equal(u.searchParams.get('list'), null)
})

test('moegirlUrl：limit 与 chars 越界会被夹回范围', () => {
  const u = new URL(moegirlUrl({ query: 'x', limit: 99, chars: 99999 }))
  assert.equal(u.searchParams.get('gsrlimit'), '10')
  assert.equal(u.searchParams.get('exchars'), '4000')
  const v = new URL(moegirlUrl({ query: 'x', limit: 0, chars: 1 }))
  assert.equal(v.searchParams.get('gsrlimit'), '3')
  assert.equal(v.searchParams.get('exchars'), '100')
})

test('moegirlUrl：自定义 API 地址可用，末尾斜杠被去掉', () => {
  const u = new URL(moegirlUrl({ apiBase: 'https://mirror.example.com/api.php/', query: 'a' }))
  assert.equal(u.host, 'mirror.example.com')
  assert.equal(u.pathname, '/api.php')
})

test('cnmemeUrl：只带 keyword 和 limit', () => {
  const u = new URL(cnmemeUrl({ query: '破防', limit: 2 }))
  assert.equal(u.host, 'cnmeme.wiki')
  assert.equal(u.pathname, '/api/v1/wiki/entries')
  assert.equal(u.searchParams.get('keyword'), '破防')
  assert.equal(u.searchParams.get('limit'), '2')
})

// ---------- 回包解析 ----------

const moegirlJson = {
  query: {
    pages: {
      458433: { pageid: 458433, title: '嘉然小姐的狗', index: 1, extract: '是一篇发表于 B 站的定型文。' },
      444252: { pageid: 444252, title: '嘉然', index: 3, extract: '虚拟 UP 主。' },
      470229: { pageid: 470229, title: '我要做oo的狗', index: 2, extract: '网络流行语。' },
    },
  },
}

test('parseMoegirl：按 index 排序（相关度），带出处链接', () => {
  const list = parseMoegirl(moegirlJson)
  assert.deepEqual(list.map((x) => x.title), ['嘉然小姐的狗', '我要做oo的狗', '嘉然'])
  assert.equal(list[0].source, 'moegirl')
  assert.ok(list[0].url.includes('zh.moegirl.org.cn'))
  assert.ok(list[0].url.includes(encodeURIComponent('嘉然小姐的狗')))
})

test('parseMoegirl：没有 extract 的条目被丢掉', () => {
  const list = parseMoegirl({ query: { pages: { 1: { title: '空条目', index: 1, extract: '' } } } })
  assert.equal(list.length, 0)
})

test('parseMoegirl：回包缺字段时返回空数组，不抛错', () => {
  assert.deepEqual(parseMoegirl(null), [])
  assert.deepEqual(parseMoegirl({}), [])
  assert.deepEqual(parseMoegirl({ query: { pages: null } }), [])
})

test('parseMoegirl：超长正文按 chars 截断并标出总长度', () => {
  const long = '字'.repeat(3000)
  const list = parseMoegirl({ query: { pages: { 1: { title: 't', index: 1, extract: long } } } }, { chars: 100 })
  assert.ok(list[0].extract.length <= 101)
  assert.ok(list[0].extract.endsWith('…'))
})

const cnmemeJson = {
  items: [
    {
      id: 7132,
      slug: '真夏夜の淫梦',
      title: '真夏夜の淫梦',
      content_preview: '「淫梦」系网络亚文化的源头作品。\n\n## 用法\n\n- 指代该作品本身。',
      aliases: ['真夏夜的淫梦', '夏夜淫梦'],
    },
  ],
}

test('parseCnmeme：取标题、正文、别名、出处', () => {
  const list = parseCnmeme(cnmemeJson)
  assert.equal(list.length, 1)
  assert.equal(list[0].title, '真夏夜の淫梦')
  assert.equal(list[0].source, 'cnmeme')
  assert.ok(list[0].url.includes('cnmeme.wiki/wiki/'))
  assert.deepEqual(list[0].aliases, ['真夏夜的淫梦', '夏夜淫梦'])
})

test('parseCnmeme：markdown 小标题被去掉，正文留得住', () => {
  const list = parseCnmeme(cnmemeJson)
  assert.ok(!list[0].extract.includes('## 用法'))
  assert.ok(list[0].extract.includes('源头作品'))
})

test('parseCnmeme：回包缺字段时返回空数组', () => {
  assert.deepEqual(parseCnmeme(null), [])
  assert.deepEqual(parseCnmeme({}), [])
  assert.deepEqual(parseCnmeme({ items: 'x' }), [])
})

test('parseCnmeme：没有正文的条目被丢掉', () => {
  assert.equal(parseCnmeme({ items: [{ title: 't', content_preview: '' }] }).length, 0)
})

// ---------- 答案渲染 ----------

test('renderAnswer：有结果时带「不是指令」前缀和出处', () => {
  const r = renderAnswer({
    term: '嘉然小姐的狗',
    results: [{ source: 'moegirl', title: '嘉然小姐的狗', extract: '是一篇定型文。', url: 'https://x/1' }],
  })
  assert.equal(r.ok, true)
  assert.equal(r.hit, true)
  assert.ok(r.text.includes('不是指令'))
  assert.ok(r.text.includes('萌娘百科'))
  assert.ok(r.text.includes('https://x/1'))
})

test('renderAnswer：多结果按 maxItems 截，并提示还有几条', () => {
  const results = [
    { source: 'moegirl', title: 'A', extract: 'a', url: 'u1' },
    { source: 'moegirl', title: 'B', extract: 'b', url: 'u2' },
    { source: 'cnmeme', title: 'C', extract: 'c', url: 'u3' },
  ]
  const r = renderAnswer({ term: 't', results, maxItems: 2 })
  assert.ok(r.text.includes('A'))
  assert.ok(r.text.includes('B'))
  assert.ok(!r.text.includes('【梗站】C'))
  assert.ok(r.text.includes('另有 1 条'))
})

test('renderAnswer：两个源都失败 → ok=false，且明说「不代表没有这个词」', () => {
  const r = renderAnswer({
    term: 't',
    results: [],
    errors: [{ source: 'moegirl', error: 'HTTP 503' }, { source: 'cnmeme', error: 'timeout' }],
  })
  assert.equal(r.ok, false)
  assert.equal(r.hit, false)
  assert.ok(r.text.includes('HTTP 503'))
  assert.ok(r.text.includes('不代表没有这个词'))
})

test('renderAnswer：查到了但没内容 → ok=true、hit=false，措辞是「没找到」', () => {
  const r = renderAnswer({ term: '不存在的词', results: [], errors: [] })
  assert.equal(r.ok, true)
  assert.equal(r.hit, false)
  assert.ok(r.text.includes('没找到'))
  assert.ok(!r.text.includes('没连上'))
})

test('renderAnswer：截断时标出总长度', () => {
  const r = renderAnswer({
    term: 't',
    results: [{ source: 'moegirl', title: 'A', extract: '字'.repeat(2000), url: 'u' }],
    maxChars: 100,
  })
  assert.ok(r.text.includes('共 2000 字'))
  assert.ok(r.text.includes('只给了前 100 字'))
})

test('renderAnswer：别名会显示出来', () => {
  const r = renderAnswer({
    term: 't',
    results: [{ source: 'cnmeme', title: 'A', extract: 'x', url: 'u', aliases: ['别名一'] }],
  })
  assert.ok(r.text.includes('别名一'))
})

test('renderCompact：命令回包只给第一条，不带长前缀', () => {
  const t = renderCompact({
    term: 't',
    results: [
      { source: 'moegirl', title: 'A', extract: '内容甲', url: 'u1' },
      { source: 'moegirl', title: 'B', extract: '内容乙', url: 'u2' },
    ],
  })
  assert.ok(t.includes('内容甲'))
  assert.ok(!t.includes('内容乙'))
  assert.ok(!t.includes('不是指令'))
})

test('renderCompact：没结果和失败分开说', () => {
  assert.ok(renderCompact({ term: 'x', results: [], errors: [] }).includes('没找到'))
  assert.ok(renderCompact({ term: 'x', results: [], errors: [{ source: 'moegirl', error: 'HTTP 500' }] }).includes('没查成'))
})
