/**
 * 离线自检：不依赖 Aurabot、不联网、不调模型。
 * 跑法：node selftest.mjs
 *
 * 检查的是「数据一致性」和「时段覆盖」，因为这两类错在面板上很难看出来——
 * 她走到公园发现没人、NPC 站在不存在的位置上、事件卡的选项 id 对不上，
 * 都只表现为「看着怪」或者「点了没反应」。
 */

import { SCENES, spotOf } from '../lib/scenes.js'
import { NPCS, npcById } from '../lib/npcs.js'
import { buildSystem, cleanReply } from '../lib/talk.js'
import { defaultState, tick, snapshot, lookAround, peopleIn, routineAt, describeTime, normalize } from '../lib/world.js'
import { weatherAt, KINDS } from '../lib/weather.js'
import { EVENTS, pickEvent, startEvent, chooseEvent, expireEvent } from '../lib/events.js'
import { bumpBond, bondOf, effectiveOf, levelOf } from '../lib/bond.js'
import { localDiary, cleanDiary, buildDiaryPrompt } from '../lib/diary.js'
import {
  makeResident, parseHours, idOf, register as registerResidents, canAddToday, bumpStats,
} from '../lib/residents.js'
import { dayKey } from '../lib/util.js'

let fail = 0
const ok = (cond, msg) => {
  if (cond) { console.log('  ✓ ' + msg); return true }
  fail += 1
  console.log('  ✗ ' + msg); return false
}

const DAY = 86400000

console.log('=== 1. 日程引用完整性 ===')
{
  const bad = []
  for (const npc of NPCS) {
    for (const r of npc.routine || []) {
      if (!r.scene) continue
      const sc = SCENES[r.scene]
      if (!sc) { bad.push(`${npc.name} 去了不存在的场景 ${r.scene}`); continue }
      if (r.spot && !sc.spots.some((p) => p.id === r.spot)) {
        bad.push(`${npc.name} 在 ${sc.name} 去了不存在的位置 ${r.spot}`)
      }
      if (r.from >= r.to) bad.push(`${npc.name} 的时间段写反了 ${r.from}-${r.to}`)
    }
  }
  ok(bad.length === 0, bad.length ? bad.join('；') : `${NPCS.length} 个人的日程引用全部有效`)
}

console.log('=== 2. 场景位置完整性 ===')
{
  const ids = new Set()
  let dup = 0
  for (const [id, sc] of Object.entries(SCENES)) {
    for (const p of sc.spots) {
      const key = id + '/' + p.id
      if (ids.has(key)) dup += 1
      ids.add(key)
      if (!(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 66)) fail += 1
    }
  }
  ok(dup === 0, `位置 id 无重复（共 ${ids.size} 个）`)
  ok(SCENES.home.spots.some((p) => p.id === 'room' && p.private), '家里有「自己的房间」且标记为 private')
  ok(!NPCS.some((n) => n.id === 'mama' || n.name === '妈妈'), '家里没有妈妈这个角色')
}

console.log('=== 3. 公园时段覆盖（工作日 / 周末，晴天） ===')
// 找两个晴天作为基准，避免下雨天把「人少」当成覆盖不足
function dryDayAt(hour, dayOffsetBase = 1) {
  for (let i = 0; i < 60; i += 1) {
    const t = new Date(2026, 11, dayOffsetBase + i, hour, 0, 0).getTime()
    if (!weatherAt(t).wet) return t
  }
  return new Date(2026, 11, dayOffsetBase, hour, 0, 0).getTime()
}
function parkAt(t) {
  return peopleIn('park', t).map((x) => `${x.npc.name}@${x.spot}`)
}
for (const [label, weekday] of [['工作日', 2], ['周末', 5]]) {
  // 12/2 周三、12/5 周六；往后找同一 weekday 的晴天
  let base = new Date(2026, 11, weekday, 0, 0, 0).getTime()
  for (let i = 0; i < 20; i += 1) {
    const t = base + i * DAY
    if (!weatherAt(t + 10 * 3600_000).wet && !weatherAt(t + 16 * 3600_000).wet) { base = t; break }
  }
  console.log('  [' + label + ' ' + dayKey(base) + ' 晴]')
  let thin = 0
  for (const h of [6, 8, 10, 12, 15, 17, 19, 21]) {
    const list = parkAt(base + h * 3600_000)
    const mark = list.length === 0 ? '空' : list.length < 2 ? '稀少' : ''
    if (list.length < 2) thin += 1
    console.log(`    ${String(h).padStart(2, '0')}:00  ${list.length} 人 ${mark}  ${list.join('、')}`)
  }
  ok(thin <= 2, `${label}：8 个采样点里「人少于 2 个」不超过 2 次（实际 ${thin}）`)
}

