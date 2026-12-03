// 远程姿态校验：只测纯函数和一个不联网的分支。
// 真发请求的路径不在这里测——本地测试不允许依赖外部服务。
import assert from 'node:assert/strict'
import test from 'node:test'
import { findPose } from '../lib/poses.mjs'
import { normalizePersonCount, readEndpoint, validatePose } from '../lib/vision.mjs'

const pose = findPose('跨坐抱抱')

test('读地址：空值和非 http 都算没配', () => {
  assert.equal(readEndpoint({ poseEndpoint: '' }), '')
  assert.equal(readEndpoint({ poseEndpoint: '   ' }), '')
  assert.equal(readEndpoint({ poseEndpoint: 'ftp://x' }), '')
  assert.equal(readEndpoint({ poseEndpoint: 'https://x/check' }), 'https://x/check')
})

test('没配地址就不联网，直接返回跳过', async () => {
  const r = await validatePose('https://example.com/a.png', pose, { endpoint: '' })
  assert.equal(r.ok, false)
  assert.equal(r.people, null)
  assert.ok(r.message.includes('跳过'))
})

test('图片地址不是 http(s) 时不发请求', async () => {
  const r = await validatePose('C:\\local\\a.png', pose, { endpoint: 'https://example.com/check' })
  assert.equal(r.ok, false)
  assert.ok(r.message.includes('http'))
})

test('人数解析认识常见几种返回格式', () => {
  assert.equal(normalizePersonCount({ people: 2 }), 2)
  assert.equal(normalizePersonCount({ count: 1 }), 1)
  assert.equal(normalizePersonCount({ person_count: 3 }), 3)
  assert.equal(normalizePersonCount({ people: [1, 2] }), 2)
  assert.equal(normalizePersonCount({ persons: [{}, {}] }), 2)
  assert.equal(normalizePersonCount({ results: [{}] }), 1)
  assert.equal(normalizePersonCount({ keypoints: [] }), 1)
})

test('解析不了返回 null，不猜', () => {
  assert.equal(normalizePersonCount({}), null)
  assert.equal(normalizePersonCount({ message: 'ok' }), null)
  assert.equal(normalizePersonCount(null), null)
  assert.equal(normalizePersonCount('2'), null)
})
