/**
 * 小世界的状态机。
 *
 * 时间口径：1 现实小时 = 1 游戏小时，直接跟随真实时钟。
 * 好处是「现在几点」永远跟窗外一致，不需要单独的世界时钟，也不会跑偏。
 *
 * 一天的结构（工作日）：
 *   00-07 睡 → 07-08 起床 → 08-12 上学 → 12:00 放学回家 → 12:20-23:00 她自己的时间 → 23-24 睡
 * 「她自己的时间」这一段不强制挪位置：她爱待哪儿待哪儿，想去公园就去，想窝在房间就窝着。
 * 只有睡觉和上学是硬锚点——不然凌晨三点她还在湖边站着，看着不对劲。
 *
 * v0.3.0 加的：天气（不存状态，按日期推）、熟络度（纯函数衰减）、事件卡、日记。
 */

import { SCENES, spotOf } from './scenes.js'
import { NPCS, placeOf } from './npcs.js'
import { weatherAt, outdoorHint } from './weather.js'
import { bondOf } from './bond.js'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 工作日的作息：hour → { scene, spot, label } */
const WEEKDAY_ROUTINE = [
  { from: 0, to: 7, scene: 'home', spot: 'room', label: '在睡觉' },
  { from: 7, to: 7.8, scene: 'home', spot: 'room', label: '刚醒，还没起来' },
  { from: 7.8, to: 8, scene: 'home', spot: 'living', label: '收拾一下准备出门' },
  { from: 8, to: 12, scene: 'school', spot: 'classroom', label: '在学校' },
  { from: 12, to: 12.34, scene: 'home', spot: 'living', label: '放学回家' },
  { from: 12.34, to: 23, scene: '', spot: '', label: '自己的时间', free: true },
  { from: 23, to: 24, scene: 'home', spot: 'room', label: '准备睡了' },
]

/** 周末：不用上学，一整天都是她自己的，只有睡觉是锚点 */
const WEEKEND_ROUTINE = [
  { from: 0, to: 8, scene: 'home', spot: 'room', label: '在睡觉' },
  { from: 8, to: 8.6, scene: 'home', spot: 'kitchen', label: '找点吃的' },
  { from: 8.6, to: 23, scene: '', spot: '', label: '自己的时间', free: true },
  { from: 23, to: 24, scene: 'home', spot: 'room', label: '准备睡了' },
]

export function isWeekend(date) {
  const d = date.getDay()
  return d === 0 || d === 6
}

export function routineAt(date) {
  const h = date.getHours() + date.getMinutes() / 60
  const table = isWeekend(date) ? WEEKEND_ROUTINE : WEEKDAY_ROUTINE
  return table.find((r) => h >= r.from && h < r.to) || table[0]
}

export function defaultState() {
  return {
    version: 3,
    she: { scene: 'home', spot: 'room', since: Date.now(), manualUntil: 0 },
    log: [],
    talk: {},        // { npcId: [{ at, said, reply, byModel }] } 最近跟她说过的话
    bond: {},        // { npcId: { v, last, day, todayN } } 熟络度（实际值现算，见 bond.js）
    budget: null,    // { hour: 'YYYY-MM-DD-HH', n: 0 } 每小时 NPC 模型调用计数
    event: null,     // 正在等她选择的事件卡
    eventStats: { day: '', n: 0, used: [], lastAt: 0 },
    diary: [],       // [{ date, at, text, byModel }]
    diaryStats: { day: '', n: 0 },
    lastTick: 0,
  }
}