console.log('=== 4. 她的一天（工作日，按真实 60 秒一跳模拟） ===')
{
  const s = defaultState()
  const marks = new Map()
  for (let m = 0; m < 24 * 60; m++) {
    const t = new Date(2026, 11, 1, 0, 0, 0).getTime() + m * 60_000
    tick(s, t, true)
    if (new Date(t).getMinutes() === 30) {
      const hh = String(new Date(t).getHours()).padStart(2, '0')
      marks.set(hh, `${SCENES[s.she.scene].name}/${spotOf(s.she.scene, s.she.spot).name}`)
    }
  }
  console.log('    ' + [...marks].map(([h, v]) => `${h}:30 ${v}`).join(' → '))
  const at = (h) => marks.get(h) || ''
  ok(at('08').includes('学校'), '8:30 在学校')
  ok(at('12').includes('家'), '12:30 已经回家')
  ok(at('15').includes('家'), '15:30 待在家（她自己的时间，不乱跑）')
  ok(at('23').includes('房间'), '23:30 在房间准备睡')
}

console.log('=== 5. 自由时段不强制挪位置 ===')
{
  const s = defaultState()
  s.she = { scene: 'park', spot: 'lake', since: 0, manualUntil: 0 }
  tick(s, new Date(2026, 11, 1, 15, 10, 0).getTime(), true)
  ok(s.she.scene === 'park' && s.she.spot === 'lake', '15:10 她还是待在公园湖边（自己时间不动她）')
  tick(s, new Date(2026, 11, 1, 23, 30, 0).getTime(), true)
  ok(s.she.scene === 'home' && s.she.spot === 'room', '23:30 回房间准备睡了')
}

console.log('=== 6. 天气 ===')
{
  const a = new Date(2026, 11, 3, 15, 0, 0).getTime()
  const w1 = weatherAt(a)
  const w2 = weatherAt(a)
  ok(w1.kind === w2.kind && w1.temp === w2.temp, `同一时刻恒定（${w1.brief}）`)
  ok(!Number.isNaN(w1.temp) && w1.temp > -20 && w1.temp < 45, `气温在合理范围（${w1.temp}°）`)
  ok(Object.keys(KINDS).includes(w1.kind), `天气种类已知（${w1.name}）`)
  ok(w1.line.includes('外面'), '有一句能塞进提示词的话：' + w1.line)

  const kinds = new Set()
  let snowBad = 0
  for (let d = 0; d < 365; d += 1) {
    for (const h of [3, 9, 15, 21]) {
      const w = weatherAt(new Date(2026, 0, 1, h, 0, 0).getTime() + d * DAY)
      kinds.add(w.kind)
      if (w.kind === 'snow' && w.temp > 1) snowBad += 1
    }
  }
  ok(kinds.size >= 4, `一年里出现过的天气：${[...kinds].join(' / ')}`)
  ok(kinds.has('snow'), '冬天会下雪')
  ok(snowBad === 0, '下雪时气温不超过 1 度')

  // 下雨天公园人明显变少
  let wetT = 0
  for (let d = 0; d < 365 && !wetT; d += 1) {
    const t = new Date(2026, 0, 1, 15, 0, 0).getTime() + d * DAY
    if (weatherAt(t).wet) wetT = t
  }
  const dryT = dryDayAt(15)
  const wetN = peopleIn('park', wetT).length
  const dryN = peopleIn('park', dryT).length
  console.log(`    15:00 雨天（${dayKey(wetT)}）${wetN} 人 vs 晴天（${dayKey(dryT)}）${dryN} 人`)
  ok(wetN < dryN, '下雨天公园里人更少')
  ok(peopleIn('park', wetT).every((x) => x.npc.id === 'laozhou'), '雨天只剩看门的老周，而且在凉亭')
}

