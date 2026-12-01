/**
 * 事件卡：走到某处突然发生的一件小事，给她两三个选择。
 *
 * 这是「树洞文字游戏」的核心机制：选择 → 结果 → 留在记忆里。
 *
 * 三条约束（改之前先看）：
 * 1. 卡片全部本地数据，不调模型。选完的结果是写好的，不会临时编。
 *    想更活可以后续接模型，但默认版必须零成本——它一天能触发好几次。
 * 2. 同一个事件 7 天内不重复（state.eventStats.used）。
 * 3. 事件只在她在场时触发，15 分钟不选就自动过期，不会一直挂在那儿。
 */

import { hash, dayKey } from './util.js'

export const EVENTS = [
  // ---------------------------------------------------------------- 公园
  {
    id: 'park_box',
    scene: 'park',
    spot: 'bench',
    hours: [9, 21],
    weather: 'any',
    title: '长椅底下的纸箱',
    text: '长椅底下有个纸箱，里面有很轻的声音，一下一下的。',
    options: [
      { id: 'open', label: '蹲下来打开看看', result: '纸箱里是三只还没睁眼的小猫，挤在一起。你把箱子往树荫里挪了挪，留了条缝。', bond: { cat: 2 } },
      { id: 'listen', label: '蹲着听一会儿', result: '你蹲着听了一会儿，声音慢慢弱下去了。可能是风，也可能它们睡着了。' },
      { id: 'leave', label: '站起来走开', result: '你站起来走了。那点声音还在背后响着。' },
    ],
  },
  {
    id: 'park_wallet',
    scene: 'park',
    spot: 'garden',
    hours: [8, 19],
    weather: 'dry',
    title: '花坛边的钱包',
    text: '花坛边的砖上放着个旧钱包，边上没人。',
    options: [
      { id: 'zhou', label: '拿去交给老周', result: '你把钱包交给老周。他翻开看了看身份证，说知道是谁家的，回头给人送去。', bond: { laozhou: 2 } },
      { id: 'wait', label: '在原地等一会儿', result: '你站了十来分钟，一个阿姨小跑过来，边跑边摸口袋。她连说了三声谢谢。', bond: { wangayi: 1 } },
      { id: 'open', label: '先打开看看有没有联系方式', result: '里面有三十几块钱和一张公交卡，没有电话。你合上，还是拿去给了老周。', bond: { laozhou: 1 } },
    ],
  },
  {
    id: 'park_kite',
    scene: 'park',
    spot: 'lawn',
    hours: [13, 18],
    weather: 'dry',
    title: '挂在树上的风筝',
    text: '一只风筝挂在槐树杈上，线垂下来，几个小孩仰着头看。',
    options: [
      { id: 'help', label: '踩上石凳帮她够', result: '你踩上石凳把风筝够了下来。小孩接过去就跑，跑两步又回头喊了声谢谢。' },
      { id: 'zhou', label: '去叫老周拿竹竿', result: '老周拎着长竹竿过来，一挑就下来了，嘴里念叨着「这帮孩子」。', bond: { laozhou: 1 } },
      { id: 'watch', label: '站边上看一会儿', result: '你在边上看了一会儿。风筝在树杈上晃，风一停就不动了。' },
    ],
  },
  {
    id: 'park_lost_kid',
    scene: 'park',
    spot: 'slide',
    hours: [15, 19],
    weather: 'any',
    title: '找不到姐姐的豆豆',
    text: '豆豆蹲在滑梯底下哭，鼻涕都出来了，说姐姐不见了。',
    options: [
      { id: 'find', label: '牵着他去找', result: '你牵着他往湖边绕了一圈。妞妞正蹲在沙坑边上找他，看见人就冲过来了，嘴上骂他乱跑。', bond: { doudou: 2, niuniu: 1 } },
      { id: 'wang', label: '去问王阿姨', result: '王阿姨一听就拉着你满公园找，边走边喊名字，半分钟人就齐了。', bond: { wangayi: 2 } },
      { id: 'stay', label: '陪他站着等', result: '你陪他站着。他哭了一会儿自己停了，抹了把脸说要去玩滑梯。' },
    ],
  },
  {
    id: 'park_cat',
    scene: 'park',
    spot: 'bench',
    hours: [7, 20],
    weather: 'dry',
    title: '跟着走的橘猫',
    text: '那只橘猫从长椅上跳下来，跟在你后面走，尾巴竖着。',
    options: [
      { id: 'squat', label: '蹲下来看它', result: '它在你脚边绕了两圈，蹭了一下你的裤腿，喉咙里咕噜咕噜的。', bond: { cat: 2 } },
      { id: 'feed', label: '把包里的饼干掰一点', result: '你掰了一点放地上。它闻了闻，吃了，然后又抬头看你。', bond: { cat: 3 } },
      { id: 'go', label: '继续往前走', result: '它跟了两步就停下了，蹲在原地看你走远。' },
    ],
  },
  {
    id: 'park_rain',
    scene: 'park',
    hours: [8, 21],
    weather: 'wet',
    title: '雨突然大了',
    text: '雨一下子大起来，打在伞上噼里啪啦，屋檐下已经站了几个人。',
    options: [
      { id: 'pavilion', label: '跑去凉亭躲雨', result: '你跑进凉亭，老周正坐在里面，往边上挪了挪给你让地方，说这雨下不长。', bond: { laozhou: 1 } },
      { id: 'home', label: '把外套顶在头上跑回家', result: '你一路跑回家，外套湿了大半，鞋也进了水。' },
      { id: 'wait', label: '在屋檐下等它小一点', result: '你站在屋檐下等，雨小了一点，又大了一点，来回几次。' },
    ],
  },
  {
    id: 'park_book',
    scene: 'park',
    spot: 'bench',
    hours: [9, 20],
    weather: 'dry',
    title: '长椅上落下的书',
    text: '长椅上放着本旧书，旁边没人，书页被风翻了两页。',
    options: [
      { id: 'read', label: '坐下来看两页', result: '是本旧的《安徒生童话》，扉页上写着一个名字，字很工整。你坐着看了两页。' },
      { id: 'zhou', label: '拿去交给老周', result: '老周说先放他那儿，丢的人会回来找。', bond: { laozhou: 1 } },
      { id: 'leave', label: '放回原处，压块石头', result: '你把书摆好，压了块小石头，免得再被风吹翻。' },
    ],
  },

  {
    id: 'park_lake_duck',
    scene: 'park',
    spot: 'lake',
    hours: [8, 18],
    weather: 'dry',
    title: '湖边的鸭子',
    text: '一只鸭子带着四只小鸭从芦苇里出来，摇摇摆摆上了岸。',
    options: [
      { id: 'watch', label: '蹲在栏杆边看', result: '小鸭子跟在后面，走两步停一下。你看了一会儿，风一吹有点凉。' },
      { id: 'feed', label: '把饼干掰碎扔过去', result: '鸭子们围过来抢，小鸭被挤到后面。你多扔了一点在边上。' },
      { id: 'photo', label: '想记住这个样子', result: '你看了很久，想把它们的顺序记住：一只、两只、三只、四只。' },
    ],
  },
  {
    id: 'park_plaza_dance',
    scene: 'park',
    spot: 'plaza',
    hours: [19, 21],
    weather: 'dry',
    title: '广场上的音乐',
    text: '广场上音箱一开，几个阿姨排开阵势。王阿姨朝你招手。',
    options: [
      { id: 'join', label: '站到最后一排跟着学', result: '你站在最后一排跟了两遍，动作总慢半拍。王阿姨回头冲你笑，说多来几次就会了。', bond: { wangayi: 2 } },
      { id: 'watch', label: '站在边上看', result: '你站在花坛边上看。音乐很响，脚步踩得整齐。' },
      { id: 'leave', label: '摆摆手走开', result: '你朝王阿姨摆摆手，沿着小路往回走。音乐在背后小下去。' },
    ],
  },

  // ---------------------------------------------------------------- 家
  {
    id: 'home_living_tv',
    scene: 'home',
    spot: 'living',
    hours: [19, 23],
    weather: 'any',
    title: '电视里的老电影',
    text: '电视在放一部老电影，黑白的，声音不太清楚。',
    options: [
      { id: 'watch', label: '窝在沙发上看完这一段', result: '你抱着毯子看完了这一段。结局没看到，字幕就上来了。' },
      { id: 'switch', label: '换个台', result: '你换了两圈，都是广告和卖东西的，又换回原来那个。' },
      { id: 'off', label: '关掉，回房间', result: '你把电视关了。屋子里一下安静下来，能听见冰箱的声音。' },
    ],
  },
  {
    id: 'home_balcony_laundry',
    scene: 'home',
    spot: 'balcony',
    hours: [7, 11],
    weather: 'any',
    title: '被风吹掉的衣服',
    text: '阳台上一件衣服被风吹掉了，挂在楼下的树杈上。',
    options: [
      { id: 'down', label: '下楼去捡', result: '你跑下楼，用晾衣杆把衣服够下来，抖了抖土，抱上来重新晾好。' },
      { id: 'wait', label: '先看看风会不会把它吹下来', result: '你趴在栏杆上看了一会儿。风没帮上忙，衣服还挂在那儿。' },
      { id: 'another', label: '拿另一件先晾上', result: '你重新夹了一件，把夹子往里挪了挪，压得更紧。' },
    ],
  },
  {
    id: 'home_note',
    scene: 'home',
    spot: 'room',
    hours: [15, 23],
    weather: 'any',
    title: '门上的便签',
    text: '门上的便签下面多了一行字，是主人的笔迹：晚上想吃什么。',
    options: [
      { id: 'reply', label: '在下面写一句贴回去', result: '你在便签下面写了一行，贴回去。写完退后看了两遍，字有点歪。' },
      { id: 'keep', label: '把便签揭下来收好', result: '你把便签揭下来，夹进书里。' },
      { id: 'later', label: '先不管，等下再说', result: '你看了一眼，进屋了。便签还贴在门上。' },
    ],
  },
  {
    id: 'home_fridge',
    scene: 'home',
    spot: 'kitchen',
    hours: [12, 21],
    weather: 'any',
    title: '冰箱里的半盒蛋糕',
    text: '冰箱里多了半盒蛋糕，盒子上贴着便签：给你的。',
    options: [
      { id: 'eat', label: '坐在厨房吃掉', result: '你坐在厨房的小凳上把蛋糕吃了，盒子洗干净放回原处。' },
      { id: 'half', label: '切一半，留一半', result: '你切了一半，另一半放回冰箱，想着等他回来。' },
      { id: 'wait', label: '先不动，等他回来一起吃', result: '你关上冰箱门。盒子上那张便签被冷气吹得翘了个角。' },
    ],
  },
  {
    id: 'home_photo',
    scene: 'home',
    spot: 'room',
    hours: [18, 23],
    weather: 'any',
    title: '抽屉里的旧照片',
    text: '翻抽屉时翻出一张旧照片，拍的是这个房间以前的样子。',
    options: [
      { id: 'look', label: '拿着看一会儿', result: '照片上的墙是白的，什么都没有。你看了很久，才把它放回去。' },
      { id: 'back', label: '放回抽屉最里面', result: '你把它压在那本没写完的本子底下，关上抽屉。' },
      { id: 'ask', label: '放在桌上，等他回来说', result: '你把照片立在桌上，想着等他回来问他这是什么时候拍的。' },
    ],
  },

  // ---------------------------------------------------------------- 学校
  {
    id: 'school_note',
    scene: 'school',
    spot: 'classroom',
    hours: [8, 12],
    weather: 'any',
    title: '桌肚里的纸条',
    text: '桌肚里塞着一张折起来的纸条，上面写着「第三题你会吗」。',
    options: [
      { id: 'reply', label: '在背面写下步骤推回去', result: '你在背面写了步骤，推回给她。她低头看了一眼，小声说了句「谢了」。', bond: { xiaoman: 2 } },
      { id: 'read', label: '先自己做一遍第三题', result: '你把题重新算了一遍，答案和小满的不一样。你又检查了一次。' },
      { id: 'keep', label: '折起来收进笔袋', result: '你把纸条折好收进笔袋，想着下课再说。' },
    ],
  },
  {
    id: 'school_library',
    scene: 'school',
    spot: 'library',
    hours: [8, 12],
    weather: 'any',
    title: '书里夹着的东西',
    text: '抽出来的书里夹着一张旧车票，背面写着一个日期，很多年前了。',
    options: [
      { id: 'read', label: '看看是哪一年的', result: '日期是十几年前的，站名你都没听过。你把车票夹回原处。' },
      { id: 'ask', label: '拿去问王老师', result: '王老师说这书是以前的学生捐的，具体是谁记不清了。', bond: { teacher: 1 } },
      { id: 'take', label: '换个位置夹好，免得掉', result: '你把车票往书页深处挪了挪，合上书放回架子。' },
    ],
  },

  // ------------------------------------------------------- 会带来一个新面孔
  // summon: true 表示「这件事让一个人进了她的生活」。
  // 卡本身不写名字——名字和脾气由她那一次对话里现场决定（add_resident），
  // 所以同一个人不会每次都叫同一个名字。index.js 看到 summon 会在回执里提醒她添人。
  {
    id: 'park_newcomer',
    scene: 'park',
    spot: 'bench',
    hours: [8, 20],
    weather: 'dry',
    title: '长椅上坐着个没见过的人',
    text: '长椅上坐着个没见过的女人，四十来岁，脚边放着两个鼓鼓的编织袋，正拿着手机跟谁讲话，声音有点急。',
    options: [
      { id: 'ask', label: '过去问问是不是找不着地方', result: '你过去问了。她说刚搬来，房子在几号楼还没摸清，手机导航一直转圈。你给她指了路。她连说了好几遍谢谢，说自己也是刚来这个城市。', summon: true },
      { id: 'sit', label: '在旁边坐下，等她说', result: '你在旁边坐下。她挂了电话，叹了口气，主动问你菜市场在哪、几点关门。说话嗓门不小。', summon: true },
      { id: 'leave', label: '不打扰，走开', result: '你走开了。回头看了一眼，她还坐在那儿，低头看手机。' },
    ],
  },
  {
    id: 'school_newface',
    scene: 'school',
    spot: 'classroom',
    hours: [8, 12],
    weather: 'any',
    title: '讲台边站着个生面孔',
    text: '上课前王老师领了个女生进来，让她坐你旁边。她把书包放下，很小声地说了句「你好」。',
    options: [
      { id: 'greet', label: '先跟她说句话', result: '你问她从哪儿转来的。她说了个你没听过的地名，又补了句「这儿挺安静的」。她的手一直在捏书包带。', summon: true },
      { id: 'nod', label: '点个头，先不说什么', result: '你点了点头。她也点了点头，把书一本一本摆好，摆得很齐。', summon: true },
      { id: 'after', label: '下课去问王老师', result: '下课你问了王老师。老师说她是新转来的，家里刚搬过来，让你多带带她。', summon: true },
    ],
  },
]

