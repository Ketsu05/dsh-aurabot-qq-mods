import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addDebt,
  addDraw,
  completeDebt,
  filterByWho,
  loadDebts,
  loadDraws,
  openDebts,
  panelState,
  recentDraws,
  renderDigest,
  renderDraws,
  renderList,
  saveDebts,
  saveDraws,
  searchDraws,
  trimDraws,
  updateDebt,
} from '../lib/ledger.mjs'
import { addDays } from '../lib/parse.mjs'
import { dimsFromBuffer, ratioLabel } from '../lib/img.mjs'

const NOW = new Date(2026, 11, 1, 9, 30)
const day = (offset) => addDays(new Date(2026, 11, 1), offset)

const temp = async (fn) => {
  const dir = await mkdtemp(join(tmpdir(), 'debt-book-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('addDebt 记一条，状态是欠着', () => {
  const { data, item } = addDebt({ seq: 0, items: [] }, { who: '大哥', what: '壁纸', due: day(2), now: NOW })
  assert.equal(item.id, 1)
  assert.equal(item.status, 'open')
  assert.equal(item.due, '2026-12-03')
  assert.equal(data.items.length, 1)
  assert.equal(data.seq, 1)
})

test('openDebts 按到期日升序，只给没清的', () => {
  let data = { seq: 0, items: [] }
  data = addDebt(data, { who: 'b', what: '晚的', due: day(5), now: NOW }).data
  data = addDebt(data, { who: 'a', what: '早的', due: day(1), now: NOW }).data
  const done = addDebt(data, { who: 'c', what: '清了', due: day(2), now: NOW })
  const cleared = completeDebt(done.data, 2, NOW)
  const list = openDebts(cleared.data)
  assert.deepEqual(list.map((x) => x.who), ['a', 'b'])
})

test('completeDebt 按看到的编号清，清完不在了', () => {
  let data = { seq: 0, items: [] }
  data = addDebt(data, { who: '大哥', what: '壁纸', due: day(1), now: NOW }).data
  data = addDebt(data, { who: '同事', what: '换班', due: day(2), now: NOW }).data
  const r = completeDebt(data, 1, NOW)
  assert.equal(r.ok, true)
  assert.equal(r.item.what, '壁纸')
  assert.equal(openDebts(r.data).length, 1)
  assert.equal(openDebts(r.data)[0].what, '换班')
  assert.equal(completeDebt(data, 9, NOW).ok, false)
})

test('updateDebt 改事 / 改日期', () => {
  let data = addDebt({ seq: 0, items: [] }, { who: '大哥', what: '壁纸', due: day(1), now: NOW }).data
  let r = updateDebt(data, 1, { what: '蓝调时刻的壁纸' }, NOW)
  assert.equal(r.item.what, '蓝调时刻的壁纸')
  r = updateDebt(r.data, 1, { due: day(6) }, NOW)
  assert.equal(r.item.due, '2026-12-07')
  assert.equal(updateDebt(data, 3, { what: 'x' }, NOW).ok, false)
})

test('filterByWho 按人筛', () => {
  const items = [{ who: '大哥' }, { who: '大哥的朋友' }, { who: '同事' }]
  assert.equal(filterByWho(items, '大哥').length, 2)
  assert.equal(filterByWho(items, '同事').length, 1)
  assert.equal(filterByWho(items, '').length, 3)
})

test('renderList 带编号和到期说法', () => {
  let data = { seq: 0, items: [] }
  data = addDebt(data, { who: '大哥', what: '壁纸', due: day(-3), now: NOW }).data
  data = addDebt(data, { who: '同事', what: '换班', due: day(2), now: NOW }).data
  const text = renderList(openDebts(data), NOW)
  assert.match(text, /还欠着 2 条/)
  assert.match(text, /1\. 大哥：壁纸 · 欠了 3 天/)
  assert.match(text, /2\. 同事：换班 · 还有 2 天/)
})

test('renderDigest 过期的排前面并写欠了几天', () => {
  let data = { seq: 0, items: [] }
  data = addDebt(data, { who: '同事', what: '换班', due: day(2), now: NOW }).data
  data = addDebt(data, { who: '大哥', what: '壁纸', due: day(-3), now: NOW }).data
  const text = renderDigest(data.items, NOW)
  const lines = text.split('\n')
  assert.match(lines[0], /2 条没清，1 条过期/)
  assert.match(lines[1], /大哥：壁纸（欠了 3 天）/)
  assert.match(lines[2], /同事：换班（还有 2 天）/)
})

test('renderDigest 没欠账给空串（不推送）', () => {
  assert.equal(renderDigest([], NOW), '')
  let data = addDebt({ seq: 0, items: [] }, { who: 'a', what: 'b', due: day(0), now: NOW }).data
  data = completeDebt(data, 1, NOW).data
  assert.equal(renderDigest(data.items, NOW), '')
})

test('存盘再读回来，数据还在', async () => {
  await temp(async (dir) => {
    let data = await loadDebts(dir)
    data = addDebt(data, { who: '大哥', what: '壁纸', due: day(1), now: NOW }).data
    await saveDebts(dir, data)
    const back = await loadDebts(dir)
    assert.equal(back.items.length, 1)
    assert.equal(back.items[0].who, '大哥')
  })
})

test('文件坏了当空账本，不抛错', async () => {
  await temp(async (dir) => {
    await writeFile(join(dir, 'debts.json'), '{ 这不是 json', 'utf8')
    const data = await loadDebts(dir)
    assert.deepEqual(data, { seq: 0, items: [] })
  })
})

test('画稿：记、取最近、按关键词搜', () => {
  let data = { seq: 0, items: [] }
  data = addDraw(data, { desc: '巷子里的雨夜', path: 'C:/p/1.png', ratio: '16:9', now: NOW }).data
  data = addDraw(data, { desc: '海边的晴天', path: 'C:/p/2.png', ratio: '3:4', now: new Date(NOW.getTime() + 60000) }).data
  const recent = recentDraws(data, 5)
  assert.equal(recent[0].desc, '海边的晴天', '新的在前')
  assert.equal(searchDraws(data, '巷子')[0].desc, '巷子里的雨夜')
  assert.equal(searchDraws(data, '2.png')[0].desc, '海边的晴天')
  assert.equal(searchDraws(data, '16:9')[0].desc, '巷子里的雨夜')
  assert.equal(searchDraws(data, '没有这张').length, 0)
})

test('画稿存盘读回', async () => {
  await temp(async (dir) => {
    const data = addDraw({ seq: 0, items: [] }, { desc: 'x', path: 'p', ratio: '1:1', now: NOW }).data
    await saveDraws(dir, data)
    const back = await loadDraws(dir)
    assert.equal(back.items.length, 1)
    assert.equal(back.items[0].ratio, '1:1')
  })
})

test('trimDraws 只留最近 keep 条', () => {
  let data = { seq: 0, items: [] }
  for (let i = 0; i < 30; i += 1) data = addDraw(data, { desc: `第${i}张`, now: new Date(NOW.getTime() + i * 1000) }).data
  const trimmed = trimDraws(data, 10)
  assert.equal(trimmed.items.length, 10)
  assert.equal(trimmed.items[9].desc, '第29张')
})

test('renderDraws 没人话时写「无说明」', () => {
  const text = renderDraws([{ at: NOW.toISOString(), desc: '', path: 'C:/a.png', ratio: '1:1' }])
  assert.match(text, /无说明/)
  assert.match(text, /1:1/)
  assert.match(text, /C:\/a\.png/)
})

test('dimsFromBuffer 读 PNG 宽高', () => {
  const buf = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(1024, 16)
  buf.writeUInt32BE(1536, 20)
  assert.deepEqual(dimsFromBuffer(buf), { width: 1024, height: 1536 })
  assert.equal(dimsFromBuffer(Buffer.from('nope')), null)
})

test('ratioLabel 约到最简比', () => {
  assert.equal(ratioLabel({ width: 1024, height: 1536 }), '2:3')
  assert.equal(ratioLabel({ width: 2560, height: 1600 }), '8:5')
  assert.equal(ratioLabel({ width: 0, height: 10 }), '')
})

test('panelState 给面板的数据：编号和短说法都在', () => {
  let data = { seq: 0, items: [] }
  data = addDebt(data, { who: '大哥', what: '壁纸', due: day(-3), now: NOW }).data
  data = addDebt(data, { who: '同事', what: '换班', due: day(2), now: NOW }).data
  const draws = addDraw({ seq: 0, items: [] }, { desc: '巷子', path: 'C:/a.png', ratio: '2:3', now: NOW }).data
  const s = panelState(data, draws, NOW)
  assert.equal(s.debts.length, 2)
  assert.equal(s.debts[0].index, 1)
  assert.equal(s.debts[0].phrase, '欠了 3 天')
  assert.equal(s.debts[0].over, 3)
  assert.equal(s.debts[1].phrase, '还有 2 天')
  assert.equal(s.stats.open, 2)
  assert.equal(s.stats.overdue, 1)
  assert.equal(s.stats.draws, 1)
  assert.equal(s.draws[0].desc, '巷子')
  assert.equal(s.draws[0].ratio, '2:3')
})

test('panelState 空账本也给结构，不抛错', () => {
  const s = panelState({ seq: 0, items: [] }, null, NOW)
  assert.deepEqual(s.debts, [])
  assert.deepEqual(s.draws, [])
  assert.equal(s.stats.open, 0)
  assert.equal(s.stats.draws, 0)
})

test('panelState 无说明的画稿标出来', () => {
  const draws = addDraw({ seq: 0, items: [] }, { desc: '', path: 'C:/b.png', ratio: '1:1', now: NOW }).data
  assert.equal(panelState({ seq: 0, items: [] }, draws, NOW).draws[0].desc, '（无说明）')
})

test('pickImagePath 只留本机路径和网址，base64 不存', async () => {
  const img = (await import('../lib/img.mjs')).pickImagePath
  assert.equal(img('C:/pics/a.png'), 'C:/pics/a.png')
  assert.equal(img(String.raw`D:\pics\b.jpg`), String.raw`D:\pics\b.jpg`)
  assert.equal(img('/home/x/c.webp'), '/home/x/c.webp')
  assert.equal(img('https://example.com/d.png'), 'https://example.com/d.png')
  assert.equal(img('base64://UklGRlSfAABXRUJQVlA4WAo'), '')
  assert.equal(img('data:image/png;base64,AAAA'), '')
  assert.equal(img(''), '')
})
