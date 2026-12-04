// 两个公开知识源的适配层。
//
// 分工：
//   moegirl   —— 萌娘百科（MediaWiki API）。ACG / 虚拟主播 / 网络流行语最全，「嘉然小姐的狗」这类有独立条目。
//   cnmeme    —— 梗站（cnmeme.wiki）。中文网络梗的社区词库，补萌百没有的。
//
// 这里只做「拼 URL」「解析回包」「发请求」三件事，不碰 api、不写文件，
// 解析函数是纯函数，可以用假回包单测。

import { isLatinAbbrev, relevanceOf } from './query.mjs'

const UA = 'aurabot-slang-lookup/1.0 (+https://github.com/aureth-labs/dsh-aurabot-qq-mods)'

/** 两个源最多各回多少字，防止长条目把上下文撑爆。 */
export const EXTRACT_LIMIT = 1200

/** 萌娘百科搜索地址：只保留实测可用的 generator=search（list=search 与 prefixsearch 都被关了）。 */
export function moegirlUrl({ apiBase = 'https://zh.moegirl.org.cn/api.php', query, limit = 3, chars = EXTRACT_LIMIT } = {}) {
  const base = String(apiBase || 'https://zh.moegirl.org.cn/api.php').replace(/\/+$/, '')
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: String(query ?? ''),
    gsrlimit: String(Math.max(1, Math.min(10, Number(limit) || 3))),
    prop: 'extracts',
    exintro: '1',
    explaintext: '1',
    exchars: String(Math.max(100, Math.min(4000, Number(chars) || EXTRACT_LIMIT))),
    redirects: '1',
  })
  return `${base}?${params.toString()}`
}

/** 梗站搜索地址：keyword 搜索，只取公开字段。 */
export function cnmemeUrl({ apiBase = 'https://cnmeme.wiki/api/v1/wiki/entries', query, limit = 3 } = {}) {
  const base = String(apiBase || 'https://cnmeme.wiki/api/v1/wiki/entries').replace(/\/+$/, '')
  const params = new URLSearchParams({
    keyword: String(query ?? ''),
    limit: String(Math.max(1, Math.min(10, Number(limit) || 3))),
  })
  return `${base}?${params.toString()}`
}

const pad = (s) => String(s ?? '').trim()
const clip = (s, n) => {
  const t = pad(s)
  return t.length > n ? `${t.slice(0, n)}…` : t
}

/**
 * 解析萌娘百科的 generator=search 回包。
 * 返回 [{ title, extract, url, source: 'moegirl' }]，按回包里的 index 排序（相关度）。
 */
export function parseMoegirl(json, { chars = EXTRACT_LIMIT } = {}) {
  const pages = json && json.query && json.query.pages
  if (!pages || typeof pages !== 'object') return []
  return Object.values(pages)
    .filter((p) => p && typeof p === 'object' && pad(p.title))
    .sort((a, b) => (Number(a.index) || 99) - (Number(b.index) || 99))
    .map((p) => ({
      source: 'moegirl',
      title: pad(p.title),
      extract: clip(p.extract, chars),
      url: `https://zh.moegirl.org.cn/${encodeURIComponent(String(p.title).replace(/\s+/g, '_'))}`,
    }))
    .filter((r) => r.extract)
}

/**
 * 解析梗站的 keyword 回包。
 * 只取 title / content_preview / slug，正文里夹带的标题行会被去掉。
 */