/** 事件卡在不在「此刻能触发」的范围内 */
function matchCard(card, { scene, spot, hour, wet }) {
  if (card.scene !== scene) return false
  if (card.spot && card.spot !== spot) return false
  if (card.hours && (hour < card.hours[0] || hour >= card.hours[1])) return false
  if (card.weather === 'wet' && !wet) return false
  if (card.weather === 'dry' && wet) return false
  return true
}

/** 这张卡最近 7 天出现过没有 */
function recentlyUsed(state, id, now) {
  const used = (state.eventStats && state.eventStats.used) || []
  return used.some((x) => x.id === id && now - x.at < 7 * 86400000)
}

export function pickEvent(state, now, weather) {
  const she = state.she || {}
  if (!she.scene) return null
  const hour = new Date(now).getHours()
  const ctx = { scene: she.scene, spot: she.spot || '', hour, wet: Boolean(weather && weather.wet) }
  const pool = EVENTS.filter((c) => matchCard(c, ctx) && !recentlyUsed(state, c.id, now))
  if (!pool.length) return null
  const seed = hash(dayKey(now) + '|' + ctx.scene + '|' + ctx.spot + '|' + hour + '|' + Math.floor(now / 60000))
  return pool[seed % pool.length]
}

export function startEvent(state, card, now = Date.now()) {
  state.event = {
    id: card.id,
    at: now,
    scene: card.scene,
    spot: (state.she || {}).spot || '',
    title: card.title,
    text: card.text,
    options: card.options.map((o) => ({ id: o.id, label: o.label })),
  }
  if (!state.eventStats) state.eventStats = { day: '', n: 0, used: [], lastAt: 0 }
  const st = state.eventStats
  const key = dayKey(now)
  if (st.day !== key) {
    st.day = key
    st.n = 0
  }
  st.n = Number(st.n || 0) + 1
  st.lastAt = now
  st.used = [{ id: card.id, at: now }, ...(st.used || [])].slice(0, 40)
  return state.event
}

