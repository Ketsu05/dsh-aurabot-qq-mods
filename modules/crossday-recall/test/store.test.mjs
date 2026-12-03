import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chatIdOfKey, chatKey, createFileStore, dayOf, normalizeRow } from '../lib/store.mjs'

test('normalizeRow 去掉空话、后台会话和坏时间', () => {
  assert.equal(normalizeRow(null), null)
  assert.equal(normalizeRow({ chatId: 'private:1', t: 1, text: '  ' }), null)
  assert.equal(normalizeRow({ chatId: 'system:diary', t: 1, text: '写日记' }), null)
  assert.equal(normalizeRow({ chatId: 'private:1', t: 0, text: '你好' }), null)
  const row = normalizeRow({ chatId: 'private:1', t: 1796227284393, who: '苏倾年べ', text: '  你好   呀  ' })
  assert.equal(row.text, '你好 呀')
  assert.equal(row.who, '苏倾年べ')
  assert.equal(row.day, dayOf(1796227284393))
})

test('chatKey 与 chatIdOfKey 能互转', () => {
  assert.equal(chatKey('private:1193544959'), 'private_1193544959')
  assert.equal(chatKey('group:123456'), 'group_123456')
  assert.equal(chatIdOfKey('private_1193544959'), 'private:1193544959')
})

test('文件后端：写、读、按天列目录、清理', () => {
  const root = mkdtempSync(join(tmpdir(), 'crossday-'))
  try {
    const store = createFileStore({ root: () => root, keepDays: () => 2 })
    const today = dayOf()
    store.append({ chatId: 'private:1', t: Date.now(), who: '主人', text: '今天吃了火锅' })
    const rows = store.readDay('private:1', today)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].text, '今天吃了火锅')
    assert.deepEqual(store.listDays('private:1'), [today])
    assert.deepEqual(store.listChats(), ['private_1'])

    // 造一条 40 天前的旧档，keepDays=2 应该被清掉
    const oldDay = dayOf(Date.now() - 40 * 86400000)
    store.append({ chatId: 'private:1', t: Date.now() - 40 * 86400000, who: '主人', text: '很久以前' })
    assert.ok(store.listDays('private:1').includes(oldDay))
    const result = store.cleanup()
    assert.ok(result.removed >= 1)
    assert.ok(!store.listDays('private:1').includes(oldDay))
    assert.ok(store.listDays('private:1').includes(today))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('文件后端：默认 root 是函数，改设置后立刻生效', () => {
  const a = mkdtempSync(join(tmpdir(), 'crossday-a-'))
  const b = mkdtempSync(join(tmpdir(), 'crossday-b-'))
  try {
    let current = a
    const store = createFileStore({ root: () => current, keepDays: () => 0 })
    store.append({ chatId: 'private:1', t: Date.now(), who: '主人', text: '在 A' })
    assert.equal(readdirSync(a).length, 1)
    current = b
    store.append({ chatId: 'private:1', t: Date.now(), who: '主人', text: '在 B' })
    assert.equal(readdirSync(b).length, 1)
    assert.equal(store.readDay('private:1', dayOf())[0].text, '在 B')
  } finally {
    rmSync(a, { recursive: true, force: true })
    rmSync(b, { recursive: true, force: true })
  }
})