/** 老存档补齐新字段（load 时调一次） */
export function normalize(state) {
  const base = defaultState()
  const s = { ...base, ...state }
  if (!s.she || !s.she.scene) s.she = base.she
  if (!s.talk || typeof s.talk !== 'object') s.talk = {}
  if (!s.bond || typeof s.bond !== 'object') s.bond = {}
  if (!Array.isArray(s.log)) s.log = []
  if (!Array.isArray(s.diary)) s.diary = []
  if (!s.eventStats || typeof s.eventStats !== 'object') s.eventStats = base.eventStats
  if (!s.diaryStats || typeof s.diaryStats !== 'object') s.diaryStats = base.diaryStats
  if (s.event === undefined) s.event = null
  s.version = 3
  return s
}

function pushLog(state, text, now = Date.now()) {
  state.log.unshift({ at: now, text, kind: 'move' })
  if (state.log.length > 60) state.log.length = 60
}

/**
 * 推进一次。返回这一跳里发生的变化（没变化返回空数组）。
 * followRoutine 关掉时只更新时间戳，不动她的位置。
 * free 时段（她自己的时间）不动位置，只记 label。
 */
export function tick(state, now = Date.now(), followRoutine = true) {
  const changes = []
  const date = new Date(now)
  const slot = routineAt(date)
  const prev = state.she || {}

  if (followRoutine && slot && now > Number(prev.manualUntil || 0)) {
    // 从「在上学」跨进「自己的时间」：先把她带回家。
    // 这一条不能省——上学和自由时段中间只隔 20 分钟，定时器一跳就是 60 秒，
    // 一旦错过那 20 分钟，她会一直杵在空掉的学校里，直到晚上 23 点才被叫回去。
    if (slot.free && prev.scene === 'school') {
      const p = spotOf('home', 'living')
      state.she = { ...prev, scene: 'home', spot: 'living', since: now, manualUntil: 0 }
      changes.push({ at: now, text: `放学回家：家 · ${p ? p.name : '客厅'}` })
    } else if (!slot.free && (prev.scene !== slot.scene || prev.spot !== slot.spot)) {
      state.she = { ...prev, scene: slot.scene, spot: slot.spot, since: now, manualUntil: 0 }
      const s = SCENES[slot.scene]
      const p = spotOf(slot.scene, slot.spot)
      changes.push({ at: now, text: `${slot.label}：${s ? s.name : slot.scene} · ${p ? p.name : slot.spot}` })
    }
  }
  state.lastTick = now
  for (const c of changes) pushLog(state, c.text, c.at)
  return changes
}

/** 手动把她挪过去，5 分钟内不让作息覆盖 */
export function moveShe(state, scene, spot, now = Date.now(), holdMs = 5 * 60 * 1000) {
  const s = SCENES[scene]
  if (!s) return { ok: false, reason: '没有这个场景：' + scene }
  const p = spotOf(scene, spot)
  state.she = { ...(state.she || {}), scene, spot: p ? p.id : '', since: now, manualUntil: now + holdMs }
  pushLog(state, `她自己走到了 ${s.name} · ${p ? p.name : ''}`, now)
  return { ok: true, scene, spot: p ? p.id : '', spotName: p ? p.name : '' }
}

/** 某个场景在此刻有谁 */
export function peopleIn(scene, now = Date.now()) {
  const date = new Date(now)
  const out = []
  for (const npc of NPCS) {
    const place = placeOf(npc, date)
    if (!place || place.scene !== scene) continue
    if (!place.spot) continue
    const p = spotOf(place.scene, place.spot)
    out.push({ npc, spot: p ? p.name : place.spot, spotId: p ? p.id : place.spot })
  }
  return out
}

/** 现在跟她在一个场景的人 */
export function npcsHere(state, now = Date.now()) {
  const scene = (state.she || {}).scene
  return scene ? peopleIn(scene, now) : []
}

export function describeTime(now = Date.now()) {
  const d = new Date(now)
  const h = d.getHours()
  const part = h < 6 ? '凌晨' : h < 9 ? '早上' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : h < 22 ? '晚上' : '深夜'
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return { clock: `${hh}:${mm}`, part, weekday: WEEKDAYS[d.getDay()], weekend: isWeekend(d) }
}

