// 待机说明的纯逻辑：把「她此刻的运行状态」翻译成一句人话 + 一组原因。
//
// 全部是纯函数：不碰 api、不读写文件、不联网，方便单测。
// 判定顺序就是「为什么不动」的排查顺序：开关 → 安全模式 → 试运行 → 网关 → 闭嘴 → 睡觉 → 安静时段 → 忙着 → 待机。

const MINUTE = 60_000

const pad2 = (n) => String(n).padStart(2, '0')
const wrap = (v, base) => ((v % base) + base) % base
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

/** 'HH:MM' / 'HH' / 小时数字 → 0–23 的整点；解析不了返回 fallback。 */
export function parseHour(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return wrap(Math.round(value), 24)
  const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(String(value ?? '').trim())
  if (!m) return wrap(Math.round(num(fallback, 0)), 24)
  return wrap(Number(m[1]), 24)
}

/** 0–23 的整点 → 'HH:00'。 */
export const clockOf = (hour) => `${pad2(wrap(Math.round(num(hour, 0)), 24))}:00`

/**
 * 醒着窗口的补集就是安静时段。
 * 起止相同视为「全天醒着」，没有安静时段（和插件 core/time-window.js 的口径一致）。
 * awakeTo=24 是「醒到午夜」而不是全天：7~24 ⇒ 安静时段 00:00–07:00。
 */
export function quietWindowOf(awakeFrom, awakeTo) {
  const from = parseHour(awakeFrom, 8)
  const to = parseHour(awakeTo, 23)
  if (from === to) return { full: true, start: '', end: '', startHour: from, endHour: from }
  return { full: false, start: clockOf(to), end: clockOf(from), startHour: to, endHour: from }
}

/** now 是否落在 [startHour, endHour) 里；只看整点，跨天自动绕回。 */
export function inQuietWindow(now, startHour, endHour) {
  const f = wrap(Math.round(num(startHour, 0)), 24)
  const t = wrap(Math.round(num(endHour, 0)), 24)
  if (f === t) return false
  const h = new Date(num(now, Date.now())).getHours()
  return f < t ? h >= f && h < t : h >= f || h < t
}

