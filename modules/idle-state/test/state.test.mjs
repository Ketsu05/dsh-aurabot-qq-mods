// 待机说明的判定逻辑单测：只测 lib/state.mjs 的纯函数，不加载模块入口、不碰 api。

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  clockOf,
  formatDuration,
  gatewayLabel,
  inQuietWindow,
  looksLikeStateQuestion,
  nextHourAt,
  parseHour,
  quietWindowOf,
  resolve,
  spokenText,
} from '../lib/state.mjs'

const at = (h, m = 0) => new Date(2026, 4, 20, h, m, 0, 0).getTime()
const HOUR = 3600_000

test('parseHour：数字、HH、HH:MM 都能认，越界绕回', () => {
  assert.equal(parseHour(8), 8)
  assert.equal(parseHour('23'), 23)
  assert.equal(parseHour('07:30'), 7)
  assert.equal(parseHour(24), 0)
  assert.equal(parseHour(25), 1)
  assert.equal(parseHour('乱七八糟', 9), 9)
  assert.equal(parseHour(undefined, 8), 8)
})

test('clockOf：整点补零', () => {
  assert.equal(clockOf(8), '08:00')
  assert.equal(clockOf(23), '23:00')
  assert.equal(clockOf(24), '00:00')
})

test('quietWindowOf：醒着窗口的补集', () => {
  const a = quietWindowOf(8, 23)
  assert.deepEqual([a.full, a.start, a.end], [false, '23:00', '08:00'])

  // awakeTo=24 是「醒到午夜」，安静时段是 0 点到 7 点，不是全天
  const b = quietWindowOf(7, 24)
  assert.deepEqual([b.full, b.start, b.end], [false, '00:00', '07:00'])

  // 起止相同 = 全天醒着，没有安静时段
  const c = quietWindowOf(0, 24)
  assert.equal(c.full, true)
  const d = quietWindowOf(9, 9)
  assert.equal(d.full, true)
})

test('inQuietWindow：普通区间和跨天区间都对', () => {
  // 安静 23:00–08:00
  assert.equal(inQuietWindow(at(23), 23, 8), true)
  assert.equal(inQuietWindow(at(2), 23, 8), true)
  assert.equal(inQuietWindow(at(7), 23, 8), true)
  assert.equal(inQuietWindow(at(8), 23, 8), false)
  assert.equal(inQuietWindow(at(12), 23, 8), false)
  // 安静 00:00–07:00
  assert.equal(inQuietWindow(at(0), 0, 7), true)
  assert.equal(inQuietWindow(at(6), 0, 7), true)
  assert.equal(inQuietWindow(at(7), 0, 7), false)
  // 起止相同 → 不算在窗口里
  assert.equal(inQuietWindow(at(3), 5, 5), false)
})

test('nextHourAt：严格晚于 now，跨天要跳到明天', () => {
  const wake = nextHourAt(at(23), 8)
  assert.equal(new Date(wake).getDate(), 21)
  assert.equal(new Date(wake).getHours(), 8)
  assert.ok(wake > at(23))

  const same = nextHourAt(at(6), 7)
  assert.equal(new Date(same).getDate(), 20)
  assert.equal(new Date(same).getHours(), 7)
})

test('formatDuration：秒 / 分钟 / 小时 / 天', () => {
  assert.equal(formatDuration(30_000), '30 秒')
  assert.equal(formatDuration(5 * 60_000), '5 分钟')
  assert.equal(formatDuration(2 * HOUR), '2 小时')
  assert.equal(formatDuration(2 * HOUR + 20 * 60_000), '2 小时 20 分钟')
  assert.equal(formatDuration(26 * HOUR), '1 天 2 小时')
  assert.equal(formatDuration(-5), '1 秒')
})

test('gatewayLabel：认识的码翻成人话，不认识的照原样', () => {
  assert.equal(gatewayLabel('connected'), '已连接')
  assert.equal(gatewayLabel('connecting'), '正在连')
  assert.equal(gatewayLabel('reconnecting'), '正在重连')
  assert.equal(gatewayLabel(''), '未知')
  assert.equal(gatewayLabel('weird-code'), 'weird-code')
})

test('resolve：总开关关着优先于一切', () => {
  const r = resolve({ now: at(12), enabled: false, gateway: 'connected', idleMinutes: 30 })
  assert.equal(r.level, 'off')
  assert.equal(r.label, '关着')
  assert.equal(r.reasons[0].code, 'plugin-off')
})

test('resolve：安全模式和试运行各自成态', () => {
  const safe = resolve({ now: at(12), enabled: true, safeMode: true, gateway: 'connected' })
  assert.equal(safe.level, 'safe')
  const dry = resolve({ now: at(12), enabled: true, dryRun: true, gateway: 'connected' })
  assert.equal(dry.level, 'dry')
})

test('resolve：网关没连上就是断线，并说明是哪种', () => {
  const r = resolve({ now: at(12), enabled: true, gateway: 'reconnecting', idleMinutes: 30 })
  assert.equal(r.level, 'offline')
  assert.equal(r.label, '断线')
  assert.match(r.headline, /正在重连/)
})

