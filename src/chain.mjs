// Checks against a Thruput RPC: the network, the transaction receipt and the transfer event.
import { createThruputClient, futurenet, hashFromBase58, toBase58 } from "@thruputchain/client";
import { thruput_erc20_if } from "@thruputchain/client/contracts";
import { DECISION_VERSION, networkId } from "./receipt.mjs";

const TransferEvent = thruput_erc20_if.v0_1.events.TransferEvent;

export async function connect(rpcUrl) {
  return createThruputClient({ cluster: futurenet(rpcUrl ? { rpcUrl } : {}) });
}

/** Read the transfer at `index` of a committed receipt. Throws if it isn't a TransferEvent. */
export function transferAt(receipt, index) {
  const raw = receipt.events?.[index];
  if (!raw) throw new Error(`no event at index ${index}`);
  const ev = TransferEvent.decode(raw);
  return {
    asset: toBase58(raw.address),
    from: toBase58(ev.topics.from),
    to: toBase58(ev.topics.to),
    amount: ev.fields.amount.toString(),
  };
}

export async function checkChain(doc, client) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const p = doc.record.payment;

  const here = networkId(client.network.networkHash);
  add("RPC is the receipt's network", here === doc.network, here);
  if (here !== doc.network) return checks;

  if (doc.version === DECISION_VERSION) {
    // No transaction to find. Check the block the agent saw when it decided.
    const a = doc.record.decision?.after ?? {};
    let block = null;
    try {
      block = await client.getBlockByHeight({ blockHeight: BigInt(a.block) });
    } catch (e) {
      add("block it decided after", false, e.message);
      return checks;
    }
    add("block it decided after", Boolean(block) && toBase58(block.blockHash) === a.blockHash, block ? toBase58(block.blockHash) : "not found");
    return checks;
  }

  let receipt = null;
  try {
    receipt = await client.getTransactionReceipt({ transactionHash: hashFromBase58(p.tx) });
  } catch (e) {
    add("transaction found", false, e.message);
    return checks;
  }
  add("transaction found", Boolean(receipt), p.tx);
  if (!receipt) return checks;
  add("executed (result: return)", receipt.execution?.result === "return", receipt.execution?.result);
  add("block", receipt.blockHeight.toString() === p.block, receipt.blockHeight.toString());

  let t = null;
  try {
    t = transferAt(receipt, p.locator?.index);
  } catch (e) {
    add("TransferEvent at locator", false, e.message);
    return checks;
  }
  add("TransferEvent at locator", p.locator?.kind === "thruput-receipt-event", `index ${p.locator?.index}`);
  add("asset", t.asset === p.asset, t.asset);
  add("from", t.from === p.from, t.from);
  add("to", t.to === p.to, t.to);
  add("amount", t.amount === p.amount, t.amount);
  return checks;
}
