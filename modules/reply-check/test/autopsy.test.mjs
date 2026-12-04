import assert from 'node:assert/strict'
import { test } from 'node:test'

import { audit, digest, threads } from '../lib/autopsy.mjs'

const T = (h, m = 0) => new Date(2026, 11, 1, h, m, 0).getTime()

const ROWS = [
  { t: T(9, 0), chatId: 'private:1', who: 'G', text: '在吗' },
  { t: T(9, 1), chatId: 'private:1', who: 'bot', text: '（尾巴一缩）' },
  { t: T(9, 2), chatId: 'private:1', who: 'G', text: '抖音那条发了吗' },
  { t: T(9, 3), chatId: 'private:1', who: 'bot', text: '发了发了，你去看' },
  { t: T(9, 4), chatId: 'group:9', who: '老大', text: '今天干嘛了' },
  { t: T(9, 5), chatId: 'group:9', who: 'bot', text: '本鱼今天晒了三条被子' },
  { t: T(9, 6), chatId: 'group:9', who: '老大', text: '为什么没回我私聊' },
  { t: T(9, 7), chatId: 'group:9', who: 'bot', text: '泡着呢' },
  { t: T(9, 8), chatId: 'group:9', who: 'bot', text: '泡着呢' },
  { t: T(9, 9), chatId: 'group:9', who: 'bot', text: '泡着呢' },
]

test('threads 给每条 bot 话配上上一句真人说的话', () => {
  const list = threads(ROWS)
  const first = list.find((x) => x.reply === '（尾巴一缩）')
  assert.ok(first)
  assert.equal(first.trigger, '在吗')
  assert.equal(first.chatId, 'private:1')
})

test('threads 记录复读次数和前面几句', () => {
  const list = threads(ROWS)
  const repeats = list.filter((x) => x.reply === '泡着呢')
  assert.equal(repeats.length, 3)
  assert.equal(repeats[2].sameTextCount, 3)
  assert.ok(repeats[2].prevReplies.length >= 1)
})

test('threads 容忍空行和缺字段', () => {
  const list = threads([null, {}, { chatId: 'x' }, { chatId: 'x', who: 'bot', text: '嗯', t: 1 }])
  assert.equal(list.length, 1)
  assert.equal(list[0].chatId, 'x')
})

test('threads 会对乱序流水重新排序', () => {
  const list = threads([
    { t: T(9, 5), chatId: 'c', who: 'bot', text: '第二句' },
    { t: T(9, 1), chatId: 'c', who: 'G', text: '第一句' },
  ])
  assert.equal(list[0].reply, '第二句')
  assert.equal(list[0].trigger, '第一句')
})

test('audit 抓得住没有内容的回复', () => {
  const report = audit({ replies: threads(ROWS), minScore: 3 })
  assert.ok(report.checked > 0)
  assert.ok(report.items.some((it) => it.reply === '（尾巴一缩）'))
  assert.ok(report.rate > 0)
})

test('audit 把时间窗里的告警挂到回复上', () => {
  const replies = [{ chatId: 'private:1', t: T(9, 3), reply: '发了', trigger: '抖音那条发了吗', prevReplies: [], sameTextCount: 1 }]
  const problems = [{ t: T(9, 3) + 5_000, level: 'warn', area: 'douyin', text: '分享面板没打开' }]
  const report = audit({ replies, problems, windowMin: 3, minScore: 1 })
  assert.equal(report.items.length, 1)
  assert.equal(report.items[0].backend[0].area, 'douyin')
})

test('audit 按分数从高到低排', () => {
  const replies = threads(ROWS)
  const report = audit({ replies, minScore: 1, limit: 50 })
  for (let i = 1; i < report.items.length; i++) {
    assert.ok(report.items[i - 1].score >= report.items[i].score)
  }
})

test('audit 尊重 limit', () => {
  const report = audit({ replies: threads(ROWS), minScore: 1, limit: 2 })
  assert.ok(report.items.length <= 2)
})

test('没有可疑回复时 rate 是 0', () => {
  const replies = [{ chatId: 'c', t: T(9), reply: '今天外面下雨，记得带伞', trigger: '今天天气怎么样', prevReplies: [], sameTextCount: 1 }]
  const report = audit({ replies, minScore: 3 })
  assert.equal(report.suspicious, 0)
  assert.equal(report.rate, 0)
})

test('digest 给出一句人话小结', () => {
  const report = audit({ replies: threads(ROWS), minScore: 3 })
  const text = digest('2026-12-01', report)
  assert.match(text, /^2026-12-01 自查/)
  assert.match(text, /条她说的话/)
})
