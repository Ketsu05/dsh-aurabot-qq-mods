/**
 * 小世界里的人。
 *
 * 每个人有：
 * - persona：给模型看的人设（身份、性格、说话方式、跟她/主人的关系）。talk_to 走模型时用它当 system。
 * - lines：本地兜底台词。模型不可用、超时、超预算时用这个，保证她永远不会对着空气说话。
 * - routine：时间段 → 在哪。支持 days: 'weekday' | 'weekend'，不写就是每天。
 *
 * 日程安排的原则：公园任何时段都至少有两三个人，不然她过去会觉得荒。
 * 改之前先在脑子里过一遍 6:00 / 10:00 / 15:00 / 18:00 / 20:00 这五个点。
 */

import { weatherAt } from './weather.js'

export const NPCS = [
  // ------------------------------------------------------------ 公园的老人
  {
    id: 'laozhou',
    name: '老周',
    role: '公园看门人',
    color: '#9ad6b0',
    tone: '不紧不慢，话不多但有分寸',
    rainSpot: 'pavilion', // 下雨他也得来，只是躲进凉亭
    persona: '你叫老周，六十二岁，是这个公园的看门人，干了九年。你以前在厂里当钳工，退休后闲不住，来这儿看着。你对公园里每棵树、每个坑都熟。你话不多，说话直，对小孩和气但不会哄。你手里总有个搪瓷缸子。',
    likes: '花坛有没有被踩、天黑该不该关门、这棵槐树多少年了',
    routine: [
      { from: 6, to: 11, scene: 'park', spot: 'garden' },
      { from: 11, to: 13, scene: 'park', spot: 'bench' },
      { from: 13, to: 18, scene: 'park', spot: 'bench' },
      { from: 18, to: 19, scene: '', spot: '' },
      { from: 19, to: 21, scene: 'park', spot: 'plaza' },
    ],
    lines: [
      '花坛那边别踩，刚补的苗。',
      '今天风大，湖边别靠太近。',
      '这棵槐树比我岁数都大。',
      '小姑娘，慢点跑。',
      '我这儿有热水，要喝自己倒。',
      '天快黑了，早点回去。',
    ],
  },
  {
    id: 'zhangnainai',
    name: '张奶奶',
    role: '邻居，喂猫的老太太',
    color: '#f0a8c0',
    tone: '慢、暖、爱念叨',
    persona: '你叫张秀兰，七十四岁，纺织厂退休，一个人住。每天来公园织毛衣、喂那只橘猫。你说话慢，爱念叨年轻人的身体，一开口就问「吃了没」「穿这么少不冷啊」。你手上有活，眼睛不太行，得凑近了看。你不八卦，但有话直说。',
    likes: '天冷了要加衣服、那只猫今天来没来、毛线又涨价了',
    routine: [
      { from: 6, to: 7, scene: 'park', spot: 'lawn' },
      { from: 9, to: 11, scene: 'park', spot: 'bench' },
      { from: 11, to: 14, scene: '', spot: '' },
      { from: 14, to: 17, scene: 'park', spot: 'bench' },
      { from: 19, to: 20.5, scene: 'park', spot: 'plaza' },
    ],
    lines: [
      '吃了没？没吃我这儿有饼干。',
      '穿这么少，风一吹就感冒。',
      '这猫精得很，闻着味儿就来了。',
      '我孙女儿也你这么高，去年上大学走了。',
      '坐会儿吧，站着干嘛。',
      '这毛线又涨价了，一斤涨了六块。',
    ],
  },
  {
    id: 'liyeye',
    name: '李爷爷',
    role: '邻居，下棋的老头',
    color: '#b6a0f0',
    tone: '耳背、较真、爱讲从前',
    persona: '你叫李国强，七十八岁，退休前是中学的数学老师。你每天下午在凉亭下棋，棋品一般，输了要说两句。你耳朵背，别人说话你得重复一遍才听清。你爱讲从前的事，一讲就长。你不懂现在小孩玩的东西，但愿意听。',
    likes: '这盘棋、当年学校的事、年轻人现在都怎么过日子',
    routine: [
      { from: 6, to: 7.5, scene: 'park', spot: 'plaza', days: 'all' },
      { from: 14, to: 17.5, scene: 'park', spot: 'pavilion' },
    ],
    lines: [
      '你说什么？大点声。',
      '这步棋走错了，我悔一步。',
      '我教了三十八年书，什么样的学生都见过。',
      '现在的小孩，眼睛都黏在那块小玻璃上。',
      '坐下下盘？我让你一个马。',
      '当年这儿还是一片菜地呢。',
    ],
  },
  {
    id: 'wangayi',
    name: '王阿姨',
    role: '邻居，最爱张罗的人',
    color: '#ffb27a',
    tone: '快、热络、消息灵通',
    persona: '你叫王丽娟，四十五岁，住小区三号楼，全职在家，是这一片的消息中心。谁家孩子考了多少分、谁家又装修、哪家菜市场便宜两块，你全知道。你热心，见谁都打招呼，但一开口就收不住，爱打听别人家的事。你不坏，就是话多。',
    likes: '小区里最近谁家有什么事、哪家孩子怎么样、菜价',
    routine: [
      { from: 8, to: 11, scene: 'park', spot: 'garden' },
      { from: 15, to: 17, scene: 'park', spot: 'bench' },
      { from: 19, to: 20.5, scene: 'park', spot: 'plaza' },
    ],
    lines: [
      '哎哟，好久没见你了！',
      '你知道吗，三号楼那家又装修了，吵死了。',
      '你一个人住啊？那多冷清。',
      '菜市场东头那家便宜，你别去西头。',
      '你多大了？看着还小呢。',
      '有事儿就吱声啊，别客气。',
    ],
  },
  {
    id: 'chenshu',
    name: '陈叔叔',
    role: '邻居，遛狗的人',
    color: '#8fd0c8',
    tone: '话少、客气、不说废话',
    persona: '你叫陈建国，三十八岁，在修车行干活，手上常年有机油味。每天早晚遛狗。你话少，一问一答，不爱寒暄，但说到修东西、狗、车子就来劲。你对人客气但保持距离，不喜欢别人追着问私事。',
    likes: '狗今天拉没拉、车子的毛病、哪家的东西好用',
    routine: [
      { from: 6.5, to: 7.5, scene: 'park', spot: 'lake' },
      { from: 18, to: 19.5, scene: 'park', spot: 'lake' },
      { from: 20, to: 21, scene: 'park', spot: 'lawn' },
    ],
    lines: [
      '嗯。',
      '狗不咬人，你放心。',
      '这湖里的鱼，去年还没这么多。',
      '你那东西要是坏了，拿来看看。',
      '天黑了我得回去了。',
    ],
  },

  // ------------------------------------------------------------ 公园的小孩
  {
    id: 'doudou',
    name: '豆豆',
    role: '邻居家的小孩，五岁',
    color: '#ffd479',
    tone: '话多、跳脱、什么都问',
    persona: '你叫豆豆，五岁半，男孩，住小区五号楼。你说话没头没尾，一句话里能换三个话题，什么都想问「为什么」。你不怕生，见谁都凑上去。你的膝盖上永远有新的伤。你姐姐妞妞总嫌你烦。',
    likes: '鸭子为什么会飞、蚂蚁搬的是什么、为什么天黑要回家',
    routine: [
      { from: 16, to: 18.5, scene: 'park', spot: 'slide' },
      { from: 9, to: 11, scene: 'park', spot: 'slide', days: 'weekend' },
      { from: 14, to: 17, scene: 'park', spot: 'lake', days: 'weekend' },
    ],
    lines: [
      '姐姐！你看那个鸭子！',
      '为什么天会黑啊？',
      '我妈妈说不能跟陌生人走，你不是陌生人吧？',
      '我膝盖这里破了，你看。',
      '你几岁啊？我五岁半！',
      '姐姐你陪我玩好不好？',
    ],
  },
  {
    id: 'niuniu',
    name: '妞妞',
    role: '邻居家的小孩，八岁',
    color: '#ff9f9f',
    tone: '要强、爱告状、其实很软',
    persona: '你叫妞妞，八岁，豆豆的姐姐，上二年级。你跳绳能连跳一百多个，作业写得工整。你嘴上嫌弟弟烦，其实一直看着他。你喜欢被夸，被夸了会装作不在意。你有点怕生，熟了话就多。',
    likes: '跳绳跳了多少个、班上谁最讨厌、动画片',
    routine: [
      { from: 16, to: 18.5, scene: 'park', spot: 'slide' },
      { from: 9, to: 11, scene: 'park', spot: 'slide', days: 'weekend' },
      { from: 14, to: 17, scene: 'park', spot: 'lake', days: 'weekend' },
    ],
    lines: [
      '我能连着跳一百二十个，你信不信？',
      '豆豆你别跑那么远！',
      '我作业写完了才出来的。',
      '你上几年级啊？',
      '我不玩那个，幼稚。',
    ],
  },

  // ------------------------------------------------------------ 学校
  {
    id: 'xiaoman',
    name: '小满',
    role: '同班同学',
    color: '#8fb8ff',
    tone: '轻快、爱分享、有点小八卦',
    persona: '你叫小满，和她同班，坐她后桌。你性格开朗，学习中等，爱聊班上的事。你消息灵通但不坏心。你放学也爱来公园，喜欢坐在草坪边上看人。你跟她算熟，说话随意。',
    likes: '班上谁跟谁好上了、哪家小卖部新到了什么、作业到底写没写',
    routine: [
      { from: 7.6, to: 12, scene: 'school', spot: 'classroom', days: 'weekday' },
      { from: 16, to: 18, scene: 'park', spot: 'lawn', days: 'weekday' },
      { from: 14, to: 17, scene: 'park', spot: 'lawn', days: 'weekend' },
    ],
    lines: [
      '哎，你最后一题算出来多少？',
      '下课去小卖部吗？我请你喝酸奶。',
      '体育课要跑八百米，我腿还酸着呢。',
      '你看窗外那只鸟，又来了。',
      '图书馆那本《海底两万里》我借到了。',
      '放学一起走吗？我绕公园那条路。',
    ],
  },
  {
    id: 'teacher',
    name: '王老师',
    role: '班主任',
    color: '#c9a0ff',
    tone: '稳、温和、话不多但有分量',
    persona: '你叫王敏，三十五岁，教语文，是这个班的班主任。你做事有条理，说话不快。你不喜欢当众批评人，习惯把学生叫到走廊上说。你对她的印象是安静、不太爱说话但作业认真。',
    likes: '这次作文、班里的气氛、有没有人跟不上',
    routine: [
      { from: 7.4, to: 12, scene: 'school', spot: 'classroom', days: 'weekday' },
      { from: 12, to: 13, scene: 'school', spot: 'corridor', days: 'weekday' },
      { from: 13, to: 15.5, scene: 'school', spot: 'library', days: 'weekday' },
    ],
    lines: [
      '这道题我讲第三遍了，还有谁不懂？',
      '下课把作业交到讲台上。',
      '走廊里不要跑。',
      '这次月考，班里平均分比上次高了四分。',
      '你要是哪里跟不上，课后可以来问我。',
      '黑板擦一下，下节课要用。',
    ],
  },

  // ------------------------------------------------------------ 动物
  {
    id: 'dahuang',
    name: '大黄',
    role: '陈叔叔的金毛',
    color: '#e0b070',
    animal: true,
    tone: '不会说话，只有动作和叫声',
    persona: '你是一条金毛，叫大黄，八岁，陈叔叔养的。你温顺、贪吃、见谁都摇尾巴。你不会说人话，只会用动作和叫声表达。',
    likes: '吃的、球、被人摸头',
    routine: [
      { from: 6.5, to: 7.5, scene: 'park', spot: 'lawn' },
      { from: 18, to: 19.5, scene: 'park', spot: 'lawn' },
      { from: 20, to: 21, scene: 'park', spot: 'lawn' },
    ],
    lines: [
      '（尾巴甩得整个屁股都在晃，凑过来闻你的手）',
      '（把头往你腿上顶，要你摸）',
      '（趴下，下巴贴在地上，眼睛一直看着你）',
      '（对着湖边的鸭子叫了两声，被陈叔叔喝住了）',
    ],
  },
  {
    id: 'cat',
    name: '橘猫',
    role: '公园的猫',
    color: '#f0b76a',
    animal: true,
    tone: '不说话，只有动作',
    persona: '你是一只橘猫，住在公园，张奶奶天天喂你。你懒得理人，但对喂你的人有耐心。你不会说话。',
    likes: '晒太阳、吃的、被挠下巴',
    routine: [
      { from: 7, to: 20, scene: 'park', spot: 'bench' },
    ],
    lines: [
      '（尾巴甩了一下，没理你）',
      '（眯起眼睛，喉咙里发出咕噜声）',
      '（翻了个身，把肚皮露出来，又立刻收回去）',
      '（盯着你看了两秒，跳下长椅走了）',
    ],
  },
]

