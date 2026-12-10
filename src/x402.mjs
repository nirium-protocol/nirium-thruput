// x402 v2 "exact" payments on Thruput Futurenet, with no facilitator: the client signs a transfer
// and the resource server checks it, submits it and waits for it. The server holds no key.
// Header names and shapes follow x402 v2 (PAYMENT-REQUIRED, PAYMENT-SIGNATURE, PAYMENT-RESPONSE).
import { createHash } from "node:crypto";
import {
  decodeDefaultWalletRequests,
  deserializeSignedTransaction,
  sendTransaction,
  serializeSignedTransaction,
  toBase58,
  waitForTransactionReceipt,
} from "@thruputchain/client";
import { ERC20 } from "@thruputchain/client/contracts";
import { NATIVE_TOKEN_ADDRESS } from "@thruputchain/protocol";
import { transferAt } from "./chain.mjs";
import { networkId } from "./receipt.mjs";

export const X402_VERSION = 2;
export const SCHEME = "exact";
export const NATIVE_TOKEN = toBase58(NATIVE_TOKEN_ADDRESS);
const transfer = ERC20.v0_1.transfer;

const b64json = (obj) =>
  Buffer.from(JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toString("base64");
export const encodeHeader = b64json;
export function decodeHeader(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/=]+$/.test(value)) throw new Error("header is not base64");
  const obj = JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("header must decode to a JSON object");
  return obj;
}

/** PaymentRequirements for a price in atomic units of the native token. */
export function requirements({ networkHash, payTo, amount, maxTimeoutSeconds = 60 }) {
  return {
    scheme: SCHEME,
    network: networkId(networkHash),
    asset: NATIVE_TOKEN,
    amount: amount.toString(),
    payTo,
    maxTimeoutSeconds,
    extra: { decimals: 7, settlement: "resource-server" },
  };
}

export const paymentRequired = (resource, accepts, error) => ({
  x402Version: X402_VERSION,
  ...(error ? { error } : {}),
  resource,
  accepts,
});

/** Client side: the PaymentPayload carrying the signed transaction. */
export function paymentPayload(resource, accepted, signedTransaction) {
  return {
    x402Version: X402_VERSION,
    resource,
    accepted,
    payload: { transaction: Buffer.from(serializeSignedTransaction(signedTransaction)).toString("base64") },
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Check a PaymentPayload against what the server asked for, before anything is submitted.
 * Returns { isValid, invalidReason?, payer?, signed?, key? }. `tip` is the current block height.
 */
export function verifyPayment(payload, req, { tip, seen = new Set() } = {}) {
  const bad = (invalidReason) => ({ isValid: false, invalidReason });
  if (payload?.x402Version !== X402_VERSION) return bad("unsupported_x402_version");
  const a = payload.accepted || {};
  for (const k of ["scheme", "network", "asset", "amount", "payTo"]) if (a[k] !== req[k]) return bad(`accepted_${k}_mismatch`);

  let bytes, signed;
  try {
    bytes = Buffer.from(payload.payload?.transaction ?? "", "base64");
    signed = deserializeSignedTransaction(new Uint8Array(bytes));
  } catch {
    return bad("invalid_transaction_encoding");
  }
  const key = createHash("sha256").update(bytes).digest("hex");
  if (seen.has(key)) return bad("replayed_transaction");

  const tx = signed.tx;
  if (tx.contracts_to_deploy?.length) return bad("deploys_contracts");
  const payer = toBase58(tx.invocation.invoked_address);
  const reqs = decodeDefaultWalletRequests(tx.invocation);
  if (!reqs || reqs.wrapper !== "DefaultWallet.execute") return bad("not_a_wallet_execute");
  if (reqs.requestedCalls.length !== 1) return bad("more_than_one_call");
  const call = reqs.requestedCalls[0];
  if (toBase58(call.invoked_address) !== req.asset) return bad("wrong_asset");
  if (!same([...call.entrypoint], [...transfer.entrypoint])) return bad("not_a_transfer");
  let args;
  try {
    args = transfer.decodeArgs(call.calldata);
  } catch {
    return bad("invalid_transfer_args");
  }
  if (toBase58(args.receiver) !== req.payTo) return bad("wrong_recipient");
  if (args.amount.toString() !== req.amount) return bad("wrong_amount");

  if (tip !== undefined) {
    const expiry = BigInt(tx.uniquifier.block_expiry_height);
    if (expiry <= BigInt(tip)) return bad("transaction_expired");
  }
  return { isValid: true, payer, signed, key };
}

/** Submit the client's transaction and require the exact transfer in the committed receipt. */
export async function settle(client, verified, req, { timeoutMs = 90_000 } = {}) {
  const fail = (errorReason, extra = {}) => ({ success: false, errorReason, transaction: "", network: req.network, ...extra });
  let hash;
  try {
    hash = await sendTransaction(client, verified.signed);
  } catch (e) {
    return fail("submit_failed", { errorMessage: e.message });
  }
  const transaction = toBase58(hash);
  const receipt = await waitForTransactionReceipt(client, hash, { timeoutMs });
  if (receipt.execution?.result !== "return") return fail("transaction_failed", { transaction });
  const index = receipt.events.findIndex((e) => toBase58(e.address) === req.asset);
  let t;
  try {
    t = transferAt(receipt, index);
  } catch {
    return fail("no_transfer_event", { transaction });
  }
  if (t.from !== verified.payer || t.to !== req.payTo || t.amount !== req.amount)
    return fail("transfer_mismatch", { transaction });
  return {
    success: true,
    payer: verified.payer,
    transaction,
    network: req.network,
    amount: req.amount,
    extra: { block: receipt.blockHeight.toString(), eventIndex: index },
  };
}
