import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { cleanText, logDays, logFileOf, parseLine, parseSend, problemsNear, readDay } from '../lib/logscan.mjs'

const LINE = '2026-12-01 18:13:00 [debug] [snowluma] 18:13:00 INFO [OneBot] 私聊 1991487887 | 发送：（往罐底缩了缩）饭吃了'
const WARN = '2026-12-01 18:14:49 [warn] [douyin] 抖音评论失败： 评论框没打开'

function workdir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'reply-check-'))
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body, 'utf8')
  return dir
}

test('parseLine 拆出时间、级别、模块和正文', () => {
  const log = parseLine(LINE)
  assert.ok(log)
  assert.equal(log.day, '2026-12-01')
  assert.equal(log.level, 'debug')
  assert.equal(log.area, 'snowluma')
  assert.match(log.text, /发送：/)
  assert.equal(new Date(log.t).getHours(), 18)
})

test('不是日志行的一律返回 null', () => {
  assert.equal(parseLine('[OneBot] something'), null)
  assert.equal(parseLine(''), null)
  assert.equal(parseLine('18:13:00 INFO native module loaded'), null)
})

test('parseSend 只认 OneBot 发送行', () => {
  const send = parseSend(parseLine(LINE))
  assert.ok(send)
  assert.equal(send.chatId, 'private:1991487887')
  assert.equal(send.text, '（往罐底缩了缩）饭吃了')
})

test('群聊发送行能认出群号', () => {
  const line = '2026-12-01 10:00:00 [info] [snowluma] 10:00:00 INFO [OneBot] 群聊 123456 | 发送：大家早'
  const send = parseSend(parseLine(line))
  assert.equal(send.chatId, 'group:123456')
  assert.equal(send.text, '大家早')
})

test('其它 OneBot 事件不算发送', () => {
  const line = '2026-12-01 10:00:00 [info] [snowluma] 10:00:00 INFO [OneBot] session started: UIN=10001'
  assert.equal(parseSend(parseLine(line)), null)
})

test('logDays 只挑 aurabot-日期.log', () => {
  const dir = workdir({
    'aurabot-2026-12-01.log': LINE,
    'aurabot-2026-11-30.log': LINE,
    'other.log': 'x',
    'aurabot-坏名字.log': 'x',
  })
  try {
    assert.deepEqual(logDays(dir), ['2026-11-30', '2026-12-01'])
    assert.equal(logFileOf(dir, '2026-12-01'), join(dir, 'aurabot-2026-12-01.log'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('logDays 对不存在的目录不炸', () => {
  assert.deepEqual(logDays(join(tmpdir(), 'reply-check-绝对没有这个目录')), [])
})

test('readDay 分出正文发送行和告警', () => {
  const dir = workdir({ 'aurabot-2026-12-01.log': [LINE, WARN, '不是日志的一行'].join('\n') })
  try {
    const day = readDay(dir, '2026-12-01')
    assert.equal(day.missing, false)
    assert.equal(day.lines.length, 2)
    assert.equal(day.sends.length, 1)
    assert.equal(day.problems.length, 1)
    assert.equal(day.problems[0].area, 'douyin')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readDay 对缺失的文件给出 missing', () => {
  const dir = workdir({})
  try {
    const day = readDay(dir, '2026-01-01')
    assert.equal(day.missing, true)
    assert.deepEqual(day.sends, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readDay 只读文件尾部时不会吐出被切断的半行', () => {
  const filler = Array.from({ length: 400 }, (_, i) => `2026-12-01 09:${String(i % 60).padStart(2, '0')}:00 [info] [core] 填充行 ${i} ${'x'.repeat(200)}`).join('\n')
  const dir = workdir({ 'aurabot-2026-12-01.log': filler + '\n' + LINE })
  try {
    const day = readDay(dir, '2026-12-01', { tailBytes: 4 * 1024 })
    assert.ok(day.lines.length > 0)
    assert.equal(day.sends.length, 1, '最后那条发送行必须还在')
    assert.ok(day.lines.every((l) => typeof l.text === 'string'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('problemsNear 只取时间窗内的告警', () => {
  const t = new Date(2026, 11, 1, 18, 14, 0).getTime()
  const list = [
    { t: t - 10_000, level: 'warn', area: 'a', text: '近的' },
    { t: t + 600_000, level: 'error', area: 'b', text: '远的' },
  ]
  const near = problemsNear(list, t, 60_000)
  assert.equal(near.length, 1)
  assert.equal(near[0].area, 'a')
})

test('cleanText 剥掉调试用的 future-mark 脚手架', () => {
  assert.equal(cleanText('行 那我先去弄饭 <future-mark tokens="9" type="text"></future-mark>'), '行 那我先去弄饭')
  assert.equal(cleanText('<future-mark tokens="1" type="text"></future-mark>好'), '好')
  assert.equal(cleanText(null), '')
  assert.equal(cleanText('  两个  空格  '), '两个 空格')
})

test('parseSend 会顺手把脚手架清掉', () => {
  const line = '2026-12-01 10:00:00 [debug] [snowluma] 10:00:00 INFO [OneBot] 私聊 42 | 发送：先说好<future-mark tokens="3" type="text"></future-mark>'
  assert.equal(parseSend(parseLine(line)).text, '先说好')
})
