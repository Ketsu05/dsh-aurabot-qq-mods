// 姿势约束与人体校验 · 入口。
// 只做定义和接线：模板在 lib/poses.mjs，渲染在 lib/prompt.mjs，远程校验在 lib/vision.mjs。
/** @type {import('../aurabot').AurabotModule} */
import { POSES, findPose, listPoses, poseNames } from './lib/poses.mjs'
import { renderChecklist, renderPoseHint, renderPoseList, renderPosePrompt, renderRule } from './lib/prompt.mjs'
import { readEndpoint, validatePose } from './lib/vision.mjs'

const HELP = [
  '姿势约束：',
  '/姿势 —— 看姿势库',
  '/姿势 跨坐抱抱 —— 出这一套构图和肢体约束',
  '/姿势 列表 —— 只列名字',
  '/姿势 校验 跨坐抱抱 https://…/a.png —— 调姿态服务数人数（要先配地址）',
].join('\n')

export default {
  id: 'pose-guard',
  name: '姿势约束与人体校验',
  version: '0.1.0',
  api: 1,
  description: '难姿势的构图/肢体约束模板，附人数锁与负面词；可选接远程姿态检测做回查。',
  defaults: {
    enabled: true,
    poseEndpoint: '',
    timeoutMs: 15000,
  },
  settings: [
    { key: 'enabled', label: '启用', type: 'switch', hint: '关掉后不再往上下文塞姿势提示，命令照常可用' },
    {
      key: 'poseEndpoint',
      label: '姿态服务地址',
      type: 'text',
      hint: '留空＝不联网，只做本地约束。填了才会把图片地址 POST 过去数人数',
      placeholder: 'https://…/pose/check',
    },
    { key: 'timeoutMs', label: '校验超时（毫秒）', type: 'number', min: 1000, max: 60000, step: 1000 },
  ],
  navGroup: 'market',

  setup(api) {
    const settings = () => api.settings()
    const enabled = () => settings().enabled !== false

    // 真读一次插件配置：告诉用户这条生图链路有没有挂 ControlNet，
    // 没挂的话纯提示词约束就更容易崩。这也是 plugin-config 声明的实际用途。
    function controlnetReady() {
      let cfg = null
      try {
        cfg = api.config()
      } catch {
        cfg = null
      }
      const imageGen = cfg?.imageGen
      if (!imageGen || typeof imageGen !== 'object') return { known: false, ready: false, hint: '读不到生图配置' }
      const text = JSON.stringify(imageGen).toLowerCase()
      const ready = text.includes('controlnet') || text.includes('openpose') || text.includes('lineart')
      return { known: true, ready, hint: ready ? '生图链路里能看到 ControlNet 配置' : '生图配置里没看到 ControlNet / openpose 字样，纯文字约束会更吃力' }
    }

    function describePose(pose) {
      const blocks = [renderPosePrompt(pose), renderChecklist(pose)]
      const cn = controlnetReady()
      blocks.push(`【链路检查】${cn.hint}。`)
      return blocks.join('\n\n')
    }

    // ---- 命令 ----
    api.command({
      name: '姿势',
      aliases: ['pose-guard'],
      desc: '查难姿势的构图和肢体约束',
      async run(arg) {
        const text = String(arg || '').trim()
        if (!text) {
          return [`姿势库：${renderPoseList(POSES)}`, '', HELP].join('\n')
        }
        if (text === '列表') return renderPoseList(POSES)

        const check = text.match(/^校验\s+(\S+)\s+(\S+)$/)
        if (check) {
          const [, poseName, imageUrl] = check
          const pose = findPose(poseName)
          if (!pose) return `没有「${poseName}」这个姿势。现有：${poseNames()}`
          const endpoint = readEndpoint(settings())
          if (!endpoint) return '姿态服务地址没配，跳过校验。在面板「姿势约束与人体校验」里填地址再试。'
          const result = await validatePose(imageUrl, pose, { endpoint, timeoutMs: settings().timeoutMs })
          const lines = [result.message]
          if (result.issues?.length) lines.push(...result.issues.map((i) => `- ${i}`))
          if (result.ok) lines.push('', renderChecklist(pose))
          return lines.join('\n')
        }

        const pose = findPose(text)
        if (!pose) return `没认出来。现有：${poseNames()}`
        return describePose(pose)
      },
    })

    // ---- 工具 ----
    api.tool(() =>
      api.defineTool({
        name: 'pose_guard_lookup',
        description: '查难姿势（跨坐抱抱、膝盖夹胯、背后抱、公主抱、膝枕、背靠背、侧卧、对视坐）的构图约束、肢体约束、人数锁和负面词。画双人或贴身姿势前必须先用它。',
        properties: {
          pose: { type: 'string', description: '姿势名，比如「跨坐抱抱」' },
        },
        required: ['pose'],
        execute: async ({ pose: name }) => {
          const pose = findPose(name)
          if (!pose) return { ok: false, message: `姿势库里没有「${name}」。现有：${poseNames()}` }
          return { ok: true, message: describePose(pose) }
        },
      }),
    )

    // ---- 上下文提示 ----
    // 只在开着、且这一轮像是要画双人姿势时塞一行；不猜就退化成通用提示。
    api.context(({ queryText } = {}) => {
      if (!enabled()) return ''
      const q = String(queryText || '')
      const hit = POSES.find((pose) => q.includes(pose.name) || pose.aliases.some((a) => q.includes(a)))
      if (hit) return renderPoseHint(hit)
      return ''
    })

    api.rule(() => renderRule())

    return {
      poses: () => listPoses(),
      lookup: (name) => {
        const pose = findPose(name)
        return pose ? { ...pose } : null
      },
      promptFor: (name) => renderPosePrompt(findPose(name)),
      checklistFor: (name) => renderChecklist(findPose(name)),
      validate: (name, imageUrl) => validatePose(imageUrl, findPose(name), {
        endpoint: readEndpoint(settings()),
        timeoutMs: settings().timeoutMs,
      }),
      dispose() {},
    }
  },
}
