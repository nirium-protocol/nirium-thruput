// Offline checks on a real Futurenet receipt, plus altered copies that must fail.
// LIVE=1 also runs the RPC checks (needs Futurenet up and not reset since the run).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MlDsa65Signer, Ed25519Signer } from "@thruputchain/client";
import { buildRecord, canonical, checkOffline, signReceipt, sha256Hex } from "../src/receipt.mjs";
import { checkChain, connect } from "../src/chain.mjs";

const FIXTURE = new URL("./fixtures/ml-dsa-65-futurenet.json", import.meta.url);
const real = () => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const allOk = (checks) => checks.every((c) => c.ok);
const failed = (checks) => checks.filter((c) => !c.ok).map((c) => c.name);

test("the real ML-DSA-65 receipt passes every offline check", async () => {
  const checks = await checkOffline(real());
  assert.ok(allOk(checks), failed(checks).join(", "));
});

test("canonical sorts keys recursively and drops whitespace", () => {
  assert.equal(canonical({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: "x" } }), '{"a":{"c":"x","d":[2,{"e":0,"f":1}]},"b":1}');
});

test("a changed amount breaks the content hash and the statement", async () => {
  const doc = real();
  doc.record.payment.amount = "100001";
  const f = failed(await checkOffline(doc));
  assert.ok(f.includes("content hash"));
});

test("a changed amount with a recomputed hash still fails the signature", async () => {
  const doc = real();
  doc.record.payment.amount = "100001";
  doc.content_sha256 = sha256Hex(canonical(doc.record));
  doc.agent.statement = "nirium-audit-v1:" + doc.content_sha256;
  assert.deepEqual(failed(await checkOffline(doc)), ["ml-dsa-65 signature"]);
});

test("one flipped bit in the ML-DSA-65 signature fails only the signature", async () => {
  const doc = real();
  const s = doc.agent.signature;
  const i = 100;
  doc.agent.signature = s.slice(0, i) + ((parseInt(s[i], 16) ^ 1).toString(16)) + s.slice(i + 1);
  assert.deepEqual(failed(await checkOffline(doc)), ["ml-dsa-65 signature"]);
});

test("another account's key, signing the same record honestly, does not derive the payer", async () => {
  const other = MlDsa65Signer.fromSeed(new Uint8Array(32).fill(7));
  const doc = await signReceipt(real().record, other);
  assert.deepEqual(failed(await checkOffline(doc)), ["key derives the payer address"]);
});

test("a wrong account nonce does not derive the payer", async () => {
  const doc = real();
  doc.agent.accountNonce = "1";
  assert.deepEqual(failed(await checkOffline(doc)), ["key derives the payer address"]);
});

test("labelling an ML-DSA-65 signature as ed25519 fails", async () => {
  const doc = real();
  doc.agent.alg = "ed25519";
  const f = failed(await checkOffline(doc));
  assert.ok(f.includes("key and signature sizes"));
});

test("an Ed25519 account receipt round-trips offline", async () => {
  const signer = new Ed25519Signer(new Uint8Array(32).fill(3));
  const { createPubkeyAccount, toBase58 } = await import("@thruputchain/client");
  const from = toBase58(createPubkeyAccount({ signer }).address);
  const record = buildRecord({
    network: "thruput:test", tx: "t", block: 1, from, to: "x", amount: 1, asset: "a", decimals: 7, eventIndex: 0,
  });
  const checks = await checkOffline(await signReceipt(record, signer));
  assert.ok(allOk(checks), failed(checks).join(", "));
});

test("live: the real receipt matches Futurenet", { skip: !process.env.LIVE }, async () => {
  const checks = await checkChain(real(), await connect(process.env.THRUPUT_RPC_URL));
  assert.ok(allOk(checks), failed(checks).join(", "));
});

test("live: a receipt naming another payee fails against the chain", { skip: !process.env.LIVE }, async () => {
  const doc = real();
  doc.record.payment.to = doc.record.payment.from;
  const f = failed(await checkChain(doc, await connect(process.env.THRUPUT_RPC_URL)));
  assert.deepEqual(f, ["to"]);
});
