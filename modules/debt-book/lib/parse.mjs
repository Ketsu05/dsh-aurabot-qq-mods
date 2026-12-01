// 解析命令里的日期、把「/欠 谁 事 日期」拆开。纯函数，now 可注入，方便单测。

const DAY = 24 * 60 * 60 * 1000

export const RELATIVE = {
  今天: 0,
  明天: 1,
  后天: 2,
  大后天: 3,
}

const pad = (n) => String(n).padStart(2, '0')

/** Date → 'YYYY-MM-DD'（本地时区，不走 UTC，免得跨时区差一天）。 */
export function ymd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 'YYYY-MM-DD' → Date（本地零点）。月份日期越界给 null，别让 JS 自动进位。 */
export function fromYmd(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''))
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const date = Number(m[3])
  if (month < 1 || month > 12 || date < 1 || date > 31) return null
  const d = new Date(year, month - 1, date)
  if (Number.isNaN(d.getTime()) || d.getMonth() !== month - 1 || d.getDate() !== date) return null
  return d
}

export function addDays(date, days) {
  const d = new Date(date.getTime())
  d.setDate(d.getDate() + Number(days || 0))
  return d
}

/**
 * 认这些写法：今天 / 明天 / 后天 / 大后天 / 3天后 / 12-03 / 12/03 / 12月3日 / 2026-12-03。
 * 认不出返回 null。
 */
export function parseDateToken(token, now = new Date()) {
  const text = String(token ?? '').trim()
  if (!text) return null
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  if (Object.hasOwn(RELATIVE, text)) return addDays(base, RELATIVE[text])

  let m = /^(\d{1,3})\s*天(?:后|以后)?$/.exec(text)
  if (m) return addDays(base, Number(m[1]))

  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return Number.isNaN(d.getTime()) ? null : d
  }

  m = /^(\d{1,2})[月/-](\d{1,2})日?$/.exec(text)
  if (m) {
    const month = Number(m[1])
    const day = Number(m[2])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    let d = new Date(now.getFullYear(), month - 1, day)
    if (Number.isNaN(d.getTime()) || d.getMonth() !== month - 1) return null
    // 只写了月日、而那天已经过去半年多，大概是明年的
    if (d.getTime() < base.getTime() - 180 * DAY) d = new Date(now.getFullYear() + 1, month - 1, day)
    return d
  }
  return null
}

/**
 * 「/欠 大哥 发蓝调时刻那张壁纸 12-03」→ { who, what, due }
 * 日期认不出就当没写，用默认天数。
 */
export function parseDebtArg(arg, { now = new Date(), defaultDays = 3 } = {}) {
  const text = String(arg || '').trim()
  if (!text) return { error: '要给点内容：/欠 谁 什么事 日期' }
  const parts = text.split(/\s+/u).filter(Boolean)
  if (parts.length < 2) return { error: '至少要有「谁」和「什么事」：/欠 谁 什么事 日期' }

  let due = null
  if (parts.length >= 3) {
    const last = parts[parts.length - 1]
    const parsed = parseDateToken(last, now)
    if (parsed) {
      due = parsed
      parts.pop()
    }
  }
  const who = parts.shift()
  const what = parts.join(' ').trim()
  if (!what) return { error: '没记住「什么事」：/欠 谁 什么事 日期' }
  if (!due) due = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), defaultDays)
  return { who, what, due }
}

/** 「记一下 xxx」/「记一笔」/「帮我记」——触发自然语言记账。 */
export function matchNoteTrigger(text) {
  const t = String(text || '').trim()
  const m = /^(?:记一下|记一笔|帮我记一下|帮我记)[，,、:：\s]*([\s\S]*)$/u.exec(t)
  if (!m) return null
  return { rest: m[1].trim() }
}

/** 记账人 / 事 / 日期，从「记一下」后面那句话里拆。 */
export function parseNaturalNote(text, opts = {}) {
  return parseDebtArg(text, opts)
}

/** 「12-01 到期 / 欠了三天 / 还有两天」这类人话。 */
export function duePhrase(dueYmd, now = new Date()) {
  const due = fromYmd(dueYmd)
  if (!due) return ''
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((due.getTime() - base.getTime()) / DAY)
  const md = `${pad(due.getMonth() + 1)}-${pad(due.getDate())}`
  if (days < 0) return `欠了 ${Math.abs(days)} 天（${md} 到期）`
  if (days === 0) return `今天到期（${md}）`
  if (days === 1) return `明天到期（${md}）`
  return `还有 ${days} 天（${md}）`
}

/** 过期天数，正数表示欠了几天。 */
export function overdueDays(dueYmd, now = new Date()) {
  const due = fromYmd(dueYmd)
  if (!due) return 0
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((base.getTime() - due.getTime()) / DAY)
}

/** 不带日期的短说法，塞进括号里不套娃：「欠了 3 天」/「还有 2 天」/「今天到期」。 */
export function shortDue(dueYmd, now = new Date()) {
  const over = overdueDays(dueYmd, now)
  if (over > 0) return `欠了 ${over} 天`
  if (over === 0) return '今天到期'
  if (over === -1) return '明天到期'
  return `还有 ${Math.abs(over)} 天`
}
