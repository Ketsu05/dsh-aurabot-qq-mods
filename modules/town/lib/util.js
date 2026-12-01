/**
 * 小工具：确定性哈希、日期键、加权挑选。
 *
 * 为什么需要「确定性」：天气、事件都不能存状态。
 * 存了状态，重启就会跳变或者丢；用日期当种子推出来，同一时刻永远同一个结果，
 * 面板刷新十次也不会变，服务器重启也不会变。
 */

/** FNV-1a，短字符串够用，返回 32 位无符号整数 */
export function hash(str) {
  let h = 2166136261
  const s = String(str)
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 'YYYY-MM-DD'，本地时区（不能用 toISOString，那是 UTC，会差一天） */
export function dayKey(now = Date.now()) {
  const d = new Date(now)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 加权挑选：list = [[值, 权重], ...] */
export function weightedPick(list, seed) {
  const total = list.reduce((n, x) => n + x[1], 0)
  let r = seed % total
  for (const [value, weight] of list) {
    if (r < weight) return value
    r -= weight
  }
  return list[0][0]
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n))
}
