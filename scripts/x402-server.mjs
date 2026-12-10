// A paid HTTP resource on Thruput Futurenet with x402 v2, run on your own machine.
// No facilitator and no key: the client signs the transfer, this server checks it, submits it
// and answers 200 only after the transfer is in a committed block.
// Usage: node scripts/x402-server.mjs [--port 4021] [--pay-to <address>]
import http from "node:http";
import { createHash } from "node:crypto";
import { connect } from "../src/chain.mjs";
import { decodeHeader, encodeHeader, paymentRequired, requirements, settle, verifyPayment } from "../src/x402.mjs";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const PORT = Number(arg("--port", "4021"));
// Our own Futurenet test account (public address, no key needed here).
const PAY_TO = arg("--pay-to", "2nnpuHzArbWCv7RDbpdXEmduV2yQf97jS7kVrVRQCnrG");

const client = await connect(process.env.THRUPUT_RPC_URL);
if (client.network.name && client.network.name !== "futurenet") throw new Error("Futurenet only");
const networkHash = client.network.networkHash;

// Two priced routes: a cheap one and one meant to be refused by a client's spending cap.
const ROUTES = {
  "/v1/futurenet/tip": {
    amount: 100_000n, // 0.01 test token
    description: "Current Futurenet chain tip, read at request time",
    body: async () => {
      const tip = await client.getChainTip();
      return { network: "thruput-futurenet", tip, readAt: new Date().toISOString() };
    },
  },
  "/v1/report": {
    amount: 10_000_000n, // 1.00 test token
    description: "A pricier resource, used to show a refusal before signing",
    body: async () => ({ report: "example", readAt: new Date().toISOString() }),
  },
};

const seen = new Set(); // payloads already accepted, so a replay is refused before it reaches the chain
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = ROUTES[url.pathname];
    if (!route || req.method !== "GET") {
      res.writeHead(404, { "content-type": "application/json" }).end(json({ error: "not found" }));
      return;
    }
    const resource = { url: url.href, description: route.description, mimeType: "application/json" };
    const reqs = requirements({ networkHash, payTo: PAY_TO, amount: route.amount });
    const ask = (status, error) => {
      res
        .writeHead(status, {
          "content-type": "application/json",
          "PAYMENT-REQUIRED": encodeHeader(paymentRequired(resource, [reqs], error)),
        })
        .end(json({ error: error || "payment required" }));
    };

    const header = req.headers["payment-signature"];
    if (!header) return ask(402);

    let payload;
    try {
      payload = decodeHeader(header);
    } catch (e) {
      return ask(402, "invalid_payment_signature_header");
    }
    const tip = (await client.getChainTip()).blockHeight;
    const v = verifyPayment(payload, reqs, { tip, seen });
    if (!v.isValid) {
      console.error(`402 ${url.pathname} ${v.invalidReason}`);
      return ask(402, v.invalidReason);
    }
    seen.add(v.key);

    const settled = await settle(client, v, reqs);
    if (!settled.success) {
      console.error(`402 ${url.pathname} ${settled.errorReason} ${settled.transaction}`);
      return ask(402, settled.errorReason);
    }
    const body = json(await route.body());
    console.error(`200 ${url.pathname} paid by ${settled.payer} in ${settled.transaction}`);
    res
      .writeHead(200, {
        "content-type": "application/json",
        "PAYMENT-RESPONSE": encodeHeader(settled),
        "x-body-sha256": createHash("sha256").update(body).digest("hex"),
      })
      .end(body);
  })
  .listen(PORT, "127.0.0.1", () => console.error(`x402 on Futurenet at http://127.0.0.1:${PORT} (pay to ${PAY_TO})`));
