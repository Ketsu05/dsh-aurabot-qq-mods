/**
 * 每日新闻图 · news-daily
 *
 * 每天在设定的时间点，把「每天60秒读懂世界」的新闻长图投送到指定聊天。
 * 数据来源：https://60s.quickso.cn/（页面接口 api.guiguiya.com，图片托管在 cdn.jsdmirror.com）
 *
 * 取图三级降级：
 *   ① 接口 → imageUrl（同时带回 date / news / tip）
 *   ② 接口失败 → 按当天日期直接拼 CDN 地址
 *   ③ 都失败 → 发文字版（前 10 条标题 + 每日一言），不空手
 */
import fs from 'node:fs'

const ID = 'news-daily'
const TICK_MS = 30_000          // 每 30 秒检查一次
const WINDOW_MIN = 15           // 到点后 15 分钟内补发，超过就跳过（避免隔半天突然甩图）
const UA = 'Mozilla/5.0 (compatible; AurabotNewsDaily/1.0)'

const DEFAULT_TIMES = '08:00, 12:30, 21:00'
// 默认一个目标都不填：装完必须自己在设置里写要发到哪，不然谁装了这个包都会往作者群里发。
const DEFAULT_TARGETS = ''
const DEFAULT_CAPTION = '今日份的新闻来啦'
const DEFAULT_API = 'https://api.guiguiya.com/api/60s'
const DEFAULT_IMG_BASE = 'https://cdn.jsdmirror.com/gh/vikiboss/60s-static-host@main/static/images'

const p2 = (n) => String(n).padStart(2, '0')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dayOf = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const label = (t) => (t.startsWith('group:') ? `群 ${t.slice(6)}` : `私聊 ${t.slice(8)}`)

/** 解析时间点：支持换行、逗号、中文逗号、分号、空格分隔，统一成 HH:MM 并排序去重 */
function parseTimes(raw) {
  const out = new Set()
  for (const part of String(raw || '').split(/[\s,，、;；]+/)) {
    const m = /^(\d{1,2})[:：](\d{1,2})$/.exec(part.trim())
    if (!m) continue
    const h = Number(m[1])
    const mi = Number(m[2])
    if (h > 23 || mi > 59) continue
    out.add(`${p2(h)}:${p2(mi)}`)
  }
  return [...out].sort()
}

/** 解析目标：group:群号 / private:QQ号；纯数字按群号处理 */
function parseTargets(raw) {
  const out = []
  for (const part of String(raw || '').split(/[\s,，;；]+/)) {
    const s = part.trim()
    if (!s) continue
    let t = ''
    if (/^group[:：]\s*\d+$/i.test(s)) t = 'group:' + s.replace(/^\D+/, '')
    else if (/^private[:：]\s*\d+$/i.test(s)) t = 'private:' + s.replace(/^\D+/, '')
    else if (/^\d{5,12}$/.test(s)) t = 'group:' + s
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

/** 文案占位符：{date} {count} {tip} */
function renderCaption(tpl, data) {
  return String(tpl || '')
    .replace(/\{date\}/g, data.date || '')
    .replace(/\{count\}/g, String((data.news || []).length))
    .replace(/\{tip\}/g, data.tip || '')
    .trim()
}

function newsText(data) {
  const lines = (data.news || [])
    .slice(0, 10)
    .map((n, i) => `${i + 1}. ${String(n?.title || '').trim()}`)
    .filter((x) => x.length > 4)
  const head = `今日新闻（${data.date}）`
  const tail = data.tip ? [`—— ${data.tip}`] : []
  return lines.length ? [head, ...lines, ...tail].join('\n') : ''
}

function loadState(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

function saveState(file, st) {
  try {
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(st, null, 1))
    fs.renameSync(tmp, file)
  } catch (e) {
    // 状态写不进去不该影响投送，下一轮最多重复发一次
  }
}

async function getJson(url, timeoutMs = 15000) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'user-agent': UA, accept: 'application/json' },
  })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.json()
}

