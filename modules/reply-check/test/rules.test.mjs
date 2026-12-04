import assert from 'node:assert/strict'
import { test } from 'node:test'

import { analyze, bare, bigrams, overlap } from '../lib/rules.mjs'

test('bare 去掉动作括号、表情和标点', () => {
  assert.equal(bare('（尾巴一缩）'), '')
  assert.equal(bare('（叹气）本鱼在呢。'), '本鱼在呢')
  assert.equal(bare('[表情：乖巧]好'), '好')
  assert.equal(bare(''), '')
  assert.equal(bare(null), '')
})

test('overlap 能看出两句有没有共同话题', () => {
  assert.ok(overlap('今天下雨了', '外面在下雨') > 0)
  assert.equal(overlap('今天下雨了', '这道题算错了'), 0)
  assert.equal(bigrams('一').size, 0)
})

test('纯动作回复判为「只有动作」', () => {
  const r = analyze('（尾巴一缩）')
  assert.equal(r.verdict, 'bad')
  assert.ok(r.hits.some((h) => h.rule === 'empty'))
})

test('只有语气词也算没内容', () => {
  const r = analyze('嗯……')
  assert.ok(r.hits.some((h) => h.rule === 'empty'))
})

test('正常回答不报警', () => {
  const r = analyze('今天外面下雨，出门记得带伞', { trigger: '今天天气怎么样' })
  assert.equal(r.score, 0)
  assert.equal(r.verdict, 'ok')
  assert.deepEqual(r.hits, [])
})

test('指代词没有着落会报 dangling', () => {
  const r = analyze('那条我忘了', { trigger: '晚饭吃什么' })
  assert.ok(r.hits.some((h) => h.rule === 'dangling'))
})

test('指代词有明确承接时不报', () => {
  const r = analyze('那条抖音我发了', { trigger: '抖音那条视频发了吗' })
  assert.ok(!r.hits.some((h) => h.rule === 'dangling'))
})

test('提问被答成别的东西会报 drift', () => {
  const r = analyze('本鱼今天晒了三条被子', { trigger: '你昨天为什么没回我消息' })
  assert.ok(r.hits.some((h) => h.rule === 'drift'))
})

test('复读会被认出来', () => {
  const r = analyze('本鱼在呢', { prevReplies: ['本鱼在呢'] })
  assert.ok(r.hits.some((h) => h.rule === 'echo'))
})

test('同一句话反复出现算 repeat', () => {
  const r = analyze('泡着呢', { sameTextCount: 4 })
  assert.ok(r.hits.some((h) => h.rule === 'repeat'))
})

test('没渲染的标签直接算大问题', () => {
  const r = analyze('<voice>本鱼说句话')
  assert.equal(r.verdict, 'bad')
  assert.ok(r.hits.some((h) => h.rule === 'placeholder'))
})

test('undefined 混进正文也算', () => {
  const r = analyze('好的 undefined')
  assert.ok(r.hits.some((h) => h.rule === 'placeholder'))
})

test('结尾停住算话没说完', () => {
  const r = analyze('本鱼刚才去看了下，')
  assert.ok(r.hits.some((h) => h.rule === 'truncated'))
})

test('同一时间有后台告警会加重嫌疑', () => {
  const r = analyze('发了', {
    trigger: '抖音那条发了吗',
    backendEvents: [{ level: 'warn', area: 'douyin', text: '分享面板没打开' }],
  })
  const backend = r.hits.find((h) => h.rule === 'backend')
  assert.ok(backend)
  assert.match(backend.detail, /douyin/)
})

test('没有后台告警就不会带这条', () => {
  const r = analyze('发了', { trigger: '抖音那条发了吗', backendEvents: [] })
  assert.ok(!r.hits.some((h) => h.rule === 'backend'))
})

test('分高的判 bad，中等判 warn', () => {
  const bad = analyze('<voice>', { backendEvents: [{ level: 'error', area: 'core' }] })
  assert.equal(bad.verdict, 'bad')
  const warn = analyze('那条我忘了', { trigger: '晚饭吃什么' })
  assert.ok(['warn', 'bad'].includes(warn.verdict))
})

test('只发一张图不算「没内容」', () => {
  const r = analyze('[图片]')
  assert.ok(!r.hits.some((h) => h.rule === 'empty'))
  const r2 = analyze('[表情：乖巧]')
  assert.ok(!r2.hits.some((h) => h.rule === 'empty'))
  assert.equal(analyze('[语音 12秒]').hits.length, 0)
})
