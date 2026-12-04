// 台账里存哪个路径：只认本机绝对路径和 http(s) 网址。
// 内联的 base64:// 和 data: 不存——一张图几十上百 KB，塞进 jsonl 会把文件撑爆。
export function pickImagePath(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  if (/^[a-zA-Z]:[\\/]/.test(text)) return text
  if (text.startsWith('/') || text.startsWith('\\\\')) return text
  if (/^https?:\/\//.test(text)) return text.slice(0, 500)
  return ''
}
