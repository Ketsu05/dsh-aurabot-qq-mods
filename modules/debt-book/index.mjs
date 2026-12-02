/** @type {import('../aurabot').AurabotModule} */
// 欠账本：记下答应别人的事，每天报一次；顺手把出过的图记成台账。
import { basename } from 'node:path'
import {
  addDebt,
  addDraw,
  completeDebt,
  filterByWho,
  loadDebts,
  loadDraws,
  openDebts,
  recentDraws,
  renderDigest,
  renderDraws,
  panelState,
  renderList,
  saveDebts,
  saveDraws,
  searchDraws,
  trimDraws,
  updateDebt,
} from './lib/ledger.mjs'
import { addDays, duePhrase, matchNoteTrigger, parseDateToken, parseDebtArg, shortDue, ymd } from './lib/parse.mjs'
import { imageDims, ratioLabel } from './lib/img.mjs'

const USAGE = [
  '欠账本：',
  '/欠 谁 什么事 日期     记一条，日期不写就三天后',
  '/欠账 [谁]             看还欠着哪些，带编号',
  '/清了 3                清掉第 3 条',
  '/改 3 什么事…          改第 3 条；/改 3 日期 12-05 改到期',
  '/画稿 [关键词]          看画过的图',
].join('\n')

const NOTE_WINDOW = 5 * 60 * 1000
const DESC_WINDOW = 15 * 60 * 1000

