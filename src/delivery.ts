import { setTimeout as delay } from "node:timers/promises";
import type { Source } from "./config.js";
import type { Log } from "./log.js";
import type { Delivery } from "./store.js";

export const MAX_ATTEMPTS = 5;
const FIRST_DELAY_MS = 1000;
const SEND_TIMEOUT_MS = 10_000;

/** 대상 서버로 한 번 보내고 HTTP 상태 코드를 돌려준다. 연결에 실패하면 예외를 던진다. */
export type Send = (source: Source, eventId: string, body: Buffer) => Promise<number>;
export type Sleep = (ms: number) => Promise<unknown>;

export const sendOverHttp: Send = async (source, eventId, body) => {
  const response = await fetch(source.targetUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-event-id": eventId,
      "x-webhook-source": source.name,
    },
    body,
    redirect: "manual", // 설정한 주소가 아닌 곳으로는 보내지 않는다.
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.status;
};

/** 성공하거나, 다시 보내도 소용없거나, 횟수를 다 쓸 때까지 보낸다. */
export async function deliver(
  delivery: Delivery,
  source: Source,
  body: Buffer,
  { send, sleep = delay, log }: { send: Send; sleep?: Sleep; log: Log },
): Promise<void> {
  while (delivery.status === "pending") {
    delivery.attempts += 1;
    const { error, retryable } = await attempt(send, source, delivery.eventId, body);
    delivery.lastError = error;

    if (error === null) delivery.status = "delivered";
    else if (!retryable || delivery.attempts >= MAX_ATTEMPTS) delivery.status = "dead";

    log(delivery.status === "dead" ? "error" : "info", "delivery_attempt", {
      deliveryId: delivery.id,
      source: delivery.source,
      eventId: delivery.eventId,
      attempt: delivery.attempts,
      status: delivery.status,
      error,
    });
    if (delivery.status === "pending") await sleep(FIRST_DELAY_MS * 2 ** (delivery.attempts - 1));
  }
}

async function attempt(
  send: Send,
  source: Source,
  eventId: string,
  body: Buffer,
): Promise<{ error: string | null; retryable: boolean }> {
  try {
    const status = await send(source, eventId, body);
    if (status >= 200 && status < 300) return { error: null, retryable: false };
    return { error: `HTTP ${status}`, retryable: status >= 500 || status === 429 };
  } catch (error) {
    return { error: error instanceof Error ? error.name : "UnknownError", retryable: true };
  }
}
