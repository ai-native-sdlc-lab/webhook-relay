import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, test } from "vitest";
import type { Config } from "../src/config.js";
import { type Send, sendOverHttp } from "../src/delivery.js";
import { createRelay, MAX_BODY_BYTES, type Relay } from "../src/server.js";
import { sign } from "../src/signature.js";
import { RETENTION_MS } from "../src/store.js";

const SECRET = "test-secret-0123456789";
const ADMIN = { authorization: "Bearer test-admin-token-123" };
const CONFIG: Config = {
  port: 0,
  adminToken: "test-admin-token-123",
  sources: new Map([
    ["payments", { name: "payments", secret: SECRET, targetUrl: "http://127.0.0.1:1/" }],
  ]),
};

let relay: Relay | undefined;
afterEach(async () => {
  await relay?.close();
  relay = undefined;
});

/** results는 시도마다의 결과다. 숫자는 HTTP 상태, Error는 연결 실패를 뜻한다. */
async function start(results: (number | Error)[] = [200]) {
  const state = { now: Date.UTC(2026, 2, 10), sent: 0, waits: [] as number[] };
  const send: Send = async () => {
    const result = results[state.sent++];
    if (result === undefined) throw new Error("예상보다 많이 보냈습니다");
    if (result instanceof Error) throw result;
    return result;
  };
  relay = createRelay(CONFIG, {
    now: () => state.now,
    send,
    sleep: async (ms) => state.waits.push(ms),
    log: () => undefined,
  });
  await new Promise<void>((resolve) => relay!.server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`;

  async function post(eventId: string, text = "{}", headers = {}, source = "payments") {
    const timestamp = String(state.now / 1000);
    const signature = sign(SECRET, { timestamp, eventId, body: Buffer.from(text) });
    const response = await fetch(`${url}/webhooks/${source}`, {
      method: "POST",
      headers: {
        "x-timestamp": timestamp,
        "x-event-id": eventId,
        "x-signature": signature,
        ...headers,
      },
      body: text,
    });
    return { status: response.status, body: (await response.json()) as Record<string, string> };
  }

  async function finished(deliveryId: string | undefined) {
    for (;;) {
      const response = await fetch(`${url}/deliveries/${deliveryId}`, { headers: ADMIN });
      const delivery = (await response.json()) as Record<string, unknown>;
      if (delivery["status"] !== "pending") return delivery;
    }
  }
  return { state, url, post, finished };
}

test("받은 이벤트를 전달하고 결과를 조회한다", async () => {
  const { post, finished } = await start();
  const { status, body } = await post("evt-1");
  const delivery = await finished(body["deliveryId"]);

  assert.equal(status, 202);
  assert.equal(delivery["status"], "delivered");
  assert.equal(delivery["attempts"], 1);
});

test("같은 이벤트는 24시간 동안 한 번만 전달한다", async () => {
  const { state, post, finished } = await start([200, 200]);
  const first = await post("evt-1");
  await finished(first.body["deliveryId"]);

  state.now += RETENTION_MS - 1000;
  const repeated = await post("evt-1");
  assert.equal(repeated.status, 200);
  assert.deepEqual(repeated.body, {
    status: "duplicate",
    deliveryId: first.body["deliveryId"],
  });
  assert.equal(state.sent, 1);

  state.now += 1000;
  assert.equal((await post("evt-1")).status, 202);
});

test("일시적인 오류는 간격을 늘리며 다시 보낸다", async () => {
  const { state, post, finished } = await start([500, 429, new Error("연결 실패"), 200]);
  const delivery = await finished((await post("evt-1")).body["deliveryId"]);

  assert.equal(delivery["status"], "delivered");
  assert.deepEqual(state.waits, [1000, 2000, 4000]);
});

test("다섯 번 실패하면 포기한다", async () => {
  const { state, post, finished } = await start([503, 503, 503, 503, 503]);
  const delivery = await finished((await post("evt-1")).body["deliveryId"]);

  assert.equal(delivery["status"], "dead");
  assert.equal(delivery["lastError"], "HTTP 503");
  assert.equal(state.sent, 5);
});

test("다시 보내도 소용없는 오류는 바로 포기한다", async () => {
  const { state, post, finished } = await start([400]);
  const delivery = await finished((await post("evt-1")).body["deliveryId"]);

  assert.equal(delivery["status"], "dead");
  assert.equal(state.sent, 1);
});

test("서명이 틀린 요청과 등록되지 않은 source를 똑같이 거절한다", async () => {
  const { state, post } = await start();
  const forged = await post("evt-1", "{}", { "x-signature": "sha256=00" });
  const unknown = await post("evt-1", "{}", {}, "nobody");

  assert.equal(forged.status, 401);
  assert.deepEqual(forged, unknown);
  assert.equal(state.sent, 0);
});

test("잘못된 본문과 이벤트 ID를 거절한다", async () => {
  const { post } = await start();

  assert.equal((await post("evt-1", "{")).status, 400);
  assert.equal((await post("evt 1")).status, 400);
});

test("본문은 256KB까지만 받는다", async () => {
  const { post } = await start();
  const jsonOfSize = (bytes: number) => `"${"a".repeat(bytes - 2)}"`;

  assert.equal((await post("evt-1", jsonOfSize(MAX_BODY_BYTES))).status, 202);
  assert.equal((await post("evt-2", jsonOfSize(MAX_BODY_BYTES + 1))).status, 413);
});

test("전달 기록은 관리자 토큰이 있어야 볼 수 있다", async () => {
  const { url, post } = await start();
  const { body } = await post("evt-1");
  const path = `${url}/deliveries/${body["deliveryId"]}`;

  assert.equal((await fetch(path)).status, 401);
  assert.equal((await fetch(path, { headers: { authorization: "Bearer x" } })).status, 401);
  assert.equal((await fetch(path, { headers: ADMIN })).status, 200);
});

test("실제 HTTP로 본문을 그대로 전달하고 리다이렉트는 따라가지 않는다", async () => {
  const received: string[] = [];
  const target = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      received.push(`${request.url} ${request.headers["x-event-id"]} ${text}`);
      response.writeHead(request.url === "/moved" ? 302 : 200, { location: "/elsewhere" }).end();
    });
  });
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
  const source = { name: "payments", secret: SECRET };
  const body = Buffer.from('{"금액": 1000}');

  try {
    assert.equal(await sendOverHttp({ ...source, targetUrl: `${base}/ok` }, "e1", body), 200);
    assert.equal(await sendOverHttp({ ...source, targetUrl: `${base}/moved` }, "e2", body), 302);
    assert.deepEqual(received, ['/ok e1 {"금액": 1000}', '/moved e2 {"금액": 1000}']);
  } finally {
    target.close();
  }
});
