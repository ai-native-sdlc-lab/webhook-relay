import { randomUUID } from "node:crypto";

export type DeliveryStatus = "pending" | "delivered" | "dead";

export interface Delivery {
  id: string;
  source: string;
  eventId: string;
  receivedAt: number;
  status: DeliveryStatus;
  attempts: number;
  lastError: string | null;
}

export const RETENTION_MS = 24 * 60 * 60 * 1000;

/** 최근 24시간의 전달 기록. 메모리에만 있어 재시작하면 사라진다. */
export class DeliveryStore {
  readonly #byId = new Map<string, Delivery>();
  readonly #byEvent = new Map<string, Delivery>();

  /** 처음 보는 이벤트면 새 기록을, 이미 받은 이벤트면 기존 기록을 돌려준다. */
  register(source: string, eventId: string, now: number): { delivery: Delivery; isNew: boolean } {
    this.#removeExpired(now);
    const existing = this.#byEvent.get(eventKey(source, eventId));
    if (existing) return { delivery: existing, isNew: false };

    const delivery: Delivery = {
      id: randomUUID(),
      source,
      eventId,
      receivedAt: now,
      status: "pending",
      attempts: 0,
      lastError: null,
    };
    this.#byId.set(delivery.id, delivery);
    this.#byEvent.set(eventKey(source, eventId), delivery);
    return { delivery, isNew: true };
  }

  find(id: string): Delivery | undefined {
    return this.#byId.get(id);
  }

  #removeExpired(now: number): void {
    // Map은 넣은 순서를 지키므로 앞에서부터 보면 오래된 것이 먼저 나온다.
    for (const delivery of this.#byId.values()) {
      if (now - delivery.receivedAt < RETENTION_MS) break;
      this.#byId.delete(delivery.id);
      this.#byEvent.delete(eventKey(delivery.source, delivery.eventId));
    }
  }
}

function eventKey(source: string, eventId: string): string {
  return `${source}/${eventId}`;
}
