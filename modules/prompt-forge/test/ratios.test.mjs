import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RATIOS, ratioTable, resolveRatio } from '../lib/ratios.mjs'

test('resolveRatio 认比例写法', () => {
  assert.equal(resolveRatio('2:3').key, '2:3')
  assert.equal(resolveRatio('2：3').key, '2:3')
  assert.equal(resolveRatio('16:9').key, '16:9')
  assert.equal(resolveRatio('9x16').key, '9:16')
})

test('resolveRatio 认中文叫法', () => {
  assert.equal(resolveRatio('竖图').key, '2:3')
  assert.equal(resolveRatio('方图').key, '1:1')
  assert.equal(resolveRatio('横图').key, '3:2')
  assert.equal(resolveRatio('宽幅').key, '16:9')
  assert.equal(resolveRatio('手机壁纸').key, '9:16')
})

test('resolveRatio 认不出给 null，不瞎猜', () => {
  assert.equal(resolveRatio(''), null)
  assert.equal(resolveRatio('随便'), null)
  assert.equal(resolveRatio('5:7'), null)
})

test('每一档都有 shape 和 size，且 size 是链路认的写法', () => {
  const ok = /^\d{3,4}x\d{3,4}$/u
  for (const r of Object.values(RATIOS)) {
    assert.ok(r.shape && r.size, r.key)
    assert.ok(ok.test(r.size), r.key + ' 的 size 写成 ' + r.size)
  }
})

test('16:9 走横幅骨架，4:3 会提醒别放全身', () => {
  assert.equal(RATIOS['16:9'].scaffold, 'wallpaper')
  assert.equal(RATIOS['2:3'].scaffold, 'normal')
  assert.match(RATIOS['4:3'].note, /扁/)
})

test('比例表能直接给人看', () => {
  const t = ratioTable()
  assert.match(t, /2:3/)
  assert.match(t, /16:9/)
})
