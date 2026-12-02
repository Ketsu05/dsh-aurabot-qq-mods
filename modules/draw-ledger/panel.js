// 画账面板：上面搜，下面一条一条列。改完切一下标签页就是新的。
const { useState, useEffect, useCallback } = React

const fmtAt = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '?'
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const qs = (obj) => Object.entries(obj)
  .filter(([, v]) => String(v ?? '').trim() !== '')
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v).trim())}`)
  .join('&')

return function Panel({ toast }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [outfit, setOutfit] = useState('')
  const [showVoid, setShowVoid] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await call('/list?' + qs({ keyword, outfit, void: showVoid ? '1' : '' }))
      if (r && r.ok) {
        setData(r)
        setError('')
      } else {
        setError((r && r.message) || '读不到数据')
      }
    } catch (e) {
      setError(e.message || String(e))
    }
  }, [keyword, outfit, showVoid])

  useEffect(() => { load() }, [load])

  const items = (data && data.items) || []
  const total = (data && data.total) || 0
  const field = { className: 'ab-input', style: { minWidth: 0 } }

  const row = (item) => h('div', {
    key: item.id,
    style: {
      padding: '8px 0',
      borderBottom: '1px solid var(--ab-line, #e5e7eb)',
      opacity: item.status === 'void' ? 0.55 : 1,
    },
  },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' } },
      h('span', { className: 'ab-muted ab-small' }, '#' + item.id),
      h('span', { className: 'ab-muted ab-small' }, fmtAt(item.at)),
      h('span', null, item.scene)
    ),
    h('div', { className: 'ab-small', style: { marginTop: 2, color: '#6b7280' } },
      [
        item.outfit || '（衣服空）',
        item.light || '（光空）',
        item.status === 'void' ? '作废' : '',
        item.note || '',
      ].filter(Boolean).join(' ｜ ')
    ),
    item.path
      ? h('div', { className: 'ab-muted ab-small', style: { wordBreak: 'break-all' } }, item.path)
      : null
  )

  const wear = (data && data.outfits) || []

  return h('div', null,
    h(ui.Card, { title: '画账' },
      error ? h('div', { className: 'ab-note' }, '读取失败：' + error) : null,
      h('div', { className: 'ab-muted ab-small', style: { marginBottom: 8 } },
        `共 ${total} 条${data && data.shown !== undefined ? `，这次列出 ${data.shown} 条` : ''}。只增不删，改过的记新的一条。`),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('input', {
          ...field, placeholder: '关键词，如「雪地」', value: keyword,
          onChange: (e) => setKeyword(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') load() },
        }),
        h('input', {
          ...field, placeholder: '衣服，如「驼色长大衣」', value: outfit,
          style: { ...field.style, width: 200 },
          onChange: (e) => setOutfit(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') load() },
        }),
        h(ui.Btn, { onClick: load }, '搜'),
        h(ui.Btn, {
          onClick: () => { setKeyword(''); setOutfit(''); setShowVoid(false); setTimeout(load, 0) },
        }, '全部'),
        h('label', { className: 'ab-small', style: { display: 'flex', gap: 4, alignItems: 'center' } },
          h('input', { type: 'checkbox', checked: showVoid, onChange: (e) => setShowVoid(e.target.checked) }),
          '连作废的一起看'
        )
      ),
      wear.length
        ? h('div', { className: 'ab-small', style: { marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' } },
            '常画的几套：',
            wear.map((w) => h('button', {
              key: w.outfit,
              className: 'ab-input ab-small',
              style: { cursor: 'pointer' },
              onClick: () => setOutfit(w.outfit),
            }, `${w.outfit}（${w.count}）`))
          )
        : null
    ),
    h(ui.Card, { title: '条目' },
      items.length
        ? items.map(row)
        : h(ui.Empty, null, total ? '这个条件下没有' : '画账里还是空的。')
    )
  )
}
