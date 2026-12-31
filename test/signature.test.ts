import assert from "node:assert/strict";
import { test } from "vitest";
import { sign, verify } from "../src/signature.js";

const SECRET = "test-secret-0123456789";
const NOW = 1_773_100_800;
const REQUEST = { timestamp: String(NOW), eventId: "evt-1", body: Buffer.from("{}") };
const SIGNATURE = sign(SECRET, REQUEST);

const check = (change: Partial<typeof REQUEST>, signature = SIGNATURE, now = NOW) =>
  verify(SECRET, signature, { ...REQUEST, ...change }, now * 1000);

test("올바른 서명을 받아들인다", () => {
  assert.equal(check({}), true);
});

test("서명한 내용이 하나라도 바뀌면 거절한다", () => {
  assert.equal(check({ body: Buffer.from("[]") }), false);
  assert.equal(check({ eventId: "evt-2" }), false);
  assert.equal(check({ timestamp: String(NOW + 1) }), false);
  assert.equal(check({}, sign("another-secret-123456", REQUEST)), false);
  assert.equal(check({}, ""), false);
});

test("5분보다 오래되었거나 앞선 요청을 거절한다", () => {
  assert.equal(check({}, SIGNATURE, NOW + 300), true);
  assert.equal(check({}, SIGNATURE, NOW + 301), false);
  assert.equal(check({}, SIGNATURE, NOW - 300), true);
  assert.equal(check({}, SIGNATURE, NOW - 301), false);
});

test("숫자가 아닌 시각은 서명이 맞아도 거절한다", () => {
  const request = { ...REQUEST, timestamp: "NaN" };
  assert.equal(verify(SECRET, sign(SECRET, request), request, NOW * 1000), false);
});
