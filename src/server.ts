import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Config } from "./config.js";
import { deliver, type Send, sendOverHttp, type Sleep } from "./delivery.js";
import { type Log, logToStdout } from "./log.js";
import { safeEqual, verify } from "./signature.js";
import { DeliveryStore } from "./store.js";

export const MAX_BODY_BYTES = 256 * 1024;

export interface Dependencies {
  now?: () => number;
  send?: Send;
  sleep?: Sleep;
  log?: Log;
}

export interface Relay {
  server: Server;
  /** 새 요청을 받지 않고, 진행 중인 전달이 끝나기를 기다린다. */
  close: () => Promise<void>;
}

export function createRelay(config: Config, dependencies: Dependencies = {}): Relay {
  const { now = Date.now, send = sendOverHttp, sleep, log = logToStdout } = dependencies;
  const store = new DeliveryStore();
  const running = new Set<Promise<void>>();

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = (request.url ?? "/").split("?")[0]!;
    const webhook = /^\/webhooks\/([a-z0-9-]+)$/.exec(path);
    const delivery = /^\/deliveries\/([0-9a-f-]+)$/.exec(path);

    if (request.method === "GET" && path === "/healthz") reply(response, 200, { status: "ok" });
    else if (request.method === "POST" && webhook) await receive(webhook[1]!, request, response);
    else if (request.method === "GET" && delivery) showDelivery(delivery[1]!, request, response);
    else reply(response, 404, { error: "not_found" });
  }

  async function receive(
    sourceName: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const body = await readBody(request);
    if (body === null) {
      response.setHeader("connection", "close");
      return reply(response, 413, { error: "body_too_large" });
    }

    const timestamp = header(request, "x-timestamp");
    const eventId = header(request, "x-event-id");
    const source = config.sources.get(sourceName);
    // 등록되지 않은 source도 서명 오류와 똑같이 답해 이름을 알아낼 수 없게 한다.
    if (
      !source ||
      !verify(
        source.secret,
        header(request, "x-signature"),
        { timestamp, eventId, body },
        now(),
      )
    ) {
      log("error", "signature_rejected", { source: sourceName });
      return reply(response, 401, { error: "invalid_signature" });
    }
    if (!/^[\w.-]{1,100}$/.test(eventId)) {
      return reply(response, 400, { error: "invalid_event_id" });
    }
    if (!isJson(body)) return reply(response, 400, { error: "invalid_json" });

    const { delivery, isNew } = store.register(source.name, eventId, now());
    if (!isNew) return reply(response, 200, { status: "duplicate", deliveryId: delivery.id });

    // 보낸 쪽을 기다리게 하지 않으려고 전달은 응답과 따로 진행한다.
    const task = deliver(delivery, source, body, { send, sleep, log }).finally(() =>
      running.delete(task),
    );
    running.add(task);
    reply(response, 202, { status: "accepted", deliveryId: delivery.id });
  }

  function showDelivery(id: string, request: IncomingMessage, response: ServerResponse): void {
    if (!safeEqual(header(request, "authorization"), `Bearer ${config.adminToken}`)) {
      return reply(response, 401, { error: "unauthorized" });
    }
    const delivery = store.find(id);
    if (!delivery) return reply(response, 404, { error: "not_found" });
    reply(response, 200, { ...delivery, receivedAt: new Date(delivery.receivedAt).toISOString() });
  }

  const server = createServer((request, response) => {
    route(request, response).catch((error: unknown) => {
      log("error", "request_failed", { error: error instanceof Error ? error.name : "unknown" });
      if (!response.headersSent) reply(response, 500, { error: "internal_error" });
    });
  });

  return {
    server,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all(running);
    },
  };
}

/** 본문을 읽는다. 제한을 넘으면 나머지를 저장하지 않고 null을 돌려준다. */
async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  return new Promise((resolve, reject) => {
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) resolve(null);
      else chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function header(request: IncomingMessage, name: string): string {
  const value = request.headers[name];
  return typeof value === "string" ? value : "";
}

function isJson(body: Buffer): boolean {
  try {
    JSON.parse(body.toString("utf8"));
    return true;
  } catch {
    return false;
  }
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}
