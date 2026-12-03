// 鱼八股自检的纯逻辑单测：规则命中、分级、清理、人格黑名单抽取。

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  DEFAULT_RULES,
  dayKey,
  describe,
  extractFromPersona,
  hasBlock,
  rulesFromPhrases,
  scan,
  scrub,
} from '../lib/rules.mjs'

// ---------- 命中 ----------

test('scan：抓「我认」（主人这次点名的）', () => {
  const f = scan('这我认，是我搞砸了。')
  assert.ok(f.length > 0)
  assert.equal(f[0].level, 'block')
  assert.ok(f[0].label.includes('我认'))
})

test('scan：抓「说实话」垫话', () => {
  const f = scan('说实话，这个我不太确定。')
  assert.ok(f.some((x) => x.id === 'honest'))
})

test('scan：抓客服开场', () => {
  const f = scan('您好！很高兴为您服务。')
  assert.ok(f.some((x) => x.id === 'greet'))
})

test('scan：抓「首先…其次」', () => {
  const f = scan('首先，这个要看情况；其次，还得看人。')
  assert.ok(f.some((x) => x.id === 'enum'))
})

test('scan：抓「作为一条鱼」', () => {
  const f = scan('作为一条鱼，我觉得水有点凉。')
  assert.ok(f.some((x) => x.id === 'as-ai'))
})

test('scan：抓免责声明', () => {
  const f = scan('以上仅供参考，不构成任何建议。')
  assert.ok(f.some((x) => x.id === 'disclaim'))
})

test('scan：抓无限请示', () => {
  const f = scan('需要我继续吗？')
  assert.ok(f.some((x) => x.id === 'ask-again'))
})

test('scan：抓垫话开头', () => {
  const f = scan('其实我也没想好。')
  assert.ok(f.some((x) => x.id === 'filler'))
})

test('scan：warn 级（省略号滥用）', () => {
  const f = scan('这个……嗯……不太好说…………')
  assert.ok(f.some((x) => x.id === 'ellipsis' && x.level === 'warn'))
})

test('scan：正常说话不误判', () => {
  for (const s of ['今天挺冷的', '我刚看完那条视频', '你先吃，我等你', '这个我不太懂，教我']) {
    const f = scan(s)
    assert.equal(f.filter((x) => x.level === 'block').length, 0, s)
  }
})

test('scan：空输入返回空数组', () => {
  assert.deepEqual(scan(''), [])
  assert.deepEqual(scan('   '), [])
  assert.deepEqual(scan(null), [])
})

test('scan：同一规则出现多次会数次数', () => {
  const f = scan('这我认。这点我认。我认了。')
  const hit = f.find((x) => x.id === 'ren')
  assert.ok(hit)
  assert.ok(hit.count >= 2)
})

// ---------- 分级 ----------

test('hasBlock：有 block 返回 true', () => {
  assert.equal(hasBlock(scan('这我认')), true)
})

test('hasBlock：只有 warn 返回 false', () => {
  assert.equal(hasBlock(scan('嗯…………')), false)
})

test('hasBlock：空数组返回 false', () => {
  assert.equal(hasBlock([]), false)
  assert.equal(hasBlock(null), false)
})

test('describe：拼成一句话', () => {
  const f = scan('这我认，说实话有点难')
  const d = describe(f)
  assert.ok(d.length > 0)
  assert.ok(d.includes('「'))
})

test('describe：空输入返回空串', () => {
  assert.equal(describe([]), '')
  assert.equal(describe(null), '')
})

// ---------- 清理 ----------

test('scrub：删掉「我认」那段', () => {
  const text = '这我认，是我搞砸了。'
  const f = scan(text)
  const r = scrub(text, f)
  assert.equal(r.changed, true)
  assert.ok(!r.text.includes('这我认'))
  assert.ok(r.text.includes('是我搞砸了'))
})

test('scrub：删掉「说实话」', () => {
  const text = '说实话，这个我不太确定。'
  const r = scrub(text, scan(text))
  assert.ok(!r.text.includes('说实话'))
  assert.ok(r.text.includes('不太确定'))
})

