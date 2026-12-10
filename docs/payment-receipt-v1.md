# nirium-thruput-payment-v1

A receipt bound to one transfer on Project Thruput, signed by the key of the account that paid.
Same document shape as Nirium's other payment receipts (`record` + `agent`), so the content hash is
computed the same way.

On Thruput a pubkey account's address is derived from its public key, so the receipt carries the
key and a verifier derives the payer address from it. No separate key registry is needed. With an
ML-DSA-65 account, the receipt signature is post-quantum end to end.

## Document

```json
{
  "version": "nirium-thruput-payment-v1",
  "content_sha256": "<sha256 hex of canonical(record)>",
  "record": {
    "labels": ["selftest", "futurenet"],
    "payment": {
      "amount": "100000",
      "asset": "<token contract address, base58; native token 11111111111111111111111111111112>",
      "block": "1048396",
      "decimals": 7,
      "from": "<payer pubkey account address, base58>",
      "locator": { "index": 0, "kind": "thruput-receipt-event" },
      "network": "thruput:<networkHash, base58>",
      "to": "<payee address, base58>",
      "tx": "<transaction hash, base58>"
    },
    "purpose": { "note": "<short, no personal data>" }
  },
  "agent": {
    "accountNonce": "0",
    "alg": "ml-dsa-65 | ed25519",
    "key": "<0x hex public key: 1,952 bytes ML-DSA-65 or 32 bytes Ed25519>",
    "signature": "<0x hex: 3,309 bytes ML-DSA-65 or 64 bytes Ed25519>",
    "statement": "nirium-audit-v1:<content_sha256>"
  },
  "network": "<same as record.payment.network>"
}
```

- `canonical(record)`: keys sorted recursively, no whitespace, strings as `JSON.stringify` writes
  them. Amounts are strings in atomic units (the native token has 7 decimals).
- `network` is `thruput:` plus the base58 `networkHash` from `getNetworkInfo`. There is no CAIP-2
  namespace for Thruput yet, so this identifier is our own. A Futurenet reset can change the hash.
- `locator.index` is the position of the token's `TransferEvent` in the transaction receipt's
  `events`.
- The account key signs the UTF-8 `statement` directly: ML-DSA-65 pure with an empty context, or
  Ed25519, the same schemes Thruput accounts use for transactions. Thruput signs transactions over
  `cxs(DomainSeparator("Transaction")) || networkHash || txs(tx)`, so a transaction signature and a
  receipt signature by the same key can't be taken for each other.
- `accountNonce` is the pubkey account's address nonce (0 by default). It is outside the signed
  record; a wrong value only makes the address check fail.

## What a verifier checks

Without the network:

1. `version`, and `network` starts with `thruput:` and equals `record.payment.network`.
2. `content_sha256 == sha256(canonical(record))` and `statement == "nirium-audit-v1:" + content_sha256`.
3. Key and signature sizes match `alg`, and the signature is valid for `key` over `statement`.
4. `derivePubkeyAccountAddress(pubkeyAccountPreimage(key, accountNonce)) == record.payment.from`.

Against a Thruput RPC:

5. `getNetworkInfo().networkHash` matches `network`.
6. `getTransactionReceipt(tx)` exists, `execution.result` is `return` and `blockHeight == block`.
7. The event at `locator.index` decodes as a `TransferEvent` emitted by `asset`, and its from, to and
   amount equal the record.

## What it does not prove

The chain proves the transfer. The receipt adds that the payer's own key declared it and what it
was for. It doesn't prove that goods or a service were delivered. On Futurenet, the chain data can
disappear in a reset; the receipt still verifies offline (checks 1-4), but checks 5-7 then fail.
