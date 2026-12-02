// 鱼塘自己学：每 N 天跑一轮 fishtalk 学习（分区轮换），学完自动蒸馏，文风包自己长。
// 靠 api.every 每小时查一次；到期且是凌晨才真跑，免得白天跟别的活儿抢带宽。
// 清理语料期间不学（两边都在写同一个 corpus.jsonl）。

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CAP, corpusLock, countCorpus } from './trim.mjs'
import { normalizeScene } from './lib.mjs'

const ZONES = ['游戏区', '美食区', '动画区', '生活区', '知识区', '科技区', '音乐区']
// 模块自带的 CLI 优先（vendor/fishtalk/fishtalk.js），装了插件时退回 node_modules 里的 bin
const CLI = process.env.FISHTALK_CLI || join(dirname(fileURLToPath(import.meta.url)), 'vendor', 'fishtalk', 'fishtalk.js')
const NODE_BIN = dirname(process.execPath)
const TICK = 60 * 60 * 1000
const RUN_TIMEOUT = 25 * 60 * 1000

function homeDir() {
  return process.env.FISHTALK_HOME || join(homedir(), '.fishtalk')
}

function statePath() {
  return join(homeDir(), 'learn-state.json')
}

function readState() {
  try {
    return JSON.parse(readFileSync(statePath(), 'utf8')) || {}
  } catch {
    return {}
  }
}

function writeState(next) {
  try {
    mkdirSync(homeDir(), { recursive: true })
    writeFileSync(statePath(), JSON.stringify(next, null, 2))
  } catch {
    // 状态写不进去也不影响聊天
  }
}

function runCli(args, timeout = RUN_TIMEOUT) {
  return new Promise((resolve) => {
    const env = {
      ...process.env,
      FISHTALK_HOME: homeDir(),
      PATH: [NODE_BIN, process.env.PATH].filter(Boolean).join(delimiter),
    }
    let child
    try {
      child = spawn(process.execPath, [CLI, ...args], { env, cwd: homedir(), stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ code: -1, out: '', err: String(error?.message || error) })
      return
    }
    let out = ''
    let err = ''
    let settled = false
    const finish = (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, out: out.slice(-4000), err: err.slice(-2000) })
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // 已经退了
      }
    }, timeout)
    child.stdout?.on('data', (d) => {
      out += String(d)
    })
    child.stderr?.on('data', (d) => {
      err += String(d)
    })
    child.on('error', () => finish(-1))
    child.on('close', (code) => finish(typeof code === 'number' ? code : -1))
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function attachLearn(api, cfg) {
  const on = () => cfg().learnEnabled !== false
  const days = () => {
    const n = Number(cfg().learnEveryDays)
    return Number.isFinite(n) && n >= 1 ? Math.min(30, Math.floor(n)) : 3
  }

  const saved = readState()
  let lastRunAt = Number(saved.lastRunAt) || 0
  let zoneIndex = Number(saved.zoneIndex) || 0
  if (!lastRunAt) {
    lastRunAt = Date.now()
    writeState({ ...saved, lastRunAt, zoneIndex, note: 'init' })
  }
  let running = false
  let capLogged = false
  let runningLogged = false

  // 只在凌晨 2-6 点真跑；算出来不在窗口里就顺延到下一个窗口起点，
  // 免得面板显示「再过 2 小时」实际要等到明天凌晨
  const atWindowStart = (ts) => {
    const d = new Date(ts)
    if (d.getHours() < 2) return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 2, 0, 0).getTime()
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 2, 0, 0).getTime()
  }
  const nextDueAt = () => {
    const due = lastRunAt + days() * 86400000
    const h = new Date(due).getHours()
    return h >= 2 && h <= 6 ? due : atWindowStart(due)
  }

  async function runNow(force = false) {
    if (running) {
      if (!runningLogged) {
        runningLogged = true
        api.log.info('鱼塘学习跳过：上一轮还没跑完')
      }
      return { skipped: 'running' }
    }
    runningLogged = false
    if (!force && !on()) return { skipped: 'off' }
    if (!force && Date.now() < nextDueAt()) return { skipped: 'not-due' }
    const hour = new Date().getHours()
    if (!force && (hour < 2 || hour > 6)) return { skipped: 'not-night' }
    // 正在清理语料就别往里写，等它清完
    if (corpusLock.trimming) return { skipped: 'trimming' }

    // 到上限就封顶，不学了；清了再学
    const count = countCorpus()
    if (count < 0) {
      api.log.warn('鱼塘学习跳过：语料读不出来')
      return { skipped: 'unreadable' }
    }
    if (count >= CAP) {
      if (!capLogged) {
        capLogged = true
        api.log.info(`鱼塘学习暂停：语料 ${count} 条到上限 ${CAP}，清一遍再说`)
      }
      return { skipped: 'cap', count }
    }
    capLogged = false

    running = true
    corpusLock.learning = true
    const zone = ZONES[zoneIndex % ZONES.length]
    try {
      api.log.info(`鱼塘学习开始：${zone}`)
      const r = await runCli(['learn', 'bili', zone, '--limit', '3'])
      if (r.code !== 0) {
        api.log.warn(`鱼塘学习失败（${zone}，exit=${r.code}）：${(r.err || r.out || '').slice(-300)}`)
        return { ok: false, zone }
      }
      api.log.info(`鱼塘学完：${zone}，开始蒸馏`)
      // 新学的 bili 料被库写成 scene='bili'；走的是 CLI，不经过 spawnDistill，这里先归一次
      const fixed = normalizeScene()
      if (fixed) api.log.info(`鱼塘场合归一并：${fixed} 条 → 群聊对话`)
      await sleep(2000)
      const d = await runCli(['distill'])
      if (d.code !== 0) {
        api.log.warn(`鱼塘蒸馏失败（exit=${d.code}）：${(d.err || d.out || '').slice(-300)}`)
        return { ok: false, zone }
      }
      zoneIndex += 1
      lastRunAt = Date.now()
      writeState({
        lastRunAt,
        zoneIndex,
        zone,
        at: new Date().toISOString(),
        note: (d.out || '').trim().slice(-200),
      })
      // 一次学三个视频可能从 9900 直接冲过 1 万，别等下个周期才发现
      const after = countCorpus()
      if (after >= CAP) {
        api.log.info(`鱼塘语料 ${after} 条到上限 ${CAP}，下轮起停学，等清理`)
        capLogged = true
      }
      api.log.info(
        `鱼塘学习完成：${zone}，下次 ${new Date(nextDueAt()).toLocaleString('zh-CN', { hour12: false })}`,
      )
      return { ok: true, zone }
    } finally {
      running = false
      corpusLock.learning = false
    }
  }

  api.every(
    TICK,
    () => {
      runNow().catch((error) => api.log.warn(`鱼塘学习异常：${error?.message || error}`))
    },
    '鱼塘自己学',
  )

  return { runNow, nextDueAt }
}
