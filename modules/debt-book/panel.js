// 欠账本面板：上边看还欠着谁什么，下边是画稿台账。改完面板切一下标签页就生效。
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
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ who: '', what: '', due: '' })
  const [keyword, setKeyword] = useState('')
  const [found, setFound] = useState(null)

  const load = useCallback(async () => {
    try {
      const r = await call('/state')
      if (r && r.ok) {
        setData(r)
        setError('')
      } else {
        setError((r && r.message) || '读不到数据')
      }
    } catch (e) {
      setError(e.message || String(e))
    }
  }, [])

  useEffect(() => { load() }, [load])

  const act = async (path) => {
    setBusy(true)
    try {
      const r = await call(path)
      if (r && r.ok) {
        toast?.(r.message || '好了')
        await load()
        if (found) await search(keyword)
      } else {
        toast?.((r && r.message) || '没成')
      }
    } catch (e) {
      toast?.(e.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const search = async (key) => {
    try {
      const r = await call('/draws?' + qs({ keyword: key }))
      setFound(r && r.ok ? r.items || [] : [])
    } catch (e) {
      setFound([])
    }
  }

  const add = async () => {
    if (!form.who.trim() || !form.what.trim()) {
      toast?.('谁和什么事都要填')
      return
    }
    await act('/add?' + qs(form))
    setForm({ who: '', what: '', due: '' })
  }

  const debts = (data && data.debts) || []
  const draws = (found || (data && data.draws) || [])
  const stats = (data && data.stats) || { open: 0, overdue: 0, draws: 0 }
  const field = { className: 'ab-input', style: { minWidth: 0 } }

  const debtRow = (item) => h(ui.Row, { key: item.index },
    h('div', { className: 'ab-input', style: { flex: 1, textAlign: 'left', wordBreak: 'break-word' } },
      `${item.index}. ${item.who}：${item.what}`,
      h('span', { className: 'ab-muted ab-small', style: { marginLeft: 8 } }, item.phrase)
    ),
    h(ui.Btn, { disabled: busy, onClick: () => act('/done?' + qs({ index: item.index })) }, '清了')
  )

  const drawRow = (item) => h('div', { key: item.at + item.path, className: 'ab-small', style: { padding: '4px 0', borderBottom: '1px solid var(--ab-line, #e5e7eb)' } },
    h('div', null, `${fmtAt(item.at)}  ${item.desc}`),
    item.ratio || item.path
      ? h('div', { className: 'ab-muted ab-small', style: { wordBreak: 'break-all' } },
          [item.ratio, item.path].filter(Boolean).join(' · '))
      : null
  )

  return h('div', null,
    h(ui.Card, { title: '欠账本' },
      error ? h('div', { className: 'ab-note' }, '读取失败：' + error) : null,
      h('div', { className: 'ab-muted ab-small', style: { marginBottom: 8 } },
        `还欠着 ${stats.open} 条${stats.overdue ? `，其中 ${stats.overdue} 条过期` : ''} · 台账 ${stats.draws} 张`),
      debts.length
        ? debts.map(debtRow)
        : h(ui.Empty, null, '没欠着的。'),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
        h('input', { ...field, placeholder: '谁', value: form.who, style: { ...field.style, width: 90 },
          onChange: (e) => setForm({ ...form, who: e.target.value }) }),
        h('input', { ...field, placeholder: '什么事', value: form.what, style: { ...field.style, flex: 1 },
          onChange: (e) => setForm({ ...form, what: e.target.value }) }),
        h('input', { ...field, placeholder: '日期（可空）', value: form.due, style: { ...field.style, width: 120 },
          onChange: (e) => setForm({ ...form, due: e.target.value }) }),
        h(ui.Btn, { disabled: busy, onClick: add }, '记一条')
      ),
      h('button', { className: 'ab-input ab-small', style: { marginTop: 8, cursor: 'pointer' }, onClick: load }, '刷新')
    ),
    h(ui.Card, { title: '画稿台账' },
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { ...field, placeholder: '关键词，如「巷子」', value: keyword,
          onChange: (e) => setKeyword(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') search(keyword) } }),
        h(ui.Btn, { onClick: () => search(keyword) }, '搜'),
        h(ui.Btn, { onClick: async () => { setKeyword(''); setFound(null); await load() } }, '全部')
      ),
      draws.length
        ? draws.map(drawRow)
        : h(ui.Empty, null, '台账里还没有画稿。')
    )
  )
}
