export interface Env {
  DB: D1Database;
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

export async function bodyText(request: Request, limit: number) {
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
      throw new Problem(413, "body_too_large", "한 번에 동기화할 수 있는 데이터 크기를 초과했어요.");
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
