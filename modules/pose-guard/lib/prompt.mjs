// 把姿势模板渲染成能直接塞进生图提示词的几段文字，以及给她看的自查清单。
// 纯函数，不改写模板本身。

const HEAD = '【姿势约束 · 照抄不改】'
const PEOPLE_WORD = { 1: '一人', 2: '两人' }

export function peopleLine(pose) {
  const count = Number(pose?.people) || 1
  return `画面里只有 ${count} 个${count === 1 ? '人物' : '人物'}（${PEOPLE_WORD[count] || `${count} 人`}），不多不少。`
}

/** 给生图用的完整约束块：人数 + 构图 + 肢体 + 负面词。 */
export function renderPosePrompt(pose, { maxChars = 1200 } = {}) {
  if (!pose) return ''
  const parts = [
    `【姿势：${pose.name}】`,
    peopleLine(pose),
    `构图：${pose.framing}`,
    `肢体：${pose.limbs}`,
    `负面：${pose.negative}`,
  ]
  const body = parts.join('\n')
  if (body.length <= maxChars) return body
  return `${body.slice(0, Math.max(0, maxChars - 1))}…`
}

/** 给聊天上下文用的一行摘要：只留人数和最容易崩的地方。 */
export function renderPoseHint(pose) {
  if (!pose) return ''
  const first = pose.checks?.[0] || ''
  return `${HEAD}${pose.name}：画面里只有 ${pose.people} 个人；肢体按模板放，别自己改；出图后先数人${first ? `，第一项自查是「${first}」` : ''}。`
}

/** 出图后的自查清单，一行一条。 */
export function renderChecklist(pose) {
  if (!pose) return ''
  const lines = (pose.checks || []).map((item, i) => `${i + 1}. ${item}`)
  return [`【${pose.name} 自查】`, ...lines].join('\n')
}

/** 给她的一条规则：画双人姿势前先查模板。 */
export function renderRule() {
  return '你会用 pose_guard_lookup 查难姿势（跨坐抱抱、膝盖夹胯这类）的构图约束。画双人或贴身姿势之前先查，把返回的「人数、构图、肢体、负面」原文接进提示词，出图后按自查清单数一遍人。不要凭印象写姿势。'
}

/** 模板列表的短说明，给 /姿势 列表 用。 */
export function renderPoseList(poses) {
  if (!poses.length) return '姿势库是空的。'
  return poses.map((pose) => `${pose.name}（${pose.people} 人）`).join('、')
}
