// Pay on Thruput Futurenet from a pubkey account and write a receipt signed by that account's key.
// Usage: node scripts/pay.mjs [--scheme ml-dsa-65|ed25519] [--amount 0.01]
// Keys: ~/.nirium-keys/thruput-futurenet.json (outside the repo). Futurenet only.
import fs from "node:fs";
import path from "node:path";
import {
  createPubkeyAccount,
  createWalletClient,
  Ed25519Signer,
  gasAmount,
  MlDsa65Signer,
  parseUnits,
  toBase58,
} from "@thruputchain/client";
import { ERC20 } from "@thruputchain/client/contracts";
import { NATIVE_TOKEN_ADDRESS } from "@thruputchain/protocol";
import { buildRecord, checkOffline, networkId, signReceipt } from "../src/receipt.mjs";
import { checkChain, connect, transferAt } from "../src/chain.mjs";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const scheme = arg("--scheme", "ml-dsa-65");
const amountText = arg("--amount", "0.01");
const DECIMALS = 7;

const keys = JSON.parse(fs.readFileSync(path.join(process.env.HOME, ".nirium-keys/thruput-futurenet.json"), "utf8"));
const seed = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const signer =
  scheme === "ml-dsa-65" ? MlDsa65Signer.fromSeed(seed(keys.mldsaPayerSeed)) : new Ed25519Signer(seed(keys.ed25519PayerSeed));
const payer = createPubkeyAccount({ signer });
const payee = createPubkeyAccount({ signer: new Ed25519Signer(seed(keys.payeeSeed)) });

const client = await connect(process.env.THRUPUT_RPC_URL);
if (client.network.name && client.network.name !== "futurenet") throw new Error("Futurenet only");
const wallet = createWalletClient({ client, account: payer });

const { value: balance } = await ERC20.v0_1.getBalanceOf.view({
  client,
  address: NATIVE_TOKEN_ADDRESS,
  caller: payer.address,
  args: { addr: payer.address },
});
if (balance < parseUnits("1", DECIMALS)) {
  const air = await wallet.requestAirdrop();
  console.error(`airdrop ${air.transactionHash ? toBase58(air.transactionHash) : ""}`);
}

const amount = parseUnits(amountText, DECIMALS);
const { transactionHash, receipt } = await wallet.executeAndWait(
  {
    invocation: ERC20.v0_1.transfer.invocation(NATIVE_TOKEN_ADDRESS, gasAmount(500_000n), {
      receiver: payee.address,
      amount,
    }),
    gasLimit: gasAmount(1_000_000n),
  },
  { timeoutMs: 90_000 },
);
const tx = toBase58(transactionHash);
console.error(`paid ${amountText} from ${toBase58(payer.address)} (${scheme}) in ${tx}`);

// The transfer the receipt points at: the TransferEvent emitted by the native token.
const index = receipt.events.findIndex((e) => toBase58(e.address) === toBase58(NATIVE_TOKEN_ADDRESS));
const t = transferAt(receipt, index);
const record = buildRecord({
  network: networkId(client.network.networkHash),
  tx,
  block: receipt.blockHeight,
  from: t.from,
  to: t.to,
  amount: t.amount,
  asset: t.asset,
  decimals: DECIMALS,
  eventIndex: index,
  labels: ["selftest", "futurenet"],
  purpose: { note: "Nirium self-test on Thruput Futurenet" },
});
const doc = await signReceipt(record, signer);

const outDir = path.join("evidence", new Date().toISOString().slice(0, 10));
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `${scheme}-${tx}.json`);
fs.writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");

const checks = [...(await checkOffline(doc)), ...(await checkChain(doc, client))];
for (const c of checks) console.error(`${c.ok ? "PASS" : "FAIL"}  ${c.name}`);
console.log(out);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