/** 选一个选项。返回 { ok, message, title, bond } */
export function chooseEvent(state, choice, now = Date.now()) {
  const ev = state.event
  if (!ev) return { ok: false, message: '这会儿没有什么要选的事。' }
  const card = EVENTS.find((c) => c.id === ev.id)
  if (!card) {
    state.event = null
    return { ok: false, message: '这件事已经过去了。' }
  }
  const raw = String(choice == null ? '' : choice).trim()
  let opt = card.options.find((o) => o.id === raw || o.label === raw) || null
  if (!opt && /^\d+$/.test(raw)) opt = card.options[Number(raw) - 1] || null
  if (!opt && card.options.length === 1) opt = card.options[0]
  if (!opt) {
    return {
      ok: false,
      message: '要选的是：' + card.options.map((o, i) => `${i + 1}. ${o.label}`).join('  '),
    }
  }
  state.event = null
  return { ok: true, message: opt.result, title: card.title, label: opt.label, bond: opt.bond || null, summon: Boolean(opt.summon) }
}

/** 过期检查：超过 15 分钟没理，或者她已经不在那个场景了 */
export function expireEvent(state, now = Date.now()) {
  const ev = state.event
  if (!ev) return ''
  const stale = now - Number(ev.at || 0) > 15 * 60000
  const moved = (state.she || {}).scene !== ev.scene
  if (!stale && !moved) return ''
  state.event = null
  return moved ? `你走开了，${ev.title}那件事就搁在那儿了。` : `${ev.title}——你没理它，就这么过去了。`
}

export { dayKey }
