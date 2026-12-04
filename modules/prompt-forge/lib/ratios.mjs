// 画幅比例表：主流二次元用的那几档，以及这条生图链路实际给得出来的尺寸。
// 只给建议，不改提示词骨架——比例归比例，构图归构图。

export const RATIOS = {
  '1:1': {
    key: '1:1',
    label: '方图',
    use: '头像、表情、立绘首图',
    shape: 'square',
    size: '1024x1024',
    scaffold: 'normal',
    note: '',
  },
  '3:4': {
    key: '3:4',
    label: '竖图（偏短）',
    use: '半身、竖版插画、卡面',
    shape: 'portrait',
    size: '768x1024',
    scaffold: 'normal',
    note: '',
  },
  '2:3': {
    key: '2:3',
    label: '竖图（主流）',
    use: '全身立绘、Pixiv 主流、这条链的默认',
    shape: 'portrait',
    size: '1024x1536',
    scaffold: 'normal',
    note: '',
  },
  '9:16': {
    key: '9:16',
    label: '手机竖屏',
    use: '手机壁纸、竖屏短视频封面',
    shape: 'portrait',
    size: '1024x1536',
    scaffold: 'normal',
    note: '这条链路没有精确的 9:16，最接近的是 1024x1536（2:3），出来会比 9:16 宽一点。',
  },
  '4:3': {
    key: '4:3',
    label: '横图（偏方）',
    use: '场景、双人、室内',
    shape: 'landscape',
    size: '1024x768',
    scaffold: 'normal',
    note: '最容易把全身人画扁的一档，放全身立姿要小心。',
  },
  '3:2': {
    key: '3:2',
    label: '横图（主流）',
    use: '场景、横构图、双人',
    shape: 'landscape',
    size: '1536x1024',
    scaffold: 'normal',
    note: '',
  },
  '16:9': {
    key: '16:9',
    label: '宽幅',
    use: '壁纸、动画截图、风景',
    shape: 'wide',
    size: '1536x864',
    scaffold: 'wallpaper',
    note: '走横幅骨架：全身入画、人小、比例锁，不写浅景深。',
  },
  '21:9': {
    key: '21:9',
    label: '宽银幕',
    use: '氛围图、电影感',
    shape: 'wide',
    size: '1536x864',
    scaffold: 'wallpaper',
    note: '这条链路没有 21:9，只能用 16:9 的 1536x864，出来没银幕那么宽。',
  },
}

// 中文叫法 → 比例
const ALIASES = [
  [/方图|正方形|头像|square/iu, '1:1'],
  [/九比十六|竖屏|手机壁纸/iu, '9:16'],
  [/四比三/iu, '4:3'],
  [/三比二|横图|横版/iu, '3:2'],
  [/十六比九|宽幅|横幅|壁纸|wide/iu, '16:9'],
  [/二十一比九|银幕|电影/iu, '21:9'],
  [/三比四|半身/iu, '3:4'],
  [/二比三|竖图|竖版/iu, '2:3'],
]

/** 认比例：'2:3' / '2：3' / '竖图' / '16:9' 都行；认不出给 null。 */
export function resolveRatio(text) {
  const raw = String(text || '').trim()
  if (!raw) return null
  const m = /^(\d{1,2})\s*[:：xX*]\s*(\d{1,2})$/u.exec(raw)
  if (m) {
    const key = `${m[1]}:${m[2]}`
    return RATIOS[key] || null
  }
  for (const [re, key] of ALIASES) if (re.test(raw)) return RATIOS[key]
  return null
}

/** 给她的那张表，命令和面板都能直接用。 */
export function ratioTable() {
  return Object.values(RATIOS).map((r) => `${r.key.padEnd(5)} ${r.label}｜${r.use}${r.note ? '｜' + r.note : ''}`).join('\n')
}
