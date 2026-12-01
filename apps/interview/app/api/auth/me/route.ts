import { getSessionFromRequest } from '../../../../lib/auth'

export const runtime = 'edge'

export async function GET(req: Request) {
  const session = await getSessionFromRequest(req)
  if (!session) {
    return Response.json({ ok: false, error: 'not authenticated' }, { status: 401 })
  }
  return Response.json({ ok: true, user: session })
}