export default {
  id: 'debt-book',
  name: '欠账本',
  version: '1.1.0',
  api: 1,
  description: '记下答应别人的事和画过的图：每天固定报一次账，/欠账 看、/清了 清、/画稿 找图。',
  defaults: {
    enabled: true,
    hour: 20,
    defaultDays: 3,
    drawEnabled: true,
    drawKeep: 500,
  },
  settings: [
    { key: 'enabled', label: '启用记账', type: 'switch', hint: '关掉就不收新账、也不推送；已有数据还在。' },
    { key: 'hour', label: '每天几点报', type: 'number', min: 0, max: 23, step: 1, hint: '默认 20 点。没有欠着的就不推。' },
    { key: 'defaultDays', label: '默认几天后', type: 'number', min: 1, max: 365, step: 1, hint: '不写日期时，默认三天后。' },
    { key: 'drawEnabled', label: '画稿台账', type: 'switch', hint: '每次出图自动记一行：日期、说明、文件、比例。' },
    { key: 'drawKeep', label: '台账保留条数', type: 'number', min: 50, max: 5000, step: 50, hint: '超了就丢最旧的，默认 500 条。' },
  ],
  navGroup: 'home',
  panel: 'panel.js',

  setup(api) {
    const settings = () => {
      const s = api.settings() || {}
      return {
        enabled: s.enabled !== false,
        hour: Number.isFinite(Number(s.hour)) ? Number(s.hour) : 20,
        defaultDays: Number(s.defaultDays) > 0 ? Number(s.defaultDays) : 3,
        drawEnabled: s.drawEnabled !== false,
        drawKeep: Number(s.drawKeep) > 0 ? Number(s.drawKeep) : 500,
      }
    }
    const dir = () => api.dataDir()
    const ownerQQ = () => String(api.config()?.ownerQQ || '')
    const isOwnerChat = (chat) => Boolean(ownerQQ()) && chat?.kind === 'private' && String(chat.userId) === ownerQQ()

    let pendingNote = { until: 0 }
    let pendingDesc = { text: '', at: 0 }

    const saveDebt = async ({ who, what, due }, chatId) => {
      const data = await loadDebts(dir())
      const { data: next, item } = addDebt(data, { who, what, due, chatId })
      await saveDebts(dir(), next)
      return `记下了：${item.who} · ${item.what}（${shortDue(item.due)}）`
    }

    const listText = async (who = '') => {
      const data = await loadDebts(dir())
      const items = filterByWho(openDebts(data), who)
      if (!items.length) return who ? `${who} 这边没欠着的。` : '没欠着的。'
      return renderList(items)
    }

    const pushDigest = async () => {
      if (!settings().enabled) return
      const owner = ownerQQ()
      if (!owner) return
      const data = await loadDebts(dir())
      const text = renderDigest(data.items || [])
      if (!text) return
      await api.sendText(`private:${owner}`, text)
      api.log.info(`欠账汇总已推：${openDebts(data).length} 条`)
    }

    // 每天那个点对齐一次，推完排下一次
    const scheduleDaily = () => {
      const now = new Date()
      const next = new Date(now.getTime())
      next.setHours(settings().hour, 0, 0, 0)
      if (next <= now) next.setDate(next.getDate() + 1)
      api.later(next.getTime() - now.getTime(), async () => {
        try {
          await pushDigest()
        } catch (error) {
          api.log.warn(`欠账汇总没推出去：${error.message}`)
        }
        scheduleDaily()
      })
    }

    const recordDraw = async ({ desc = '', path = '', chatId = '' }) => {
      let ratio = ''
      if (path) {
        const dims = await imageDims(path)
        if (dims) ratio = ratioLabel(dims)
      }
      const data = await loadDraws(dir())
      const { data: next } = addDraw(data, { desc, path, ratio, chatId })
      await saveDraws(dir(), trimDraws(next, settings().drawKeep))
      return { desc, path, ratio }
    }

    // ---- 命令 ----

    api.command({
      name: '欠',
      aliases: ['记账', 'iou'],
      desc: '记一条欠：/欠 谁 什么事 日期',
      run: async (arg, msg) => {
        const parsed = parseDebtArg(arg, { defaultDays: settings().defaultDays })
        if (parsed.error) return parsed.error
        return saveDebt(parsed, msg?.chatId || '')
      },
    })

    api.command({
      name: '欠账',
      aliases: ['欠本', 'debts'],
      desc: '看还欠着哪些：/欠账 [谁]',
      run: async (arg) => listText(String(arg || '').trim()),
    })

    api.command({
      name: '清了',
      aliases: ['还了', 'done'],
      desc: '清掉一条：/清了 3',
      run: async (arg) => {
        const index = Number(String(arg || '').trim())
        if (!index) return '要写第几条：/清了 3'
        const data = await loadDebts(dir())
        const r = completeDebt(data, index)
        if (!r.ok) return r.message
        await saveDebts(dir(), r.data)
        return `清了：${r.item.who} · ${r.item.what}`
      },
    })

    api.command({
      name: '改',
      aliases: ['改账'],
      desc: '改一条：/改 3 新内容，或 /改 3 日期 12-05',
      run: async (arg) => {
        const text = String(arg || '').trim()
        const m = /^(\d+)\s+([\s\S]+)$/u.exec(text)
        if (!m) return '写法：/改 3 新内容  或  /改 3 日期 12-05'
        const index = Number(m[1])
        const rest = m[2].trim()
        const data = await loadDebts(dir())
        const dateMatch = /^日期\s+(\S+)$/u.exec(rest)
        if (dateMatch) {
          const due = parseDateToken(dateMatch[1])
          if (!due) return `没看懂「${dateMatch[1]}」这个日期。`
          const r = updateDebt(data, index, { due })
          if (!r.ok) return r.message
          await saveDebts(dir(), r.data)
          return `第 ${index} 条改成：${duePhrase(ymd(due))}`
        }
        const r = updateDebt(data, index, { what: rest })
        if (!r.ok) return r.message
        await saveDebts(dir(), r.data)
        return `第 ${index} 条改成：${r.item.who} · ${r.item.what}`
      },
    })

    api.command({
      name: '画稿',
      aliases: ['台账', 'draws'],
      desc: '看画过的图：/画稿 [关键词]',
      run: async (arg) => {
        const key = String(arg || '').trim()
        const data = await loadDraws(dir())
        const items = key ? searchDraws(data, key, 10) : recentDraws(data, 5)
        if (!items.length) return key ? `台账里没有带「${key}」的。` : '台账里还没有画稿。'
        return renderDraws(items)
      },
    })

    // ---- 自然语言：记一下 ----

    api.on('message', async (msg) => {
      if (!settings().enabled) return false
      if (!isOwnerChat(msg)) return false
      const text = String(msg.text || '').trim()
      if (!text) return false

      // 上一句说了「记一下」，这句就是内容
      if (pendingNote.until > Date.now()) {
        pendingNote = { until: 0 }
        const parsed = parseDebtArg(text, { defaultDays: settings().defaultDays })
        if (parsed.error) {
          await api.sendText(msg.chatId, parsed.error)
          return true
        }
        await api.sendText(msg.chatId, await saveDebt(parsed, msg.chatId))
        return true
      }

      const trigger = matchNoteTrigger(text)
      if (!trigger) return false
      const rest = trigger.rest.replace(/^欠/u, '').trim()
      if (!rest) {
        pendingNote = { until: Date.now() + NOTE_WINDOW }
        await api.sendText(msg.chatId, '记什么。')
        return true
      }
      const parsed = parseDebtArg(rest, { defaultDays: settings().defaultDays })
      if (parsed.error) {
        await api.sendText(msg.chatId, parsed.error)
        return true
      }
      await api.sendText(msg.chatId, await saveDebt(parsed, msg.chatId))
      return true
    })

    // ---- 出图自动进台账 ----

    api.on('send', async (message, { chatId } = {}) => {
      if (!settings().enabled || !settings().drawEnabled) return
      const segs = Array.isArray(message) ? message : [message]
      for (const seg of segs) {
        if (!seg || seg.type !== 'image') continue
        const data = seg.data || {}
        const raw = String(data.file || data.url || data.path || '')
        const local = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('/') ? raw : ''
        const path = local || raw
        const fresh = pendingDesc.text && Date.now() - pendingDesc.at < DESC_WINDOW ? pendingDesc.text : ''
        if (fresh) pendingDesc = { text: '', at: 0 }
        const desc = fresh || (local ? basename(local) : '')
        try {
          const saved = await recordDraw({ desc, path, chatId: chatId || '' })
          api.log.info(`画稿入账：${saved.desc || '无说明'} ${saved.ratio || ''}`.trim())
        } catch (error) {
          api.log.warn(`画稿没记上：${error.message}`)
        }
        return
      }
    })

    // ---- 面板接口（给 panel.js 用，都是只读查询 + 明确的动作）----

    const queryOf = (req) => {
      try {
        return new URL(String(req?.url || '/'), 'http://panel.local').searchParams
      } catch (error) {
        return new URLSearchParams()
      }
    }

    api.route('/state', async () => {
      const [debts, draws] = await Promise.all([loadDebts(dir()), loadDraws(dir())])
      return { ok: true, ...panelState(debts, draws) }
    }, { access: 'panel' })

    api.route('/done', async (req) => {
      const index = Number(queryOf(req).get('index'))
      if (!Number.isInteger(index) || index < 1) return { ok: false, message: '编号不对' }
      const data = await loadDebts(dir())
      const r = completeDebt(data, index)
      if (!r.ok) return { ok: false, message: r.message }
      await saveDebts(dir(), r.data)
      return { ok: true, message: `清了：${r.item.who} · ${r.item.what}` }
    }, { access: 'panel' })

    api.route('/add', async (req) => {
      const q = queryOf(req)
      const who = String(q.get('who') || '').trim()
      const what = String(q.get('what') || '').trim()
      const dueRaw = String(q.get('due') || '').trim()
      if (!who || !what) return { ok: false, message: '谁和什么事都要填' }
      const due = dueRaw ? parseDateToken(dueRaw) : null
      if (dueRaw && !due) return { ok: false, message: `没看懂日期「${dueRaw}」` }
      const data = await loadDebts(dir())
      const { data: next, item } = addDebt(data, {
        who,
        what,
        due: due || addDays(new Date(), settings().defaultDays),
        chatId: 'panel',
      })
      await saveDebts(dir(), next)
      return { ok: true, message: `记下了：${item.who} · ${item.what}（${shortDue(item.due)}）` }
    }, { access: 'panel' })

    api.route('/update', async (req) => {
      const q = queryOf(req)
      const index = Number(q.get('index'))
      if (!Number.isInteger(index) || index < 1) return { ok: false, message: '编号不对' }
      const patch = {}
      const what = String(q.get('what') || '').trim()
      const dueRaw = String(q.get('due') || '').trim()
      if (what) patch.what = what
      if (dueRaw) {
        const due = parseDateToken(dueRaw)
        if (!due) return { ok: false, message: `没看懂日期「${dueRaw}」` }
        patch.due = due
      }
      if (!patch.what && !patch.due) return { ok: false, message: '没改什么' }
      const data = await loadDebts(dir())
      const r = updateDebt(data, index, patch)
      if (!r.ok) return { ok: false, message: r.message }
      await saveDebts(dir(), r.data)
      return { ok: true, message: `第 ${index} 条改成：${r.item.who} · ${r.item.what}` }
    }, { access: 'panel' })

    api.route('/draws', async (req) => {
      const keyword = String(queryOf(req).get('keyword') || '').trim()
      const data = await loadDraws(dir())
      const items = keyword ? searchDraws(data, keyword, 50) : recentDraws(data, 30)
      return {
        ok: true,
        items: items.map((item) => ({
          at: item.at,
          desc: item.desc || '（无说明）',
          ratio: item.ratio || '',
          path: item.path || '',
        })),
      }
    }, { access: 'panel' })

    // ---- 给她的工具 ----

    api.tool(({ chat }) => {
      const tools = [
        api.defineTool({
          name: 'debt_add',
          description: '记一条答应别人的事。对方说「记一下」但没写清楚时用。',
          properties: {
            who: { type: 'string', description: '答应谁' },
            what: { type: 'string', description: '什么事' },
            due: { type: 'string', description: '日期，如 12-05 / 明天 / 3天后，不填就是默认天数' },
          },
          required: ['who', 'what'],
          execute: async ({ who, what, due }) => {
            const parsed = parseDebtArg(`${who} ${what} ${due || ''}`.trim(), { defaultDays: settings().defaultDays })
            if (parsed.error) return { ok: false, message: parsed.error }
            const message = await saveDebt(parsed, chat?.chatId || '')
            return { ok: true, message }
          },
        }),
        api.defineTool({
          name: 'debt_list',
          description: '看还欠着哪些事。对方问「我欠谁什么」时用。',
          properties: { who: { type: 'string', description: '只看某个人，可不填' } },
          execute: async ({ who } = {}) => ({ ok: true, message: await listText(who || '') }),
        }),
        api.defineTool({
          name: 'debt_done',
          description: '把第 N 条欠账清掉。编号以 debt_list 显示的为准。',
          properties: { index: { type: 'number', description: '第几条' } },
          required: ['index'],
          execute: async ({ index }) => {
            const data = await loadDebts(dir())
            const r = completeDebt(data, index)
            if (!r.ok) return { ok: false, message: r.message }
            await saveDebts(dir(), r.data)
            return { ok: true, message: `清了：${r.item.who} · ${r.item.what}` }
          },
        }),
        api.defineTool({
          name: 'debt_update',
          description: '改第 N 条欠账的内容或日期。',
          properties: {
            index: { type: 'number', description: '第几条' },
            what: { type: 'string', description: '新的事，可不填' },
            due: { type: 'string', description: '新日期，可不填' },
          },
          required: ['index'],
          execute: async ({ index, what, due }) => {
            const patch = {}
            if (what) patch.what = what
            if (due) {
              const d = parseDateToken(due)
              if (!d) return { ok: false, message: `没看懂日期「${due}」` }
              patch.due = d
            }
            const data = await loadDebts(dir())
            const r = updateDebt(data, index, patch)
            if (!r.ok) return { ok: false, message: r.message }
            await saveDebts(dir(), r.data)
            return { ok: true, message: `第 ${index} 条改成：${r.item.who} · ${r.item.what}（${duePhrase(r.item.due)}）` }
          },
        }),
        api.defineTool({
          name: 'draw_search',
          description: '查画稿台账：要重画哪张、找文件在哪时用。',
          properties: { keyword: { type: 'string', description: '关键词，可不填（不填给最近五条）' } },
          execute: async ({ keyword } = {}) => {
            const data = await loadDraws(dir())
            const items = keyword ? searchDraws(data, keyword, 10) : recentDraws(data, 5)
            if (!items.length) return { ok: false, message: '台账里没有' }
            return { ok: true, message: renderDraws(items) }
          },
        }),
        api.defineTool({
          name: 'draw_note',
          description: '给刚画的那张图补一句说明，写进台账。画完立刻调一次。',
          properties: { desc: { type: 'string', description: '一句话说明，比如「巷子里的雨夜」' } },
          required: ['desc'],
          execute: async ({ desc }) => {
            const text = String(desc || '').trim()
            if (!text) return { ok: false, message: '说明是空的' }
            pendingDesc = { text, at: Date.now() }
            return { ok: true, message: `记下了，下一张图会带上「${text}」。` }
          },
        }),
      ]
      return isOwnerChat(chat) ? tools : tools.filter((t) => ['debt_list', 'draw_search'].includes(t.name))
    })

    api.rule((kind) => {
      if (kind !== 'private' && kind !== 'social') return ''
      return '画完一张图，立刻调 draw_note 记一句说明（画面里有什么），别的不用多说。'
    })

    if (settings().enabled) scheduleDaily()
    api.log.info(`欠账本就绪：每天 ${settings().hour} 点报账，数据在 ${dir()}`)
  },
}
