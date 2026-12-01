/**
 * 天气。
 *
 * 三条原则：
 * 1. 不存状态。天气完全由「日期 + 时段」推出来，重启不跳变，也不用写盘。
 * 2. 同一天不会一会儿晴一会儿暴雨：以天为基准，每 6 小时只有很小的概率微调。
 * 3. 会真的影响世界——下雨下雪时公园里的人会少（见 npcs.js 的 awayInRain），
 *    这条最值钱：她下雨天去公园，发现只有老周一个，比任何文字描述都有说服力。
 */

import { hash, dayKey, weightedPick, clamp } from './util.js'

export const KINDS = {
  clear: { name: '晴', wet: false, outdoor: true, tempAdj: 2 },
  cloudy: { name: '多云', wet: false, outdoor: true, tempAdj: 0 },
  overcast: { name: '阴', wet: false, outdoor: true, tempAdj: -1 },
  drizzle: { name: '小雨', wet: true, outdoor: true, tempAdj: -3 },
  rain: { name: '雨', wet: true, outdoor: false, tempAdj: -4 },
  snow: { name: '雪', wet: true, outdoor: false, tempAdj: -2 },
  wind: { name: '大风', wet: false, outdoor: true, tempAdj: -2 },
}

/** 四季的天气配比。冬天没有「小雨」——那个温度该下雪。 */
const POOLS = {
  winter: [['clear', 30], ['cloudy', 20], ['overcast', 18], ['snow', 20], ['wind', 12]],
  spring: [['clear', 28], ['cloudy', 26], ['overcast', 14], ['drizzle', 18], ['wind', 14]],
  summer: [['clear', 34], ['cloudy', 22], ['overcast', 10], ['drizzle', 12], ['rain', 22]],
  autumn: [['clear', 34], ['cloudy', 24], ['overcast', 14], ['drizzle', 14], ['wind', 14]],
}

/** 每 6 小时的微调：只做邻近跳变，不会晴天里突然暴雨 */
const SHIFT = {
  clear: ['cloudy'],
  cloudy: ['clear', 'overcast'],
  overcast: ['cloudy', 'drizzle'],
  drizzle: ['overcast', 'rain'],
  rain: ['drizzle'],
  snow: ['overcast'],
  wind: ['cloudy', 'clear'],
}

/** 各月基准气温（摄氏），够用就行，不追求气象精度 */
const MONTH_TEMP = [3, 5, 10, 16, 22, 26, 29, 28, 24, 18, 11, 5]

function seasonOf(month) {
  if (month === 12 || month <= 2) return 'winter'
  if (month <= 5) return 'spring'
  if (month <= 8) return 'summer'
  return 'autumn'
}

/** 当天的基准天气（不含时段微调） */
function baseKindOf(key, month) {
  return weightedPick(POOLS[seasonOf(month)], hash(key + '|w'))
}

function kindAt(key, month, block) {
  const base = baseKindOf(key, month)
  const roll = hash(key + '|b' + block) % 100
  if (roll >= 15) return base
  const options = SHIFT[base] || []
  if (!options.length) return base
  return options[hash(key + '|s' + block) % options.length]
}

/** 外形描述，给提示词和面板用 */
function lineOf(kind, temp) {
  switch (kind) {
    case 'clear': return `外面是晴天，${temp} 度左右。`
    case 'cloudy': return `外面多云，${temp} 度左右。`
    case 'overcast': return `外面阴着，${temp} 度左右。`
    case 'drizzle': return `外面下着小雨，${temp} 度，地上是湿的。`
    case 'rain': return `外面在下雨，${temp} 度，雨不算小。`
    case 'snow': return `外面在下雪，${temp} 度，地上白了。`
    case 'wind': return `外面风很大，${temp} 度。`
    default: return `外面${KINDS[kind] ? KINDS[kind].name : kind}，${temp} 度左右。`
  }
}

/**
 * 现在外面的天气。
 * @returns {{ key, kind, name, wet, outdoor, temp, brief, line, note }}
 */
export function weatherAt(now = Date.now()) {
  const d = new Date(now)
  const key = dayKey(now)
  const month = d.getMonth() + 1
  const block = Math.floor(d.getHours() / 6)

  let kind = kindAt(key, month, block)
  let temp = MONTH_TEMP[month - 1] + (hash(key + '|t') % 7) - 3 + (KINDS[kind] ? KINDS[kind].tempAdj : 0)
  temp = clamp(Math.round(temp), -12, 40)

  // 温度兜底：这个温度下「雨」应该以雪的形式落下来
  if (temp <= 0 && (kind === 'drizzle' || kind === 'rain')) kind = 'snow'
  if (kind === 'snow') temp = Math.min(temp, 1)

  const meta = KINDS[kind] || KINDS.cloudy
  return {
    key,
    kind,
    name: meta.name,
    wet: meta.wet,
    outdoor: meta.outdoor,
    temp,
    brief: `${meta.name} ${temp}°`,
    line: lineOf(kind, temp),
    note: noteOf(kind),
  }
}

function noteOf(kind) {
  if (kind === 'drizzle') return '地面是湿的，长椅上有水。'
  if (kind === 'rain') return '雨点砸在地上，水洼里一直在响。'
  if (kind === 'snow') return '雪还在下，脚踩上去有声音。'
  if (kind === 'wind') return '风一阵一阵的，树叶哗哗响。'
  if (kind === 'clear') return '太阳很好，影子很清楚。'
  return ''
}

/** 现在这个天气适不适合在外面待着（给她一句提示，不是硬限制） */
export function outdoorHint(w) {
  if (!w) return ''
  if (w.kind === 'rain') return '雨不小，这会儿在外面站着不太合适。'
  if (w.kind === 'snow') return '雪下得有点密，站久了会冷。'
  if (w.kind === 'drizzle') return '雨不大，但待久了衣服会湿。'
  if (w.kind === 'wind') return '风大，站着有点冷。'
  return ''
}

export { dayKey }
