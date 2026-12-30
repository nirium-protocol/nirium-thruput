# Nirium receipts on Project Thruput (Futurenet, alpha)

A pubkey account on [Project Thruput](https://www.thruput.network/) Futurenet pays a transfer, and
the same account key signs a Nirium receipt for it. Anyone can check the receipt without keys:
offline, and against the Thruput RPC.

With an ML-DSA-65 account the whole flow is post-quantum: the transaction and the receipt are both
signed with ML-DSA-65 (FIPS 204, pure, empty context). An Ed25519 account works the same way.

It also pays over **x402 v2** on Futurenet: an agent asks for a resource, gets a 402, checks the
price against its spending policy before anything is signed, signs the transfer, and keeps a receipt
that records what it bought. There is no facilitator on Thruput yet, so the resource server checks
the signed transfer itself, submits it and answers 200 once it is in a block. The server holds no key.

This is one of the [Nirium](https://nirium.xyz) repositories. The packages for other networks are listed in the
[organization profile](https://github.com/nirium-protocol).

Futurenet is a resettable test network with test tokens and no value. Nothing here touches mainnet.

## Runs (10 Dec 2026)

| Account | Transaction | Receipt | Result |
|---|---|---|---|
| ML-DSA-65 `HrQ9G2FG…qF5K` | [`7e926QvP…L7EuN`](https://explorer.thruput.network/tx/7e926QvPhtwwnmf2JxFzn1496QxFiq2bwUUxk5DL7EuN) | [evidence](evidence/2026-12-10/ml-dsa-65-7e926QvPhtwwnmf2JxFzn1496QxFiq2bwUUxk5DL7EuN.json) | VALID, 16 checks |
| Ed25519 `43Y95EaT…fC1wp` | [`BhqL2zPa…BVzx`](https://explorer.thruput.network/tx/BhqL2zPaCf8cGLn8fn1ZTGVN6UjuUySzPrPVV36nBVzx) | [evidence](evidence/2026-12-10/ed25519-BhqL2zPaCf8cGLn8fn1ZTGVN6UjuUySzPrPVV36nBVzx.json) | VALID, 16 checks |

Over x402, with the agent and the local server below:

| Account | Transaction | Receipt | Result |
|---|---|---|---|
| ML-DSA-65 `HrQ9G2FG…qF5K` | [`6VruCHqd…cUbf3`](https://explorer.thruput.network/tx/6VruCHqdtwDVp1xkwqvFxWV1Vi3kLTU6FXfvnxycUbf3) | [evidence](evidence/2026-12-10/x402-ml-dsa-65-6VruCHqdtwDVp1xkwqvFxWV1Vi3kLTU6FXfvnxycUbf3.json) | VALID, 16 checks |
| Ed25519 `43Y95EaT…fC1wp` | [`7caqYT7h…u1MZa`](https://explorer.thruput.network/tx/7caqYT7hDAVZsbRnqqtEA4HmhAMYYmcZHRCRkz6u1MZa) | [evidence](evidence/2026-12-10/x402-ed25519-7caqYT7hDAVZsbRnqqtEA4HmhAMYYmcZHRCRkz6u1MZa.json) | VALID, 16 checks |

Each x402 receipt carries a `purpose` the chain doesn't have: the resource and its URL, the price it
was offered at, the policy decision and cap, and the SHA-256 of the response body.

When the price is over the cap, the agent builds no transaction. Its account key signs a refusal
receipt instead ([format](docs/decision-receipt-v1.md)): the price it was asked, its cap, and the block
it saw when it decided. Asked for 1.00 with a 0.05 cap, on 11 Dec 2026:

| Account | Transaction | Receipt | Result |
|---|---|---|---|
| ML-DSA-65 `HrQ9G2FG…qF5K` | none | [evidence](evidence/2026-12-11/x402-deny-ml-dsa-65-741257b2cc357ccc.json) | VALID, 10 checks |
| Ed25519 `43Y95EaT…fC1wp` | none | [evidence](evidence/2026-12-11/x402-deny-ed25519-61192db6fd1be305.json) | VALID, 10 checks |

The network's own index showed no transaction sent by either account at or after the block those
receipts name (block 1,059,356, index checked up to 1,059,372).

Checked again on 25 Dec 2026: the network had not been reset, and `LIVE=1 npm test` passed its 29 tests against it.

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

### x402

```bash
node scripts/x402-server.mjs                       # http://127.0.0.1:4021, two priced routes
node scripts/x402-agent.mjs                        # pays 0.01 for /v1/futurenet/tip, writes a receipt
node scripts/x402-agent.mjs --url http://127.0.0.1:4021/v1/report   # 1.00 > cap 0.05: refused, no transaction, a signed refusal receipt
node scripts/x402-agent.mjs --scheme ed25519 --max 0.02
```

The flow, the headers and every check the server makes are in [docs/x402-futurenet.md](docs/x402-futurenet.md).

## Files

- `src/receipt.mjs`: record, canonical form, signing with the account's SDK signer, offline checks.
- `src/chain.mjs`: network, transaction receipt and `TransferEvent` checks over RPC.
- `scripts/pay.mjs`, `scripts/verify.mjs`: pay and write a receipt; verify one.
- `src/x402.mjs`: x402 v2 headers, payment requirements, the server's checks and settlement.
- `scripts/x402-server.mjs`, `scripts/x402-agent.mjs`: a paid resource and an agent that pays it.
- [`docs/x402-futurenet.md`](docs/x402-futurenet.md): the x402 flow on Thruput and what the server checks.
- [`docs/payment-receipt-v1.md`](docs/payment-receipt-v1.md): the format and every check.
- [`docs/decision-receipt-v1.md`](docs/decision-receipt-v1.md): the refusal receipt, its checks, and what it does not prove.
- `test/receipt.test.mjs`: the real receipt plus altered copies (amount, signature bit, another
  key, wrong nonce, wrong algorithm, wrong payee against the chain) that must fail.
- `test/decision.test.mjs`: the real refusal receipt plus altered copies (turned into ALLOW, a
  raised cap, an added payment, relabelled as a payment, another key, a block hash that isn't there).
- `test/x402.test.mjs`: the server's checks against a signed, never-sent transfer: wrong amount,
  recipient or token, a changed offer, a replay, an expired transaction, bad bytes, another version.

## Not covered

- A facilitator. The resource server settles the payment itself, and it runs on your machine; nothing
  here is a hosted service. Its replay check is in memory, for one server process.
- When a refusal was signed. Its receipt shows it was signed after the block it names, not the exact
  time, and it can't show the account never pays later.
- A web page. Browser wallets on Thruput sign with Ed25519 only, so an ML-DSA-65 account would
  keep its key in the page.
- Mainnet. Thruput is a technology preview; its relationship to the Stellar network is not decided.
- Durability. A Futurenet reset removes the transactions; the receipts then verify offline only.
- Contract wallet accounts. The verifier covers pubkey accounts, whose address derives from their key.
  A wallet contract that stores its owner key (as in Thruput's executor benchmark) would need the
  verifier to read that stored key instead; not done.

## Security and licence

Nobody outside the team has audited this code. Please report a vulnerability to niriumprotocol@gmail.com, not in a
public issue: see the [security policy](https://github.com/nirium-protocol/.github/blob/main/SECURITY.md).

[Apache-2.0](LICENSE). You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](NOTICE).
