// 语料体检与清理：到 1 万条就封顶停学，清的时候先把没味的挑出来。
// 只动 $FISHTALK_HOME/corpus.jsonl，改前先备份成 corpus.jsonl.bak-<秒级时间>。
// 读失败、写回前文件变了，一律中止并明说，不清空、不瞎写。

import { spawn } from 'node:child_process'
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
  constants as fsConstants,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CAP = 10000
const MAX_LEN = 200
const MIN_LEN = 2
// 广告：只认成词的说法，别把「淘宝买的」「我私信你了」这种正常话说成广告
const AD = /加群|加微信|加薇信|私信我|公众号|代练|代打|淘宝店|旗舰店|QQ群|企鹅群|扣扣|互粉|回关|秒回|https?:|vx[:：号]/i
// 纯笑声：中文拟声 + 字母 h + 数字 6；标点单独归「纯符号」
const LAUGH = /^[哈呵嘿嘻嗯啊哦额草hH6]{1,6}$/
// 露骨：只认成词搭配，别拿单字「操」去卡「操作」「操心」
export const LEWD = /操你|操我|操他|操她|操谁|我操|操过|做爱|性交|约炮|打炮|撸管|自慰|口交|阴茎|阴道|龟头|鸡巴|屌丝|屌|婊子|骚货|贱货|妓女|嫖|奶子|屁股|屁眼|裸奔|裸照|裸聊|裸睡|裸体|一夜情|处女|处男|打飞机/
// 骂人：整句带脏字的一律不要。语料是学口气的，不是学骂街的
export const CURSE = /傻逼|傻b|傻B|煞笔|沙比|草泥马|尼玛|妈的|他妈的|日你|干你|滚你|贱人|王八|杂种|畜生|狗日|去死|找死|他娘/

// B 站料的来源配比（2026-12-01 定）：1304 条里弹幕 442、楼中楼 568、顶层评论 294。
// 弹幕赞数一律是 0、字中位 7，抽出来全是「三角初音进入直播间」「薄纱敖丙」「会员制餐厅」
// 这种单视频梗，脱离原视频没有意义 —— 整类不收。
// 楼中楼字中位 15，一半是「假面骑士RX」「ever17」这类圈内接话，要够长、有赞才留。
// 顶层评论字中位 29、赞中位 3467，是最好的料，只要求有赞。
// 只作用于 source=bili：qq/wechat 的料是老实话，没有赞数，不能照这套卡。
const BILI_MIN = {
  comment: { likes: 10, len: 0 },
  reply: { likes: 1, len: 10 },
}

// 学习和清理不能同时动 corpus：一个在追加，一个在整文件重写
export const corpusLock = { learning: false, trimming: false }

const CLI = process.env.FISHTALK_CLI || fileURLToPath(new URL('./vendor/fishtalk/fishtalk.js', import.meta.url))
const NODE_BIN = dirname(process.execPath)

function homeDir() {
  return process.env.FISHTALK_HOME || join(homedir(), '.fishtalk')
}

export function corpusPath() {
  return join(homeDir(), 'corpus.jsonl')
}

/** 只数非空行，不全量解析；读不了返回 -1（让调用方知道是读失败，不是空库）。 */
export function countCorpus() {
  try {
    const text = readFileSync(corpusPath(), 'utf8')
    if (!text) return 0
    let n = 0
    for (const line of text.split('\n')) if (line.trim()) n += 1
    return n
  } catch {
    return -1
  }
}

/** 只数「能解析出来」的条数，跟 `scanCorpus().total` 同口径；读不了返回 -1。
 *  不数非空行：有坏行时非空行数永远大于解析成功数，applyTrim 的 expect 比对就永远不过。 */
function countParseable() {
  try {
    return readRows().rows.length
  } catch {
    return -1
  }
}

/** 读失败直接抛；单行坏 JSON 跳过并计数。 */
function readRows() {
  const text = readFileSync(corpusPath(), 'utf8')
  const rows = []
  let bad = 0
  for (const line of text.split('\n')) {
    const s = line.trim()
    if (!s) continue
    try {
      rows.push(JSON.parse(s))
    } catch {
      bad += 1
    }
  }
  return { rows, bad }
}

