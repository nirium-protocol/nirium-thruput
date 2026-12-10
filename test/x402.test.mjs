// What the x402 server checks before it submits anything. Offline: the fixture is a Futurenet transfer
// that was signed and never sent (it has expired), so nothing here touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decodeHeader, encodeHeader, verifyPayment } from "../src/x402.mjs";

const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/x402-payload.json", import.meta.url), "utf8"));
const req = fx.requirements;
const copy = (o) => structuredClone(o);

test("a payload that pays exactly what was asked passes", () => {
  const v = verifyPayment(fx.payload, req);
  assert.equal(v.isValid, true, v.invalidReason);
  assert.equal(v.payer, "HrQ9G2FGTpdbjausqc1oRs4dzhWj6AYpGx6Q41NyqF5K");
});

test("the header round-trips as base64 JSON", () => {
  assert.deepEqual(decodeHeader(encodeHeader(fx.payload)), fx.payload);
  assert.throws(() => decodeHeader("not base64!"));
});

test("a client that claims a higher price than its transfer pays is refused", () => {
  const asked = { ...req, amount: "200000" };
  const p = copy(fx.payload);
  p.accepted = asked;
  assert.equal(verifyPayment(p, asked).invalidReason, "wrong_amount");
});

test("a transfer to someone else is refused", () => {
  const asked = { ...req, payTo: "43Y95EaTi4aEKLostNsZjfYFpgEebNKePqFUNE6fC1wp" };
  const p = copy(fx.payload);
  p.accepted = asked;
  assert.equal(verifyPayment(p, asked).invalidReason, "wrong_recipient");
});

test("a transfer of another token is refused", () => {
  const asked = { ...req, asset: "11111111111111111111111111111113" };
  const p = copy(fx.payload);
  p.accepted = asked;
  assert.equal(verifyPayment(p, asked).invalidReason, "wrong_asset");
});

test("an offer the client changed is refused before decoding the transaction", () => {
  const p = copy(fx.payload);
  p.accepted.amount = "1";
  assert.equal(verifyPayment(p, req).invalidReason, "accepted_amount_mismatch");
});

test("the same payment twice is refused", () => {
  const seen = new Set();
  const first = verifyPayment(fx.payload, req, { seen });
  assert.equal(first.isValid, true);
  seen.add(first.key);
  assert.equal(verifyPayment(fx.payload, req, { seen }).invalidReason, "replayed_transaction");
});

test("an expired transaction is refused", () => {
  assert.equal(verifyPayment(fx.payload, req, { tip: BigInt(fx.expiry) }).invalidReason, "transaction_expired");
  assert.equal(verifyPayment(fx.payload, req, { tip: BigInt(fx.expiry) - 1n }).isValid, true);
});

test("bytes that aren't a signed transaction are refused", () => {
  const p = copy(fx.payload);
  p.payload.transaction = Buffer.from("not a transaction").toString("base64");
  assert.equal(verifyPayment(p, req).invalidReason, "invalid_transaction_encoding");
});

test("another x402 version is refused", () => {
  const p = copy(fx.payload);
  p.x402Version = 1;
  assert.equal(verifyPayment(p, req).invalidReason, "unsupported_x402_version");
});
