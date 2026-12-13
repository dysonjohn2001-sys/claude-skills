export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

/** Wrap a handler with CORS, JSON errors and log redaction (no bodies or tokens are logged). */
export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status);
      console.error(JSON.stringify({ level: 'error', fn: new URL(req.url).pathname, message: redactLog(String((e as Error)?.message ?? e)) }));
      return json({ error: 'Internal error', code: 'internal' }, 500);
    }
  };
}

export function redactLog(s: string): string {
  return s
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, '[card]')
    .replace(/(bearer|token|key|secret|password)[=: ]+[\w.\-]+/gi, '$1=[redacted]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .slice(0, 500);
}

export async function readJson<T>(req: Request, maxBytes = 1_000_000): Promise<T> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Request too large');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}
