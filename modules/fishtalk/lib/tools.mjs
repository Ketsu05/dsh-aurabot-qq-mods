// 原版 fishtalk 插件的五个工具搬进鱼塘（2026-12-02 老板拍板「撤掉原版插件、能力搬进鱼塘」）。
// 逻辑照搬 node_modules/fishtalk/lib/dsh/index.mjs，只是取库改成模块自带的 vendor，蒸馏改走子进程。
// 原版那个 ctx.inject(['skills']) 的 skill 没搬：Aurabot 模块没有 skills 服务，工具描述里已经写够。

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CAP, countCorpus, ft, homeDir, spawnDistill } from './lib.mjs'

const positiveInt = (value, fallback) => {
  if (value === undefined || value === null) return fallback
  return Number.isInteger(value) && value > 0 ? value : null
}

const dataFile = (name) => join(homeDir(), name)

/** 语料到上限就别往里喂了 —— 原版工具没查这个，满额后 store.add 会悄悄丢。 */
function capBlocked() {
  const count = countCorpus()
  if (count < 0) return null
  if (count < CAP) return null
  return `语料 ${count} 条已经到上限 ${CAP} 了，先发「清理语料」看一遍再喂新料。`
}

export function attachTools(api) {
  const lib = () => ft()

  const tool = (def) => {
    api.tool(({ chat }) => (chat?.kind === 'system' ? [] : api.defineTool(def)))
  }

  tool({
    name: 'fishtalk_pack',
    description:
      '读文风包：说话之前先读这个，照里面的语气、开头方式、说法说话（学味道，别照抄范例）。传 like 就改成找语料里跟这个话题最像的真人发言；可能一条都找不到，会标「弱相关」和来源，不硬凑。传 scenes 只列场合。',
    properties: {
      scene: { type: 'string', description: '只看某个场合；不填就看全部。先精确匹配，再唯一子串；匹配到多个会报错并列候选' },
      like: { type: 'string', description: '要聊的话题，或者你要回的那条评论原文' },
      n: { type: 'number', description: 'like 时返回几条，默认 10；只收正整数' },
      scenes: { type: 'boolean', description: '只列出场合名、条数、有没有单独的《打法》，不读文风包' },
    },
    execute: async (args = {}) => {
      const { deep, sceneFormat } = lib()
      if (args.scenes) return sceneFormat.formatScenes(deep.listScenes())
      let hit = null
      if (args.scene) {
        const m = deep.matchScene(String(args.scene))
        if (!m.hit) return sceneFormat.sceneError(m, String(args.scene), '（不填 scene 才是全部语料。）')
        hit = m.hit
      }
      let n = 10
      if (args.like) {
        n = positiveInt(args.n, 10)
        if (n === null) return 'n 要一个正整数（比如 10）。'
      }
      if (!existsSync(dataFile('文风包.md'))) {
        return '还没有文风包。先用 fishtalk_feed 喂一些真人发言，或者用 fishtalk_learn 学一个版块。'
      }
      if (args.like) return deep.renderLike(String(args.like), deep.like(String(args.like), { scene: hit, n }), hit)
      if (hit) {
        const md = lib().distill.renderScene(JSON.parse(readFileSync(dataFile('pack.json'), 'utf8')), hit)
        if (!md) return `「${hit}」没有单独成节（够 30 条才会单独成一节）。`
        return md + deep.renderPlaybooks(hit)
      }
      return readFileSync(dataFile('文风包.md'), 'utf8') + deep.renderPlaybooks(null)
    },
  })

  tool({
    name: 'fishtalk_deep',
    description:
      '深度蒸馏（要烧自己的模型，先问主人）。不传 save：拿到一批有代表性的真人发言和一份固定提纲，读完按提纲写一页《打法》（正文 800 字以内，引的原文不算）。写好后再调一次，把全文传进 save 存起来；覆盖旧版会先备份，超过 1000 字会提醒。',
    properties: {
      scene: { type: 'string', description: '只做某个场合；不填就是全部语料' },
      save: { type: 'string', description: '写好的《打法》全文' },
      n: { type: 'number', description: '材料条数，默认 60；只收正整数' },
    },
    execute: async (args = {}) => {
      const { deep, sceneFormat } = lib()
      let hit = null
      if (args.scene) {
        const m = deep.matchScene(String(args.scene))
        if (!m.hit) return sceneFormat.sceneError(m, String(args.scene), '（不填 scene 就是对全部语料做。）')
        hit = m.hit
      }
      if (args.save) {
        const r = deep.save(args.save, { scene: hit })
        if (!r.ok) return r.msg
        let msg = `存好了：《打法 · ${r.key}》。`
        if (r.overwrote) msg += `\n覆盖了旧的《打法 · ${r.key}》，旧版在 ${dataFile('playbooks.bak.json')}。`
        if (r.long) msg += '\n超过 1000 字了（引的原文不算）；能压就压一点，pack 会短一些。'
        return msg
      }
      const n = positiveInt(args.n, 60)
      if (n === null) return 'n 要一个正整数（比如 60）。'
      const r = deep.brief({ scene: hit, n, dsh: true })
      return r.ok ? r.text : r.msg
    },
  })

  tool({
    name: 'fishtalk_check',
    description:
      '发出去之前检查一句话：鱼八股原句、AI 腔、跟别的鱼太像、跟自己以前说的太像、照抄语料原句。只报问题，不改写。通过了且真的发出去了，keep 传 true 记下来。',
    properties: {
      text: { type: 'string', description: '要发的那句话' },
      keep: { type: 'boolean', description: '通过后记为「已说过」' },
    },
    required: ['text'],
    execute: async (args = {}) => lib().check.run(args.text, { keep: !!args.keep }),
  })

  tool({
    name: 'fishtalk_feed',
    description:
      '把你已经读到的真人发言（评论、弹幕、帖子、聊天）喂进来学，学完自动蒸馏。只喂本来就读到的，不要为了它专门去多抓。',
    properties: {
      lines: { type: 'array', items: { type: 'string' }, description: '一条发言一项' },
      where: { type: 'string', description: '从哪读到的，比如 BV 号、帖子标题、群名' },
      source: { type: 'string', description: 'bili / tieba / qq / wechat / text …' },
    },
    required: ['lines'],
    execute: async (args = {}) => {
      const blocked = capBlocked()
      if (blocked) return blocked
      const day = new Date().toISOString().slice(0, 10)
      const items = (args.lines || []).map((text) => ({
        text,
        source: args.source || 'text',
        where: args.where || 'agent',
        kind: 'line',
        day,
        // 场合统一成一个（老板 2026-12-02 定：场合就算群聊对话）
        scene: '群聊对话',
      }))
      const added = lib().store.add(items)
      const out = { read: items.length, added }
      if (added) {
        const d = await spawnDistill()
        out.distilled = !!d?.ok
      }
      return out
    },
  })

  tool({
    name: 'fishtalk_learn',
    description:
      '自动学：去 B 站某个分区（或「搜:关键词」）找讨论度高的视频，抓高赞评论和弹幕来学，学完自动蒸馏。比较慢（每个请求间隔几秒），默认学 5 个。贴吧不登录会被安全验证挡住，遇到就改用浏览器读帖子再 fishtalk_feed。',
    properties: {
      site: { type: 'string', enum: ['bili', 'tieba'] },
      target: { type: 'string', description: '分区名，如「知识区」；或「搜:关键词」；贴吧填吧名' },
      limit: { type: 'number', description: '学几个视频或帖子，默认 5' },
    },
    required: ['site', 'target'],
    execute: async (args = {}, exec) => {
      const blocked = capBlocked()
      if (blocked) return blocked
      const mod = lib().site(String(args.site))
      const links = await mod.discover(args.target, { limit: args.limit || 5 })
      let got = 0
      let added = 0
      const skipped = []
      for (const link of links) {
        if (exec?.signal?.aborted) break
        try {
          const items = await mod.fetch(link, {})
          got += items.length
          // 学来的也统一写成一个场合
          added += lib().store.add(items.map((it) => ({ ...it, scene: '群聊对话' })))
        } catch (error) {
          skipped.push(`${link}：${error?.message || error}`)
          if (/风控|blocked|412|-352/.test(String(error?.message || ''))) break
        }
      }
      const out = { found: links.length, read: got, added, out_skipped: skipped }
      if (added) {
        const d = await spawnDistill()
        out.distilled = !!d?.ok
      }
      return out
    },
  })
}
