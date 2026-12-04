/** @type {import('../aurabot').AurabotModule} */
// 画账：画过的图一条一格，只增不删；改过就记新的一条，旧的标作废。
import {
  append,
  byOutfit,
  line,
  loadAll,
  makeEntry,
  nextId,
  renderList,
  rewrite,
  search,
  sorted,
} from './lib/store.mjs'
import { extractLight, extractOutfit } from './lib/words.mjs'
import { pickImagePath } from './lib/paths.mjs'

const USAGE = [
  '画账：',
  '/画账 记 一句话画面     记一条（衣服和光从这句话里抓，抓不到留空）',
  '/画账 查 关键词         按画面、衣服、备注找',
  '/画账 最近              最近十条',
  '/画账 衣服 白衬衫        这套衣服画过的所有',
  '/画账 改 3 新的一句话   改过的记新的一条，旧的标作废',
].join('\n')

const PATH_WINDOW = 30 * 60 * 1000

export default {
  id: 'draw-ledger',
  name: '画账',
  version: '1.1.0',
  api: 1,
  description: '画过的图一条一格：画面、衣服、光、文件、备注，存在本地 jsonl 里，只增不删。',
  navGroup: 'home',
  panel: 'panel.js',
  setup(api) {
    const dir = () => api.dataDir()
    const isOwner = (chat) => Boolean(chat && api.isOwner(chat.userId))

    // 最近一次出图的本机路径：/画账 记 时自动挂上，省得手打
    let lastImage = { path: '', at: 0 }

    api.on('send', (message) => {
      const segs = Array.isArray(message) ? message : [message]
      for (const seg of segs) {
        if (!seg || seg.type !== 'image') continue
        const data = seg.data || {}
        const path = pickImagePath(data.file || data.url || data.path || '')
        if (path) lastImage = { path, at: Date.now() }
        return
      }
    })

    const all = () => loadAll(dir())

    const add = async ({ scene, outfit, light }) => {
      const text = String(scene || '').trim()
      if (!text) throw new Error('没写画面')
      const items = await all()
      const fresh = lastImage.path && Date.now() - lastImage.at < PATH_WINDOW ? lastImage.path : ''
      const entry = makeEntry({
        id: nextId(items),
        scene: text,
        outfit: outfit != null && String(outfit).trim() ? outfit : extractOutfit(text),
        light: light != null && String(light).trim() ? light : extractLight(text),
        path: fresh,
      })
      await append(dir(), entry)
      if (fresh) lastImage = { path: '', at: 0 }
      return entry
    }

    api.command({
      name: '画账',
      aliases: ['画记'],
      desc: '画过的图：记 / 查 / 最近 / 衣服 / 改',
      run: async (arg) => {
        const text = String(arg || '').trim()
        if (!text) return USAGE
        const [sub, ...rest] = text.split(/\s+/u)
        const tail = rest.join(' ').trim()

        if (sub === '记') {
          if (!tail) return '要写一句画面：/画账 记 她站在巷口回头'
          const entry = await add({ scene: tail })
          const bits = [`记下了 #${entry.id}`, entry.outfit || '（衣服没写）', entry.light || '（光没写）']
          if (entry.path) bits.push('挂了张图')
          return bits.join(' · ')
        }

        if (sub === '查') {
          if (!tail) return '要写关键词：/画账 查 巷子'
          const items = search(await all(), tail, 8)
          if (!items.length) return `没找到带「${tail}」的。`
          return renderList(items)
        }

        if (sub === '最近') {
          const items = sorted(await all()).slice(0, 10)
          return renderList(items)
        }

        if (sub === '衣服') {
          if (!tail) return '要写衣服名：/画账 衣服 白衬衫'
          const items = byOutfit(await all(), tail)
          if (!items.length) return `没找到穿「${tail}」的。`
          return `穿「${tail}」的 ${items.length} 张：\n` + renderList(items)
        }

        if (sub === '改') {
          const m = /^(\d+)\s+([\s\S]+)$/u.exec(tail)
          if (!m) return '写法：/画账 改 3 新的一句话'
          const id = Number(m[1])
          const scene = m[2].trim()
          const items = await all()
          const old = items.find((x) => Number(x.id) === id)
          if (!old) return `没有 #${id} 这条。`
          const entry = makeEntry({
            id: nextId(items),
            scene,
            outfit: extractOutfit(scene) || old.outfit,
            light: extractLight(scene) || old.light,
            path: old.path,
            note: `作废 #${id}`,
          })
          const next = items.map((x) => (Number(x.id) === id ? { ...x, status: 'void', note: `作废，见 #${entry.id}` } : x))
          next.push(entry)
          await rewrite(dir(), next)
          return `记成 #${entry.id}，原来那条 #${id} 标作废。`
        }

        return USAGE
      },
    })

    // ---- 面板接口：只读查询，给 panel.js 用 ----

    const queryOf = (req) => {
      try {
        return new URL(String(req?.url || '/'), 'http://panel.local').searchParams
      } catch (error) {
        return new URLSearchParams()
      }
    }

    api.route('/list', async (req) => {
      const q = queryOf(req)
      const keyword = String(q.get('keyword') || '').trim()
      const outfit = String(q.get('outfit') || '').trim()
      const withVoid = String(q.get('void') || '') === '1'
      const limit = Math.min(200, Math.max(1, Number(q.get('limit')) || 60))

      const rows = await all()
      // 衣服分布：不算作废的，按次数排，面板上做成快捷按钮
      const bag = new Map()
      for (const item of rows) {
        if (item.status === 'void') continue
        const key = String(item.outfit || '').trim()
        if (!key) continue
        bag.set(key, (bag.get(key) || 0) + 1)
      }
      const outfits = [...bag.entries()]
        .map(([name, count]) => ({ outfit: name, count }))
        .sort((a, b) => b.count - a.count || a.outfit.localeCompare(b.outfit, 'zh-Hans-CN'))
        .slice(0, 12)

      let items = sorted(rows)
      if (!withVoid) items = items.filter((x) => x.status !== 'void')
      if (keyword) items = search(items, keyword, 500)
      if (outfit) items = items.filter((x) => String(x.outfit).includes(outfit))

      return {
        ok: true,
        total: rows.length,
        shown: Math.min(items.length, limit),
        outfits,
        items: items.slice(0, limit).map((x) => ({
          id: x.id,
          at: x.at,
          scene: x.scene,
          outfit: x.outfit,
          light: x.light,
          path: x.path,
          note: x.note,
          status: x.status,
        })),
      }
    }, { access: 'panel' })

    api.tool(({ chat }) => {
      const tools = [
        api.defineTool({
          name: 'draw_ledger_search',
          description: '查画账：要重画哪张、这套衣服画过什么时用。',
          properties: {
            keyword: { type: 'string', description: '关键词，可空' },
            outfit: { type: 'string', description: '只看这套衣服，可空' },
          },
          execute: async ({ keyword, outfit } = {}) => {
            const items = await all()
            const found = outfit ? byOutfit(items, outfit, 10) : search(items, keyword || '', 10)
            return { ok: true, message: renderList(found) }
          },
        }),
      ]
      if (!isOwner(chat)) return tools
      tools.unshift(
        api.defineTool({
          name: 'draw_ledger_add',
          description: '把刚画的一张记进画账。衣服和光没把握就别填，让她自己从画面里认。',
          properties: {
            scene: { type: 'string', description: '一句话画面：谁在哪、在干嘛' },
            outfit: { type: 'string', description: '衣服短名，如「白衬衫+黑高腰裙」，没把握就不填' },
            light: { type: 'string', description: '光：方向+色温，如「右侧低暖灯」，没写就不填' },
            path: { type: 'string', description: '文件路径，一般不用填，会自动挂最近出图' },
          },
          required: ['scene'],
          execute: async ({ scene, outfit, light, path }) => {
            try {
              const entry = await add({ scene, outfit, light })
              if (path && String(path).trim() && !entry.path) {
                entry.path = String(path).trim()
                const items = await all()
                await rewrite(dir(), items.map((x) => (x.id === entry.id ? entry : x)))
              }
              return { ok: true, message: `记下了 #${entry.id}：${line(entry)}` }
            } catch (error) {
              return { ok: false, message: error.message }
            }
          },
        }),
      )
      return tools
    })

    api.rule((kind) => {
      if (kind !== 'private' && kind !== 'social') return ''
      return '画完一张图、或者主人说「记一下这张」，用 draw_ledger_add 记一条画账；衣服和光只写确实说过的，没说不填。'
    })

    api.log.info(`画账就绪：一条一行，存在 ${dir()}`)
  },
}