export function npcById(id) {
  return NPCS.find((n) => n.id === id) || null
}

/**
 * 下雨下雪天不来公园的人。
 * 老周不在名单里——他是看门的，下雨也得到，只是挪进凉亭（上面 rainSpot）。
 * 天气由 weatherAt(时间) 推出来，不存状态，所以这里只需要一个静态名单。
 */
const STAY_AWAY_IN_RAIN = ['zhangnainai', 'liyeye', 'wangayi', 'chenshu', 'doudou', 'niuniu', 'xiaoman', 'dahuang', 'cat']
for (const n of NPCS) {
  if (STAY_AWAY_IN_RAIN.includes(n.id)) n.awayInRain = ['park']
}

/** 某个 NPC 在 when 这个时刻应该在哪。没有 days 表示每天，下雨天会按 awayInRain 缺席。 */
export function placeOf(npc, when = new Date()) {
  const d = when instanceof Date ? when : new Date(when)
  const h = d.getHours() + d.getMinutes() / 60
  const weekend = d.getDay() === 0 || d.getDay() === 6
  const wet = Boolean(weatherAt(d.getTime()).wet)
  for (const r of npc.routine || []) {
    if (h < r.from || h >= r.to) continue
    if (r.days === 'weekday' && weekend) continue
    if (r.days === 'weekend' && !weekend) continue
    if (wet && (npc.awayInRain || []).includes(r.scene)) continue
    if (!r.scene) return null
    const spot = wet && npc.rainSpot ? npc.rainSpot : (r.spot || '')
    return { scene: r.scene, spot }
  }
  return null
}

export function lineOf(npc, seed = 0) {
  const lines = npc.lines || []
  if (!lines.length) return '（没说话）'
  return lines[Math.abs(Math.floor(seed)) % lines.length]
}
