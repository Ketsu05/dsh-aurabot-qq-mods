// 难姿势模板库。
// 只描述肢体位置和构图，不写情色内容；目的是让模型知道"谁在哪、腿往哪放"，
// 从而少出多一个人、多一条腿、关节反折这类错。
//
// 字段：
//   id      英文键，命令和工具都用它
//   name    中文名，用户怎么说就记什么
//   aliases 别名（用户可能说的说法）
//   people  画面里应该几个人，这是人数锁
//   framing 构图：谁在哪、镜头高度、画面占比
//   limbs   肢体：每个关节/四肢怎么放，写死
//   negative 负面词：防多人、防多肢、防交融
//   checks  出图后的自查项，一行一条

export const POSES = [
  {
    id: 'straddle-hug',
    name: '跨坐抱抱',
    aliases: ['跨坐', '跨坐抱', '面对面跨坐', '坐腿上'],
    people: 2,
    framing:
      '两人都完整入画，坐在同一张椅面或床沿上；正面略偏十五度，镜头与坐姿的胸口同高；两人合计占画面高度的七成，重心在画面下半部；上方留白，不切开头顶。',
    limbs:
      'A 面朝镜头、跨坐在 B 大腿上，两腿分开落在 B 身体两侧、膝盖朝外、小腿垂到 B 身后；A 两臂环住 B 的脖子。B 面对镜头背向、只露侧后，一手托住 A 的后腰、一手扶在 A 的肩胛上；B 的两条腿在 A 身后并拢、只从两侧露出小腿。两人的躯干是分开的两块体积，不粘连、不穿插。',
    negative:
      'three people, extra person, duplicated body, extra limbs, three legs, merged legs, fused torso, twisted neck, broken spine, overlapping faces, floating limbs',
    checks: [
      '画面里是不是只有两个人？多数一张是一具多出来的躯干。',
      'A 的两条腿是不是各有膝盖和脚？B 的腿只在 A 身后露小腿，不该再长出第三条。',
      '两人的躯干交界处有没有糊成一片？要有明确的遮挡边。',
      '脸是不是各一张、没有叠在一起？',
    ],
  },
  {
    id: 'knee-clamp',
    name: '膝盖夹胯',
    aliases: ['夹胯', '膝盖夹', '跪坐夹', '正面跪坐'],
    people: 2,
    framing:
      '两人前后贴近，正面视角，镜头与跪姿的腰同高；B 跪坐在后、A 站在前；两人合计占画面高度的八成，脚和膝盖都要完整入画。',
    limbs:
      'B 跪坐，两膝并拢夹住 A 的胯两侧，脚背贴地、脚尖朝后；B 双手扶住 A 的胯或大腿外侧。A 站直，双腿并拢，两臂自然垂在身侧或扶着 B 的头侧。两个人的腿是两套独立的肢体：B 的膝盖在 A 的胯两侧，A 的腿从 B 的膝间穿出，不许把两套腿画成一套。',
    negative:
      'three people, extra person, merged legs, fused knees, extra limbs, four legs, twisted knees, backward knees, overlapping bodies, floating feet',
    checks: [
      'B 的膝盖是不是在 A 的胯两侧、而不是长在 A 身上？',
      '一共四条腿还是五条腿？多一条就是糊了。',
      '膝盖弯折方向对不对？不能往后反折。',
      '两人的脚是不是都有着落？不能有悬空的脚。',
    ],
  },
  {
    id: 'back-hug',
    name: '背后抱',
    aliases: ['背抱', '背后抱', '从后面抱'],
    people: 2,
    framing:
      'B 站在 A 身后贴身环抱，正面视角；A 完整入画，B 只露肩、手臂和一部分头；两人合计占画面高度的八成，重心居中。',
    limbs:
      'A 站直、双手自然垂着；B 的两条手臂从 A 的肩下或腰间绕到前面，双手在 A 的身前交叠；B 的下巴靠近 A 的肩侧，但两张脸都完整、不叠在一起。B 的两条腿在 A 身后，只从两侧露出一点。',
    negative:
      'three people, extra person, extra arms, third arm, merged arms, fused faces, overlapping faces, extra limbs, floating hands',
    checks: [
      '一共两条手臂绕过来，还是三条？第三条就是多出来的。',
      '两张脸是不是分开的？',
      '交叠的手有没有画出多根手指或两只右手？',
    ],
  },
  {
    id: 'bridal-carry',
    name: '公主抱',
    aliases: ['公主抱', '横抱', '抱着走'],
    people: 2,
    framing:
      'A 被横抱，正面略侧；B 站立承重、重心在支撑腿上；两人整体横向占画面宽度的七成，A 的头和脚都完整入画。',
    limbs:
      'B 站着，一手托 A 的背、一手托 A 的膝弯；B 的承重腿在后、另一条腿略前，重心垂线落在后脚。A 横躺在 B 的双臂上，头靠在 B 的肩侧，两腿垂下、膝盖微屈，一只手可以搭在 B 的肩上。A 的身体是一整条横线，不折成两段。',
    negative:
      'three people, extra person, extra limbs, merged bodies, broken spine, folded body, floating legs, four legs, twisted torso',
    checks: [
      'B 的脚是不是踩在地上的、重心压得住？',
      'A 的头、躯干、腿是不是一条完整的横线，中间没打折？',
      '托背和托膝的手是不是各一只，没多出第三只？',
    ],
  },
  {
    id: 'lap-pillow',
    name: '膝枕',
    aliases: ['膝枕', '躺腿上', '枕头躺'],
    people: 2,
    framing:
      'A 横躺在 B 的腿上，B 坐着，侧四十五度视角；两人整体占画面宽度的七成，A 的头在画面中段、B 的膝盖在 A 头下。',
    limbs:
      'B 盘腿或并腿坐着，双手轻放在 A 的头发或肩上；B 的膝盖在 A 的脑后托住。A 侧躺，身体伸直，一只手放在自己身侧或 B 的膝上，两条腿并拢、膝盖微屈。A 的头不能悬空，必须压在 B 的膝上。',
    negative:
      'three people, extra person, floating head, disconnected head, extra limbs, merged bodies, broken neck, four legs',
    checks: [
      'A 的头是不是真的压在 B 的膝上？不能悬着。',
      'A 的脖子和躯干是不是连着的？',
      'B 的腿在 A 头下，A 的腿在画面另一头，别混在一起。',
    ],
  },
  {
    id: 'back-to-back',
    name: '背靠背',
    aliases: ['背靠背', '背对背坐'],
    people: 2,
    framing:
      '两人背靠背坐着或站着，正侧面视角；两个人各占画面高度的一半，都在画框内完整。',
    limbs:
      '两人背对背贴合，脊柱平行、不穿插；各自的腿朝相反方向伸直或垂着；手臂各放各的，不交叠。肩膀高度要一致，不能一高一低差半个头。',
    negative:
      'three people, extra person, merged backs, fused spines, extra limbs, four legs, twisted torsos, overlapping heads',
    checks: [
      '两个后背是不是各自一条线、没融在一起？',
      '肩膀是不是差不多高？',
      '腿的方向是不是相反的、没有交叉？',
    ],
  },
  {
    id: 'side-embrace',
    name: '侧卧相拥',
    aliases: ['侧卧', '抱睡', '侧躺抱'],
    people: 2,
    framing:
      '两人侧躺相向、正侧面视角；共享同一条水平线，占画面宽度八成；枕头和被子只做环境，不盖住身体结构。',
    limbs:
      '两人脸对脸侧躺，头各在一个枕头上、不叠；手臂一条在上环住对方，一条垫在头下；各人的腿并拢微屈，膝盖交错但不融成一条；被子只盖到腰以下。',
    negative:
      'three people, extra person, merged bodies, fused heads, extra limbs, four legs, twisted necks, overlapping faces',
    checks: [
      '两张脸是不是各在一个位置、没叠？',
      '四只手是不是都数得出来？',
      '被子下面能看出两条腿还是糊成一团？',
    ],
  },
  {
    id: 'face-to-face-sit',
    name: '对视坐',
    aliases: ['对视', '面对面坐', '对坐'],
    people: 2,
    framing:
      '两人面对面坐着、正面略侧视角；两个人的头在同一高度，各占画面高度的一半；中间留一条空隙，两个人的轮廓不重叠。',
    limbs:
      '两人对坐，各自盘腿或并腿；上身微微前倾，视线对在同一条水平线上；手各放在自己的膝上或撑在身后。两人的膝盖可以靠近，但必须有清楚的边界。',
    negative:
      'three people, extra person, merged bodies, fused knees, extra limbs, four legs, overlapping heads, twisted neck',
    checks: [
      '两个人的轮廓中间是不是有一条缝？',
      '头的高度是不是齐的？',
      '膝盖交叠的地方有没有分出两条边界？',
    ],
  },
]

const NAME_INDEX = new Map()
for (const pose of POSES) {
  NAME_INDEX.set(pose.name, pose)
  NAME_INDEX.set(pose.id, pose)
  for (const alias of pose.aliases) NAME_INDEX.set(alias, pose)
}

/** 精确名或别名命中；没有就返回 null。 */
export function findPose(query) {
  const q = String(query || '').trim()
  if (!q) return null
  if (NAME_INDEX.has(q)) return NAME_INDEX.get(q)
  // 模糊：用户可能说了长句，比如「我要跨坐抱抱那种」
  for (const [name, pose] of NAME_INDEX) {
    if (q.includes(name)) return pose
  }
  return null
}

export function listPoses() {
  return POSES.map((pose) => ({ id: pose.id, name: pose.name, people: pose.people }))
}

export function poseNames() {
  return POSES.map((pose) => pose.name).join('、')
}
