// 只留最近一次体检的结果，掉电丢了下次重跑就行，不做数据库。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function createCache(dir) {
  const file = join(dir, 'last-report.json')
  return {
    file,
    read() {
      try {
        const raw = JSON.parse(readFileSync(file, 'utf8'))
        return raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw : null
      } catch (error) {
        return null
      }
    },
    write(report) {
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, JSON.stringify(report), 'utf8')
        return true
      } catch (error) {
        return false
      }
    },
  }
}