/**
 * 在场名单的一行（人多时截断，免得占满上下文；身份在 rule 里说过，这里不重复）。
 * 熟到「亲近」以上的人后面加一个词——她自己看得出来谁跟她亲。
 */
function peopleLine(here, state = null, now = Date.now(), max = 6) {
  if (!here.length) return '这会儿没有别人，只有你自己。'
  const list = here.slice(0, max).map((x) => {
    const b = state ? bondOf(state, x.npc.id, now) : { level: '陌生' }
    const mark = b.level === '老熟人' || b.level === '亲近' ? `，${b.level}` : ''
    return `${x.npc.name}（在${x.spot}${mark}）`
  })
  const more = here.length > max ? `，还有 ${here.length - max} 个人` : ''
  return '在场的人：' + list.join('、') + more + '。'
}

/** 一段给她的位置事实（塞进提示词用）。opts 支持关掉天气/事件/关系。 */
export function snapshot(state, now = Date.now(), opts = {}) {
  const useWeather = opts.weather !== false
  const useEvents = opts.events !== false
  const t = describeTime(now)
  const sheScene = (state.she || {}).scene || 'home'
  const sheSpot = (state.she || {}).spot
  const scene = SCENES[sheScene]
  const spot = spotOf(sheScene, sheSpot)
  // 同一个位置的人排前面——她最该注意的是站在身边的人
  const here = npcsHere(state, now).slice().sort(
    (a, b) => (b.spotId === sheSpot ? 1 : 0) - (a.spotId === sheSpot ? 1 : 0),
  )
  const slot = routineAt(new Date(now))
  const w = useWeather ? weatherAt(now) : null

  const lines = []
  lines.push(`【你现在在自己的小世界里】现在 ${t.clock}（${t.weekday}${t.part}），你在 ${scene ? scene.name : sheScene} · ${spot ? spot.name : ''}${spot && spot.desc ? '——' + spot.desc : ''}。`)
  if (w) lines.push(w.line)
  if (w && sheScene !== 'home' && w.note) lines.push(w.note)
  lines.push(peopleLine(here, state, now))
  if (slot && slot.free) {
    lines.push('这个点是你自己的时间——想待在原地就待着，想出去就用 walk_to 或 go_place。')
  } else if (slot && slot.label) {
    lines.push(`这个点你本来在做：${slot.label}。`)
  }

  if (w && sheScene !== 'home' && !w.outdoor) lines.push(outdoorHint(w))

  if (sheScene === 'home') {
    lines.push('这是你和主人一起住的家：客厅、厨房、阳台是你们俩共用的，房间是你自己的。家里没有别人。')
  } else {
    lines.push('这个世界只有家、公园、学校三个地方。家里只有你和主人两个人。问起来照这个说，别编不存在的地方和人。')
  }

  if (useEvents && state.event) {
    lines.push('')
    lines.push(`【眼下有件事】${state.event.text}`)
    lines.push('要怎么办？（用 choose 选：' + state.event.options.map((o) => `${o.id} ${o.label}`).join(' / ') + '）')
  }
  return lines.join('\n')
}

/** 更细的一眼：场景里有什么、人在哪 */
export function lookAround(state, now = Date.now()) {
  const sheScene = (state.she || {}).scene || 'home'
  const scene = SCENES[sheScene]
  if (!scene) return '眼前一片空白。'
  const spot = spotOf(sheScene, (state.she || {}).spot)
  const here = npcsHere(state, now)
  const t = describeTime(now)
  const w = weatherAt(now)
  const lines = []
  lines.push(`${t.clock}，${scene.name} · ${spot ? spot.name : ''}`)
  if (spot && spot.desc) lines.push(spot.desc)
  if (sheScene !== 'home') lines.push(w.line + (w.note || ''))
  lines.push('这里能去的地方：' + scene.spots.map((s) => `${s.name}（${s.id}）`).join('、'))
  if (here.length) {
    lines.push('在场：' + here.map((x) => `${x.npc.name} 在${x.spot}`).join('；'))
  } else {
    lines.push('周围没有人。')
  }
  if (state.event) {
    lines.push(`【眼下有件事】${state.event.text}`)
    lines.push('要怎么办？' + state.event.options.map((o, i) => `${i + 1}. ${o.label}`).join('  '))
  }
  return lines.join('\n')
}