/** 每个视频分多少条：按条数比例分，总和恰好是 min(cap, 总条数)。 */
function allocate(byWhere, cap) {
  const total = [...byWhere.values()].reduce((sum, list) => sum + list.length, 0)
  const quota = new Map()
  if (total <= cap) {
    for (const [w, list] of byWhere) quota.set(w, list.length)
    return quota
  }
  let used = 0
  for (const [w, list] of byWhere) {
    const q = Math.min(list.length, Math.floor((list.length / total) * cap))
    quota.set(w, q)
    used += q
  }
  // 按比例取整省下的零头，补给条数最多的视频，补到 cap 为止
  let rest = cap - used
  const order = [...byWhere.keys()].sort((a, b) => (byWhere.get(b)?.length || 0) - (byWhere.get(a)?.length || 0))
  for (const w of order) {
    if (rest <= 0) break
    const list = byWhere.get(w) || []
    const cur = quota.get(w) || 0
    const add = Math.min(rest, list.length - cur)
    if (add > 0) {
      quota.set(w, cur + add)
      rest -= add
    }
  }
  return quota
}

/**
 * 体检：算清哪些该清、为什么。不写盘。
 * 读失败返回 { error }，别当成空库。
 */
export function scanCorpus({ cap = CAP } = {}) {
  let parsed
  try {
    parsed = readRows()
  } catch (error) {
    return { error: `语料读不出来：${String(error?.message || error)}` }
  }
  const { rows, bad } = parsed
  const dropped = { nosym: [], ad: [], short: [], laugh: [], long: [], danmaku: [], weak: [], limp: [], lewd: [], curse: [], dup: [], overflow: [] }

  // 同一条话只留点赞最高的那条
  const best = new Map()
  rows.forEach((r, i) => {
    const t = String(r.text || '').trim()
    const cur = best.get(t)
    if (!cur || (Number(r.likes) || 0) > (Number(cur.likes) || 0)) best.set(t, { i, likes: Number(r.likes) || 0 })
  })

  const kept = []
  rows.forEach((r, i) => {
    const t = String(r.text || '').trim()
    if (!/[\u4e00-\u9fffA-Za-z]/.test(t)) return dropped.nosym.push({ text: t })
    if (LAUGH.test(t)) return dropped.laugh.push({ text: t })
    if (t.replace(/\s/g, '').length < MIN_LEN) return dropped.short.push({ text: t })
    if (AD.test(t)) return dropped.ad.push({ text: t })
    if (LEWD.test(t)) return dropped.lewd.push({ text: t })
    if (CURSE.test(t)) return dropped.curse.push({ text: t })
    if (t.length > MAX_LEN) return dropped.long.push({ text: t })
    if (r.source === 'bili') {
      if (r.kind === 'danmaku') return dropped.danmaku.push({ text: t })
      const rule = BILI_MIN[r.kind]
      if (rule) {
        if (rule.len && t.replace(/\s/g, '').length < rule.len) return dropped.weak.push({ text: t })
        if ((Number(r.likes) || 0) < rule.likes) return dropped.limp.push({ text: t })
      }
    }
    if (best.get(t)?.i !== i) return dropped.dup.push({ text: t })
    kept.push({ i, row: r })
  })

  const byWhere = new Map()
  for (const item of kept) {
    const w = String(item.row.where || '')
    if (!byWhere.has(w)) byWhere.set(w, [])
    byWhere.get(w).push(item)
  }

  // 没超上限就全留；超了按视频等距抽，高赞、低赞、中间都留一点
  const keepIdx = new Set()
  const quota = allocate(byWhere, cap)
  for (const [w, list] of byWhere) {
    const target = quota.get(w) ?? list.length
    if (target >= list.length) {
      list.forEach((item) => keepIdx.add(item.i))
      continue
    }
    const ranked = [...list].sort((a, b) => (Number(b.row.likes) || 0) - (Number(a.row.likes) || 0))
    for (let k = 0; k < target; k += 1) keepIdx.add(ranked[Math.floor((k * ranked.length) / target)].i)
    ranked.forEach((item) => {
      if (!keepIdx.has(item.i)) dropped.overflow.push({ text: String(item.row.text || '') })
    })
  }

  const final = kept.filter((item) => keepIdx.has(item.i)).map((item) => item.row)
  return {
    total: rows.length,
    bad,
    kept: final.length,
    videos: byWhere.size,
    dropped,
    rows: final,
  }
}

