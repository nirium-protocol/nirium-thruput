// A real refusal receipt from Futurenet, plus altered copies that must fail.
// LIVE=1 also checks the block it names against the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MlDsa65Signer } from "@thruputchain/client";
import { canonical, checkOffline, DECISION_VERSION, sha256Hex, signReceipt, VERSION } from "../src/receipt.mjs";
import { checkChain, connect } from "../src/chain.mjs";

const FIXTURE = new URL("./fixtures/x402-deny-ml-dsa-65.json", import.meta.url);
const real = () => JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const allOk = (checks) => checks.every((c) => c.ok);
const failed = (checks) => checks.filter((c) => !c.ok).map((c) => c.name);
const rehash = (doc) => {
  doc.content_sha256 = sha256Hex(canonical(doc.record));
  doc.agent.statement = "nirium-audit-v1:" + doc.content_sha256;
};

test("the real refusal receipt passes every offline check", async () => {
  const doc = real();
  assert.equal(doc.version, DECISION_VERSION);
  assert.equal(doc.record.payment, undefined);
  const checks = await checkOffline(doc);
  assert.ok(allOk(checks), failed(checks).join(", "));
});

test("turning the refusal into ALLOW, even re-hashed, fails", async () => {
  const doc = real();
  doc.record.decision.outcome = "ALLOW";
  doc.record.purpose.policy.decision = "ALLOW";
  rehash(doc);
  assert.deepEqual(failed(await checkOffline(doc)), ["refusal with no payment", "ml-dsa-65 signature"]);
});

test("raising the cap after the fact breaks the hash, and re-hashing breaks the signature", async () => {
  const doc = real();
  doc.record.purpose.policy.maxPerPayment = "20000000";
  assert.ok(failed(await checkOffline(doc)).includes("content hash"));
  rehash(doc);
  assert.deepEqual(failed(await checkOffline(doc)), ["ml-dsa-65 signature"]);
});

test("a refusal that also names a payment is rejected", async () => {
  const doc = real();
  doc.record.payment = { from: doc.record.decision.account, amount: "10000000" };
  rehash(doc);
  const f = failed(await checkOffline(doc));
  assert.ok(f.includes("refusal with no payment"));
  assert.ok(f.includes("ml-dsa-65 signature"));
});

test("relabelling the refusal as a payment receipt fails", async () => {
  const doc = real();
  doc.version = VERSION;
  const f = failed(await checkOffline(doc));
  assert.ok(f.includes("network"));
  assert.ok(f.includes("key derives the payer address"));
});

test("another account's key, signing the same refusal honestly, does not derive the account", async () => {
  const other = MlDsa65Signer.fromSeed(new Uint8Array(32).fill(9));
  const doc = await signReceipt(real().record, other);
  assert.equal(doc.version, DECISION_VERSION);
  assert.deepEqual(failed(await checkOffline(doc)), ["key derives the account address"]);
});

test("live: the block the refusal names exists on Futurenet", { skip: !process.env.LIVE }, async () => {
  const checks = await checkChain(real(), await connect(process.env.THRUPUT_RPC_URL));
  assert.ok(allOk(checks), failed(checks).join(", "));
});

test("live: a refusal naming a block hash that isn't there fails", { skip: !process.env.LIVE }, async () => {
  const doc = real();
  doc.record.decision.after.blockHash = "11111111111111111111111111111111";
  const f = failed(await checkChain(doc, await connect(process.env.THRUPUT_RPC_URL)));
  assert.deepEqual(f, ["block it decided after"]);
});
