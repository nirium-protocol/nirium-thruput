# nirium-thruput-decision-v1

A receipt for a decision with no payment behind it: today, an agent's policy refusing to pay. The
account that would have paid signs it with its own key, the same way as
[`nirium-thruput-payment-v1`](payment-receipt-v1.md), so a verifier derives the account address from
the key in the receipt.

A refusal leaves nothing on chain. This receipt is the only record that the agent was asked to pay,
what it was asked, and that its policy said no.

## Document

```json
{
  "version": "nirium-thruput-decision-v1",
  "content_sha256": "<sha256 hex of canonical(record)>",
  "record": {
    "decision": {
      "account": "<the account that would have paid, base58>",
      "after": { "block": "1059356", "blockHash": "<that block's hash, base58>" },
      "network": "thruput:<networkHash, base58>",
      "outcome": "DENY"
    },
    "labels": ["x402", "futurenet", "selftest"],
    "purpose": {
      "kind": "x402",
      "resource": { "url": "...", "description": "...", "mimeType": "application/json" },
      "offered": { "amount": "10000000", "payTo": "<base58>", "scheme": "exact" },
      "policy": { "decision": "DENY", "maxPerPayment": "500000" },
      "reason": "price over the cap"
    }
  },
  "agent": {
    "accountNonce": "0",
    "alg": "ml-dsa-65 | ed25519",
    "key": "<0x hex public key>",
    "signature": "<0x hex signature over statement>",
    "statement": "nirium-audit-v1:<content_sha256>"
  },
  "network": "<same as record.decision.network>"
}
```

- Canonical form, statement and signing are the same as in the payment receipt.
- `after` is the chain tip the agent read when it decided.
- The key signs the receipt text, never a transaction: Thruput signs transactions over a different
  preimage, so neither signature can stand in for the other.
- `record.payment` must be absent.

## What a verifier checks

Without the network:

1. `version`, and `network` starts with `thruput:` and equals `record.decision.network`.
2. `outcome` is `DENY` and the record names no payment.
3. Content hash, statement, key and signature sizes, and the signature, as in the payment receipt.
4. `derivePubkeyAccountAddress(pubkeyAccountPreimage(key, accountNonce)) == record.decision.account`.

Against a Thruput RPC:

5. `getNetworkInfo().networkHash` matches `network`.
6. `getBlockByHeight(after.block)` exists and its hash equals `after.blockHash`.

`node scripts/verify.mjs <receipt.json>` runs all of them.

## What it does and does not prove

It proves that the account's own key signed this refusal, with this price and this cap, and that the
signature was made after the block it names, since that block's hash had to be known. It does not
prove exactly when it was signed, or that the account never pays later.

The network's own index can show the rest. For the two refusals of 11 Dec 2026, a query with
`getTransactionsByRootAddress` returned no transaction sent by either account at or after block
1,059,356, with the index up to block 1,059,372. That is a fact about those blocks, not a check the
receipt can carry, because any later payment would change it.
