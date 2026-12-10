# Nirium receipts on Project Thruput (Futurenet, alpha)

A pubkey account on [Project Thruput](https://www.thruput.network/) Futurenet pays a transfer, and
the same account key signs a Nirium receipt for it. Anyone can check the receipt without keys:
offline, and against the Thruput RPC.

With an ML-DSA-65 account the whole flow is post-quantum: the transaction and the receipt are both
signed with ML-DSA-65 (FIPS 204, pure, empty context). An Ed25519 account works the same way.

Futurenet is a resettable test network with test tokens and no value. Nothing here touches mainnet.

## Runs (10 Dec 2026)

| Account | Transaction | Receipt | Result |
|---|---|---|---|
| ML-DSA-65 `HrQ9G2FG…qF5K` | [`7e926QvP…L7EuN`](https://explorer.thruput.network/tx/7e926QvPhtwwnmf2JxFzn1496QxFiq2bwUUxk5DL7EuN) | [evidence](evidence/2026-12-10/ml-dsa-65-7e926QvPhtwwnmf2JxFzn1496QxFiq2bwUUxk5DL7EuN.json) | VALID, 16 checks |
| Ed25519 `43Y95EaT…fC1wp` | [`BhqL2zPa…BVzx`](https://explorer.thruput.network/tx/BhqL2zPaCf8cGLn8fn1ZTGVN6UjuUySzPrPVV36nBVzx) | [evidence](evidence/2026-12-10/ed25519-BhqL2zPaCf8cGLn8fn1ZTGVN6UjuUySzPrPVV36nBVzx.json) | VALID, 16 checks |

Network hash at the time: `DFizVugYrvktaiKivvCx2P1ApArLuyYmH6vN3HN7FcNT`. The ML-DSA-65 receipt
signature also verifies with Go's `crypto/mldsa`, an implementation independent of the
`@noble/post-quantum` code that signed it.

## Use

Node.js 22.20 or newer.

```bash
npm ci
node scripts/verify.mjs evidence/2026-12-10/ml-dsa-65-7e926QvPhtwwnmf2JxFzn1496QxFiq2bwUUxk5DL7EuN.json
node scripts/verify.mjs <receipt.json> --offline   # no network: hash, signature, payer address
npm test                                           # offline checks and altered copies
LIVE=1 npm test                                    # also against Futurenet
```

To pay and write a new receipt, put test seeds in `~/.nirium-keys/thruput-futurenet.json`
(`mldsaPayerSeed`, `ed25519PayerSeed`, `payeeSeed`, 32-byte hex each, outside the repo), then:

```bash
node scripts/pay.mjs --scheme ml-dsa-65 --amount 0.01
node scripts/pay.mjs --scheme ed25519 --amount 0.02
```

The script asks the Futurenet faucet for test tokens when the balance is low.

## Files

- `src/receipt.mjs`: record, canonical form, signing with the account's SDK signer, offline checks.
- `src/chain.mjs`: network, transaction receipt and `TransferEvent` checks over RPC.
- `scripts/pay.mjs`, `scripts/verify.mjs`: pay and write a receipt; verify one.
- `docs/payment-receipt-v1.md`: the format and every check.
- `test/receipt.test.mjs`: the real receipt plus altered copies (amount, signature bit, another
  key, wrong nonce, wrong algorithm, wrong payee against the chain) that must fail.

## Not covered

- x402. Thruput has no facilitator yet; this is a direct transfer.
- A web page. Browser wallets on Thruput sign with Ed25519 only, so an ML-DSA-65 account would
  keep its key in the page.
- Mainnet. Thruput is a technology preview; its relationship to the Stellar network is not decided.
- Durability. A Futurenet reset removes the transactions; the receipts then verify offline only.
- Contract wallet accounts. The verifier covers pubkey accounts, whose address derives from their key.
  A wallet contract that stores its owner key (as in Thruput's executor benchmark) would need the
  verifier to read that stored key instead; not done.
