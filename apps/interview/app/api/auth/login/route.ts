import { verifyPassword, signSession, createSessionCookie } from '../../../../lib/auth'

export const runtime = 'edge'
export const maxDuration = 10

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const username = String(body?.username || '').toLowerCase().trim()
    const password = String(body?.password || '')

    if (!username || !password) {
      return Response.json({ ok: false, error: 'missing credentials' }, { status: 400 })
    }
    if (username !== 'hasit' && username !== 'monika') {
      return Response.json({ ok: false, error: 'invalid user' }, { status: 401 })
    }

    const user = await verifyPassword(username, password)
    if (!user) {
      return Response.json({ ok: false, error: 'invalid password' }, { status: 401 })
    }

    const token = await signSession(user.userId, user.username)
    const cookie = createSessionCookie(token)

    return new Response(JSON.stringify({ ok: true, username: user.username }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'set-cookie': cookie,
      },
    })
  } catch (e: any) {
    return Response.json({ ok: false, error: e?.message || 'login failed' }, { status: 500 })
  }
}
