import type { NextRequest } from "next/server";

function forwardedPublicHost(headers: Headers): string | null {
  return headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    headers.get("host")?.split(",")[0]?.trim() ||
    null;
}

/**
 * Require browser writes to come from the same public origin. Reverse proxies
 * commonly rewrite request.url to the internal upstream (127.0.0.1:8115), so
 * compare Origin against the forwarded public host instead of that URL.
 */
export function isSameOriginRequest(request: Request | NextRequest): boolean {
  const origin = request.headers.get("origin");
  const publicHost = forwardedPublicHost(request.headers);
  if (!origin || !publicHost) return false;
  try {
    const originUrl = new URL(origin);
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (forwardedProto && originUrl.protocol.replace(":", "") !== forwardedProto) return false;
    return originUrl.host === publicHost;
  } catch {
    return false;
  }
}
