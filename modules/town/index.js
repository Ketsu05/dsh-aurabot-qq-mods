/**
 * 小世界 —— 家、公园、学校。
 *
 * 设计取舍：
 * - 状态全部落在 api.dataDir()，绝不写模块目录（Aurabot 每 3 秒扫模块目录，写一次就重载一次）。
 * - 时间跟真实时钟走，不另起世界时钟：省电、不跑偏、不需要补偿。
 * - 只有一个 60 秒定时器。天气是纯函数推的，不占定时器也不写盘。
 * - NPC 回话、写日记才调模型，其余零网络、零模型。
 *
 * v0.3.0：
 * - 天气：按日期推，影响公园里有没有人（下雨下雪只有老周在，还得躲凉亭）。
 * - 熟络度：跟每个邻居的关系值，聊得多会涨，久不见会淡；带进提示词，影响说话调子。
 * - 事件卡：走到某处会撞上一件小事，两三个选择，选完有结果、记进日志，成为日记的素材。
 * - 日记：每天 22 点她自己写一段，模型不可用就退回本地模板。
 *
 * v0.4.0：
 * - 居民：世界可以长人。她自己或主人往世界里加一个新面孔，落地就是真的——能说话、有熟络度、会进日记。
 *   上限 12 人、一天最多 1 个、家里不许加。见 lib/residents.js。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { SCENES, findScene, findSpot, spotOf, spotList } from './lib/scenes.js'
import { NPCS, npcById, lineOf } from './lib/npcs.js'
import { npcReply } from './lib/talk.js'
import { weatherAt, dayKey } from './lib/weather.js'
import { bondOf, bumpBond, bondList } from './lib/bond.js'
import { pickEvent, startEvent, chooseEvent, expireEvent } from './lib/events.js'
import { writeDiary, hasDiaryToday, pushDiary } from './lib/diary.js'
import {
  LIMIT as RESIDENT_LIMIT, makeResident, register as registerResidents, extrasOf, toStore,
  canAddToday, bumpStats,
} from './lib/residents.js'
import {
  defaultState, normalize, tick, moveShe, snapshot, lookAround, npcsHere, peopleIn, describeTime, routineAt, ambient,
} from './lib/world.js'
import { hash } from './lib/util.js'

const VERSION = '0.4.0'
const HOUR_LIMIT = 80      // 每小时最多让 NPC 说这么多句；超了就用本地台词
const EVENT_COOLDOWN = 100 * 60 * 1000
const EVENT_DAY_MAX = 3

export default {
  id: 'town',
  name: '小世界',
  version: VERSION,
  api: 1,
  description: '给她一个小世界：她自己的房间、你们一起住的家、有邻居的公园、只上半天的学校。有天气、有会突然发生的小事、有每天的日记，人按自己的性格说话。',
  panel: 'panel.js',
  defaults: {
    perception: true,
    followRoutine: true,
    npcTalk: true,
    npcModel: true,
    weather: true,
    events: true,
    diary: true,
    residents: true,
  },
  settings: [
    { key: 'perception', label: '每轮把「你在哪」告诉她', type: 'switch', hint: '关掉以后她不再自动知道自己在哪，只能靠 look_around 查' },
    { key: 'followRoutine', label: '按作息自己走动', type: 'switch', hint: '开着她会自己去上学、放学回家；关掉就停在原地' },
    { key: 'npcTalk', label: '让她能跟人搭话', type: 'switch', hint: '关掉以后 talk_to 不出现' },
    { key: 'npcModel', label: '邻居用模型回话', type: 'switch', hint: '开着邻居会按自己的性格回话（每次一句，小模型调用）；关掉就只用本地台词，零成本' },
    { key: 'weather', label: '有天气', type: 'switch', hint: '按日期推出晴雨雪，下雨下雪时公园里的人会变少。纯本地计算，不花钱' },
    { key: 'events', label: '会遇到小事', type: 'switch', hint: '走到某处会触发事件卡，两三个选择。结果都是写好的，不调模型' },
    { key: 'diary', label: '每天写日记', type: 'switch', hint: '每天 22 点她自己写一段，一天一次模型调用；关掉就不写' },
    { key: 'residents', label: '允许世界里多出新面孔', type: 'switch', hint: '开着的时候，聊到的人或路上遇见的人可以真的住进这个世界（上限 12 人、每天 1 个、家里不加）。关掉就只能有原来那几位' },
  ],

  setup(api) {
    const stateDir = api.dataDir()
    const stateFile = join(stateDir, 'world.json')
    const residentFile = join(stateDir, 'residents.json')
    let state = null
    let residentStats = null
    let diaryBusy = false

    function load() {
      try {
        state = normalize(JSON.parse(readFileSync(stateFile, 'utf8')))
      } catch {
        state = defaultState()
      }
      return state
    }

    function save() {
      try {
        writeFileSync(stateFile, JSON.stringify(state))
      } catch (error) {
        api.log.warn('小世界：状态写不进去 ' + (error && error.message ? error.message : error))
      }
    }

    /**
     * 把存档里的「后来搬来的人」接回 NPCS。
     * 模块每次热重载都会重新走一遍 setup，所以 register 必须幂等（按 id 跳过，见 residents.js）。
     */
    function loadResidents() {
      try {
        const raw = JSON.parse(readFileSync(residentFile, 'utf8'))
        const list = Array.isArray(raw.list) ? raw.list : []
        registerResidents(list, NPCS)
        residentStats = raw.stats || null
        if (list.length) api.log.info(`小世界：接回 ${list.length} 个后来搬来的人`)
      } catch {
        /* 没有就是还没有，不用管 */
      }
    }

    function saveResidents() {
      try {
        const list = extrasOf(NPCS).map(toStore)
        writeFileSync(residentFile, JSON.stringify({ list, stats: residentStats }))
      } catch (error) {
        api.log.warn('小世界：居民写不进去 ' + (error && error.message ? error.message : error))
      }
    }

    loadResidents()

    const get = () => state || load()
    const setting = (key, fallback = true) => {
      try {
        const s = api.settings() || {}
        return s[key] === undefined ? fallback : Boolean(s[key])
      } catch {
        return fallback
      }
    }

    /** 每次取状态都顺手推进一次（幂等：没变化就不写盘） */
    function live() {
      const s = get()
      const changed = tick(s, Date.now(), setting('followRoutine'))
      if (changed.length) save()
      return s
    }

    function pushLog(s, text, kind, now = Date.now()) {
      s.log.unshift({ at: now, text, kind })
      if (s.log.length > 60) s.log.length = 60
    }

    function applyBond(s, bond, now) {
      if (!bond) return
      for (const [id, delta] of Object.entries(bond)) {
        if (!npcById(id)) continue
        bumpBond(s, id, now, Number(delta) || 1)
      }
    }

    // ------------------------------------------------------------------ 事件

    /**
     * 该不该给她出件事。
     * 概率按位置分：在外面 18%／分钟，在家 8%／分钟；配合 100 分钟冷却和每天 3 次上限，
     * 实际体感是「出门多半会撞上一件，在家一天一两件」。
     */
    function maybeEvent(s, now) {
      if (!setting('events')) {
        if (s.event) {
          s.event = null
          save()
        }
        return
      }

      const gone = expireEvent(s, now)
      if (gone) {
        pushLog(s, gone, 'event', now)
        save()
      }
      if (s.event) return

      const hour = new Date(now).getHours()
      if (hour < 7 || hour >= 22) return

      const st = s.eventStats || {}
      const today = dayKey(now)
      if (st.day === today && Number(st.n || 0) >= EVENT_DAY_MAX) return
      if (now - Number(st.lastAt || 0) < EVENT_COOLDOWN) return

      const atHome = (s.she || {}).scene === 'home'
      const chance = atHome ? 8 : 18
      if (hash(today + '|ev|' + Math.floor(now / 60_000)) % 100 >= chance) return

      const w = weatherAt(now)
      const card = pickEvent(s, now, w)
      if (!card) return

      startEvent(s, card, now)
      pushLog(s, `【${card.title}】${card.text}`, 'event', now)
      save()
      api.log.info(`小世界：触发事件「${card.title}」`)
    }

    // ------------------------------------------------------------------ 日记

    async function maybeDiary(s, now) {
      if (!setting('diary') || diaryBusy) return
      if (new Date(now).getHours() < 22) return
      if (hasDiaryToday(s, now)) return
      const st = s.diaryStats || {}
      if (st.day === dayKey(now) && Number(st.n || 0) >= 2) return

      diaryBusy = true
      try {
        const w = weatherAt(now)
        const out = await writeDiary({ api, state: s, now, weather: w })
        if (!out || !out.text) return
        pushDiary(s, { date: dayKey(now), at: Date.now(), text: out.text, byModel: out.byModel })
        pushLog(s, out.byModel ? '她在房间里把今天写进了日记。' : '她在房间里记了今天几句。', 'diary')
        save()
        api.log.info(`小世界：今天的日记写好了（${out.byModel ? '模型' : '本地'}，${out.text.length} 字）`)
      } catch (error) {
        api.log.warn('小世界：写日记失败 ' + (error && error.message ? error.message : error))
      } finally {
        diaryBusy = false
      }
    }

    load()

    // 一分钟一跳：按作息挪位置、看要不要出件事、到点写日记。
    // 每 20 跳（20 分钟）顺手往日志里放一句环境里的小事，让面板看着有生活。
    let beats = 0
    api.every(60_000, async () => {
      const now = Date.now()
      try {
        const s = live()
        beats += 1
        if (beats % 20 === 0) {
          const line = ambient(s, now)
          if (line) {
            pushLog(s, line, 'ambient', now)
            save()
          }
        }
        maybeEvent(s, now)
        await maybeDiary(s, now)
      } catch (error) {
        api.log.warn('小世界：定时推进失败 ' + (error && error.message ? error.message : error))
      }
    }, '小世界作息')

    // 对话时把「你在哪」塞到用户消息侧（不动系统提示，保住前缀缓存）
    api.on('prompt', async (content, info) => {
      try {
        if (!setting('perception')) return content
        const chat = info && info.chat
        if (!chat || chat.kind === 'system') return content
        if (!Array.isArray(content)) return content
        const s = live()
        const block = snapshot(s, Date.now(), {
          weather: setting('weather'),
          events: setting('events'),
        })
        return [{ type: 'text', text: block }, ...content]
      } catch (error) {
        api.log.debug('小世界：注入位置失败 ' + (error && error.message ? error.message : error))
        return content
      }
    })

    // ------------------------------------------------------------------ 工具

    api.tool(({ chat, sessionId }) => {
      if (chat.kind === 'system') return []

      const tools = [
        api.defineTool({
          name: 'look_around',
          description: '看一眼自己现在待的地方：是哪儿、有什么、天气怎么样、旁边有谁。回答时用「我看见……」，别说数据/接口。',
          properties: {},
          execute: async () => ({ ok: true, message: lookAround(live(), Date.now()) }),
        }),
        api.defineTool({
          name: 'walk_to',
          description: '在现在的场景里走到某个位置。位置 id 用 look_around 里列出来的那些。',
          properties: {
            spot: { type: 'string', description: '目标位置 id，比如 room / living / bench / classroom' },
          },
          required: ['spot'],
          execute: async ({ spot }) => {
            if (!api.core.hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '只有主人能让她走。' }
            const s = live()
            const scene = s.she.scene
            const target = findSpot(scene, String(spot || ''))
            if (!target) {
              return { ok: false, message: `这里没有叫「${spot}」的地方。能去的是：${spotList(scene)}` }
            }
            const r = moveShe(s, scene, target.id, Date.now())
            if (r.ok) save()
            return r.ok
              ? { ok: true, message: `走到 ${(SCENES[scene] || {}).name} · ${target.name} 了`, spot: target.id }
              : { ok: false, message: r.reason || '没走成' }
          },
        }),
        api.defineTool({
          name: 'go_place',
          description: '换一个地方：回家、去公园、去学校。',
          properties: {
            place: { type: 'string', description: '家 / 公园 / 学校，或 home / park / school' },
          },
          required: ['place'],
          execute: async ({ place }) => {
            if (!api.core.hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '只有主人能让她换地方。' }
            const scene = findScene(String(place || ''))
            if (!scene) return { ok: false, message: '只有家、公园、学校三个地方。' }
            const s = live()
            const first = (SCENES[scene] || { spots: [] }).spots[0]
            const r = moveShe(s, scene, first ? first.id : '', Date.now())
            if (r.ok) save()
            return r.ok
              ? { ok: true, message: `到 ${SCENES[scene].name} 了（${r.spotName}）`, scene }
              : { ok: false, message: r.reason || '没走成' }
          },
        }),
        api.defineTool({
          name: 'choose',
          description: '眼下有件事等你拿主意时，用这个选一个。选项在【眼下有件事】那段里，用选项 id 或序号。没有那一段就说明此刻没什么要选的。',
          properties: {
            option: { type: 'string', description: '选项 id（比如 open / wait）或序号（1 / 2 / 3）' },
          },
          required: ['option'],
          execute: async ({ option }) => {
            if (!api.core.hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '这个选择只有主人能替你做。' }
            const s = live()
            const now = Date.now()
            const r = chooseEvent(s, String(option || ''), now)
            if (!r.ok) return { ok: false, message: r.message }
            applyBond(s, r.bond, now)
            pushLog(s, `【${r.title}】${r.message}`, 'event', now)
            save()
            let msg = r.message
            if (r.summon && setting('residents')) {
              msg += '\n（你还没问 ta 叫什么。要是想再见到这个人，用 add_resident 把 ta 添进这个世界：名字、身份、多大、什么脾气、平时在哪儿——写具体点。不想的话就算了。）'
            }
            return { ok: true, message: msg, summon: Boolean(r.summon) }
          },
        }),
        api.defineTool({
          name: 'who_lives_here',
          description: '数一数这个世界里都有谁：名字、身份、平时在哪儿。想不起来某个人叫什么、或者想知道有没有生面孔时用。',
          properties: {},
          execute: async () => {
            const lines = NPCS.map((n) => {
              const r = (n.routine || [])[0]
              const where = r && SCENES[r.scene]
                ? `${SCENES[r.scene].name}·${(spotOf(r.scene, r.spot) || {}).name || ''}`
                : '不常露面'
              return `${n.name}（${n.role}，常在${where}）`
            })
            return { ok: true, message: `这个世界里有 ${NPCS.length} 个人：` + lines.join('；') + '。' }
          },
        }),
        api.defineTool({
          name: 'add_resident',
          description: '往这个世界里添一个新面孔（搬来的邻居、新同学、路上认识的人）。添完 ta 就真的住在这儿了：以后能 talk_to、会有熟络度、会出现在日记里。规矩：一天最多一个，总共最多 12 个，家里不加人。别为了热闹自己编人——只有聊天里确实说到了某个人，或者你在外面真的遇见了生人，才用这个。',
          properties: {
            name: { type: 'string', description: 'ta 叫什么，1 到 8 个字' },
            role: { type: 'string', description: '身份，2 到 16 个字，写具体：不要「邻居」，要「公园里跳广场舞的退休女工」' },
            age: { type: 'number', description: '大概多大，可以不写' },
            about: { type: 'string', description: '这个人是什么样的：多大年纪、做什么的、什么脾气、说话什么调、跟你什么关系。至少 12 个字，写得越具体 ta 说话越像人' },
            place: { type: 'string', description: '常在哪儿：park 公园 或 school 学校，默认 park' },
            spot: { type: 'string', description: '常在那个场景的哪个位置（位置 id），可以不写' },
            hours: { type: 'string', description: '什么时候在，比如 18-20、9-11,15-17。不写就按身份默认' },
            kind: { type: 'string', description: 'elder 老人 / adult 大人 / kid 小孩 / student 学生 / animal 动物，默认 adult' },
          },
          required: ['name', 'role', 'about'],
          execute: async (args) => {
            if (!setting('residents')) return { ok: false, message: '现在不往世界里添人。' }
            // 群聊里只有主人在场时才允许——不然随便谁都能往她的世界里塞人
            if (chat.kind === 'group' && !api.core.hub.turnSendersAllOwner(sessionId)) {
              return { ok: false, message: '这个世界只对主人一个人开放，群里不添人。' }
            }
            const now = Date.now()
            const extras = extrasOf(NPCS)
            if (extras.length >= RESIDENT_LIMIT) {
              return { ok: false, message: `世界里已经有 ${extras.length} 个后来的人了，住不下了。` }
            }

            // 先校验内容再看今天添过没有——不然重名、写错位置都会被报成「今天已经添过了」，很难排查
            const built = makeResident(args || {}, NPCS)
            if (!built.ok) return { ok: false, message: built.err }

            const gate = canAddToday(residentStats, now)
            if (!gate.ok) return { ok: false, message: '今天已经添过一个人了，明天再说吧。' }

            const npc = built.npc
            NPCS.push(npc)
            residentStats = bumpStats(residentStats, now)
            saveResidents()

            const first = npc.routine[0]
            const where = `${(SCENES[first.scene] || {}).name || first.scene}·${(spotOf(first.scene, first.spot) || {}).name || ''}`
            const clock = `${String(Math.floor(first.from)).padStart(2, '0')}:00 到 ${String(Math.floor(first.to)).padStart(2, '0')}:00`
            const s = live()
            pushLog(s, `${npc.name} 出现了（${npc.role}，常在${where}）。这个世界多了一个人。`, 'resident', now)
            save()
            return {
              ok: true,
              message: `${npc.name} 住进来了：${npc.role}，一般 ${clock} 在${where}。以后在那儿能遇到 ta，能跟 ta 说话。`,
              id: npc.id,
              name: npc.name,
              where,
              clock,
            }
          },
        }),
        api.defineTool({
          name: 'remove_resident',
          description: '让一个后来搬来的人离开这个世界。只有主人能决定。原来就住在这儿的那几位不能删。',
          properties: {
            who: { type: 'string', description: '名字或 id' },
          },
          required: ['who'],
          execute: async ({ who }) => {
            if (!api.core.hub.turnSendersAllOwner(sessionId)) return { ok: false, message: '只有主人能决定谁离开。' }
            const key = String(who || '').trim()
            const idx = NPCS.findIndex((n) => n.extra && (n.name === key || n.id === key))
            if (idx < 0) return { ok: false, message: `没有叫「${key}」的后来的人。原来住在这儿的不能删。` }
            const [gone] = NPCS.splice(idx, 1)
            const s = live()
            if (s.bond) delete s.bond[gone.id]
            if (s.talk) delete s.talk[gone.id]
            s.log = (s.log || []).filter((x) => !String(x.text || '').includes(gone.name))
            saveResidents()
            pushLog(s, `${gone.name} 搬走了。`, 'resident', Date.now())
            save()
            return { ok: true, message: `${gone.name} 搬走了。` }
          },
        }),
      ]

      if (setting('npcTalk')) {
        tools.push(api.defineTool({
          name: 'talk_to',
          description: '跟旁边的人说一句话。对方会按自己的性格回你，这里要等几秒到十几秒。回的是这个世界里真实发生的事，不是你在想象。',
          properties: {
            who: { type: 'string', description: '对方的名字，比如 ' + NPCS.slice(0, 12).map((n) => n.name).join(' / ') },
            text: { type: 'string', description: '你想说的一句话，口语一点' },
          },
          required: ['who'],
          execute: async ({ who, text }) => {
            if (!setting('npcTalk')) return { ok: false, message: '现在不方便跟人搭话。' }
            const s = live()
            const now = Date.now()
            const here = npcsHere(s, now)
            const name = String(who || '').trim()
            const target = here.find((x) => x.npc.name === name || x.npc.id === name)
            if (!target) {
              if (!here.length) return { ok: false, message: '这附近没有别人。' }
              return { ok: false, message: '这里只有：' + here.map((x) => x.npc.name).join('、') + '。' }
            }

            const npc = target.npc
            const said = String(text || '').trim()
            const t = describeTime(now)
            const scene = SCENES[s.she.scene] || {}
            const w = setting('weather') ? weatherAt(now) : null
            const past = (s.talk[npc.id] || []).slice(0, 2).map((x) => `你说「${x.said}」，ta 说「${x.reply}」`)
            const nearby = here
              .filter((x) => x.npc.id !== npc.id)
              .map((x) => `${x.npc.name}（在${x.spot}）`)
            const bond = bondOf(s, npc.id, now)

            let reply = ''
            let byModel = false
            if (setting('npcModel')) {
              const out = await npcReply({
                api,
                npc,
                said,
                state: s,
                now,
                hourLimit: HOUR_LIMIT,
                ctx: {
                  clock: t.clock,
                  part: t.part,
                  weekday: t.weekday,
                  sceneName: scene.name || '',
                  spotName: target.spot || '',
                  nearby,
                  history: past,
                  bond: bond.level,
                  weather: w && s.she.scene !== 'home' ? w.line : '',
                },
              })
              if (out.byModel) {
                reply = out.reply
                byModel = true
              } else if (out.why && out.why.startsWith('error')) {
                api.log.warn(`小世界：${npc.name} 用模型回话失败，回退台词 —— ${out.why}`)
              }
            }
            if (!reply) reply = lineOf(npc, now / 1000 + name.length)

            // 记进她自己的记忆：下次再聊，模型知道之前说过什么
            const bucket = s.talk[npc.id] || []
            bucket.unshift({ at: now, said, reply })
            s.talk[npc.id] = bucket.slice(0, 3)

            // 聊过就熟一点（一天最多涨 3 点，见 bond.js）
            const after = bumpBond(s, npc.id, now, 1)

            const line = npc.animal
              ? `${npc.name} ${reply}`
              : said
                ? `你跟${npc.name}说「${said}」，${npc.name}：${reply}`
                : `${npc.name}：${reply}`
            pushLog(s, line.length > 90 ? line.slice(0, 90) + '…' : line, 'talk', now)
            save()

            return { ok: true, message: npc.animal ? reply : `${npc.name}：${reply}`, reply, byModel, bond: after.level }
          },
        }))
      }

      return tools
    })

    api.rule([
      '你住在一个很小的小世界里，只有三个地方：家、公园、学校。',
      '家是你和主人一起住的地方：客厅、厨房、阳台是你们俩共用的，房间是你自己的。家里没有别的人，别提妈妈、爸爸或其他家人。',
      '你上午 8 点去学校，中午 12 点就放学回家，之后一整天都是你自己的时间。',
      '公园里有邻居：老周（看门人）、张奶奶（喂猫的老太太）、李爷爷（下棋的老头）、王阿姨（爱张罗的邻居）、陈叔叔（遛狗的）、豆豆和妞妞（邻居家两个小孩），还有陈叔叔的狗大黄和一只橘猫。可能还有后来搬来的人，用 who_lives_here 查。',
      '这个世界会添人：聊天里真的说到了某个人，或者你在外面遇见了没见过的生面孔，可以用 add_resident 让 ta 住进来。写清楚 ta 是谁、多大、什么脾气、说话什么调、常在哪儿——含糊的人会变成一个空壳。别为了热闹自己编人。',
      '这个世界有真实的天气，会下雨下雪。下雨下雪天公园里没什么人，晚上也一样。',
      '有人问你「在哪 / 旁边有谁 / 在干嘛」，按每轮开头那段【你现在在自己的小世界里】说，别说这三个以外的地方，也别编旅行、外地、别的城市。',
      '想走动用 walk_to，想换地方用 go_place，想跟人说话用 talk_to，看周围用 look_around。',
      '遇到【眼下有件事】就用 choose 选一个；没有那一段就说明此刻没事。你每天晚上会在房间写日记，被问到今天过得怎么样可以照实说。',
    ])

    // ---------------------------------------------------------------- 路由

    const bodyOf = async (req) => {
      try {
        if (api.core && api.core.http && api.core.http.body) return (await api.core.http.body(req)) || {}
      } catch {
        /* 落到下面的兜底 */
      }
      return new Promise((resolve) => {
        let raw = ''
        req.on('data', (c) => { raw += c; if (raw.length > 1e6) req.destroy() })
        req.on('end', () => {
          try { resolve(JSON.parse(raw || '{}')) } catch { resolve({}) }
        })
        req.on('error', () => resolve({}))
      })
    }

    const bondPayload = (s, now) => {
      return bondList(s, now).map((b) => {
        const n = npcById(b.id)
        return { id: b.id, name: n ? n.name : b.id, color: n ? n.color : '#8fb8ff', v: b.v, level: b.level }
      })
    }

    api.route('/health', async () => {
      const s = live()
      const t = describeTime()
      const w = weatherAt()
      const scene = SCENES[s.she.scene] || {}
      const spot = spotOf(s.she.scene, s.she.spot) || {}
      return {
        ok: true,
        source: 'town',
        version: VERSION,
        scene: s.she.scene,
        sceneName: scene.name || '',
        spot: s.she.spot,
        spotName: spot.name || '',
        clock: t.clock,
        weekday: t.weekday,
        weather: w.brief,
        here: npcsHere(s).map((x) => x.npc.name),
        event: s.event ? { title: s.event.title, options: s.event.options.map((o) => o.label) } : null,
        diaryToday: hasDiaryToday(s),
        npcModel: setting('npcModel'),
        people: NPCS.length,
        residents: extrasOf(NPCS).length,
      }
    })

    api.route('/state', async () => {
      const s = live()
      const now = Date.now()
      const t = describeTime(now)
      const slot = routineAt(new Date(now))
      const w = weatherAt(now)
      return {
        ok: true,
        version: VERSION,
        clock: t.clock,
        weekday: t.weekday,
        part: t.part,
        weekend: t.weekend,
        routine: slot ? slot.label : '',
        free: Boolean(slot && slot.free),
        weather: { name: w.name, temp: w.temp, brief: w.brief, wet: w.wet, kind: w.kind },
        she: { ...s.she },
        here: npcsHere(s, now).map((x) => {
          const b = bondOf(s, x.npc.id, now)
          return { id: x.npc.id, name: x.npc.name, role: x.npc.role, color: x.npc.color, spot: x.spot, spotId: x.spotId, bond: b.level, bondV: b.v }
        }),
        npcs: NPCS.map((n) => ({ id: n.id, name: n.name, role: n.role, color: n.color, animal: Boolean(n.animal) })),
        everywhere: Object.fromEntries(
          Object.keys(SCENES).map((id) => [id, peopleIn(id, now).map((x) => ({ id: x.npc.id, name: x.npc.name, spot: x.spot, color: x.npc.color }))]),
        ),
        event: s.event ? { ...s.event } : null,
        bonds: bondPayload(s, now),
        residents: extrasOf(NPCS).map((n) => {
          const r = (n.routine || [])[0]
          return {
            id: n.id,
            name: n.name,
            role: n.role,
            color: n.color,
            kind: n.kind || 'adult',
            addedAt: Number(n.addedAt) || 0,
            where: r && SCENES[r.scene] ? `${SCENES[r.scene].name}·${(spotOf(r.scene, r.spot) || {}).name || ''}` : '',
          }
        }),
        diary: (s.diary || []).slice(0, 6),
        log: s.log.slice(0, 14),
        talk: s.talk,
        scenes: Object.fromEntries(Object.entries(SCENES).map(([id, sc]) => [id, { name: sc.name, note: sc.note || '', spots: sc.spots.map((p) => ({ id: p.id, name: p.name, x: p.x, y: p.y })) }])),
        props: Object.fromEntries(Object.entries(SCENES).map(([id, sc]) => [id, sc.props || []])),
        snapshot: snapshot(s, now),
      }
    })

    api.route('/move', async (req) => {
      if (req.method === 'POST') {
        const b = await bodyOf(req)
        const s = live()
        const scene = b.scene || s.she.scene
        const spot = String(b.spot || '')
        const target = findSpot(scene, spot)
        if (!target) return { ok: false, err: '没有这个位置：' + spot }
        const r = moveShe(s, scene, target.id, Date.now(), Number(b.holdMs) || 5 * 60 * 1000)
        if (r.ok) save()
        return { ok: r.ok, scene, spot: r.spot, spotName: r.spotName }
      }
      return { ok: true }
    })

    api.route('/go', async (req) => {
      if (req.method === 'POST') {
        const b = await bodyOf(req)
        const scene = findScene(String(b.scene || b.place || ''))
        if (!scene) return { ok: false, err: '只有家、公园、学校' }
        const s = live()
        const first = SCENES[scene].spots[0]
        const r = moveShe(s, scene, first.id, Date.now())
        if (r.ok) save()
        return { ok: r.ok, scene }
      }
      return { ok: true }
    })

    // 事件：面板上点选项，跟她在对话里 choose 是同一个入口
    api.route('/event', async (req) => {
      const s = live()
      if (req.method === 'POST') {
        const b = await bodyOf(req)
        const now = Date.now()
        const r = chooseEvent(s, String(b.option || b.id || ''), now)
        if (!r.ok) return { ok: false, err: r.message }
        applyBond(s, r.bond, now)
        pushLog(s, `【${r.title}】${r.message}`, 'event', now)
        save()
        return { ok: true, message: r.message, title: r.title, summon: Boolean(r.summon) }
      }
      return { ok: true, event: s.event ? { ...s.event } : null }
    })

    // 居民：面板上看「后来搬来的人」，也能手动加一个 / 让某个搬走
    api.route('/residents', async (req) => {
      const list = () => extrasOf(NPCS).map((n) => {
        const r = (n.routine || [])[0]
        return {
          id: n.id,
          name: n.name,
          role: n.role,
          color: n.color,
          kind: n.kind || 'adult',
          addedAt: Number(n.addedAt) || 0,
          persona: n.persona,
          place: r ? r.scene : '',
          spot: r ? r.spot : '',
          where: r && SCENES[r.scene] ? `${SCENES[r.scene].name}·${(spotOf(r.scene, r.spot) || {}).name || ''}` : '',
        }
      })

      if (req.method === 'POST') {
        const b = await bodyOf(req)
        if (extrasOf(NPCS).length >= RESIDENT_LIMIT) return { ok: false, err: `最多 ${RESIDENT_LIMIT} 个后来的人，住不下了` }
        const built = makeResident(b || {}, NPCS)
        if (!built.ok) return { ok: false, err: built.err }
        const gate = canAddToday(residentStats)
        if (!gate.ok) return { ok: false, err: '今天已经添过一个人了，明天再说' }
        NPCS.push(built.npc)
        residentStats = bumpStats(residentStats, Date.now())
        saveResidents()
        const s = live()
        pushLog(s, `${built.npc.name} 出现了（${built.npc.role}）。这个世界多了一个人。`, 'resident', Date.now())
        save()
        return { ok: true, npc: list().find((x) => x.id === built.npc.id) }
      }

      if (req.method === 'DELETE') {
        const b = await bodyOf(req)
        const key = String((b && (b.id || b.who)) || '')
        const idx = NPCS.findIndex((n) => n.extra && (n.id === key || n.name === key))
        if (idx < 0) return { ok: false, err: '没有这个人' }
        const [gone] = NPCS.splice(idx, 1)
        const s = live()
        if (s.bond) delete s.bond[gone.id]
        if (s.talk) delete s.talk[gone.id]
        saveResidents()
        pushLog(s, `${gone.name} 搬走了。`, 'resident', Date.now())
        save()
        return { ok: true, name: gone.name }
      }

      const gate = canAddToday(residentStats)
      return { ok: true, list: list(), limit: RESIDENT_LIMIT, todayLeft: gate.left, base: NPCS.length - extrasOf(NPCS).length }
    })

    api.route('/diary', async (req) => {
      const s = live()
      if (req.method === 'POST') {
        // 手动补一篇（面板上的「现在写一篇」，或者补昨天的漏）
        const now = Date.now()
        const out = await writeDiary({ api, state: s, now, weather: weatherAt(now) })
        if (!out || !out.text) return { ok: false, err: '这会儿写不了' }
        const entry = pushDiary(s, { date: dayKey(now), at: now, text: out.text, byModel: out.byModel })
        pushLog(s, '她把今天写进了日记。', 'diary', now)
        save()
        return { ok: true, entry }
      }
      return { ok: true, list: (s.diary || []).slice(0, 21), today: hasDiaryToday(s) }
    })

    api.route('/page', async (req, res) => {
      let html = ''
      try {
        html = readFileSync(join(api.dir, 'lib', 'page.html'), 'utf8')
      } catch (error) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('页面读不到：' + (error && error.message ? error.message : error))
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(html)
    })

    api.log.info(`小世界已就绪 v${VERSION}：家 / 公园 / 学校，${NPCS.length} 个人`)
  },
}