/** 严格晚于 now 的下一个整点（本地时区）。 */
export function nextHourAt(now, hour) {
  const at = num(now, Date.now())
  const d = new Date(at)
  d.setMinutes(0, 0, 0)
  d.setHours(wrap(Math.round(num(hour, 0)), 24))
  while (d.getTime() <= at) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** 毫秒 → 「3 小时 20 分钟」这种人话。 */
export function formatDuration(ms) {
  const n = Math.max(0, Math.round(num(ms, 0)))
  if (n < MINUTE) return `${Math.max(1, Math.round(n / 1000))} 秒`
  const total = Math.round(n / MINUTE)
  const d = Math.floor(total / 1440)
  const h = Math.floor((total % 1440) / 60)
  const m = total % 60
  if (d) return `${d} 天 ${h} 小时`
  if (h) return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`
  return `${m} 分钟`
}

const GATEWAY_LABEL = {
  stopped: '没启动',
  unconfigured: '还没配置',
  connecting: '正在连',
  reconnecting: '正在重连',
  connected: '已连接',
}

/** 网关状态码 → 人话。 */
export const gatewayLabel = (state) => GATEWAY_LABEL[String(state || '')] || String(state || '未知')

/**
 * 汇总成一份「她现在到底在干什么」。
 *
 * @param {object} input
 * @param {number} input.now
 * @param {boolean} input.enabled       插件总开关
 * @param {boolean} input.safeMode
 * @param {boolean} input.dryRun
 * @param {string} input.gateway        onebot 状态码
 * @param {boolean} input.muted         这个聊天被叫闭嘴
 * @param {boolean} input.busy          中枢正在跑上一轮
 * @param {boolean} input.inTurn        true = 这次判定发生在**她自己这一轮里面**（prompt / 工具），
 *                                      此时 busy 恒为真，不能当成「卡住了」的理由，否则永远答「正在想」
 * @param {number} input.lastChatAt     最后一次任何聊天
 * @param {number} input.lastOwnerChatAt
 * @param {number} input.idleMinutes    超过多久没聊算待机（设置项）
 * @param {number|string} input.awakeFrom
 * @param {number|string} input.awakeTo
 * @param {object} input.purpose        { enabled, countToday, dailyMax, nextFireAt, lastOutcome, lastSkip }
 * @param {object|null} input.realLife  { mode, stage, wakeHm }
 * @returns {object} { level, label, headline, standby, sleeping, reasons, nextActionAt, idleMinutes, quiet, evidence }
 */
export function resolve(input = {}) {
  const now = num(input.now, Date.now())
  const reasons = []
  const add = (code, text) => { if (text) reasons.push({ code, text }) }

  const quiet = quietWindowOf(input.awakeFrom, input.awakeTo)
  const quietNow = !quiet.full && inQuietWindow(now, quiet.startHour, quiet.endHour)
  const lastChatAt = num(input.lastChatAt, 0)
  const idleMs = lastChatAt ? Math.max(0, now - lastChatAt) : 0
  const idleMinutes = Math.round(idleMs / MINUTE)
  const threshold = Math.max(0, num(input.idleMinutes, 30)) * MINUTE
  const purpose = input.purpose || {}
  const realLife = input.realLife || null

  let level = 'awake'
  let label = '醒着'
  let headline = ''
  let nextActionAt = 0

  const done = () => ({
    level,
    label,
    headline,
    standby: level === 'idle',
    sleeping: level === 'asleep' || level === 'quiet',
    reasons,
    nextActionAt,
    idleMinutes,
    quiet,
    evidence: {
      gateway: String(input.gateway || ''),
      busy: Boolean(input.busy),
      muted: Boolean(input.muted),
      lastChatAt,
      lastOwnerChatAt: num(input.lastOwnerChatAt, 0),
      purposeCountToday: num(purpose.countToday, 0),
      purposeDailyMax: num(purpose.dailyMax, 0),
      purposeNextFireAt: num(purpose.nextFireAt, 0),
      purposeLastOutcome: String(purpose.lastOutcome || ''),
      realLifeMode: realLife ? String(realLife.mode || '') : '',
    },
  })

  if (input.enabled === false) {
    level = 'off'
    label = '关着'
    headline = '我现在整个插件是关着的，收不到也发不出消息'
    add('plugin-off', '插件总开关没开')
    return done()
  }

  if (input.safeMode === true) {
    level = 'safe'
    label = '安全模式'
    headline = '我现在在安全模式里，自己写的模块全停了，只剩内置的'
    add('safe-mode', '安全模式开着，用户模块一个都没加载')
    return done()
  }

  if (input.dryRun === true) {
    level = 'dry'
    label = '试运行'
    headline = '我现在是试运行，想说的话只写进日志，不会真的发出去'
    add('dry-run', '试运行开着')
    return done()
  }

  if (input.gateway && input.gateway !== 'connected') {
    level = 'offline'
    label = '断线'
    headline = `我跟 QQ 的连接断了（${gatewayLabel(input.gateway)}），现在收不到消息，也没法说话`
    add('gateway', `QQ 网关状态：${gatewayLabel(input.gateway)}`)
    return done()
  }

  if (input.muted) {
    level = 'muted'
    label = '被叫闭嘴'
    headline = '这个聊天里主人刚让我闭嘴，这段时间我不会开口'
    add('muted', '当前聊天处于静音状态')
    return done()
  }

  if (realLife && realLife.mode === 'asleep') {
    const stage = realLife.stage || '睡着'
    const wakeHm = realLife.wakeHm || ''
    level = 'asleep'
    label = '睡着'
    headline = wakeHm
      ? `我正在睡觉（${stage}），大概 ${wakeHm} 醒`
      : `我正在睡觉（${stage}），醒了才会主动说话`
    if (wakeHm) add('asleep', `预计 ${wakeHm} 醒`)
    return done()
  }

  if (quietNow) {
    const wakeAt = nextHourAt(now, quiet.endHour)
    nextActionAt = wakeAt
    level = 'quiet'
    label = '休眠'
    headline = `现在是安静时段 ${quiet.start}–${quiet.end}，我不主动开口，${formatDuration(wakeAt - now)}后（${clockOf(quiet.endHour)}）才恢复`
    add('quiet-hours', `安静时段 ${quiet.start}–${quiet.end}`)
    return done()
  }

  if (input.busy && input.inTurn !== true) {
    level = 'busy'
    label = '正在想'
    headline = '我手上这一轮还没跑完，跑完才轮得到下一条'
    add('busy', '上一轮还在执行')
    return done()
  }

  const nextFireAt = num(purpose.nextFireAt, 0)
  const dailyMax = num(purpose.dailyMax, 0)
  const countToday = num(purpose.countToday, 0)

  if (purpose.enabled === false) {
    add('purpose-off', '目的引擎是关的，我不会自己找话题')
  } else if (dailyMax > 0 && countToday >= dailyMax) {
    add('daily-max', `今天主动开口的次数已经用满（${countToday}/${dailyMax}）`)
  } else if (nextFireAt > now) {
    nextActionAt = nextFireAt
    add('waiting', `下一轮主动搭话排在 ${formatDuration(nextFireAt - now)}后`)
  }

  if (idleMs >= threshold && lastChatAt) {
    level = 'idle'
    label = '待机'
    headline = `我现在是在线待机：没在做事，也没在睡，只是${formatDuration(idleMs)}没人跟我说话`
    add('idle', `距上次聊天 ${formatDuration(idleMs)}`)
    if (input.lastOwnerChatAt) {
      const ownerIdle = Math.max(0, now - num(input.lastOwnerChatAt, now))
      add('owner-idle', `主人上次说话是 ${formatDuration(ownerIdle)}前`)
    }
    return done()
  }

  level = 'awake'
  label = '醒着'
  headline = lastChatAt
    ? `我醒着，${formatDuration(idleMs)}前还说过话`
    : '我醒着，正在等第一条消息'
  if (idleMs) add('recent', `距上次聊天 ${formatDuration(idleMs)}`)
  return done()
}

/** 把判定结果说成一段能直接发出去的话。 */
export function spokenText(r) {
  const extra = (r.reasons || []).map((x) => x.text).filter(Boolean)
  return extra.length ? `${r.headline}。${extra.join('；')}。` : `${r.headline}。`
}

/**
 * 这句话是不是在问「你是不是待机 / 休眠 / 怎么不说话」。
 * 只做关键词判断，宁可漏判也不误判——误判会让她莫名其妙开始解释自己。
 */
const STATE_PATTERNS = [
  /待机|休眠|挂机/,
  /睡着|睡了|在睡|睡呢/,
  /下线|离线|掉线|断线|连不上/,
  /怎么不说话|为什么不说话|咋不说话|怎么不理|为什么不理|没动静/,
  /在干什么|在干嘛|做什么呢|干什么呢|在忙什么/,
  /你(?:现在|这会儿|此刻)(?:在|是|干)/,
]

export function looksLikeStateQuestion(text) {
  const s = String(text || '').trim()
  if (!s || s.length > 60) return false
  return STATE_PATTERNS.some((re) => re.test(s))
}
