import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  append,
  byOutfit,
  fileOf,
  line,
  loadAll,
  makeEntry,
  nextId,
  parseLines,
  renderList,
  rewrite,
  search,
  sorted,
} from '../lib/store.mjs'
import { extractLight, extractOutfit, noteOf } from '../lib/words.mjs'
import { pickImagePath } from '../lib/paths.mjs'

const temp = async (fn) => {
  const dir = await mkdtemp(join(tmpdir(), 'draw-ledger-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('extractOutfit 认「颜色+衣服」', () => {
  assert.equal(extractOutfit('她穿白衬衫站在窗边'), '白衬衫')
  assert.equal(extractOutfit('白衬衫+黑高腰裙，站在巷口'), '白衬衫+黑高腰裙')
  assert.equal(extractOutfit('换了藏青校服，坐在课桌边'), '藏青校服')
  assert.equal(extractOutfit('一身酒红天鹅绒'), '')
})

test('extractOutfit 没写衣服就给空串，不编', () => {
  assert.equal(extractOutfit('她站在巷口回头'), '')
  assert.equal(extractOutfit(''), '')
  assert.equal(extractOutfit('今天店里人很多'), '')
})

test('extractLight 认方向和冷暖', () => {
  assert.match(extractLight('右侧低暖灯，房间很暗'), /右侧低暖灯/)
  assert.match(extractLight('左窗透过来的冷光'), /左窗/)
  assert.equal(extractLight('她站在巷口回头'), '')
})

test('extractLight 只有「灯」没有方向时不乱写', () => {
  assert.equal(extractLight('灯'), '')
})

test('noteOf 认作废', () => {
  assert.equal(noteOf('这张作废了'), '作废')
  assert.equal(noteOf('挺好的'), '')
})

test('parseLines 跳过坏行', () => {
  const text = '{"id":1,"scene":"a"}\n不是 json\n\n{"id":2,"scene":"b"}\n'
  assert.deepEqual(parseLines(text).map((x) => x.id), [1, 2])
})

test('append 一条一行，读回来还是那些', async () => {
  await temp(async (dir) => {
    await append(dir, makeEntry({ id: 1, scene: '甲', outfit: '白衬衫', at: new Date(2026, 11, 1, 10, 0) }))
    await append(dir, makeEntry({ id: 2, scene: '乙', at: new Date(2026, 11, 2, 10, 0) }))
    const raw = await readFile(fileOf(dir), 'utf8')
    assert.equal(raw.trim().split('\n').length, 2)
    const items = await loadAll(dir)
    assert.equal(items.length, 2)
    assert.equal(items[0].scene, '甲')
    assert.equal(items[0].status, 'ok')
  })
})

test('没有文件时给空数组', async () => {
  assert.deepEqual(await loadAll(join(tmpdir(), 'nope-' + Date.now())), [])
})

test('坏文件不抛错', async () => {
  await temp(async (dir) => {
    await writeFile(fileOf(dir), '{ 不是 json\n[1,2]\n', 'utf8')
    assert.deepEqual(await loadAll(dir), [])
  })
})

test('nextId 接着往后编', () => {
  assert.equal(nextId([]), 1)
  assert.equal(nextId([{ id: 3 }, { id: 7 }]), 8)
})

test('sorted 按日期倒序', () => {
  const items = [
    makeEntry({ id: 1, scene: '旧', at: new Date(2026, 10, 1) }),
    makeEntry({ id: 2, scene: '新', at: new Date(2026, 11, 5) }),
  ]
  assert.deepEqual(sorted(items).map((x) => x.scene), ['新', '旧'])
})

test('search 空格分开要全中，且只给前几条', () => {
  const items = [
    makeEntry({ id: 1, scene: '巷子里的雨夜', outfit: '黑风衣', at: new Date(2026, 11, 1) }),
    makeEntry({ id: 2, scene: '巷子里的晴天', outfit: '白衬衫', at: new Date(2026, 11, 2) }),
    makeEntry({ id: 3, scene: '海边', outfit: '白衬衫', at: new Date(2026, 11, 3) }),
  ]
  assert.deepEqual(search(items, '巷子 黑风衣').map((x) => x.id), [1])
  assert.deepEqual(search(items, '白衬衫').map((x) => x.id), [3, 2])
  assert.deepEqual(search(items, '不存在'), [])
  assert.equal(search(items, '', 2).length, 2)
})

test('byOutfit 找一套衣服画过的所有', () => {
  const items = [
    makeEntry({ id: 1, scene: 'a', outfit: '白衬衫+黑高腰裙', at: new Date(2026, 11, 1) }),
    makeEntry({ id: 2, scene: 'b', outfit: '白衬衫', at: new Date(2026, 11, 2) }),
    makeEntry({ id: 3, scene: 'c', outfit: '藏青校服', at: new Date(2026, 11, 3) }),
  ]
  assert.deepEqual(byOutfit(items, '白衬衫').map((x) => x.id), [2, 1])
  assert.deepEqual(byOutfit(items, '校服').map((x) => x.id), [3])
  assert.deepEqual(byOutfit(items, ''), [])
})

test('line 和 renderList 的排版', () => {
  const item = makeEntry({ id: 3, scene: '巷子', outfit: '黑风衣', light: '右侧低暖灯', path: 'C:/p/1.png', at: new Date(2026, 11, 2, 18, 0) })
  const text = line(item)
  assert.match(text, /^#3/)
  assert.match(text, /12-02/)
  assert.match(text, /黑风衣/)
  assert.match(text, /C:\/p\/1\.png/)
  assert.match(renderList([]), /还没有/)
})

test('作废的条目会标出来', () => {
  const item = { ...makeEntry({ id: 4, scene: '重画的', at: new Date(2026, 11, 2) }), status: 'void' }
  assert.match(line(item), /（作废）/)
})

test('rewrite 把旧那条标成作废，新的一条追加在后面', async () => {
  await temp(async (dir) => {
    const a = makeEntry({ id: 1, scene: '第一版', at: new Date(2026, 11, 1) })
    await append(dir, a)
    const items = await loadAll(dir)
    const b = makeEntry({ id: nextId(items), scene: '第二版', note: '作废 #1', at: new Date(2026, 11, 2) })
    const next = items.map((x) => (x.id === 1 ? { ...x, status: 'void', note: '作废，见 #2' } : x))
    next.push(b)
    await rewrite(dir, next)
    const back = await loadAll(dir)
    assert.equal(back.length, 2)
    assert.equal(back[0].status, 'void')
    assert.equal(back[1].scene, '第二版')
  })
})

test('pickImagePath 只留本机路径和网址', () => {
  assert.equal(pickImagePath('C:/pics/a.png'), 'C:/pics/a.png')
  assert.equal(pickImagePath('/home/x/c.webp'), '/home/x/c.webp')
  assert.equal(pickImagePath('https://e.com/d.png'), 'https://e.com/d.png')
  assert.equal(pickImagePath('base64://UklGRlSf'), '')
  assert.equal(pickImagePath('data:image/png;base64,AA'), '')
})