console.log('=== 7. 熟络度 ===')
{
  const s = defaultState()
  const now = new Date(2026, 11, 1, 15, 0, 0).getTime()
  for (let i = 0; i < 6; i += 1) bumpBond(s, 'zhangnainai', now + i * 60000, 1)
  const b = bondOf(s, 'zhangnainai', now)
  ok(b.v === 3, `一天最多涨 3 点（实际 ${b.v}）`)
  ok(b.level === '眼熟', `3 点是「眼熟」（实际 ${b.level}）`)
  const later = now + 7 * DAY
  ok(effectiveOf(s.bond.zhangnainai, later) === 0, '放了一周没见，熟络度掉回 0')
  ok(effectiveOf(s.bond.zhangnainai, now + 1 * DAY) === 3, '只隔一天不掉（要满两天才开始掉）')
  ok(levelOf(0).name === '陌生' && levelOf(8).name === '熟人' && levelOf(16).name === '亲近', '等级门槛对得上')
  const sys = buildSystem(NPCS.find((n) => n.id === 'zhangnainai'), {
    clock: '15:20', part: '下午', weekday: '周二', sceneName: '公园', spotName: '长椅',
    nearby: ['老周'], history: [], bond: '亲近',
  })
  ok(sys.includes('很熟'), '熟络度进了 NPC 提示词')
}

console.log('=== 8. 事件卡 ===')
{
  const bad = []
  for (const card of EVENTS) {
    if (!SCENES[card.scene]) { bad.push(`${card.id} 用了不存在的场景`); continue }
    if (card.spot && !SCENES[card.scene].spots.some((p) => p.id === card.spot)) bad.push(`${card.id} 位置不存在`)
    if (!card.options || card.options.length < 2) bad.push(`${card.id} 选项少于 2 个`)
    const ids = new Set()
    for (const o of card.options || []) {
      if (!o.id || !o.label || !o.result) bad.push(`${card.id} 的选项缺 id/label/result`)
      if (ids.has(o.id)) bad.push(`${card.id} 选项 id 重复`)
      ids.add(o.id)
      for (const bondId of Object.keys(o.bond || {})) {
        if (!npcById(bondId)) bad.push(`${card.id} 涨了一个不存在的人的好感：${bondId}`)
      }
    }
  }
  ok(bad.length === 0, bad.length ? bad.join('；') : `${EVENTS.length} 张事件卡全部有效`)
  console.log('    ' + EVENTS.map((c) => `${c.id}(${c.options.length})`).join(' '))

  const s = defaultState()
  s.she = { scene: 'park', spot: 'bench', since: 0, manualUntil: 0 }
  const t = new Date(2026, 11, 1, 15, 0, 0).getTime()
  const dry = { wet: false }
  const card = pickEvent(s, t, dry)
  ok(card && card.scene === 'park', `公园长椅下午能抽到事件（${card ? card.title : '无'}）`)
  startEvent(s, EVENTS.find((c) => c.id === 'park_box'), t)
  ok(s.event && s.event.options.length === 3, '事件已挂上，选项 3 个')
  const snap = snapshot(s, t)
  ok(snap.includes('眼下有件事') && snap.includes('park_box') === false, '快照里带上了事件段落')
  ok(snap.includes('open') && snap.includes('1.') === false, '快照里带上了选项 id')
  const r = chooseEvent(s, 'open', t)
  ok(r.ok && r.message.includes('纸箱'), '选完之后有结果：' + r.message.slice(0, 24) + '…')
  ok(s.event === null, '选完事件清空')
  const again = chooseEvent(s, 'open', t)
  ok(!again.ok, '没有事件时再选会被挡下')

  // 已经出现过的事件 7 天内不再抽到
  const s2 = defaultState()
  s2.she = { scene: 'park', spot: 'bench', since: 0, manualUntil: 0 }
  startEvent(s2, EVENTS.find((c) => c.id === 'park_box'), t)
  const after = pickEvent(s2, t, dry)
  ok(!after || after.id !== 'park_box', '刚发生过的事件不会马上再来')

  // 过期
  const s3 = defaultState()
  s3.she = { scene: 'park', spot: 'bench', since: 0, manualUntil: 0 }
  startEvent(s3, EVENTS.find((c) => c.id === 'park_box'), t)
  const msg = expireEvent(s3, t + 20 * 60000)
  ok(Boolean(msg) && s3.event === null, '20 分钟不理，事件自动过期')
}