export { SCENES, NPCS, peopleLine }

// ------------------------------------------------------------------ 氛围

/**
 * 每隔一阵往世界日志里放一句「环境里发生的小事」。
 * 全部本地拼，不调模型、不联网——它只为了让面板看起来像有生活，不参与她的决策。
 * 天气会单独出一组句子：下雨天说「阳台的绿萝晃了一下」就不对了。
 */
const AMBIENT = {
  home: [
    '楼下有人在装修，隔一会儿响一声。',
    '冰箱嗡嗡地响了一阵，又停了。',
    '窗外有自行车铃铛响过去。',
    '楼道里有脚步声，上楼去了。',
    '对门开门又关门，电视声漏出来一点。',
    '水壶开了，咕嘟了一会儿。',
    '阳台的绿萝叶子晃了一下，风进来了。',
  ],
  park: [
    '风吹过来，槐树叶子响了一阵。',
    '湖边有人撒了把面包屑，鸭子围过来了。',
    '远处有小孩在喊，听不清喊什么。',
    '广场那边传来音乐声，是大妈们在跳舞。',
    '一只麻雀落在长椅靠背上，停了两秒又飞了。',
    '有人在遛弯，走得不慢。',
    '太阳偏了一点，树影挪到长椅这边来了。',
  ],
  school: [
    '隔壁班在上音乐课，隐约听到唱歌。',
    '走廊尽头有人跑过去，被老师喊住了。',
    '下课铃响了，走廊一下子吵起来，又慢慢安静。',
    '操场有人在打球，球砸在地上的声音很闷。',
  ],
}

const AMBIENT_RAIN = {
  home: [
    '雨点打在窗台上，一阵一阵的。',
    '阳台上晾的衣服被风吹得贴在墙上。',
    '楼下有人跑过去，踩得水响。',
    '雨声里夹着远处过车的声音。',
  ],
  park: [
    '雨点打在凉亭的瓦上，声音很密。',
    '长椅上积了一小滩水，映着灰白的天。',
    '湖边一个人也没有，鸭子都躲到芦苇里去了。',
    '屋檐下滴着水，一下一下砸在石板上。',
  ],
  school: [
    '雨打在走廊的窗户上，教室里听得见。',
    '操场上没人，跑道的红色被雨浇得更深了。',
  ],
}

const AMBIENT_SNOW = {
  home: [
    '窗外飘着雪，落在窗台边上就化了一点。',
    '楼下有小孩在喊，声音被雪闷住了。',
  ],
  park: [
    '雪落在长椅上，没人坐过的地方是平的。',
    '湖边的栏杆上积了一层白。',
  ],
  school: [
    '雪落在操场中间，跑道那边还是红的。',
  ],
}

let ambientSeed = 0
export function ambient(state, now = Date.now(), weather = null) {
  const scene = (state.she || {}).scene
  const w = weather || weatherAt(now)
  const table = w.kind === 'snow' ? AMBIENT_SNOW : w.wet ? AMBIENT_RAIN : AMBIENT
  const pool = table[scene] || AMBIENT[scene]
  if (!pool || !pool.length) return ''
  const recent = (state.log || []).slice(0, 3)
  if (recent.length === 3 && recent.every((x) => x.kind === 'ambient')) return ''
  ambientSeed = (ambientSeed + 7) % 997
  const idx = (Math.floor(now / 60_000) + ambientSeed + pool.length) % pool.length
  return pool[idx]
}
