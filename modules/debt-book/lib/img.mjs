// 从图片文件头读宽高，只为在台账里记一个比例。读不出就返回 null，不猜。

import { open } from 'node:fs/promises'

async function readHead(path, bytes = 4096) {
  const handle = await open(path, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buf, 0, bytes, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export function dimsFromBuffer(buf) {
  if (!buf || buf.length < 24) return null
  // PNG
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  // GIF
  if (buf.toString('ascii', 0, 3) === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  }
  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16)
    if (chunk === 'VP8X') {
      return {
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3),
      }
    }
    if (chunk === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    }
    if (chunk === 'VP8L') {
      const bits = buf.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    return null
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1
        continue
      }
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const length = buf.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
      i += 2 + length
    }
  }
  return null
}

/** 读文件头拿宽高；文件不存在 / 不是图片 → null。 */
export async function imageDims(path) {
  try {
    const head = await readHead(path)
    return dimsFromBuffer(head)
  } catch (error) {
    return null
  }
}

/** 约到最简比，用来写「16:9」这种。 */
export function ratioLabel({ width, height }) {
  const w = Number(width)
  const h = Number(height)
  if (!w || !h) return ''
  const gcd = (a, b) => (b ? gcd(b, a % b) : a)
  const g = gcd(w, h) || 1
  const rw = w / g
  const rh = h / g
  // 除到很小的整数才有意义；1024x1536 → 2:3，2560x1600 → 8:5
  if (rw <= 40 && rh <= 40) return `${rw}:${rh}`
  return `${(w / h).toFixed(2)}:1`
}

/**
 * 台账里存哪个路径：只认本机绝对路径和 http(s) 网址。
 * 内联的 base64:// 和 data: 一律不存——那玩意儿一张图几十上百 KB，塞进 JSON 会把文件撑爆。
 */
export function pickImagePath(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  if (/^[a-zA-Z]:[\\/]/.test(text)) return text
  if (text.startsWith('/') || text.startsWith('\\\\')) return text
  if (/^https?:\/\//.test(text)) return text.slice(0, 500)
  return ''
}