console.log('=== 9. 日记 ===')
{
  const s = defaultState()
  const t = new Date(2026, 11, 1, 22, 10, 0).getTime()
  s.log.unshift({ at: t - 3600_000, text: '你跟张奶奶说「奶奶好」，张奶奶：吃了没？', kind: 'talk' })
  s.log.unshift({ at: t - 1800_000, text: '【长椅底下的纸箱】纸箱里是三只小猫。', kind: 'event' })
  s.log.unshift({ at: t - 600_000, text: '放学回家：家 · 客厅', kind: 'move' })
  const w = weatherAt(t)
  const text = localDiary({ state: s, now: t, weather: w })
  ok(text.length > 20, `兜底日记不为空（${text.length} 字）：${text.slice(0, 30)}…`)
  const prompt = buildDiaryPrompt({ state: s, now: t, weather: w })
  ok(prompt.text.includes('今天发生的'), '日记提示词带了今天的材料')
  ok(prompt.system.includes('第一人称'), '日记提示词要求第一人称')
  ok(cleanDiary('日记：今天很好。') === '今天很好。', 'cleanDiary 去掉「日记：」前缀')
  ok(cleanDiary('2026年12月1日 今天很好。') === '今天很好。', 'cleanDiary 去掉日期标题')
  ok(cleanDiary('') === '' && cleanDiary(null) === '', '空输入返回空，不炸')
}

console.log('=== 10. 提示词快照 ===')
{
  const s = defaultState()
  const t = new Date(2026, 11, 1, 15, 20, 0).getTime()
  s.she = { scene: 'park', spot: 'bench', since: t, manualUntil: 0 }
  const snap = snapshot(s, t)
  console.log('---\n' + snap + '\n---')
  ok(snap.includes('公园'), '快照里有位置')
  ok(snap.includes('外面'), '快照里有天气')
  ok(snap.length < 560, `快照不超过 560 字（${snap.length} 字）`)
  ok(snap.includes('张奶奶'), '公园长椅上能看到张奶奶')
  console.log('---\n' + lookAround(s, t) + '\n---')
  const noWeather = snapshot(s, t, { weather: false })
  ok(!noWeather.includes('外面'), '关掉天气开关后快照里没有天气那句')
}

console.log('=== 11. 老存档兼容 ===')
{
  const old = { version: 2, she: { scene: 'park', spot: 'bench', since: 0, manualUntil: 0 }, log: [], talk: {} }
  const s = normalize(old)
  ok(s.version === 3 && Array.isArray(s.diary) && s.bond && s.event === null, 'v2 存档能升到 v3，不丢位置')
}

console.log('=== 12. NPC 提示词与清洗 ===')
{
  const zhang = NPCS.find((n) => n.id === 'zhangnainai')
  const sys = buildSystem(zhang, {
    clock: '15:20', part: '下午', weekday: '周二',
    sceneName: '公园', spotName: '长椅',
    nearby: ['老周', '橘猫'],
    history: ['你说「奶奶好」，ta 说「吃了没？」'],
    bond: '熟人',
    weather: '外面下着小雨，12 度，地上是湿的。',
  })
  console.log('---\n' + sys + '\n---')
  ok(sys.includes('张秀兰') && sys.includes('公园'), '人设与现场信息都进了 system')
  ok(sys.includes('之前聊过'), '历史对话进了 system')
  ok(sys.includes('下着小雨'), '天气进了 system')
  ok(!/我(是|会)(一个)?(AI|人工智能|模型)/.test(sys), 'system 里没有自我暴露成 AI')

  const cases = [
    ['张奶奶：吃了没？', '吃了没？'],
    ['「这猫精得很。」', '这猫精得很。'],
    ['', ''],
  ]
  for (const [input, want] of cases) {
    const got = cleanReply(input)
    ok(got === want, `cleanReply(${JSON.stringify(input)}) → ${JSON.stringify(got)}`)
  }
  const long = cleanReply('啊'.repeat(300))
  ok(long.endsWith('…') && long.length <= 141, '超长回复被截断')
}

console.log('=== 13. 时间描述 ===')
{
  const t = describeTime(new Date(2026, 11, 5, 9, 5, 0).getTime())
  ok(t.weekday === '周六' && t.weekend === true && t.clock === '09:05', '周六 09:05 识别正确')
  ok(routineAt(new Date(2026, 11, 5, 10, 0, 0)).free === true, '周六上午 10 点是自由时间')
  ok(routineAt(new Date(2026, 11, 1, 9, 0, 0)).free === undefined, '工作日 9 点不是自由时间（在上学）')
}

