import { cors } from 'hono/cors'
import { GATEWAY_CORS_OPTIONS } from '../../../apps/freellm/functions/lib/gateway-cors.ts'

/** CORS policy for the unified Worker mounts of the FreeLLM app. */
export const freellmApiCors = cors({
  origin: ['https://ai.hasit.in', 'https://freellm.hasit.in'],
  credentials: true,
})

/** Keep the outer Worker boundary aligned with the standalone gateway policy. */
export const freellmGatewayCors = cors(GATEWAY_CORS_OPTIONS)