test('scrub：只删 block，不动 warn', () => {
  const text = '这我认…………真的。'
  const r = scrub(text, scan(text))
  assert.ok(!r.text.includes('这我认'))
  assert.ok(r.text.includes('…………')) // 省略号保留
})

test('scrub：删完收拾残局（行首标点、连续标点）', () => {
  const text = '这我认。，是我搞砸了。'
  const r = scrub(text, scan(text))
  assert.ok(!r.text.startsWith('，'))
  assert.ok(!r.text.includes('。，'))
})

test('scrub：没命中时原样返回', () => {
  const text = '今天挺冷的'
  const r = scrub(text, scan(text))
  assert.equal(r.changed, false)
  assert.equal(r.text, text)
})

test('scrub：removed 列出删掉的东西', () => {
  const r = scrub('这我认，说实话有点难', scan('这我认，说实话有点难'))
  assert.ok(r.removed.length >= 2)
})

// ---------- 人格黑名单抽取 ----------

const personaSample = `
【鱼八股黑名单（一个都不许出现）】
- 「您好！很高兴……」「关于您提到的问题……」
- 「首先／其次／综上所述／总而言之」
- 「希望对您有帮助」「如有其他问题请随时告知」
- 每句结尾带「呢～」「哦～」的假可爱

【自我调整】
- 我看完、做完、试成什么，第一句话就发给他。
`

test('extractFromPersona：抽出「」里的短语', () => {
  const list = extractFromPersona(personaSample)
  // 抽出来的是「」里的完整内容，包含省略号
  assert.ok(list.some((x) => x.startsWith('您好！很高兴')))
  assert.ok(list.some((x) => x.startsWith('关于您提到的问题')))
  assert.ok(list.includes('希望对您有帮助'))
  assert.ok(list.includes('如有其他问题请随时告知'))
  assert.equal(list.length, 7)
})

test('extractFromPersona：只抽黑名单段，不抽下一段', () => {
  const list = extractFromPersona(personaSample)
  assert.ok(!list.some((x) => x.includes('我看完')))
})

test('extractFromPersona：没有黑名单段返回空数组', () => {
  assert.deepEqual(extractFromPersona('【性格】\n- 调皮'), [])
  assert.deepEqual(extractFromPersona(''), [])
  assert.deepEqual(extractFromPersona(null), [])
})

test('rulesFromPhrases：短语转成规则并能命中', () => {
  const rules = rulesFromPhrases(['这我认'])
  assert.equal(rules.length, 1)
  const f = scan('这我认，错了', rules)
  assert.equal(f.length, 1)
  assert.equal(f[0].level, 'block')
})

test('rulesFromPhrases：正则特殊字符被转义', () => {
  const rules = rulesFromPhrases(['a.b(c)'])
  const f = scan('a.b(c) 出现了', rules)
  assert.equal(f.length, 1)
  // 不应该把 . 当通配符
  const f2 = scan('axb(c) 不该命中', rules)
  assert.equal(f2.length, 0)
})

test('rulesFromPhrases：太短的短语被丢掉', () => {
  assert.equal(rulesFromPhrases(['a', '']).length, 0)
})

// ---------- 默认规则表 ----------

test('DEFAULT_RULES：每条都有 id/level/label/re', () => {
  for (const r of DEFAULT_RULES) {
    assert.ok(r.id, r.id)
    assert.ok(['block', 'warn'].includes(r.level), r.id)
    assert.ok(r.label, r.id)
    assert.ok(r.re instanceof RegExp, r.id)
  }
})

test('DEFAULT_RULES：id 不重复', () => {
  const ids = DEFAULT_RULES.map((r) => r.id)
  assert.equal(new Set(ids).size, ids.length)
})

// ---------- 日期 ----------

test('dayKey：格式 YYYY-MM-DD', () => {
  assert.equal(dayKey(new Date(2026, 11, 3).getTime()), '2026-12-03')
  assert.match(dayKey(), /^\d{4}-\d{2}-\d{2}$/)
})
