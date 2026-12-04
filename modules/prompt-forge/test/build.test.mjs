import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FACE,
  HEAD,
  HEAD_DUO,
  PALETTES,
  TAIL,
  TAIL_WIDE,
  auditPrompt,
  composePrompt,
  isRedEyes,
  pickPalette,
  scrub,
  sentence,
} from '../lib/build.mjs'

test('pickPalette 按场景挑', () => {
  assert.equal(pickPalette('她坐在卧室床边，只开一盏台灯'), 'lamp')
  assert.equal(pickPalette('晴天海边，逆光'), 'backlit')
  assert.equal(pickPalette('黄昏的河堤，夕阳压在水面上'), 'sunset')
  assert.equal(pickPalette('下雨的夜街，路灯刚亮'), 'rainy')
})

test('pickPalette 认不出给 null，不硬塞', () => {
  assert.equal(pickPalette('她站在那儿'), null)
  assert.equal(pickPalette(''), null)
})

test('isRedEyes 认大哥/白发/红瞳', () => {
  assert.equal(isRedEyes('画一张大哥站在雪地里'), true)
  assert.equal(isRedEyes('白发红瞳少女'), true)
  assert.equal(isRedEyes('林知秋在便利店'), false)
})

test('scrub 剪掉禁忌词', () => {
  const out = scrub('赛璐璐平涂，她站在窗边，线稿')
  assert.ok(!/赛璐璐|平涂|线稿/u.test(out))
  assert.match(out, /她站在窗边/)
  assert.ok(!/linm1/u.test(scrub('linm1 她站在窗边')))
})

test('sentence 去掉句末标点', () => {
  assert.equal(sentence('她站在巷口回头。'), '她站在巷口回头')
  assert.equal(sentence('她站在巷口回头？'), '她站在巷口回头')
})

test('composePrompt 走七段骨架', () => {
  const p = composePrompt({ scene: '她站在巷口回头', outfit: 'a black trench coat', expression: 'slightly sleepy', palette: 'rainy' })
  const lines = p.split('\n')
  assert.equal(lines[0], HEAD)
  assert.equal(lines[1], '她站在巷口回头')
  assert.equal(lines[2], 'a black trench coat')
  assert.equal(lines[3], 'slightly sleepy')
  assert.ok(lines.includes(FACE), '第五段要原样照抄')
  assert.ok(p.includes(PALETTES.rainy))
  assert.ok(p.endsWith(TAIL), '结尾一字不改')
})

test('composePrompt 缺段就不塞空行', () => {
  const bare = composePrompt({ scene: '她站在巷口' })
  assert.equal(bare.split('\n').filter(Boolean).length, 4, '开头/场景/脸/结尾，没有光那句')
  const withLight = composePrompt({ scene: '她站在巷口', palette: 'sunset' })
  assert.equal(withLight.split('\n').filter(Boolean).length, 5, '多了光那一句')
  assert.ok(!/undefined|null/u.test(bare))
})

test('横幅模式：wide 开头、带比例锁、不带浅景深', () => {
  const p = composePrompt({ scene: '海边黄昏，她站在礁石上', palette: 'sunset', mode: 'wallpaper' })
  assert.ok(p.startsWith('(masterpiece, best quality, highres:1.2), 1girl, solo, wide shot, 16:9 landscape,'))
  assert.ok(p.includes('her whole body visible from head to feet'))
  assert.ok(p.includes('seven and a half heads tall'))
  assert.ok(p.endsWith(TAIL_WIDE))
  assert.ok(!/shallow depth of field/u.test(p))
})

test('画大哥时换脸，且不带她的宝石蓝眼睛', () => {
  const p = composePrompt({ scene: '大哥站在雪地里', palette: 'white', redEyes: true })
  assert.ok(!p.includes(FACE))
  assert.ok(p.includes('deep red'))
  assert.ok(p.includes('silver-white shoulder-length hair'))
})

test('auditPrompt：正常提示词通过', () => {
  const p = composePrompt({ scene: '她站在巷口回头', outfit: 'a coat', expression: 'calm', palette: 'rainy' })
  const a = auditPrompt(p)
  assert.equal(a.ok, true, a.issues.join('；'))
})

test('auditPrompt 抓得出横幅里的半身词和浅景深', () => {
  const bad = 'wide shot, 16:9 landscape, 1girl, close-up, shallow depth of field, 1girl, solo'
  const a = auditPrompt(bad)
  assert.equal(a.ok, false)
  assert.ok(a.issues.some((x) => x.includes('浅景深')))
  assert.ok(a.issues.some((x) => x.includes('半身')))
})

test('auditPrompt 抓得出混进来的画风词', () => {
  const a = auditPrompt('1girl, cel shading, lineart, a girl standing, calm, light\n2\n3\n4\n5')
  assert.equal(a.ok, false)
  assert.ok(a.issues.some((x) => x.includes('画风词')))
})
test('姿势约束单独一行，插在场景后面、脸前面', () => {
  const p = composePrompt({ scene: '两人跨坐在沙发上', palette: 'lamp', poseBlock: '【姿势约束】两个人，不许出现第三个人' })
  const lines = p.split('\n')
  assert.equal(lines[1], '两人跨坐在沙发上')
  assert.equal(lines[2], '【姿势约束】两个人，不许出现第三个人')
  assert.ok(lines.includes(FACE))
  assert.ok(p.endsWith(TAIL))
})

test('不给姿势就不多出空行', () => {
  const a = composePrompt({ scene: '一个人站着' })
  const b = composePrompt({ scene: '一个人站着', poseBlock: '   ' })
  assert.equal(a, b)
})
test('双人姿势换骨架：2girls，结尾数两个人', () => {
  const p = composePrompt({ scene: '两人靠在墙边', palette: 'lamp', poseBlock: '【姿势约束】两个人', duo: true })
  assert.ok(p.startsWith(HEAD_DUO))
  assert.ok(p.includes('exactly two girls'))
  assert.ok(!p.includes('exactly two arms and two legs'))
})