export function parseCnmeme(json, { chars = EXTRACT_LIMIT } = {}) {
  const items = json && Array.isArray(json.items) ? json.items : []
  return items
    .filter((it) => it && typeof it === 'object' && pad(it.title))
    .map((it) => {
      const body = pad(it.content_preview)
        .split('\n')
        .filter((line) => !/^#{1,6}\s/.test(line.trim())) // 去掉 markdown 小标题
        .join('\n')
        .trim()
      return {
        source: 'cnmeme',
        title: pad(it.title),
        extract: clip(body, chars),
        url: it.slug ? `https://cnmeme.wiki/wiki/${encodeURIComponent(it.slug)}` : 'https://cnmeme.wiki',
        aliases: Array.isArray(it.aliases) ? it.aliases.filter((x) => pad(x)).slice(0, 4) : [],
      }
    })
    .filter((r) => r.extract)
}

/** 一次带超时的 GET，回文本。失败抛错，由调用方决定怎么降级。 */
export async function getText(url, { timeoutMs = 8000 } = {}) {
  const res = await fetch(url, {
    method: 'GET',
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 8000)),
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.text()
}

/**
 * 查一个词，两个源都试，合并去重。
 *
 * 两个源的召回都可能跑偏，都要过相关性：
 *   · 梗站 keyword 是模糊匹配，实测查「嘉然小姐的狗」返回「食雪汉」
 *   · 萌娘百科按分字召回，实测查「dsh破甲」返回「少女前线:Kord」
 *
 * 相关性分两档：严格命中优先；一条严格命中都没有时才用「可能相关」兜底
 * （「yyds」的条目名是「永远的神」，字面完全不重合，一刀切会误杀）。
 *
 * @returns {Promise<{ results: Array, errors: Array<{source:string,error:string}>, exact: boolean }>}
 *   两个源都失败时 results 为空、errors 有两条 —— 调用方据此说「查不到」而不是「没有这个词」。
 *   exact=false 表示给的是「可能相关」的兜底结果，渲染时要提示模型自己判断。
 */
export async function lookup(term, opts = {}) {
  const {
    limit = 3,
    chars = EXTRACT_LIMIT,
    timeoutMs = 8000,
    moegirlBase,
    cnmemeBase,
    enableMoegirl = true,
    enableCnmeme = true,
  } = opts

  const jobs = []
  if (enableMoegirl) {
    jobs.push(
      getText(moegirlUrl({ apiBase: moegirlBase, query: term, limit, chars }), { timeoutMs })
        .then((text) => ({ source: 'moegirl', items: parseMoegirl(JSON.parse(text), { chars }) }))
        .catch((error) => ({ source: 'moegirl', error: String(error && error.message || error) })),
    )
  }
  if (enableCnmeme) {
    jobs.push(
      getText(cnmemeUrl({ apiBase: cnmemeBase, query: term, limit }), { timeoutMs })
        .then((text) => ({ source: 'cnmeme', items: parseCnmeme(JSON.parse(text), { chars }) }))
        .catch((error) => ({ source: 'cnmeme', error: String(error && error.message || error) })),
    )
  }

  const settled = await Promise.all(jobs)
  const matched = []
  const likely = []
  const errors = []
  const seen = new Set()

  for (const one of settled) {
    if (one.error) { errors.push({ source: one.source, error: one.error }); continue }
    for (const item of one.items) {
      const key = `${item.source}:${item.title}`
      if (seen.has(key)) continue
      seen.add(key)
      const rank = relevanceOf(term, item)
      if (rank === 'match') matched.push({ ...item, rank })
      else if (rank === 'likely') likely.push({ ...item, rank })
    }
  }

  // 严格相关优先；一条都没有时，才把「可能相关」拿出来 ——
  // 否则「yyds → 永远的神」这种字面不重合的真词条会被一刀切掉。
  let results = matched.length ? matched : likely
  let exact = matched.length > 0

  // 纯拉丁缩写（yyds / awsl / ddys）：条目名和缩写必然没有字面关系，
  // 字面校验注定失效。这时只信数据源自己的相关度排序，取第一条，标记成非严格。
  if (!results.length && isLatinAbbrev(term)) {
    const top = []
    for (const one of settled) {
      if (one.error || !Array.isArray(one.items) || !one.items.length) continue
      top.push({ ...one.items[0], rank: 'likely' })
    }
    if (top.length) { results = top.slice(0, 1); exact = false }
  }

  return { results, errors, exact }
}
