import { cors } from 'hono/cors'
import { GATEWAY_CORS_OPTIONS } from '../../../apps/ai/functions/lib/gateway-cors.ts'

/** CORS policy for the unified Worker mounts of Hasit AI. */
export const aiApiCors = cors({
  origin: ['https://ai.hasit.in', 'https://freellm.hasit.in'],
  credentials: true,
})

/** Keep the outer Worker boundary aligned with the standalone gateway policy. */
export const aiGatewayCors = cors(GATEWAY_CORS_OPTIONS)