/** 真的把图片拉一遍，确认可下载且是图片（顺带拿到体积） */
async function assertImage(url, timeoutMs = 20000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': UA } })
  if (!r.ok) throw new Error(`图片 HTTP ${r.status}`)
  const buf = Buffer.from(await r.arrayBuffer())
  const type = String(r.headers.get('content-type') || '')
  if (buf.length < 1024 || (!type.includes('image') && !/\.png$/i.test(url))) {
    throw new Error(`返回的不是图片（${type || '未知类型'}，${buf.length}B）`)
  }
  return buf.length
}

async function fetchNews(api, s) {
  const base = String(s.apiBase || '').trim() || DEFAULT_API
  const imgBase = String(s.imageBase || '').trim() || DEFAULT_IMG_BASE
  let lastErr = null
  let fallback = null // 接口有数据但图挂了 → 留给文字降级

  // ① 接口（失败重试一次）
  for (let i = 0; i < 2; i++) {
    try {
      const url = base + (base.includes('?') ? '&' : '?') + 'type=json'
      const j = await getJson(url)
      const d = j && j.data
      if (j && j.success && d && d.imageUrl) {
        const date = String(d.date || dayOf())
        const news = Array.isArray(d.news) ? d.news : []
        const tip = String(d.tip || '')
        try {
          const bytes = await assertImage(d.imageUrl)
          return { date, imageUrl: d.imageUrl, news, tip, source: 'api', bytes }
        } catch (e) {
          fallback = { date, news, tip }
          lastErr = e
          break // 图不可达，重试接口没意义，直接转 ②
        }
      }
      lastErr = new Error('接口返回格式不对')
    } catch (e) {
      lastErr = e
    }
    if (i === 0) await sleep(2000)
  }

  // ② 按当天日期直接拼 CDN
  const guess = imgBase.replace(/\/+$/, '') + '/' + dayOf() + '.png'
  try {
    const bytes = await assertImage(guess)
    return {
      date: fallback?.date || dayOf(),
      imageUrl: guess,
      news: fallback?.news || [],
      tip: fallback?.tip || '',
      source: 'cdn',
      bytes,
    }
  } catch (e) {
    lastErr = e
  }

  // ③ 文字降级
  if (fallback && fallback.news.length) {
    return { date: fallback.date, imageUrl: null, news: fallback.news, tip: fallback.tip, source: 'text', bytes: 0 }
  }
  api.log.warn(`[取图] 全部失败：${lastErr?.message || '未知原因'}`)
  throw lastErr || new Error('取不到今日新闻')
}

/**
 * 投送一个时间点。
 *
 * 每个目标在每个时间点只尝试一次 —— NapCat 常见「EventChecker Failed / 回执超时」，
 * 消息其实已经进群/进私聊了，只是等回调没等到。若把这种当失败反复重试，
 * 群里就会连着甩好几张图。所以策略是：试过就算，不重试；日志里标明是否拿到回执。
 */
async function deliver(api, slot, targets, st, file, s) {
  const data = await fetchNews(api, s)
  const cap = s.caption == null ? '' : String(s.caption)
  const withCaption = s.withCaption !== false
  st.slots[slot] ||= { caption: {}, image: {}, tried: {} }
  const rec = st.slots[slot]
  rec.tried ||= {}

  for (const t of targets) {
    if (rec.tried[t]) continue
    rec.tried[t] = Date.now()
    saveState(file, st)
    let confirmed = true
    try {
      if (!data.imageUrl) {
        // 文字降级：一条搞定
        const body = [withCaption ? renderCaption(cap, data) : '', newsText(data)].filter(Boolean).join('\n\n')
        if (!body) throw new Error('没有可发的文字内容')
        const r = await api.sendText(t, body)
        if (r) rec.caption[t] = rec.image[t] = Date.now()
        else confirmed = false
        saveState(file, st)
        api.log.warn(
          `[投送] ${slot} → ${label(t)}：图片不可用，已发文字版（${data.news.length} 条）${confirmed ? '' : '，网关未回执'}`,
        )
        continue
      }

      const text = withCaption ? renderCaption(cap, data) : ''
      if (text) {
        const r = await api.sendText(t, text)
        if (r) rec.caption[t] = Date.now()
        else confirmed = false
      }
      const r = await api.sendImage(t, data.imageUrl)
      if (r) rec.image[t] = Date.now()
      else confirmed = false
      saveState(file, st)

      if (confirmed) {
        api.log.info(
          `[投送] ${slot} → ${label(t)}：已确认送达 ${data.date}（来源 ${data.source === 'api' ? '接口' : '直连 CDN'}，${Math.round((data.bytes || 0) / 1024)} KB）`,
        )
      } else {
        api.log.warn(`[投送] ${slot} → ${label(t)}：已发出但网关未回执（多半已送达，按已发处理，不重试）`)
      }
    } catch (e) {
      api.log.warn(`[投送] ${slot} → ${label(t)} 异常：${e.message}（按已发处理，不重试；可用 /新闻 手动补）`)
    }
  }
}

