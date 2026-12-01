declare module '*apps/finance/api/*.js' {
  export function GET(request: Request, env?: Record<string, unknown>): Promise<Response>;
  export function OPTIONS(): Response;
}
