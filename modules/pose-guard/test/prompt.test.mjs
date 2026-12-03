// 渲染：约束块、人数锁、自查清单、规则。纯函数。
import assert from 'node:assert/strict'
import test from 'node:test'
import { findPose } from '../lib/poses.mjs'
import { peopleLine, renderChecklist, renderPoseHint, renderPoseList, renderPosePrompt, renderRule } from '../lib/prompt.mjs'

const straddle = findPose('跨坐抱抱')
const solo = { name: '单人站姿', people: 1, framing: '正面全身', limbs: '双手垂着', negative: 'extra limbs', checks: ['数人'] }

test('人数锁写的是一个人还是两个人', () => {
  assert.ok(peopleLine(straddle).includes('2 个'))
  assert.ok(peopleLine(solo).includes('1 个'))
  assert.ok(peopleLine(straddle).includes('不多不少'))
})

test('约束块四段齐全：人数、构图、肢体、负面', () => {
  const block = renderPosePrompt(straddle)
  assert.ok(block.includes('【姿势：跨坐抱抱】'))
  assert.ok(block.includes('画面里只有 2 个'))
  assert.ok(block.includes('构图：'))
  assert.ok(block.includes('肢体：'))
  assert.ok(block.includes('负面：'))
})

test('空模板返回空串', () => {
  assert.equal(renderPosePrompt(null), '')
  assert.equal(renderPoseHint(null), '')
  assert.equal(renderChecklist(null), '')
})

test('约束块超过上限会截断', () => {
  const block = renderPosePrompt(straddle, { maxChars: 80 })
  assert.equal(block.length, 80)
  assert.ok(block.endsWith('…'))
})

test('上下文提示带人数和第一项自查', () => {
  const hint = renderPoseHint(straddle)
  assert.ok(hint.includes('跨坐抱抱'))
  assert.ok(hint.includes('只有 2 个人'))
  assert.ok(hint.includes('第一项自查'))
})

test('自查清单编号从 1 开始', () => {
  const text = renderChecklist(straddle)
  assert.ok(text.includes('【跨坐抱抱 自查】'))
  assert.ok(text.includes('1.'))
  assert.ok(text.includes('2.'))
})

test('规则里点明要先查工具、不许凭印象', () => {
  const rule = renderRule()
  assert.ok(rule.includes('pose_guard_lookup'))
  assert.ok(rule.includes('不要凭印象'))
})

test('列表把名字和人数都列出来', () => {
  const text = renderPoseList([straddle, solo])
  assert.ok(text.includes('跨坐抱抱（2 人）'))
  assert.ok(text.includes('单人站姿（1 人）'))
})

test('列表为空时给一句明确提示', () => {
  assert.equal(renderPoseList([]), '姿势库是空的。')
})