test('resolve：被静音比睡觉更优先（先说为什么不能开口）', () => {
  const r = resolve({ now: at(12), enabled: true, gateway: 'connected', muted: true })
  assert.equal(r.level, 'muted')
})

test('resolve：生理模块睡着了就报睡着，带阶段和预计醒的时间', () => {
  const r = resolve({
    now: at(2),
    enabled: true,
    gateway: 'connected',
    realLife: { mode: 'asleep', stage: '深睡阶段', wakeHm: '07:00' },
  })
  assert.equal(r.level, 'asleep')
  assert.equal(r.label, '睡着')
  assert.match(r.headline, /深睡阶段/)
  assert.match(r.headline, /07:00/)
})

test('resolve：安静时段判成休眠，并算出还有多久恢复', () => {
  const r = resolve({
    now: at(2),
    enabled: true,
    gateway: 'connected',
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
  })
  assert.equal(r.level, 'quiet')
  assert.equal(r.label, '休眠')
  assert.equal(new Date(r.nextActionAt).getHours(), 8)
  assert.match(r.headline, /23:00–08:00/)
})

test('resolve：中枢还在跑上一轮 → 正在想', () => {
  const r = resolve({ now: at(12), enabled: true, gateway: 'connected', busy: true })
  assert.equal(r.level, 'busy')
})

test('resolve：她自己这一轮里判定时，busy 不算理由（否则永远答「正在想」）', () => {
  const r = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    busy: true,
    inTurn: true,
    lastChatAt: at(12) - 90 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
  })
  assert.notEqual(r.level, 'busy')
  assert.equal(r.level, 'idle')
  assert.equal(r.reasons.some((x) => x.code === 'busy'), false)
})

test('resolve：久没说话 → 待机；刚说过 → 醒着', () => {
  const idle = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(12) - 90 * 60_000,
    lastOwnerChatAt: at(12) - 200 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
  })
  assert.equal(idle.level, 'idle')
  assert.equal(idle.label, '待机')
  assert.equal(idle.standby, true)
  assert.equal(idle.sleeping, false)
  assert.ok(idle.reasons.some((x) => x.code === 'owner-idle'))

  const awake = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(12) - 5 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
  })
  assert.equal(awake.level, 'awake')
  assert.equal(awake.standby, false)
})

test('resolve：待机会带上目的引擎的排程原因', () => {
  const r = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(12) - 60 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
    purpose: { enabled: true, countToday: 1, dailyMax: 3, nextFireAt: at(12) + 40 * 60_000 },
  })
  assert.equal(r.level, 'idle')
  const waiting = r.reasons.find((x) => x.code === 'waiting')
  assert.ok(waiting, '应该有 waiting 原因')
  assert.match(waiting.text, /40 分钟/)
  assert.equal(r.nextActionAt, at(12) + 40 * 60_000)
})

test('resolve：目的引擎今日用满要说清，且不给下次时间', () => {
  const r = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(12) - 60 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
    purpose: { enabled: true, countToday: 3, dailyMax: 3, nextFireAt: at(12) + HOUR },
  })
  const max = r.reasons.find((x) => x.code === 'daily-max')
  assert.ok(max)
  assert.match(max.text, /3\/3/)
  assert.equal(r.nextActionAt, 0)
})

test('resolve：目的引擎关着也要说', () => {
  const r = resolve({
    now: at(12),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(12) - 60 * 60_000,
    idleMinutes: 30,
    awakeFrom: 8,
    awakeTo: 23,
    purpose: { enabled: false },
  })
  assert.ok(r.reasons.some((x) => x.code === 'purpose-off'))
})

test('resolve：全天醒着时不会误判成休眠', () => {
  const r = resolve({
    now: at(3),
    enabled: true,
    gateway: 'connected',
    lastChatAt: at(3) - 5 * 60_000,
    idleMinutes: 30,
    awakeFrom: 0,
    awakeTo: 24,
  })
  assert.equal(r.level, 'awake')
  assert.equal(r.quiet.full, true)
})

test('spokenText：拼成一句完整的话，原因为空时不带尾巴', () => {
  const r = resolve({ now: at(12), enabled: true, gateway: 'connected', awakeFrom: 0, awakeTo: 24, lastChatAt: 0 })
  const text = spokenText(r)
  assert.match(text, /。$/)
  assert.ok(text.length > 4)
  assert.ok(!text.includes('；；'))
})

test('looksLikeStateQuestion：认得出待机 / 休眠 / 怎么不说话', () => {
  for (const q of ['你是不是待机了', '现在在休眠吗', '你怎么不说话', '在干嘛呢', '你现在在做什么', '掉线了？', '睡着了吗']) {
    assert.equal(looksLikeStateQuestion(q), true, q)
  }
})

test('looksLikeStateQuestion：别的话题不误判', () => {
  for (const q of ['今天天气怎么样', '帮我画一张图', '晚上吃什么', '', '   ', 'a'.repeat(80)]) {
    assert.equal(looksLikeStateQuestion(q), false, q)
  }
})
