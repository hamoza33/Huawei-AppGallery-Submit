import crypto from "crypto";

const DEFAULT_TTL_SECONDS = 20 * 60;

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is required for external APK downloads");
  return value;
}

function signature(uploadId: string, expires: number): string {
  return crypto.createHmac("sha256", secret()).update(`${uploadId}:${expires}`).digest("base64url");
}

export function createExternalApkToken(uploadId: string, ttlSeconds = DEFAULT_TTL_SECONDS): { expires: number; token: string } {
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  return { expires, token: signature(uploadId, expires) };
}

export function verifyExternalApkToken(uploadId: string, expiresValue: string | null, token: string | null): boolean {
  if (!expiresValue || !token || !/^\d+$/.test(expiresValue)) return false;
  const expires = Number(expiresValue);
  if (!Number.isSafeInteger(expires) || expires < Math.floor(Date.now() / 1000) || expires > Math.floor(Date.now() / 1000) + 3600) return false;
  const expected = signature(uploadId, expires);
  const actualBuffer = Buffer.from(token);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}
