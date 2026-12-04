import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays,
  duePhrase,
  fromYmd,
  matchNoteTrigger,
  overdueDays,
  parseDateToken,
  parseDebtArg,
  shortDue,
  ymd,
} from '../lib/parse.mjs'

const NOW = new Date(2026, 11, 1, 9, 30) // 2026-12-01 09:30

test('ymd / fromYmd 走本地日期，不跳时区', () => {
  assert.equal(ymd(NOW), '2026-12-01')
  const back = fromYmd('2026-12-01')
  assert.equal(back.getFullYear(), 2026)
  assert.equal(back.getMonth(), 11)
  assert.equal(back.getDate(), 1)
  assert.equal(fromYmd('2026-13-01'), null)
  assert.equal(fromYmd('乱写'), null)
})

test('addDays 跨月跨年', () => {
  assert.equal(ymd(addDays(NOW, 1)), '2026-12-02')
  assert.equal(ymd(addDays(NOW, 31)), '2027-01-01')
  assert.equal(ymd(addDays(NOW, 0)), '2026-12-01')
})

test('parseDateToken 认相对词', () => {
  assert.equal(ymd(parseDateToken('今天', NOW)), '2026-12-01')
  assert.equal(ymd(parseDateToken('明天', NOW)), '2026-12-02')
  assert.equal(ymd(parseDateToken('后天', NOW)), '2026-12-03')
  assert.equal(ymd(parseDateToken('大后天', NOW)), '2026-12-04')
  assert.equal(ymd(parseDateToken('5天后', NOW)), '2026-12-06')
  assert.equal(ymd(parseDateToken('10天', NOW)), '2026-12-11')
})

test('parseDateToken 认月日写法', () => {
  assert.equal(ymd(parseDateToken('12-05', NOW)), '2026-12-05')
  assert.equal(ymd(parseDateToken('12/05', NOW)), '2026-12-05')
  assert.equal(ymd(parseDateToken('12月5日', NOW)), '2026-12-05')
  assert.equal(ymd(parseDateToken('2027-03-08', NOW)), '2027-03-08')
})

test('parseDateToken 认不出给 null', () => {
  assert.equal(parseDateToken('', NOW), null)
  assert.equal(parseDateToken('随便', NOW), null)
  assert.equal(parseDateToken('13-45', NOW), null)
  assert.equal(parseDateToken('2月30日', NOW), null)
})

test('parseDebtArg 拆 谁 / 什么事 / 日期', () => {
  const r = parseDebtArg('大哥 发蓝调时刻那张壁纸 12-03', { now: NOW })
  assert.equal(r.who, '大哥')
  assert.equal(r.what, '发蓝调时刻那张壁纸')
  assert.equal(ymd(r.due), '2026-12-03')
})

test('parseDebtArg 不写日期就用默认天数', () => {
  const r = parseDebtArg('大哥 发那张壁纸', { now: NOW, defaultDays: 3 })
  assert.equal(ymd(r.due), '2026-12-04')
})

test('parseDebtArg 日期写在中间也认得出来——只认末尾', () => {
  const r = parseDebtArg('大哥 发壁纸 12-03 顺手再说', { now: NOW, defaultDays: 3 })
  assert.equal(r.what, '发壁纸 12-03 顺手再说')
  assert.equal(ymd(r.due), '2026-12-04', '末尾不是日期，就按默认走')
})

test('parseDebtArg 缺东西时报错，不瞎记', () => {
  assert.match(parseDebtArg('', { now: NOW }).error, /要给点内容/)
  assert.match(parseDebtArg('大哥', { now: NOW }).error, /至少要有/)
})

test('matchNoteTrigger 认「记一下」这几种说法', () => {
  assert.deepEqual(matchNoteTrigger('记一下 大哥 壁纸 明天'), { rest: '大哥 壁纸 明天' })
  assert.deepEqual(matchNoteTrigger('记一下：大哥 壁纸'), { rest: '大哥 壁纸' })
  assert.deepEqual(matchNoteTrigger('帮我记一下 欠大哥壁纸'), { rest: '欠大哥壁纸' })
  assert.deepEqual(matchNoteTrigger('记一下'), { rest: '' })
  assert.equal(matchNoteTrigger('今天吃什么'), null)
})

test('duePhrase 说过期说未来', () => {
  assert.equal(duePhrase('2026-11-28', NOW), '欠了 3 天（11-28 到期）')
  assert.equal(duePhrase('2026-12-01', NOW), '今天到期（12-01）')
  assert.equal(duePhrase('2026-12-02', NOW), '明天到期（12-02）')
  assert.equal(duePhrase('2026-12-05', NOW), '还有 4 天（12-05）')
})

test('overdueDays 正数是欠了几天', () => {
  assert.equal(overdueDays('2026-11-28', NOW), 3)
  assert.equal(overdueDays('2026-12-03', NOW), -2)
  assert.equal(overdueDays('2026-12-01', NOW), 0)
})

test('shortDue 不套括号的短说法', () => {
  assert.equal(shortDue('2026-11-28', NOW), '欠了 3 天')
  assert.equal(shortDue('2026-12-01', NOW), '今天到期')
  assert.equal(shortDue('2026-12-02', NOW), '明天到期')
  assert.equal(shortDue('2026-12-05', NOW), '还有 4 天')
})
