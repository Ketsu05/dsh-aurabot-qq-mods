// 姿势模板：查找、数据完整性。不依赖插件。
import assert from 'node:assert/strict'
import test from 'node:test'
import { POSES, findPose, listPoses, poseNames } from '../lib/poses.mjs'

test('模板都在，数量对得上', () => {
  assert.ok(POSES.length >= 8)
  assert.equal(listPoses().length, POSES.length)
})

test('每条模板的必填字段都不空', () => {
  for (const pose of POSES) {
    assert.match(pose.id, /^[a-z][a-z0-9-]+$/, `${pose.name} 的 id 不合法`)
    assert.ok(pose.name, `${pose.id} 缺 name`)
    assert.ok(Array.isArray(pose.aliases) && pose.aliases.length, `${pose.name} 缺 aliases`)
    assert.equal(typeof pose.people, 'number')
    assert.ok(pose.people >= 1 && pose.people <= 2, `${pose.name} 的 people 只支持 1~2`)
    assert.ok(pose.framing.length > 20, `${pose.name} 的 framing 太短`)
    assert.ok(pose.limbs.length > 20, `${pose.name} 的 limbs 太短`)
    assert.ok(pose.negative.includes('extra'), `${pose.name} 的负面词没防多人/多肢`)
    assert.ok(Array.isArray(pose.checks) && pose.checks.length >= 3, `${pose.name} 的自查项不足三条`)
  }
})

test('id 和名字都不重复', () => {
  const ids = new Set()
  const names = new Set()
  for (const pose of POSES) {
    assert.equal(ids.has(pose.id), false, `id 重复：${pose.id}`)
    assert.equal(names.has(pose.name), false, `名字重复：${pose.name}`)
    ids.add(pose.id)
    names.add(pose.name)
  }
})

test('按中文名精确查得到', () => {
  assert.equal(findPose('跨坐抱抱')?.id, 'straddle-hug')
  assert.equal(findPose('膝枕')?.id, 'lap-pillow')
})

test('按别名查得到', () => {
  assert.equal(findPose('背抱')?.id, 'back-hug')
  assert.equal(findPose('公主抱')?.id, 'bridal-carry')
})

test('长句里带姿势名也能认出来', () => {
  assert.equal(findPose('我要那种跨坐抱抱')?.id, 'straddle-hug')
  assert.equal(findPose('来个膝盖夹胯的')?.id, 'knee-clamp')
})

test('查不到返回 null，不抛错', () => {
  assert.equal(findPose('飞天遁地'), null)
  assert.equal(findPose(''), null)
  assert.equal(findPose(undefined), null)
})

test('poseNames 列出全部名字', () => {
  const text = poseNames()
  for (const pose of POSES) assert.ok(text.includes(pose.name))
})

test('双人姿势至少占一半', () => {
  const two = POSES.filter((pose) => pose.people === 2)
  assert.ok(two.length >= 6, '双人姿势模板不够')
})
