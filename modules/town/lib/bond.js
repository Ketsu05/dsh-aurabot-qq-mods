/**
 * 熟络度：她跟每个邻居的关系。
 *
 * 设计要点：
 * 1. 只存「基准值 v + 最后一次见面时间 last」，实际值用 effectiveOf() 现算。
 *    衰减是纯函数，不写盘，所以不会因为定时器跳一次就多掉一次。
 * 2. 一天最多涨 3 点——否则她心情好跟张奶奶聊十句，第二天就「老熟人」了。
 * 3. 只影响两件事：模型提示词里的称呼调子，以及面板上显示的关系。
 *    不给数值奖励，不锁内容——它是「说话的感觉」，不是游戏数值。
 */

import { dayKey } from './util.js'

const DAY = 86400000

export const LEVELS = [
  { min: 0, name: '陌生' },
  { min: 2, name: '眼熟' },
  { min: 7, name: '熟人' },
  { min: 15, name: '亲近' },
  { min: 26, name: '老熟人' },
]

export function levelOf(v) {
  let hit = LEVELS[0]
  for (const l of LEVELS) if (v >= l.min) hit = l
  return hit
}

/** 实际熟络度（扣掉很久没见的衰减） */
export function effectiveOf(b, now = Date.now()) {
  if (!b || !b.v) return 0
  const idleDays = Math.floor((now - Number(b.last || now)) / DAY)
  const drop = idleDays >= 2 ? Math.floor(idleDays / 2) : 0
  return Math.max(0, b.v - drop)
}

export function bondOf(state, npcId, now = Date.now()) {
  const b = (state.bond && state.bond[npcId]) || null
  const v = effectiveOf(b, now)
  return { v, level: levelOf(v).name, last: (b && b.last) || 0 }
}

/** 见面说话，涨一点。返回涨完之后的 { v, level, added } */
export function bumpBond(state, npcId, now = Date.now(), delta = 1) {
  if (!state.bond) state.bond = {}
  const raw = state.bond[npcId] || { v: 0, last: 0, day: '', todayN: 0 }
  const key = dayKey(now)
  if (raw.day !== key) {
    raw.day = key
    raw.todayN = 0
  }
  const base = effectiveOf(raw, now)
  const room = Math.max(0, 3 - Number(raw.todayN || 0))
  const add = Math.min(delta, room)
  raw.v = base + add
  raw.todayN = Number(raw.todayN || 0) + add
  raw.last = now
  state.bond[npcId] = raw
  const level = levelOf(raw.v).name
  return { v: raw.v, level, added: add }
}

/** 关系带进提示词的一句话 */
export function bondLine(level) {
  switch (level) {
    case '眼熟': return '你见过她几次，有点印象，但还叫不上名字。'
    case '熟人': return '你们挺熟的，见面会打个招呼、聊两句。'
    case '亲近': return '你跟她很熟，把她当半个自家人，会主动问她最近怎么样。'
    case '老熟人': return '你们是老交情了，说话不用客气，会念叨她、也会跟她开玩笑。'
    default: return '你不太认识她，把她当路过的小姑娘。'
  }
}

/** 面板上的排序名单 */
export function bondList(state, now = Date.now()) {
  return Object.entries(state.bond || {})
    .map(([id, b]) => ({ id, v: effectiveOf(b, now), last: Number(b.last || 0), level: levelOf(effectiveOf(b, now)).name }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
}

export { dayKey }
