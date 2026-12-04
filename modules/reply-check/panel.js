// 异常回复自检面板：上面一排按钮（体检 / 刷新），下面按分数从高到低列出可疑回复。
// 契约：源码在受限作用域里执行（注入 React / h / ui / call / toast），最后 return 一个组件。
return function ReplyCheckPanel(props) {
  const toast = props.toast
  const [report, setReport] = React.useState(null)
  const [dirs, setDirs] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [open, setOpen] = React.useState({})

  const load = () => {
    call('/report')
      .then((r) => {
        if (r && r.ok) {
          setReport(r.report || null)
          setDirs(r.dirs || null)
        }
      })
      .catch(() => setReport(null))
  }

  React.useEffect(() => {
    load()
  }, [])

  const doRun = async () => {
    setBusy('run')
    try {
      const r = await call('/report?run=1')
      if (r && r.ok) {
        setReport(r.report || null)
        if (toast) toast('体检完了', 'ok')
      } else if (toast) {
        toast((r && r.message) || '体检失败', 'err')
      }
    } catch (e) {
      if (toast) toast(e.message, 'err')
    }
    setBusy('')
  }

  const toggle = (key) => setOpen(Object.assign({}, open, { [key]: !open[key] }))

  const clock = (t) => {
    const d = new Date(Number(t) || Date.now())
    const pad = (n) => String(n).padStart(2, '0')
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  }

  const items = (report && report.items) || []
  const stats = report
    ? h('div', { className: 'ab-small ab-muted', style: { lineHeight: 1.9, marginTop: 6 } },
        h('div', null, '体检时间：' + clock(report.at) + '　覆盖：' + (report.days || []).join('、')),
        h('div', null, '看了 ' + (report.checked || 0) + ' 条她说的话，' + (report.suspicious || 0) + ' 条说不清（' + (report.rate || 0) + '%）'),
        dirs ? h('div', null, '日志目录：' + dirs.logsDir) : null)
    : h('div', { className: 'ab-small ab-muted', style: { marginTop: 6 } }, '还没体检过，点「现在体检」跑一次。')

  const itemCard = (it, i) => {
    const key = String(i)
    const shown = Boolean(open[key])
    const hits = it.hits || []
    return h(ui.Card, { key, title: clock(it.t) + ' · 分 ' + it.score + ' · ' + (it.chatId || '未知会话'), desc: hits.map((x) => x.label).join('、') },
      h('div', { className: 'ab-small', style: { lineHeight: 1.8 } },
        h('div', null, '她说：', h('strong', null, String(it.reply || '').slice(0, 200))),
        it.trigger ? h('div', { className: 'ab-muted' }, '上一句：' + String(it.trigger).slice(0, 160)) : null,
        shown
          ? h('div', { style: { marginTop: 8 } },
              hits.map((x) => h('div', { key: x.rule }, '· ' + x.label + '（+' + x.weight + '）：' + x.detail)),
              (it.backend || []).length
                ? h('div', { style: { marginTop: 8 } },
                    h('div', { className: 'ab-muted' }, '同时段后台：'),
                    it.backend.map((b, k) => h('div', { key: 'b' + k, className: 'ab-muted' }, clock(b.t) + ' ' + b.area + ' ' + b.level + ' ' + String(b.text).slice(0, 120))))
                : null)
          : null),
      h('div', { style: { marginTop: 8 } },
        h(ui.Btn, { small: true, onClick: () => toggle(key) }, shown ? '收起原因' : '看原因')))
  }

  const meta = (report && report.meta) || []

  return h('div', {},
    h(ui.Card, { title: '异常回复自检', desc: '读插件日志和聊天流水，挑出她说过但没人接得住的那几句，并写清楚为什么。' },
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h(ui.Btn, { small: true, kind: 'primary', onClick: doRun }, busy === 'run' ? '体检中…' : '现在体检'),
        h(ui.Btn, { small: true, onClick: load }, '刷新')),
      stats),

    items.length
      ? h('div', { style: { marginTop: 12 } }, items.map(itemCard))
      : h('div', { style: { marginTop: 12 } },
          h(ui.Card, { title: '没有可疑回复', desc: report ? '这次体检没抓到明显说不清的话。' : '先跑一次体检。' })),

    meta.length
      ? h(ui.Card, { title: '数据来源', desc: '每一条都写清楚是从哪儿读来的，读不到就是读不到。' },
          h('div', { className: 'ab-small', style: { lineHeight: 1.9 } },
            meta.map((m) => h('div', { key: m.day },
              m.day + '：聊天流水 ' + m.chatRows + ' 条（' + m.chatSource + '），日志 ' + m.logLines + ' 行，发送记录 ' + m.logSends + ' 条' + (m.missing ? '（当天没有日志）' : '')))))
      : null)
}
