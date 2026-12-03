// 可选的远程姿态校验。
// 默认不联网：只有主人在设置里填了「姿态服务地址」才会发请求。
// 协议按最常见的两种收：返回 { people } 或 { count } 都认，附带 keypoints 也行。

const DEFAULT_TIMEOUT = 15000

function normalizePersonCount(body) {
  if (!body || typeof body !== 'object') return null
  if (typeof body.people === 'number') return body.people
  if (typeof body.count === 'number') return body.count
  if (typeof body.person_count === 'number') return body.person_count
  if (Array.isArray(body.people)) return body.people.length
  if (Array.isArray(body.persons)) return body.persons.length
  if (Array.isArray(body.results)) return body.results.length
  if (Array.isArray(body.keypoints)) return 1
  return null
}

export function readEndpoint(settings) {
  const url = String(settings?.poseEndpoint || '').trim()
  return /^https?:\/\//i.test(url) ? url : ''
}

/**
 * 调远程服务数人数。
 * 返回 { ok, people, want, issues, message }
 *   ok=false：没配服务、请求失败、返回看不懂——都算「没校验成」，不抛错。
 */
export async function validatePose(imageUrl, pose, { endpoint, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const want = Number(pose?.people) || 1
  const url = readEndpoint({ poseEndpoint: endpoint })
  if (!url) {
    return { ok: false, people: null, want, issues: [], message: '没配姿态服务地址，跳过远程校验。' }
  }
  const target = String(imageUrl || '').trim()
  if (!/^https?:\/\//i.test(target)) {
    return { ok: false, people: null, want, issues: [], message: '只支持 http(s) 图片地址。' }
  }

  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: target, expected_people: want }),
      signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT)),
    })
  } catch (error) {
    return { ok: false, people: null, want, issues: [], message: `姿态服务没连上：${String(error?.message || error).slice(0, 120)}` }
  }

  if (!response.ok) {
    return { ok: false, people: null, want, issues: [], message: `姿态服务返回 ${response.status}。` }
  }

  let body
  try {
    body = await response.json()
  } catch {
    return { ok: false, people: null, want, issues: [], message: '姿态服务的返回不是 JSON。' }
  }

  const people = normalizePersonCount(body)
  if (people === null) {
    return { ok: false, people: null, want, issues: [], message: '姿态服务的返回里没找到人数。' }
  }

  const issues = []
  if (people !== want) issues.push(`人数不对：模板要求 ${want} 人，识别到 ${people} 人。`)
  if (people === 0) issues.push('没识别到人，可能整张图都崩了。')

  return {
    ok: true,
    people,
    want,
    issues,
    message: issues.length ? issues.join(' ') : `人数对上了（${people} 人）。`,
  }
}

export { normalizePersonCount }
