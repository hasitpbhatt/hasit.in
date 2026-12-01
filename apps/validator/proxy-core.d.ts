export function handleProxy(request: Request, env?: {
  DEFAULT_TARGET?: string;
  ALLOWED_TARGETS?: string;
}): Promise<Response>;
