export interface Env {
  DB: D1Database;
  ADMIN_TOKEN?: string;
  VISION_MASTER_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  OWNER_EMAIL?: string;
  PUBLIC_ORIGIN: string;
  AUTH_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export class Problem extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function json(body: unknown, status = 200, headers?: HeadersInit) {
  const result = new Headers(headers);
  result.set("Cache-Control", "no-store");
  result.set("X-Content-Type-Options", "nosniff");
  return Response.json(body, { status, headers: result });
}

export async function bodyText(request: Request | Response, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Problem(400, "invalid_request", "요청 본문이 필요해요.");
  const decoder = new TextDecoder();
  let result = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return result + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Problem(413, "body_too_large", "요청 용량이 너무 커요. 나눠서 시도해 주세요.");
    }
    result += decoder.decode(value, { stream: true });
  }
}

export async function readJson(request: Request, limit = 16_384): Promise<unknown> {
  const text = await bodyText(request, limit);
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(400, "invalid_request", "올바른 JSON 요청이 필요해요.");
  }
}
