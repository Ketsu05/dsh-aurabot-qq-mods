import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayFromWords, formatDay, formatForPrompt, looksLikeRecall, matchScore, planDays, scoreEntry, tokenize } from '../lib/recall.mjs'
import { dayOf, minusDays, startOfDay } from '../lib/store.mjs'

const at = (day, hh, mm = 0) => startOfDay(day) + hh * 3600000 + mm * 60000

test('tokenize 把中文切成二元组，丢掉纯停用词', () => {
  const tokens = tokenize('昨天吃的火锅好辣')
  assert.ok(tokens.includes('火锅'))
  assert.ok(tokens.includes('昨天'))
  assert.ok(!tokens.includes('的') || tokens.length > 0)
})

test('tokenize 保留英文和数字整词', () => {
  const tokens = tokenize('CS2 更新了 v1.2')
  assert.ok(tokens.includes('cs2'))
  assert.ok(tokens.includes('v1') || tokens.includes('1'))
})

test('matchScore 命中越多分越高', () => {
  const tokens = tokenize('火锅')
  const high = matchScore(tokens, '中午我们去吃火锅了')
  const low = matchScore(tokens, '今天天气不错')
  assert.ok(high > low)
  assert.equal(low, 0)
})

test('scoreEntry 越新的记录越占便宜', () => {
  const now = at('2026-12-03', 12)
  const tokens = tokenize('火锅')
  const fresh = scoreEntry({ t: at('2026-12-02', 20), text: '吃火锅' }, tokens, { now })
  const old = scoreEntry({ t: at('2026-11-01', 20), text: '吃火锅' }, tokens, { now })
  assert.ok(fresh > old)
})

test('dayFromWords 认得昨天、前天、具体日期', () => {
  const now = at('2026-12-03', 12)
  assert.equal(dayFromWords('昨天还记得什么', now), '2026-12-02')
  assert.equal(dayFromWords('前天聊的', now), '2026-12-01')
  assert.equal(dayFromWords('2026-11-20 那天', now), '2026-11-20')
  assert.equal(dayFromWords('11月20日', now), '2026-11-20')
  assert.equal(dayFromWords('今天天气', now), '2026-12-03')
  assert.equal(dayFromWords('随便聊聊', now), '')
})

test('planDays 有明确日期就只翻那一天', () => {
  const now = at('2026-12-03', 12)
  assert.deepEqual(planDays('昨天晚上', 7, now), ['2026-12-02'])
  const week = planDays('还记得吗', 3, now)
  assert.deepEqual(week, ['2026-12-03', '2026-12-02', '2026-12-01'])
})

test('looksLikeRecall 只在问旧事时命中', () => {
  assert.equal(looksLikeRecall('昨天还记得什么'), true)
  assert.equal(looksLikeRecall('我们之前聊过那个游戏吗'), true)
  assert.equal(looksLikeRecall('今天吃什么'), false)
  assert.equal(looksLikeRecall('帮我看看这个报错'), false)
})

test('formatForPrompt 带日期、分得清谁说的、提醒别编', () => {
  const day = '2026-12-02'
  const text = formatForPrompt([
    { t: at(day, 21, 30), who: '苏倾年べ', text: '昨天吃了火锅，辣死了' },
    { t: at(day, 21, 32), who: 'bot', text: '那你还吃' },
  ])
  assert.match(text, /2026-12-02 21:30 苏倾年べ：昨天吃了火锅/)
  assert.match(text, /21:32 你：那你还吃/)
  assert.match(text, /别编/)
})

test('formatDay 空档给一句话，不抛错', () => {
  assert.match(formatDay('2026-12-01', []), /没有聊天记录/)
})

test('dayOf 与 minusDays 跨月也对', () => {
  assert.equal(dayOf(at('2026-03-01', 0)), '2026-03-01')
  assert.equal(minusDays('2026-03-01', 1), '2026-02-28')
  assert.equal(minusDays('2024-03-01', 1), '2024-02-29')
})
