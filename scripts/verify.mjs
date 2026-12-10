// Usage: node scripts/verify.mjs <receipt.json> [--offline]
// Exit 0 only if every check passes. Needs no keys.
import fs from "node:fs";
import { checkOffline } from "../src/receipt.mjs";
import { checkChain, connect } from "../src/chain.mjs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/verify.mjs <receipt.json> [--offline]");
  process.exit(2);
}
const doc = JSON.parse(fs.readFileSync(file, "utf8"));
const checks = await checkOffline(doc);
if (!process.argv.includes("--offline")) {
  checks.push(...(await checkChain(doc, await connect(process.env.THRUPUT_RPC_URL))));
}
for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.detail ? `  (${String(c.detail).slice(0, 70)})` : ""}`);
const ok = checks.every((c) => c.ok);
console.log(ok ? "VALID" : "INVALID");
process.exit(ok ? 0 : 1);
