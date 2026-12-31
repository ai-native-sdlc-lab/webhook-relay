import assert from "node:assert/strict";
import { test } from "vitest";
import { loadConfig } from "../src/config.js";

const SOURCE = { name: "payments", secretEnv: "PAY_SECRET", targetUrl: "http://127.0.0.1:9000/" };
const ENV = { ADMIN_TOKEN: "a".repeat(16), PAY_SECRET: "b".repeat(16) };

const load = (file: unknown, env: Record<string, string> = ENV) =>
  loadConfig(JSON.stringify(file), env);

test("비밀값을 환경 변수에서 읽는다", () => {
  const config = load({ port: 8080, sources: [SOURCE] });

  assert.equal(config.port, 8080);
  assert.equal(config.adminToken, ENV.ADMIN_TOKEN);
  assert.equal(config.sources.get("payments")?.secret, ENV.PAY_SECRET);
});

test("비밀값이 없거나 짧으면 시작하지 않는다", () => {
  const file = { port: 8080, sources: [SOURCE] };

  assert.throws(() => load(file, { ADMIN_TOKEN: ENV.ADMIN_TOKEN }), /PAY_SECRET/);
  assert.throws(() => load(file, { ...ENV, ADMIN_TOKEN: "a".repeat(15) }), /ADMIN_TOKEN/);
});

test("잘못된 설정을 거절한다", () => {
  assert.throws(() => load([]), /객체/);
  assert.throws(() => load({ port: 0, sources: [SOURCE] }), /port/);
  assert.throws(() => load({ port: 8080, sources: [] }), /sources/);
  assert.throws(() => load({ port: 8080, sources: [SOURCE, SOURCE] }), /겹치는/);
  assert.throws(() => load({ port: 8080, sources: [{ ...SOURCE, name: "A/B" }] }), /이름/);
  assert.throws(
    () => load({ port: 8080, sources: [{ ...SOURCE, targetUrl: "file:///etc/hosts" }] }),
    /targetUrl/,
  );
});
