// Nirium payment receipts on Project Thruput (Futurenet, alpha).
// Format: docs/payment-receipt-v1.md. The paying account's own key signs the receipt,
// so a verifier derives the payer address from the key in the receipt. No key registry.
import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as ed from "@noble/ed25519";
import {
  derivePubkeyAccountAddress,
  pubkeyAccountPreimage,
  toBase58,
} from "@thruputchain/client";
import {
  CryptographicScheme,
  ed25519PublicKey,
  mlDsa65PublicKey,
} from "@thruputchain/protocol";

export const VERSION = "nirium-thruput-payment-v1";
/** A decision with no payment behind it, such as a refusal by the agent's policy. */
export const DECISION_VERSION = "nirium-thruput-decision-v1";
export const STATEMENT_PREFIX = "nirium-audit-v1:";
export const NETWORK_PREFIX = "thruput:";

const ALGS = {
  "ml-dsa-65": { scheme: CryptographicScheme.MlDsa65, field: "mldsa65", keyLen: 1952, sigLen: 3309 },
  ed25519: { scheme: CryptographicScheme.Ed25519, field: "ed25519", keyLen: 32, sigLen: 64 },
};

/** Keys sorted recursively, no whitespace. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
export const toHex0x = (bytes) => `0x${Buffer.from(bytes).toString("hex")}`;
export function fromHex0x(text) {
  if (typeof text !== "string" || !/^0x([0-9a-f]{2})*$/.test(text)) throw new Error("expected 0x lowercase hex");
  return Uint8Array.from(Buffer.from(text.slice(2), "hex"));
}

export function networkId(networkHash) {
  return NETWORK_PREFIX + toBase58(networkHash);
}

/** Build the record for one native-token (or ERC-20) transfer found in a receipt. */
export function buildRecord({ network, tx, block, from, to, amount, asset, decimals, eventIndex, labels, purpose }) {
  const record = {
    payment: {
      amount: String(amount),
      asset,
      block: String(block),
      decimals,
      from,
      locator: { index: eventIndex, kind: "thruput-receipt-event" },
      network,
      to,
      tx,
    },
  };
  if (labels?.length) record.labels = labels;
  if (purpose) record.purpose = purpose;
  return record;
}

/**
 * Build the record for a decision the agent took without paying, such as a refusal by its policy.
 * `block` and `blockHash` are the chain tip when it decided: a verifier can check that the block
 * exists, which shows the decision was signed after it. Nothing here proves exactly when.
 */
export function buildDecision({ network, account, block, blockHash, outcome = "DENY", labels, purpose }) {
  const record = {
    decision: {
      account,
      after: { block: String(block), blockHash },
      network,
      outcome,
    },
  };
  if (labels?.length) record.labels = labels;
  if (purpose) record.purpose = purpose;
  return record;
}

/** Sign a record with the paying account's SDK signer (Ed25519Signer or MlDsa65Signer). */
export async function signReceipt(record, signer, { accountNonce = 0n } = {}) {
  const content = sha256Hex(canonical(record));
  const statement = STATEMENT_PREFIX + content;
  const alg = signer.publicKey.scheme === CryptographicScheme.MlDsa65 ? "ml-dsa-65" : "ed25519";
  const { field } = ALGS[alg];
  const signature = await signer.sign(new TextEncoder().encode(statement));
  return {
    version: record.decision ? DECISION_VERSION : VERSION,
    content_sha256: content,
    record,
    agent: {
      accountNonce: accountNonce.toString(),
      alg,
      key: toHex0x(signer.publicKey[field]),
      signature: toHex0x(signature[field]),
      statement,
    },
    network: (record.payment ?? record.decision).network,
  };
}

/** Checks that need no network. Returns [{name, ok, detail}]. */
export async function checkOffline(doc) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const isDecision = doc?.version === DECISION_VERSION;
  const p = isDecision ? doc?.record?.decision : doc?.record?.payment;
  add("version", doc?.version === VERSION || isDecision, doc?.version);
  add("network", typeof doc?.network === "string" && doc.network.startsWith(NETWORK_PREFIX) && p?.network === doc.network, doc?.network);
  if (isDecision) {
    // A refusal names no payment: a decision record that also carries one is malformed.
    add("refusal with no payment", p?.outcome === "DENY" && doc.record.payment === undefined, p?.outcome);
  }

  const content = doc?.record ? sha256Hex(canonical(doc.record)) : "";
  add("content hash", content === doc?.content_sha256, content);
  add("statement", doc?.agent?.statement === STATEMENT_PREFIX + doc?.content_sha256);

  const alg = ALGS[doc?.agent?.alg];
  let key, sig;
  try {
    key = fromHex0x(doc.agent.key);
    sig = fromHex0x(doc.agent.signature);
  } catch {}
  const sizes = Boolean(alg && key?.length === alg.keyLen && sig?.length === alg.sigLen);
  add("key and signature sizes", sizes, doc?.agent?.alg);

  let sigOk = false;
  if (sizes) {
    const msg = new TextEncoder().encode(doc.agent.statement);
    try {
      sigOk = doc.agent.alg === "ml-dsa-65" ? ml_dsa65.verify(sig, msg, key) : await ed.verifyAsync(sig, msg, key);
    } catch {
      sigOk = false;
    }
  }
  add(`${doc?.agent?.alg ?? "?"} signature`, sigOk);

  let derived = "";
  if (sizes) {
    const publicKey =
      doc.agent.alg === "ml-dsa-65"
        ? { scheme: CryptographicScheme.MlDsa65, mldsa65: mlDsa65PublicKey(key) }
        : { scheme: CryptographicScheme.Ed25519, ed25519: ed25519PublicKey(key) };
    try {
      derived = toBase58(derivePubkeyAccountAddress(pubkeyAccountPreimage(publicKey, BigInt(doc.agent.accountNonce ?? "0"))));
    } catch {}
  }
  const who = isDecision ? p?.account : p?.from;
  add(isDecision ? "key derives the account address" : "key derives the payer address", derived !== "" && derived === who, derived);
  return checks;
}
