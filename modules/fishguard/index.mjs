// 鱼八股自检（fishguard）—— 在她把话发出去之前，当场拦下「鱼八股」措辞。
//
// 起因：她说了「我认」，那是人格里明令禁止的措辞。主人第二次强调要多看鱼八股。
// 问题不是她不知道，而是知道但没人当场拦。
//
// 这个模块做的事：
//   1. 监听 reply 事件，在发出去之前扫一遍
//   2. 命中 block 级规则就删掉那段措辞（最小改动，不重写整句）
//   3. 记一笔，面板能看到「今天犯了几次、都是哪种」
//   4. 给她一个自查工具，写之前先自己扫一遍
//
// 纯逻辑在 lib/rules.mjs，是纯函数，可单测。

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_RULES,
  dayKey,
  describe,
  extractFromPersona,
  hasBlock,
  rulesFromPhrases,
  scan,
  scrub,
} from './lib/rules.mjs'

export default {
  id: 'fishguard',
  name: '鱼八股自检',
  version: '1.0.0',
  api: 1,
  description: '发出去之前扫一遍禁用措辞（我认/说实话/客服腔），命中就删掉那段并记账；也能让她自己先自查',

  defaults: {
    enabled: true,
    mode: 'scrub',
    extraBanned: '',
    usePersonaList: true,
    logWarn: true,
  },

  settings: [
    {
      key: 'enabled',
      label: '启用自检',
      type: 'switch',
      hint: '关掉后不检查、工具也撤掉',
    },
    {
      key: 'mode',
      label: '命中后怎么处理',
      type: 'select',
      options: [
        { value: 'scrub', label: '删掉那段措辞（推荐）' },
        { value: 'warn', label: '只记一笔，不改' },
        { value: 'block', label: '整条拦下不发' },
      ],
      hint: '默认删掉那段。只删措辞本身，不重写整句，免得把语气抹平',
    },
    {
      key: 'extraBanned',
      label: '额外禁用词',
      type: 'textarea',
      hint: '一行一个。想临时禁掉某个说法就写这儿，比如「这我认」',
    },
    {
      key: 'usePersonaList',
      label: '读人格里的黑名单',
      type: 'switch',
      hint: '默认开。从人格文件的「鱼八股黑名单」段自动抽短语，和内置规则一起用',
    },
    {
      key: 'logWarn',
      label: '记录 warn 级命中',
      type: 'switch',
      hint: '默认开。省略号滥用、叹号连用这类不拦，但记下来',
    },
  ],

  setup(api) {
    const log = api.log

    const file = () => join(api.dataDir(), 'hits.jsonl')
    let cache = null

    function load() {
      if (cache) return cache
      const p = file()
      if (!existsSync(p)) { cache = []; return cache }
      const out = []
      try {
        for (const line of readFileSync(p, 'utf8').split('\n')) {
          const t = line.trim()
          if (!t) continue
          try { out.push(JSON.parse(t)) } catch {}
        }
      } catch (error) {
        log.warn?.(`鱼八股自检：读取失败 ${error && error.message}`)
      }
      cache = out
      return cache
    }

    function save(list) {
      try {
        mkdirSync(api.dataDir(), { recursive: true })
        const p = file()
        const tmp = `${p}.tmp`
        const lines = list.map((r) => JSON.stringify(r)).join('\n')
        writeFileSync(tmp, lines ? lines + '\n' : '', 'utf8')
        renameSync(tmp, p)
        cache = list
      } catch (error) {
        log.warn?.(`鱼八股自检：写入失败 ${error && error.message}`)
      }
    }

    function record(entry) {
      const list = load()
      list.push(entry)
      if (list.length > 2000) list.splice(0, list.length - 2000)
      save(list)
    }

    /** 当前生效的规则：内置 + 人格抽出来的 + 主人临时加的。 */
    function currentRules() {
      const s = api.settings()
      let rules = [...DEFAULT_RULES]

      if (s.usePersonaList !== false) {
        try {
          const p = api.core?.personas
          const text = typeof p?.current === 'function' ? p.current() : ''
          const phrases = extractFromPersona(text)
          if (phrases.length) rules = rules.concat(rulesFromPhrases(phrases))
        } catch (error) {
          log.debug?.('鱼八股自检：读人格黑名单失败', error && error.message)
        }
      }

      const extra = String(s.extraBanned || '')
        .split('\n')
        .map((x) => x.trim())
        .filter((x) => x.length >= 2)
      if (extra.length) rules = rules.concat(rulesFromPhrases(extra))

      return rules
    }

    // ---------- 核心：发出去之前检查 ----------
    api.on('reply', (text, info) => {
      const s = api.settings()
      if (!s.enabled) return text
      const original = String(text || '')
      if (!original.trim()) return text

      const found = scan(original, currentRules())
      const blocks = found.filter((f) => f.level === 'block')
      const warns = found.filter((f) => f.level === 'warn')

      if (!blocks.length && !(warns.length && s.logWarn !== false)) return text

      // 记账（warn 只记不拦）
      record({
        at: Date.now(),
        day: dayKey(),
        chatId: String(info?.chatId || ''),
        mode: String(s.mode || 'scrub'),
        hits: found.map((f) => ({ id: f.id, level: f.level, label: f.label, sample: f.hits[0], count: f.count })),
        blocked: blocks.length > 0,
        text: original.slice(0, 300),
      })

      if (!blocks.length) return text

      const mode = String(s.mode || 'scrub')
      log.info(`鱼八股自检：命中 ${describe(blocks)}（${mode}）`)

      if (mode === 'block') return null
      if (mode === 'warn') return text

      // scrub：删掉那段措辞
      const r = scrub(original, blocks)
      if (!r.changed || !r.text.trim()) return text
      return r.text
    })

    // ---------- 工具：她自己先自查 ----------
    api.tool(({ chat }) => {
      if (!api.settings().enabled) return []
      if (chat?.kind === 'system') return []
      return [
        api.defineTool({
          name: 'fishguard_check',
          description: '把一段话按鱼八股规则自查一遍：有没有客服腔、我认、说实话这类禁用措辞。写完话先自己扫一遍再发。',
          properties: {
            text: { type: 'string', description: '要检查的文字' },
          },
          required: ['text'],
          execute: async ({ text } = {}) => {
            const s = String(text || '')
            if (!s.trim()) return { ok: false, message: '要检查的文字是空的' }
            const found = scan(s, currentRules())
            if (!found.length) return { ok: true, message: '没命中任何禁用措辞，可以发。' }
            const lines = found.map((f) => {
              const tag = f.level === 'block' ? '禁用' : '注意'
              return `- [${tag}] ${f.label}：「${f.hits[0]}」${f.count > 1 ? ` 出现 ${f.count} 次` : ''}`
            })
            const hasB = hasBlock(found)
            const fixed = hasB ? scrub(s, found.filter((f) => f.level === 'block')) : null
            return {
              ok: !hasB,
              message: [
                hasB ? '有问题，别这么发：' : '有点味道，不算硬禁：',
                ...lines,
                fixed && fixed.changed ? `\n删掉那些措辞之后是：\n${fixed.text}` : '',
              ].filter(Boolean).join('\n'),
            }
          },
        }),
        api.defineTool({
          name: 'fishguard_stats',
          description: '看今天犯了几次鱼八股、都是哪种。',
          properties: {},
          execute: async () => {
            const list = load()
            const today = list.filter((r) => r.day === dayKey())
            if (!today.length) return { ok: true, message: '今天还没犯过。' }
            const byLabel = new Map()
            for (const r of today) {
              for (const h of r.hits || []) {
                if (h.level !== 'block') continue
                byLabel.set(h.label, (byLabel.get(h.label) || 0) + 1)
              }
            }
            const rows = [...byLabel.entries()].sort((a, b) => b[1] - a[1])
            return {
              ok: true,
              message: [
                `今天命中 ${today.length} 次，其中 ${today.filter((r) => r.blocked).length} 次是禁用的：`,
                ...rows.map(([label, n]) => `- ${label}：${n} 次`),
              ].join('\n'),
            }
          },
        }),
      ]
    })

    // ---------- 规则：让她知道有这么个东西 ----------
    api.rule(() => {
      if (!api.settings().enabled) return ''
      return [
        '你说的话发出去之前会被扫一遍：客服腔、「我认」、说实话、首先其次这类会被删掉。',
        '写完拿不准就先调 fishguard_check 自查，别等被删。',
        '「我认」是明令禁止的，一次都别用。',
      ].join('\n')
    })

    // ---------- 命令 ----------
    api.command({
      name: '八股',
      aliases: ['fishguard', '自查'],
      desc: '检查一段话：/八股 这我认，说实话有点难',
      run: async (arg) => {
        if (!api.settings().enabled) return '鱼八股自检是关的'
        const s = String(arg || '').trim()
        if (!s) {
          const list = load()
          const today = list.filter((r) => r.day === dayKey())
          return `今天命中 ${today.length} 次，其中 ${today.filter((r) => r.blocked).length} 次是禁用的。\n检查一段话：/八股 要检查的文字`
        }
        const found = scan(s, currentRules())
        if (!found.length) return '没命中任何禁用措辞。'
        const lines = found.map((f) => `- [${f.level === 'block' ? '禁用' : '注意'}] ${f.label}：「${f.hits[0]}」`)
        const fixed = hasBlock(found) ? scrub(s, found.filter((f) => f.level === 'block')) : null
        return [lines.join('\n'), fixed?.changed ? `\n删掉之后：\n${fixed.text}` : ''].filter(Boolean).join('\n')
      },
    })

    // ---------- 面板接口 ----------
    api.route('/state', async () => {
      const list = load()
      const today = list.filter((r) => r.day === dayKey())
      return {
        ok: true,
        enabled: api.settings().enabled,
        mode: api.settings().mode,
        todayHits: today.length,
        todayBlocked: today.filter((r) => r.blocked).length,
        rules: currentRules().length,
        total: list.length,
      }
    })

    api.route('/hits', async (req) => {
      const url = String(req?.url || '')
      const n = Number(new URLSearchParams(url.split('?')[1] || '').get('n')) || 30
      return { ok: true, list: [...load()].reverse().slice(0, n) }
    })

    api.route('/check', async (req) => {
      const url = String(req?.url || '')
      const q = new URLSearchParams(url.split('?')[1] || '').get('q') || ''
      const found = scan(q, currentRules())
      return { ok: true, found, clean: !hasBlock(found) }
    })

    log.info(`鱼八股自检启动：${currentRules().length} 条规则，模式 ${api.settings().mode}`)

    return {
      scan: (text) => scan(text, currentRules()),
      scrub,
      rules: () => currentRules(),
      stats: () => {
        const list = load()
        const today = list.filter((r) => r.day === dayKey())
        return { todayHits: today.length, todayBlocked: today.filter((r) => r.blocked).length, total: list.length }
      },
    }
  },
}
