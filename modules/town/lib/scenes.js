/**
 * 三个场景的地图数据。
 * 坐标是 0-100 的归一化格子，画布按比例缩放，跟屏幕大小无关。
 * props 里的东西只负责「长什么样」，不参与逻辑；spots 才是她能站的地方。
 *
 * 设定要点（改动前先看）：
 * - 家 = 她和主人一起住的地方。客厅、厨房、阳台是共用的；她有自己的房间（private: true）。
 * - 家里没有别的家人。这条要跟 world.js 的 rule 一致，别偷偷加人。
 * - 公园是邻居聚集地，位置要多，否则人多挤在一处。
 * - 学校只上半天（8:00-12:00），位置够用就行，不用铺太满。
 */

export const SCENES = {
  home: {
    name: '家',
    size: { w: 100, h: 66 },
    note: '你和主人一起住的地方',
    spots: [
      {
        id: 'room',
        name: '自己的房间',
        x: 74, y: 42,
        private: true,
        desc: '床、一张堆着东西的书桌、书架、飘窗，飘窗上有个旧靠垫。门上贴着一张便签',
      },
      { id: 'living', name: '客厅', x: 26, y: 40, desc: '沙发、茶几、电视。沙发上有一条毯子，是主人的' },
      { id: 'kitchen', name: '厨房', x: 76, y: 14, desc: '灶台、水槽、冰箱。冰箱上贴着便签和一张超市小票' },
      { id: 'balcony', name: '阳台', x: 14, y: 12, desc: '晾着的衣服、几盆绿萝，能看见楼下的树和一小块天' },
    ],
    props: [
      { t: 'rect', x: 5, y: 5, w: 22, h: 13, label: '阳台' },
      { t: 'rect', x: 62, y: 5, w: 32, h: 18, label: '厨房' },
      { t: 'rect', x: 8, y: 26, w: 46, h: 30, label: '客厅' },
      { t: 'rect', x: 12, y: 42, w: 16, h: 8, label: '沙发' },
      { t: 'rect', x: 33, y: 44, w: 11, h: 6, label: '茶几' },
      { t: 'rect', x: 58, y: 26, w: 38, h: 34, label: '她的房间', accent: true },
      { t: 'rect', x: 62, y: 30, w: 13, h: 9, label: '床' },
      { t: 'rect', x: 84, y: 30, w: 9, h: 10, label: '书桌' },
      { t: 'rect', x: 63, y: 48, w: 20, h: 4, label: '书架' },
      { t: 'rect', x: 78, y: 30, w: 5, h: 5, label: '飘窗' },
    ],
  },
  park: {
    name: '公园',
    size: { w: 100, h: 66 },
    spots: [
      { id: 'lawn', name: '草坪', x: 22, y: 34, desc: '一片草地，边上开着蒲公英。有人在这儿遛狗、打羽毛球' },
      { id: 'bench', name: '长椅', x: 42, y: 44, desc: '几排旧木长椅，背后是一棵很大的老槐树。夏天最凉快的地方' },
      { id: 'lake', name: '湖边', x: 76, y: 40, desc: '小湖，水面有鸭子和倒影。栏杆边总是有人喂鱼' },
      { id: 'garden', name: '花坛', x: 44, y: 14, desc: '一排月季，插着「请勿采摘」的小牌子。有人天天来浇花' },
      { id: 'slide', name: '儿童区', x: 14, y: 16, desc: '铁滑梯、两个秋千、一个沙坑。放学时间全是小孩' },
      { id: 'plaza', name: '小广场', x: 62, y: 56, desc: '一块水泥空地，晚上有人在这儿跳舞，早上有人打太极' },
      { id: 'pavilion', name: '凉亭', x: 72, y: 14, desc: '六角凉亭，石桌上刻着棋盘，常年摆着两副棋子' },
    ],
    props: [
      { t: 'rect', x: 6, y: 8, w: 20, h: 16, label: '儿童区' },
      { t: 'rect', x: 38, y: 8, w: 18, h: 10, label: '花坛' },
      { t: 'rect', x: 62, y: 8, w: 20, h: 12, label: '凉亭' },
      { t: 'circle', x: 46, y: 40, r: 5, label: '槐树' },
      { t: 'rect', x: 34, y: 42, w: 16, h: 5, label: '长椅' },
      { t: 'circle', x: 80, y: 38, r: 11, label: '湖' },
      { t: 'rect', x: 52, y: 52, w: 24, h: 10, label: '小广场' },
      { t: 'circle', x: 24, y: 30, r: 7, label: '' },
      { t: 'circle', x: 12, y: 44, r: 5, label: '' },
    ],
  },
  school: {
    name: '学校',
    size: { w: 100, h: 66 },
    note: '只在上午来，12 点就放学',
    spots: [
      { id: 'classroom', name: '教室', x: 26, y: 24, desc: '黑板、三十张桌子、窗台上摆着几盆多肉' },
      { id: 'corridor', name: '走廊', x: 50, y: 42, desc: '贴满手抄报的走廊，窗户能看见操场' },
      { id: 'playground', name: '操场', x: 24, y: 52, desc: '红色的塑胶跑道，中间是草坪。课间十分钟这里最吵' },
      { id: 'library', name: '图书馆', x: 76, y: 24, desc: '安静，只有翻书声和空调的嗡嗡声' },
    ],
    props: [
      { t: 'rect', x: 10, y: 12, w: 32, h: 18, label: '教室' },
      { t: 'rect', x: 32, y: 38, w: 36, h: 6, label: '走廊' },
      { t: 'rect', x: 10, y: 48, w: 30, h: 12, label: '操场' },
      { t: 'rect', x: 64, y: 12, w: 28, h: 20, label: '图书馆' },
    ],
  },
}

/** 名字 → 场景 id 的松散匹配，方便她/主人说「回家」「去公园」 */
export const SCENE_ALIAS = {
  home: ['家', '回家', '家里', '屋', '房子', '房间', 'home', 'house'],
  park: ['公园', '园子', 'park', '外面', '散步'],
  school: ['学校', '校', '上课', 'school', '教室'],
}

export function findScene(text) {
  const t = String(text || '').trim().toLowerCase()
  if (!t) return null
  if (SCENES[t]) return t
  for (const [id, words] of Object.entries(SCENE_ALIAS)) {
    if (words.some((w) => t === w.toLowerCase() || t.includes(w))) return id
  }
  return null
}

export function findSpot(scene, text) {
  const s = SCENES[scene]
  if (!s) return null
  const t = String(text || '').trim()
  if (!t) return null
  const hit = s.spots.find((p) => p.id === t || p.name === t)
  if (hit) return hit
  return s.spots.find((p) => t.includes(p.name) || p.name.includes(t)) || null
}

export function spotOf(scene, spotId) {
  const s = SCENES[scene]
  if (!s) return null
  return s.spots.find((p) => p.id === spotId) || s.spots[0] || null
}

/** 全场景的位置清单，给她的工具报错时用 */
export function spotList(scene) {
  const s = SCENES[scene]
  if (!s) return ''
  return s.spots.map((p) => `${p.id}（${p.name}）`).join('、')
}
