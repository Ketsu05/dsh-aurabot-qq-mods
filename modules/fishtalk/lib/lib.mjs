// 鱼塘：读 fishtalk 语料库的只读封装。
// 数据目录和 fishtalk 插件同源：process.env.FISHTALK_HOME || ~/.fishtalk
// （unit 没设 FISHTALK_HOME 时，插件、fishtalk-style、本模块都落在同一个目录）

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const CAP = 10000

/** 语料只认一个场合（2026-12-02 老板定：「场合就算群聊对话」）。 */
export const SCENE = '群聊对话'

/**
 * 把语料里的 scene 统一成 SCENE。
 * 库导入新料时会写 scene='bili'（B 站）或 '青云'，distill.js 的 sceneOf() 又会把 bili 按
 * 视频标题拆成一堆场合；每次蒸馏前先归一次，才不会被新料带回去。返回改了几条。
 */
export function normalizeScene() {
  const file = dataPath('corpus.jsonl')
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return 0
  }
  let n = 0
  const lines = raw.split('\n').filter(Boolean).map((line) => {
    let o
    try {
      o = JSON.parse(line)
    } catch {
      return line
    }
    if (o.scene === SCENE) return line
    o.scene = SCENE
    n += 1
    return JSON.stringify(o)
  })
  if (n) writeFileSync(file, lines.join('\n') + '\n')
  return n
}

export function homeDir() {
  return process.env.FISHTALK_HOME || join(homedir(), '.fishtalk')
}