async function tick(api, busy) {
  if (busy.on) return
  const s = api.settings()
  const times = parseTimes(s.times)
  if (!times.length) return
  const targets = parseTargets(s.targets)
  if (!targets.length) return

  const d = new Date()
  const day = dayOf(d)
  const cur = d.getHours() * 60 + d.getMinutes()
  const file = api.dataDir('state.json')
  const st = loadState(file)
  if (st.date !== day) {
    st.date = day
    st.slots = {}
    saveState(file, st)
  }

  const due = times.filter((t) => {
    const [h, m] = t.split(':').map(Number)
    const lag = cur - (h * 60 + m)
    return lag >= 0 && lag <= WINDOW_MIN
  })
  if (!due.length) return

  busy.on = true
  try {
    for (const slot of due) {
      st.slots[slot] ||= { caption: {}, image: {}, tried: {} }
      const pending = targets.filter((t) => !st.slots[slot].tried?.[t])
      if (!pending.length) continue
      await deliver(api, slot, pending, st, file, s)
    }
  } finally {
    busy.on = false
  }
}

function statusText(api) {
  const s = api.settings()
  const times = parseTimes(s.times)
  const targets = parseTargets(s.targets)
  const st = loadState(api.dataDir('state.json'))
  const today = dayOf()
  const lines = [
    `每日新闻图 · ${today}`,
    `时间点：${times.join('、') || '未设置'}`,
    `目标：${targets.map(label).join('、') || '未设置'}`,
  ]
  if (st.date !== today) {
    lines.push('今天还没投送过')
  } else {
    for (const t of times) {
      const rec = st.slots?.[t]
      if (!rec?.tried) {
        lines.push(`${t}：未发`)
        continue
      }
      const done = targets.filter((x) => rec.tried[x])
      const ok = targets.filter((x) => rec.image?.[x])
      lines.push(`${t}：已尝试 ${done.map(label).join('、') || '无'}（确认送达 ${ok.length}/${done.length}）`)
    }
  }
  return lines.join('\n')
}

/**
 * 运维用：往 dataDir 放 test.json（{"target":"private:123"}，可选 "force":true 强制重发）
 * → 模块重载时触发一次真实投送。走的是和定时投送完全相同的 deliver 逻辑，
 * 所以同一个 test 槽位第二次触发会被去重跳过 —— 这点可以直接观察。
 */
async function maybeTest(api) {
  const file = api.dataDir('test.json')
  if (!fs.existsSync(file)) return
  let req = {}
  try {
    req = JSON.parse(fs.readFileSync(file, 'utf8')) || {}
  } catch {
    // 内容坏了也照发默认目标
  }
  try {
    fs.unlinkSync(file)
  } catch {
    // 删不掉就算了
  }
  const s = api.settings()
  const target = String(req.target || '').trim() || parseTargets(s.targets)[0]
  if (!target) return api.log.warn('[测试] 没有可用的投送目标')

  const stFile = api.dataDir('state.json')
  const st = loadState(stFile)
  const day = dayOf()
  if (st.date !== day) {
    st.date = day
    st.slots = {}
  }
  st.slots.test ||= { caption: {}, image: {}, tried: {} }
  if (req.force) {
    st.slots.test = { caption: {}, image: {}, tried: {} }
    api.log.info('[测试] force=1，清掉 test 槽位记录后重发')
  }
  if (st.slots.test.tried?.[target]) {
    api.log.info(`[测试] ${label(target)} 在本槽位已投送过，去重跳过（要重发加 "force":true）`)
    return
  }
  api.log.info(`[测试] 触发投送 → ${label(target)}`)
  await deliver(api, 'test', [target], st, stFile, s)
}