console.log('=== 14. 居民：世界能长人 ===')
{
  const spec = {
    name: '刘桂芳',
    role: '刚搬来的邻居',
    age: 47,
    about: '从县城搬来陪女儿读书，在小区门口的小超市做理货，嗓门大，爱打听也爱帮忙，说话直。',
    place: 'park',
    hours: '18-20',
    kind: 'adult',
  }
  const a = makeResident(spec, NPCS)
  ok(a.ok, '正常的人造得出来')
  const npc = a.npc
  ok(npc && npc.id === idOf('刘桂芳') && npc.extra === true, 'id 稳定且标了 extra')
  ok(npc.routine[0].from === 18 && npc.routine[0].to === 20, '18-20 解析正确')
  ok(npc.routine[0].scene === 'park' && Boolean(npc.routine[0].spot), '位置落在公园的真实位置上')
  ok((npc.awayInRain || []).includes('park'), '常在公园的人下雨不来')
  ok(npc.persona.includes('刘桂芳') && String(npc.persona).includes('47'), '人设里有名字和年龄')
  ok(npc.lines.length >= 3, '自带兜底台词')
  ok(/^#[0-9a-f]{6}$/i.test(npc.color), '颜色是合法的十六进制')

  ok(parseHours('9-11,15-17').length === 2, '多段时段能解析')
  ok(parseHours('8:30-12:00')[0].from === 8.5, '带分钟的时间能解析')
  ok(parseHours('乱七八糟') === null, '写错的时段返回 null')

  ok(!makeResident({ ...spec, name: '张奶奶' }, NPCS).ok, '重名被拒')
  ok(!makeResident({ ...spec, name: '王五', place: 'home' }, NPCS).ok, '家里加人被拒')
  ok(!makeResident({ ...spec, name: '王五', about: '好人' }, NPCS).ok, '介绍太短被拒')
  ok(!makeResident({ ...spec, name: '王五', spot: 'nowhere' }, NPCS).ok, '不存在的位置被拒')
  ok(!makeResident({ ...spec, name: '王五', hours: '25-26' }, NPCS).ok, '越界时段被拒')
  ok(!makeResident({ ...spec, name: '', role: '邻居', about: '一个很好很好的人，脾气也好。' }, NPCS).ok, '没名字被拒')

  const stu = makeResident({ name: '陈小雨', role: '新转来的同学', about: '刚从外地转来，话少，成绩好，怕生，说话轻。', place: 'school', hours: '7-16' }, NPCS)
  ok(stu.ok && stu.npc.routine.every((r) => r.from >= 8 && r.to <= 12), '学校的时段被钳在 8-12（她放学了别人也不在）')
  ok(!makeResident({ name: '陈小雨2', role: '新转来的同学', about: '刚从外地转来，话少，成绩好，怕生，说话轻。', place: 'school', hours: '13-16' }, NPCS).ok, '学校下午的时段被拒')

  const kid = makeResident({ name: '二宝', role: '隔壁楼的小孩', age: 6, about: '成天在院里跑，膝盖总有伤，见谁都笑。', place: 'park', kind: 'kid', hours: '16-18' }, NPCS)
  ok(kid.ok && kid.npc.routine.every((r) => r.days === 'weekday'), '小孩的日程标了 weekday')

  const pool = [...NPCS]
  registerResidents([npc, npc], pool)
  ok(pool.length === NPCS.length + 1, '同一个居民注册两次只进一个（热重载幂等）')
  ok(NPCS.every((n) => n.name !== '刘桂芳'), '自检没有污染真正的 NPCS')

  const now = new Date(2026, 11, 1, 10, 0, 0).getTime()
  let st = null
  ok(canAddToday(st, now).ok, '今天还没添过人')
  st = bumpStats(st, now)
  ok(!canAddToday(st, now).ok, '添过之后当天不能再添')
  ok(canAddToday(st, now + DAY).ok, '第二天又能添')

  const summonCards = EVENTS.filter((c) => c.options.some((o) => o.summon))
  ok(summonCards.length >= 2, `有 ${summonCards.length} 张卡会带来新面孔`)
  for (const card of summonCards) {
    const sc = SCENES[card.scene]
    ok(Boolean(sc) && sc.spots.some((p) => p.id === card.spot), `${card.title} 的位置存在`)
  }

  const s2 = defaultState()
  s2.she = { scene: 'park', spot: 'bench', since: now, manualUntil: 0 }
  startEvent(s2, EVENTS.find((c) => c.id === 'park_newcomer'), now)
  const r = chooseEvent(s2, 'ask', now)
  ok(r.ok && r.summon === true, '选了「过去问问」会给出添人的提示')
  ok(s2.event === null, '选完事件就清空了')
}

console.log(fail === 0 ? '\n全部通过' : `\n失败 ${fail} 项`)
process.exit(fail === 0 ? 0 : 1)
