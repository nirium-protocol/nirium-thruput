# x402 v2 on Thruput Futurenet

An x402 v2 `exact` payment on Thruput, with no facilitator. The client signs a native-token transfer
from its pubkey account and sends the signed bytes; the resource server checks them, submits them and
answers 200 once the transfer is in a committed block. The server never holds a key.

The headers and JSON shapes follow x402 v2 (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`,
`PAYMENT-RESPONSE`, each base64 JSON). Thruput itself has no x402 scheme or facilitator today, so the
`network` value and the `payload` below are this repo's choices, not a published spec.

## Flow

1. `GET /resource` answers `402` with `PAYMENT-REQUIRED`:

   ```json
   {
     "x402Version": 2,
     "resource": { "url": "http://127.0.0.1:4021/v1/futurenet/tip", "description": "...", "mimeType": "application/json" },
     "accepts": [{
       "scheme": "exact",
       "network": "thruput:<networkHash>",
       "asset": "11111111111111111111111111111112",
       "amount": "100000",
       "payTo": "<base58 address>",
       "maxTimeoutSeconds": 60,
       "extra": { "decimals": 7, "settlement": "resource-server" }
     }]
   }
   ```

   `asset` is the native token's contract address and `amount` is in its atomic units (7 decimals).

2. The client's policy decides first. If the price is over its cap (or the network, asset or scheme
   is not one it pays), it stops there and nothing is signed.

3. The client prepares a `DefaultWallet.execute` transaction from its account with one call,
   `transfer(receiver = payTo, amount)` on the native token, signs it without sending it, and retries
   with `PAYMENT-SIGNATURE`:

   ```json
   {
     "x402Version": 2,
     "resource": { "...": "as offered" },
     "accepted": { "...": "the offer it chose, unchanged" },
     "payload": { "transaction": "<base64 of the serialized SignedTransaction>" }
   }
   ```

4. The server checks, in this order, and answers `402` with the reason in `error` on the first
   failure:

   | Check | Reason |
   |---|---|
   | `x402Version` is 2 | `unsupported_x402_version` |
   | `accepted` equals the offer: scheme, network, asset, amount, payTo | `accepted_<field>_mismatch` |
   | the bytes deserialize as a `SignedTransaction` | `invalid_transaction_encoding` |
   | these bytes were not accepted before by this server | `replayed_transaction` |
   | no contracts are deployed | `deploys_contracts` |
   | the root is `DefaultWallet.execute` with exactly one call | `not_a_wallet_execute`, `more_than_one_call` |
   | the call goes to the offered asset, to `transfer` | `wrong_asset`, `not_a_transfer` |
   | the transfer's receiver and amount match the offer | `wrong_recipient`, `wrong_amount` |
   | the transaction's expiry height is above the current block | `transaction_expired` |

   The transaction's signature is checked by the network when it is submitted, not here.

5. The server submits the transaction, waits for its receipt and requires `result: return` and a
   `TransferEvent` from the payer to `payTo` for the exact amount. Only then it answers `200` with the
   resource and `PAYMENT-RESPONSE`:

   ```json
   {
     "success": true,
     "payer": "<payer address>",
     "transaction": "<base58 transaction hash>",
     "network": "thruput:<networkHash>",
     "amount": "100000",
     "extra": { "block": "<height>", "eventIndex": 0 }
   }
   ```

6. The agent signs a `nirium-thruput-payment-v1` receipt (`docs/payment-receipt-v1.md`) with the
   same account key, bound to that `TransferEvent`. Its `purpose` records what the chain doesn't:

   ```json
   {
     "kind": "x402",
     "resource": { "url": "...", "description": "...", "mimeType": "application/json" },
     "offered": { "amount": "100000", "payTo": "...", "scheme": "exact" },
     "policy": { "decision": "ALLOW", "maxPerPayment": "500000" },
     "response": { "status": 200, "bodySha256": "<hex>" }
   }
   ```

   `purpose` is part of the signed record, so changing any of it breaks the content hash.

## Limits

- The server's replay check is in memory, for one process. The transaction's expiry height bounds how
  long a signed payment can be used at all.
- The server pays nothing and signs nothing; the payer's account pays the transaction's gas.
- A refused payment leaves no transaction. The account key signs a refusal receipt instead
  ([`decision-receipt-v1.md`](decision-receipt-v1.md)), which shows it was signed after the block it
  names, not exactly when.
- Futurenet resets. After a reset the transactions are gone and the receipts verify offline only.
