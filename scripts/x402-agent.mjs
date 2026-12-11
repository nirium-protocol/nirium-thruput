// An agent that pays an x402 resource on Thruput Futurenet from a pubkey account, under a spending
// policy that runs before anything is signed, and keeps a receipt signed by the same account key.
// The receipt records what the chain doesn't: which resource was bought, the price it was offered at,
// the policy decision, and a hash of the response body.
// Usage: node scripts/x402-agent.mjs [--url http://127.0.0.1:4021/v1/futurenet/tip] [--max 0.05] [--scheme ml-dsa-65|ed25519]
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  contractAddress,
  createPubkeyAccount,
  createWalletClient,
  Ed25519Signer,
  fromBase58,
  gasAmount,
  hashFromBase58,
  MlDsa65Signer,
  parseUnits,
  toBase58,
} from "@thruputchain/client";
import { ERC20 } from "@thruputchain/client/contracts";
import { NATIVE_TOKEN_ADDRESS } from "@thruputchain/protocol";
import { buildDecision, buildRecord, checkOffline, networkId, signReceipt } from "../src/receipt.mjs";
import { checkChain, connect, transferAt } from "../src/chain.mjs";
import { decodeHeader, encodeHeader, NATIVE_TOKEN, paymentPayload, SCHEME } from "../src/x402.mjs";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const url = arg("--url", "http://127.0.0.1:4021/v1/futurenet/tip");
const maxText = arg("--max", "0.05");
const scheme = arg("--scheme", "ml-dsa-65");
const DECIMALS = 7;
const max = parseUnits(maxText, DECIMALS);

const client = await connect(process.env.THRUPUT_RPC_URL);
if (client.network.name && client.network.name !== "futurenet") throw new Error("Futurenet only");
const network = networkId(client.network.networkHash);

// 1. Ask for the resource. Anything but a 402 with a usable offer ends here.
const first = await fetch(url);
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const offer = decodeHeader(first.headers.get("payment-required"));
const accepted = offer.accepts.find((a) => a.scheme === SCHEME && a.network === network && a.asset === NATIVE_TOKEN);
if (!accepted) throw new Error("no offer this agent can pay: exact, this Futurenet, native token");

const keys = JSON.parse(fs.readFileSync(path.join(process.env.HOME, ".nirium-keys/thruput-futurenet.json"), "utf8"));
const seed = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const signer =
  scheme === "ml-dsa-65" ? MlDsa65Signer.fromSeed(seed(keys.mldsaPayerSeed)) : new Ed25519Signer(seed(keys.ed25519PayerSeed));
const payer = createPubkeyAccount({ signer });
const outDir = path.join("evidence", new Date().toISOString().slice(0, 10));
const offered = { amount: accepted.amount, payTo: accepted.payTo, scheme: accepted.scheme };

// 2. The policy decides before any transaction exists. A refusal never builds or signs one.
const price = BigInt(accepted.amount);
const decision = price <= max ? "ALLOW" : "DENY";
console.error(`${decision}: ${url} costs ${accepted.amount} (cap ${max})`);
if (decision === "DENY") {
  // The account key signs a receipt of the refusal: the price it was asked, its cap, and the chain
  // tip it saw. That is a signature over the receipt text, not over a transaction.
  const tip = await client.getChainTip();
  const record = buildDecision({
    network,
    account: toBase58(payer.address),
    block: tip.blockHeight,
    blockHash: toBase58(tip.blockHash),
    outcome: "DENY",
    labels: ["x402", "futurenet", "selftest"],
    purpose: {
      kind: "x402",
      resource: offer.resource,
      offered,
      policy: { decision, maxPerPayment: max.toString() },
      reason: "price over the cap",
    },
  });
  const doc = await signReceipt(record, signer);
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `x402-deny-${scheme}-${doc.content_sha256.slice(0, 16)}.json`);
  fs.writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");
  const checks = [...(await checkOffline(doc)), ...(await checkChain(doc, client))];
  for (const c of checks) console.error(`${c.ok ? "PASS" : "FAIL"}  ${c.name}`);
  console.log(out);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}

// 3. Sign the transfer the server asked for, without sending it. The server submits it.
const wallet = createWalletClient({ client, account: payer });
const tx = await wallet.prepareExecution({
  invocation: ERC20.v0_1.transfer.invocation(NATIVE_TOKEN_ADDRESS, gasAmount(500_000n), {
    receiver: contractAddress(fromBase58(accepted.payTo, 32)),
    amount: price,
  }),
  gasLimit: gasAmount(1_000_000n),
});
const signed = await wallet.signTransaction(tx);

// 4. Retry with the payment. 200 comes back only after the transfer is committed.
const paid = await fetch(url, {
  headers: { "PAYMENT-SIGNATURE": encodeHeader(paymentPayload(offer.resource, accepted, signed)) },
});
const body = await paid.text();
if (paid.status !== 200) {
  const again = paid.headers.get("payment-required");
  throw new Error(`payment refused: ${paid.status} ${again ? decodeHeader(again).error : body}`);
}
const settled = decodeHeader(paid.headers.get("payment-response"));
console.error(`paid ${accepted.amount} in ${settled.transaction}`);

// 5. A receipt signed by the same account key, bound to the transfer event.
const receipt = await client.getTransactionReceipt({ transactionHash: hashFromBase58(settled.transaction) });
const index = receipt.events.findIndex((e) => toBase58(e.address) === NATIVE_TOKEN);
const t = transferAt(receipt, index);
const record = buildRecord({
  network,
  tx: settled.transaction,
  block: receipt.blockHeight,
  from: t.from,
  to: t.to,
  amount: t.amount,
  asset: t.asset,
  decimals: DECIMALS,
  eventIndex: index,
  labels: ["x402", "futurenet", "selftest"],
  purpose: {
    kind: "x402",
    resource: offer.resource,
    offered,
    policy: { decision, maxPerPayment: max.toString() },
    response: { status: paid.status, bodySha256: createHash("sha256").update(body).digest("hex") },
  },
});
const doc = await signReceipt(record, signer);

fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `x402-${scheme}-${settled.transaction}.json`);
fs.writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");

const checks = [...(await checkOffline(doc)), ...(await checkChain(doc, client))];
for (const c of checks) console.error(`${c.ok ? "PASS" : "FAIL"}  ${c.name}`);
console.log(out);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
