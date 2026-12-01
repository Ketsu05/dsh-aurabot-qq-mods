// 小世界面板：一行状态 + 事件卡 + 最近一篇日记 + 内嵌世界图。
const { useEffect, useState } = React

return function Panel({ toast }) {
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const r = await call('/state')
      if (r && r.ok) setSt(r)
    } catch (e) {
      setSt(null)
    }
  }
  useEffect(() => { load() }, [])

  const sc = st ? (st.scenes[st.she.scene] || {}) : {}
  const spot = st ? ((sc.spots || []).filter((s) => s.id === st.she.spot)[0] || {}) : {}
  const here = (st && st.here) || []
  const away = st
    ? Object.entries(st.everywhere || {})
        .filter(([id]) => id !== st.she.scene)
        .map(([id, list]) => `${(st.scenes[id] || {}).name}：${list.length ? list.map((x) => x.name).join('、') : '没人'}`)
    : []
  const bonds = ((st && st.bonds) || []).filter((b) => b.level !== '陌生')
  const residents = (st && st.residents) || []
  const diary = (st && st.diary) || []
  const ev = st && st.event

  const pick = async (option) => {
    setBusy(true)
    try {
      const r = await call('/event', { option })
      if (r && r.ok) {
        if (toast) toast(r.message || '选好了')
      } else if (toast) {
        toast((r && r.err) || '没选成')
      }
      await load()
    } finally {
      setBusy(false)
    }
  }

  const writeDiary = async () => {
    setBusy(true)
    try {
      const r = await call('/diary', {})
      if (toast) toast(r && r.ok ? '写好了一篇' : (r && r.err) || '这会儿写不了')
      await load()
    } finally {
      setBusy(false)
    }
  }

  return h('div', null,
    h(ui.Card, { title: '小世界' },
      h('div', { className: 'ab-note', style: { marginBottom: '8px' } },
        '她自己的房间、你们一起住的家、有邻居的公园、只上半天的学校。有天气，会撞上小事，每天写日记。点图上的位置可以把她挪过去。'
      ),
      h('div', { className: 'ab-note', style: { marginBottom: '6px' } },
        st
          ? `${st.clock} ${st.weekday}${st.part} · 她在 ${sc.name || ''}${spot.name ? ' · ' + spot.name : ''}` +
            (st.routine ? ` · ${st.routine}` : '') + (st.free ? '（她自己的时间）' : '') +
            (st.weather ? ` · ${st.weather.brief}` : '')
          : '读取中…'
      ),
      h('div', { className: 'ab-note ab-muted', style: { marginBottom: '6px' } },
        here.length ? '在场：' + here.map((n) => `${n.name}（${n.spot}${n.bond && n.bond !== '陌生' ? '，' + n.bond : ''}）`).join('、') : '这会儿只有她自己'),
      away.length
        ? h('div', { className: 'ab-note ab-muted', style: { marginBottom: '8px' } }, '别处：' + away.join(' ｜ '))
        : null,
      ev
        ? h('div', {
            style: {
              margin: '4px 0 10px', padding: '8px 10px', borderRadius: '8px',
              background: 'rgba(255,178,122,.1)', border: '1px solid rgba(255,178,122,.32)',
            },
          },
          h('div', { style: { color: '#f0b98c', fontWeight: 600, fontSize: '12.5px' } }, ev.title),
          h('div', { className: 'ab-note', style: { color: '#d6c3b1', margin: '2px 0 7px' } }, ev.text),
          h(ui.Row, null,
            ...ev.options.map((o) => h(ui.Btn, { key: o.id, disabled: busy, onClick: () => pick(o.id) }, o.label))
          )
        )
        : null,
      h(ui.Row, null,
        h(ui.Btn, { onClick: async () => { await load(); if (toast) toast('已刷新') } }, '刷新状态'),
        h(ui.Btn, { disabled: busy, onClick: writeDiary }, '让她现在写一篇日记')
      )
    ),

    bonds.length
      ? h(ui.Card, { title: '熟悉的人' },
          h('div', { className: 'ab-note' }, bonds.slice(0, 8).map((b) => `${b.name}（${b.level}）`).join(' ｜ '))
        )
      : null,

    residents.length
      ? h(ui.Card, { title: `后来搬来的人 · ${residents.length}` },
          h('div', { className: 'ab-note' },
            residents.map((r) => `${r.name}（${r.role}${r.where ? '，常在' + r.where : ''}）`).join(' ｜ ')),
          h('div', { className: 'ab-note ab-muted', style: { marginTop: '6px' } },
            '这些人会一直住在这儿，能搭话，也会写进她的日记。')
        )
      : null,

    diary.length
      ? h(ui.Card, { title: `日记 · ${diary[0].date}` },
          h('div', { className: 'ab-note', style: { whiteSpace: 'pre-wrap', lineHeight: 1.75 } }, diary[0].text),
          diary[1]
            ? h('div', { className: 'ab-note ab-muted', style: { marginTop: '6px' } },
                '更早：' + diary.slice(1, 5).map((d) => d.date).join('、'))
            : null
        )
      : null,

    h('iframe', {
      src: '/aurabot/api/ext/town/page',
      style: { width: '100%', height: '72vh', border: '0', borderRadius: '10px', background: '#10141d', marginTop: '10px' },
      title: '小世界',
    })
  )
}
