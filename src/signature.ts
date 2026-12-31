import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const TOLERANCE_SECONDS = 5 * 60;

export interface SignedRequest {
  timestamp: string;
  eventId: string;
  body: Buffer;
}

/** 시각과 이벤트 ID도 서명해, 본문을 그대로 두고 이 값만 바꿔 다시 보내지 못하게 한다. */
export function sign(secret: string, { timestamp, eventId, body }: SignedRequest): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${eventId}.`)
    .update(body)
    .digest("hex");
  return `sha256=${digest}`;
}

export function verify(
  secret: string,
  signature: string,
  request: SignedRequest,
  nowMs: number,
): boolean {
  if (!/^\d{1,12}$/.test(request.timestamp)) return false;
  const age = Math.abs(Math.floor(nowMs / 1000) - Number(request.timestamp));
  return age <= TOLERANCE_SECONDS && safeEqual(signature, sign(secret, request));
}

/** 비교에 걸리는 시간으로 값을 추측할 수 없게 한다. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