export function dataPath(name) {
  return join(homeDir(), name)
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 只数非空行，不全量解析；读不了返回 -1（让调用方知道是读失败，不是空库）。 */
export function countCorpus() {
  try {
    const text = readFileSync(dataPath('corpus.jsonl'), 'utf8')
    if (!text) return 0
    let n = 0
    for (const line of text.split('\n')) if (line.trim()) n += 1
    return n
  } catch {
    return -1
  }
}

export function labels() {
  return readJson(dataPath('labels.json')) || {}
}

export function saidCount() {
  try {
    const text = readFileSync(dataPath('said.jsonl'), 'utf8')
    if (!text) return 0
    return text.split('\n').filter((line) => line.trim()).length
  } catch {
    return 0
  }
}

export function packInfo() {
  const pack = readJson(dataPath('pack.json'))
  const packMd = dataPath('文风包.md')
  const exists = existsSync(packMd)
  return {
    home: homeDir(),
    made: pack?.made || '',
    packMd,
    packMdExists: exists,
    mtime: exists ? statSync(packMd).mtime.toISOString() : '',
  }
}

export function learnState() {
  return readJson(dataPath('learn-state.json')) || {}
}

/** 一句话答「鱼塘里有多少了」：语料条数、批注、文风包、上次自学。 */
export function statusText() {
  const n = countCorpus()
  if (n < 0) return `读不到语料（${dataPath('corpus.jsonl')}），数据目录可能还没建好`
  const left = CAP - n
  const lines = [
    `语料 ${n} 条${left > 0 ? `，还差 ${left} 条到上限 ${CAP}` : `，已经到上限 ${CAP}`}`,
    `手动批注 ${Object.keys(labels()).length} 条；发过的话 ${saidCount()} 条`,
  ]
  const pack = packInfo()
  lines.push(
    pack.packMdExists
      ? `文风包：${pack.packMd}（蒸馏于 ${pack.made || '时间未知'}）`
      : '还没有文风包，蒸馏一次才有',
  )
  const st = learnState()
  if (st.lastRunAt) {
    const at = new Date(st.lastRunAt).toLocaleString('zh-CN', { hour12: false })
    lines.push(`上次自学：${at}${st.zone ? `（${st.zone}）` : ''}`)
  }
  return lines.join('\n')
}

// ---------- 接 fishtalk 自己的实现（面板接口用） ----------
// 2026-12-02 起模块自带一份库（vendor/fishtalk/lib），不再依赖 profile 里装的 fishtalk 包：
// 老板拍板「撤掉原版插件、能力搬进鱼塘」，包一旦从 dependencies 移除，node_modules 里就没有了。
// 不能用 require('fishtalk/lib/store')——它的 package.json 有 exports 白名单，子路径被挡。
const VENDOR = join(dirname(fileURLToPath(import.meta.url)), 'vendor', 'fishtalk', 'lib')
const LIB_CANDIDATES = [VENDOR]
if (process.env.FISHTALK_LIB) LIB_CANDIDATES.push(process.env.FISHTALK_LIB)

let _ft = null

// ---------- 规则修正（不改上游文件，运行时改导出的数组） ----------
// fishrules 的 SOFT_PATTERNS 是导出的数组，score() 遍历的就是它 —— 同一个引用，
// 所以在这里删/改元素立刻生效，上游升级也不会被我们覆盖。
//
// 1. self-fish `/^(本鱼|鱼鱼|小的)/` 和 fish-meme `/鱼门|本鱼/`：她自称「本鱼」是人设，
//    两条一叠就判「太像鱼了」（实测「本鱼觉得这个方案行」→ problems 有内容）。
// 2. summary 只认「总之/所以说/由此可见/总的来说」，漏了「综上所述」「首先」——
//    实测这两句都返回 ok:true 放过。
const PERSONA_SOFT = new Set(['self-fish', 'fish-meme'])
const SUMMARY_RE = /^(总之|所以说|由此可见|总的来说|综上所述|综上|首先)/

function tuneRules(rules) {
  if (!rules || !Array.isArray(rules.SOFT_PATTERNS)) return
  for (let i = rules.SOFT_PATTERNS.length - 1; i >= 0; i -= 1) {
    if (PERSONA_SOFT.has(rules.SOFT_PATTERNS[i].code)) rules.SOFT_PATTERNS.splice(i, 1)
  }
  const summary = rules.SOFT_PATTERNS.find((r) => r.code === 'summary')
  if (summary) summary.re = SUMMARY_RE
}

/** 找到 fishtalk 的 lib 目录。 */
export function libDir() {
  for (const dir of LIB_CANDIDATES) {
    if (existsSync(join(dir, 'store.js'))) return dir
  }
  throw new Error(`找不到 fishtalk 的 lib 目录（试过 ${LIB_CANDIDATES.join('、')}），升级后路径可能变了`)
}

/** 懒加载 fishtalk 的内部模块。 */
export function ft() {
  if (_ft) return _ft
  const dir = libDir()
  const req = createRequire(join(dir, 'store.js'))
  const rules = req(join(dir, 'fishrules.js'))
  tuneRules(rules)
  _ft = {
    store: req(join(dir, 'store.js')),
    distill: req(join(dir, 'distill.js')),
    check: req(join(dir, 'check.js')),
    blacklist: req(join(dir, 'blacklist.js')),
    importers: req(join(dir, 'importers.js')),
    // 2026-12-02 起工具搬进鱼塘，这三样跟着暴露（原版插件的 lib/dsh/index.mjs 就 require 它们）
    deep: req(join(dir, 'deep.js')),
    sceneFormat: req(join(dir, 'scene-format.js')),
    site: (name) => req(join(dir, 'sites', `${name}.js`)),
    // fishrules 仍是路径（blacklistRules() 要读源码正则），规则对象单独放 rules
    fishrules: join(dir, 'fishrules.js'),
    rules,
  }
  return _ft
}

export const OK_LABELS = new Set(['good', 'funny', 'goodfish', 'fish', 'bad'])

export function loadPackJson() {
  return readJson(dataPath('pack.json'))
}

/** 每条语料补上：属于哪个场合、手动标记、自动判定、判定理由。 */
/** store.all() 要全量读 + 逐行 JSON.parse（1304 条 5-10ms，满额 40-80ms）；
 *  面板连点会把这个同步开销叠到事件循环上，按文件 mtime+size 缓存一层。 */
let rowsCache = { key: '', rows: [] }
function allRows() {
  const { store } = ft()
  let st
  try {
    st = statSync(dataPath('corpus.jsonl'))
  } catch {
    return []
  }
  const key = `${st.mtimeMs}:${st.size}`
  if (rowsCache.key === key) return rowsCache.rows
  const rows = store.all()
  rowsCache = { key, rows }
  return rows
}

export function enrich() {
  const { store, distill, check } = ft()
  const marks = store.labels()
  const pack = loadPackJson()
  const fishReasons = (pack && pack.fishReasons) || {}
  return allRows().map((x) => {
    const label = marks[x.id] || null
    const autoFish = !label && Boolean(fishReasons[x.id])
    return {
      id: x.id,
      text: x.text,
      source: x.source,
      where: x.where,
      title: x.title,
      kind: x.kind,
      likes: x.likes || 0,
      day: x.day,
      pack: distill.sceneOf(x),
      label,
      autoFish,
      reasons: (fishReasons[x.id] || []).map(check.explain),
    }
  })
}

/** 按场合聚合：每个包多少条、各标记多少、没标的多少。 */
export function packs(items) {
  const map = new Map()
  for (const it of items) {
    if (!map.has(it.pack)) {
      map.set(it.pack, { key: it.pack, total: 0, good: 0, funny: 0, goodfish: 0, fish: 0, bad: 0, autoFish: 0, unlabeled: 0, source: it.source, where: it.where })
    }
    const p = map.get(it.pack)
    p.total += 1
    if (it.label) p[it.label] += 1
    else {
      p.unlabeled += 1
      if (it.autoFish) p.autoFish += 1
    }
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
}

/** 总数与各标记分布。 */
export function overview(items) {
  const count = { good: 0, funny: 0, goodfish: 0, fish: 0, bad: 0 }
  let autoFish = 0
  for (const x of items) {
    if (x.label) count[x.label] += 1
    else if (x.autoFish) autoFish += 1
  }
  const labeled = count.good + count.funny + count.goodfish + count.fish + count.bad
  return { total: items.length, labeled, count, autoFish, auto: items.length - labeled }
}

/** 筛选：pack=场合 q=关键词 filter=all|unlabeled|labeled|good|funny|fish|bad|autofish */
export function query(items, q) {
  const pack = String(q?.pack || '')
  const text = String(q?.q || '').trim().toLowerCase()
  const filter = String(q?.filter || 'unlabeled')
  let list = items
  if (pack) list = list.filter((x) => x.pack === pack)
  if (text) list = list.filter((x) => String(x.text || '').toLowerCase().includes(text))
  if (filter === 'unlabeled') list = list.filter((x) => !x.label)
  else if (filter === 'labeled') list = list.filter((x) => x.label)
  else if (filter === 'autofish') list = list.filter((x) => x.autoFish)
  else if (OK_LABELS.has(filter)) list = list.filter((x) => x.label === filter)
  return list.sort((a, b) => b.likes - a.likes)
}

/** 判词规则：内置黑名单 + fishrules 里的软信号。 */
export function blacklistRules() {
  const out = ft().blacklist.BLACKLIST.map(([re, why]) => ({ kind: '内置', pattern: re.source, why }))
  try {
    const src = readFileSync(ft().fishrules, 'utf8')
    for (const m of src.matchAll(/\{\s*code:\s*'([^']+)',\s*re:\s*(\/(?:\\.|[^/\n])+\/[a-z]*)/g)) {
      out.push({ kind: '软信号', pattern: m[2], why: m[1] })
    }
  } catch {
    // 没有 fishrules 就只列内置
  }
  return out
}

/**
 * 蒸馏必须开子进程：distill.run() 是同步全量计算，在 dsh-web 进程里直接调会卡住事件循环。
 * 返回 {ok, ms, message}，最长等 120 秒。
 */
let distilling = null

/** 同一时间只许一个蒸馏在跑：两次并行会把 pack.json 和 文风包.md 写串轮次。 */
export function spawnDistill(opts = {}) {
  if (distilling) return distilling
  // 蒸馏前先把场景统一（新学来的 bili 料会被库写成 scene='bili'，不归就又拆成视频标题）
  const fixed = normalizeScene()
  const p = runDistill(opts)
  if (fixed) p.then((r) => { try { r && (r.sceneFixed = fixed) } catch { /* 只读结果 */ } }).catch(() => {})
  distilling = p
  p.finally(() => {
    if (distilling === p) distilling = null
  })
  return p
}

function runDistill({ timeoutMs = 120000 } = {}) {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'distill-cli.cjs')
  const started = Date.now()
  return new Promise((resolve) => {
    let tail = ''
    let child
    try {
      child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      resolve({ ok: false, ms: Date.now() - started, message: e.message })
      return
    }
    const collect = (chunk) => {
      tail = (tail + String(chunk)).slice(-400)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* 已经停了 */ }
      resolve({ ok: false, ms: Date.now() - started, message: '蒸馏超时（120 秒）' })
    }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, ms: Date.now() - started, message: e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, ms: Date.now() - started, message: code === 0 ? tail.trim() : `蒸馏退出码 ${code}：${tail.trim()}` })
    })
  })
}