export default {
  id: ID,
  name: '每日新闻图',
  version: '1.1.1',
  api: 1,
  description: '每天按设定时间自动投送「每天60秒读懂世界」新闻长图，支持多个时间点、多个投送目标',
  defaults: {
    times: DEFAULT_TIMES,
    targets: DEFAULT_TARGETS,
    caption: DEFAULT_CAPTION,
    withCaption: true,
    apiBase: DEFAULT_API,
    imageBase: DEFAULT_IMG_BASE,
  },
  settings: [
    {
      key: 'times',
      label: '投送时间点',
      type: 'textarea',
      hint: '每行一个，格式 08:30；也可用逗号分隔，例如 08:00, 12:30, 21:00。留空＝不自动投送',
      placeholder: '08:00\n12:30\n21:00',
    },
    {
      key: 'targets',
      label: '投送目标',
      type: 'textarea',
      hint: '每行一个：group:群号 或 private:QQ号。纯数字按群号处理',
      placeholder: 'group:123456789\nprivate:100000000',
    },
    { key: 'caption', label: '配文', type: 'text', hint: '发图前先说这句。可用 {date} {count} {tip}；留空＝只发图' },
    { key: 'withCaption', label: '发送配文', type: 'switch' },
    { key: 'apiBase', label: '接口地址', type: 'text', hint: '默认 60s 数据接口，改坏了填回默认值即可' },
    { key: 'imageBase', label: '图片基址', type: 'text', hint: '接口失败时按「日期.png」直接取图' },
  ],

  setup(api) {
    const busy = { on: false }
    const s0 = api.settings()
    api.log.info(
      `已加载：时间点 ${parseTimes(s0.times).join(' / ') || '无'}；目标 ${parseTargets(s0.targets).map(label).join('、') || '无'}`,
    )
    api.every(TICK_MS, () => tick(api, busy), '每日新闻投送')
    api.later(6000, () => tick(api, busy).catch((e) => api.log.warn('启动补发失败：', e.message)))

    api.command({
      name: '新闻',
      aliases: ['news'],
      desc: '立即投送今日新闻图；/新闻 状态 查看今天的投送记录',
      run: async (arg, msg) => {
        const a = String(arg || '').trim()
        if (a === '状态' || a === 'status') return statusText(api)
        const chatId =
          msg?.chatId || (msg?.groupId ? `group:${msg.groupId}` : msg?.userId ? `private:${msg.userId}` : '')
        if (!chatId) return '拿不到当前聊天，发不出去'
        const s = api.settings()
        try {
          const data = await fetchNews(api, s)
          const cap = s.caption == null ? '' : String(s.caption)
          if (data.imageUrl) {
            const text = s.withCaption === false ? '' : renderCaption(cap, data)
            if (text) await api.sendText(chatId, text)
            const r = await api.sendImage(chatId, data.imageUrl)
            const meta = `${data.date}，${data.source === 'api' ? '接口' : '直连 CDN'}，${Math.round((data.bytes || 0) / 1024)} KB`
            return r
              ? `已发送今日新闻图（${meta}）`
              : `已发出（${meta}），但网关没回执 —— 去聊天里看一眼，收到了就没问题`
          }
          const r = await api.sendText(
            chatId,
            [renderCaption(cap, data), newsText(data)].filter(Boolean).join('\n\n'),
          )
          return r ? `图片不可用，已改发文字版（${data.news.length} 条）` : '文字版也没有发出去'
        } catch (e) {
          return `取新闻失败：${e.message}`
        }
      },
    })

    maybeTest(api).catch((e) => api.log.warn(`[测试] 失败：${e.message}`))
  },
}
