import { getSessionFromRequest, checkRateLimit } from '../../../../lib/auth'

export const runtime = 'edge'
export const maxDuration = 30

export async function POST(req: Request) {
  const session = await getSessionFromRequest(req)
  if (!session) {
    return Response.json({ error: 'unauthorized — please sign in' }, { status: 401 })
  }
  if (!checkRateLimit(req, 20, 60_000)) {
    return Response.json({ error: 'rate limited — try again in a minute' }, { status: 429 })
  }
  try {
    const { url } = await req.json()
    if (!/^https?:\/\//i.test(String(url || ''))) {
      return Response.json({ error: 'invalid url' }, { status: 400 })
    }

    // 1. Try direct fetch
    let text = ''
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TalkPrep/0.1)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const html = await res.text()
        text = htmlToText(html).slice(0, 20000)
      }
    } catch {}

    // 2. If too little content (JS-rendered / blocked), try Jina Reader fallback
    if (text.length < 200) {
      try {
        const jinaRes = await fetch(`https://r.jina.ai/${url}`, {
          headers: { 'Accept': 'text/plain' },
          signal: AbortSignal.timeout(20000),
        })
        if (jinaRes.ok) {
          const jinaText = await jinaRes.text()
          const cleaned = jinaText.replace(/^.*?(#{1,3}\s|Title:|Job Description|Job Title)/m, '$1').trim()
          text = (cleaned.length > text.length ? cleaned : text).slice(0, 20000)
        }
      } catch {}
    }

    if (!text) throw new Error('could not extract text')
    return Response.json({ text })
  } catch (e: any) {
    return Response.json({ error: e?.message || 'fetch failed' }, { status: 502 })
  }
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}