export function backupPath(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${file}.bak-${stamp}`
}

/**
 * 把体检结果落盘：先备份（不许覆盖旧备份），再原子替换。
 * expect：扫描时的总条数；写之前再数一遍，对不上就中止，不做基于旧快照的清库。
 */
export function applyTrim(rows, expect) {
  const file = corpusPath()
  if (!existsSync(file)) return { error: '语料文件不在了' }
  const now = countParseable()
  if (now < 0) return { error: '语料读不出来，先别清' }
  if (Number.isFinite(expect) && now !== expect) {
    return { error: `扫描后有新语料进来（${expect} → ${now} 条），重新发一次「清理语料」再看` }
  }
  const base = backupPath(file)
  let bak = base
  // 同一秒重复清理时别把上一份备份盖掉，也别炸
  for (let n = 1; existsSync(bak); n += 1) bak = `${base}-${n}`
  copyFileSync(file, bak, fsConstants.COPYFILE_EXCL)
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  const data = rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)
  // 写完回读，确认条数对得上
  if (countParseable() !== rows.length) return { error: `写回条数不对（应为 ${rows.length}），备份在 ${bak}` }
  return { bak }
}

/** 清完重蒸一次，文风包立刻跟上。 */
export function runDistill() {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(process.execPath, [CLI, 'distill'], {
        env: { ...process.env, FISHTALK_HOME: homeDir(), PATH: [NODE_BIN, process.env.PATH].filter(Boolean).join(delimiter) },
        cwd: homedir(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ code: -1, out: String(error?.message || error) })
      return
    }
    let out = ''
    child.stdout?.on('data', (d) => {
      out += String(d)
    })
    child.stderr?.on('data', (d) => {
      out += String(d)
    })
    child.on('error', () => resolve({ code: -1, out }))
    child.on('close', (code) => resolve({ code: code ?? -1, out: out.slice(-1500) }))
  })
}

const SHOW = 3
const clip = (t) => (String(t).length > 18 ? `${String(t).slice(0, 18)}…` : String(t))

/** 一行中文报告，QQ 里直接能发；每类带几条样例，好判断有没有误杀。 */
export function report(result) {
  const d = result.dropped
  const rows = [
    ['纯符号', d.nosym],
    ['纯笑声', d.laugh],
    ['太短', d.short],
    ['广告', d.ad],
    ['露骨', d.lewd],
    ['骂人', d.curse],
    ['太长', d.long],
    ['弹幕（B站）', d.danmaku],
    ['楼中楼太短', d.weak],
    ['没赞（B站）', d.limp],
    ['重复', d.dup],
    ['单个视频超量', d.overflow],
  ].filter(([, list]) => list.length)
  const lines = [
    `语料 ${result.total} 条，${result.videos} 个视频，上限 ${CAP}${result.bad ? `，另有 ${result.bad} 行坏数据` : ''}`,
  ]
  if (!rows.length) {
    lines.push('没有要清的东西')
  } else {
    lines.push(`要清 ${rows.reduce((n, [, l]) => n + l.length, 0)} 条：`)
    for (const [name, list] of rows) {
      const samples = list.slice(0, SHOW).map((x) => `「${clip(x.text)}」`).join('')
      lines.push(`· ${name} ${list.length}${samples ? ` ${samples}` : ''}`)
    }
  }
  lines.push(`清完剩 ${result.kept} 条`)
  return lines.join('\n')
}
