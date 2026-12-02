// 从一句话里认衣服和光。认不出就留空——不编。
// 只做「这句话里明确写了」的抽取，不联想、不补全。

const CLOTH_SRC = '(衬衫|开衫|针织|毛衣|卫衣|夹克|外套|风衣|大衣|校服|制服|襦裙|汉服|旗袍|吊带|背心|T恤|t恤|裙|裤|袜|靴|鞋|围巾)'
// 带 g 的用来逐个找；不带 g 的只用来判断「有没有」，避免 lastIndex 串味
const CLOTH_NOUN = new RegExp(CLOTH_SRC, 'gu')
const CLOTH_ANY = new RegExp(CLOTH_SRC, 'u')
const COLOR_WORD = /(白|黑|灰|藏青|深蓝|浅蓝|蓝|红|酒红|粉|紫|绿|墨绿|米|米色|奶白|驼|棕|咖|银|金|橙|黄|青|杏|裸)/u
const LIGHT_WORD = /(光|灯|阳光|夕|黄昏|逆光|月色|月光)/u
const LIGHT_DIR = /(左|右|上|下|顶|侧|背|前|后|斜|正)/u
// 能往左扩的修饰字：颜色、材质、版型
const MODS = /[白黑灰藏深浅蓝红粉紫绿墨米奶驼棕咖银金橙黄青杏裸色高腰短长薄厚纱毛绒皮牛仔连衣酒直筒阔腿修宽松紧帽袖领兜]/u
// 多字材质：单字扩不出来，单独认
const MATERIALS = ['天鹅绒', '灯芯绒', '雪纺', '亚麻', '毛呢', '丝绒', '针织', '牛仔']

const clean = (text) => String(text || '')
  .replace(/^[，,。.；;、\s]+/u, '')
  .replace(/^穿(着|上)?/u, '')
  .replace(/^换了?(一身|套)?/u, '')
  .trim()

/** 从句子里抠出「白衬衫」这种短名：找到衣服名词，往左扩它的颜色/材质修饰。 */
function pickName(clause) {
  const text = clause
  CLOTH_NOUN.lastIndex = 0
  let m
  while ((m = CLOTH_NOUN.exec(text))) {
    const end = m.index + m[0].length
    let start = m.index
    for (const word of MATERIALS) {
      const at = start - word.length
      if (at >= 0 && text.slice(at, start) === word) {
        start = at
        break
      }
    }
    while (start > 0 && MODS.test(text[start - 1]) && end - (start - 1) <= 14) start -= 1
    const name = clean(text.slice(start, end))
    if (name) return name
  }
  return ''
}

/** 一句话 → 衣服短名；认不出给空串。 */
export function extractOutfit(text) {
  const sentence = String(text || '')
  const clauses = sentence.split(/[，,。；;、\n]/u).map((x) => x.trim()).filter(Boolean)
  const hits = []
  for (const clause of clauses) {
    if (!CLOTH_ANY.test(clause)) continue
    if (!COLOR_WORD.test(clause) && !/穿/u.test(clause)) continue
    const parts = clause.split(/[+＋]/u).map((x) => x.trim()).filter(Boolean)
    for (const part of parts) {
      const name = pickName(part)
      if (name && name.length <= 24) hits.push(name)
    }
  }
  return [...new Set(hits)].join('+')
}

/** 一句话 → 光（方向 + 色温）；没写就空。 */
export function extractLight(text) {
  const sentence = String(text || '')
  const clauses = sentence.split(/[，,。；;、\n]/u).map((x) => x.trim()).filter(Boolean)
  for (const clause of clauses) {
    if (!LIGHT_WORD.test(clause)) continue
    if (!LIGHT_DIR.test(clause) && !/夕|黄昏|逆光|窗|月色|月光/u.test(clause)) continue
    const name = (clause.length > 28 ? clause.slice(0, 28) : clause).replace(/^光[:：]\s*/u, '').trim()
    return name
  }
  return ''
}

/** 从备注里认「作废」「改过」这类，只用于展示，不改变状态。 */
export function noteOf(text) {
  const t = String(text || '')
  if (/作废|作废了|不要了/u.test(t)) return '作废'
  return ''
}
