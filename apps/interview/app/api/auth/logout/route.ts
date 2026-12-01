import { clearSessionCookie } from '../../../../lib/auth'

export const runtime = 'edge'

export async function POST() {
  const cookie = clearSessionCookie()
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'set-cookie': cookie,
    },
  })
}
