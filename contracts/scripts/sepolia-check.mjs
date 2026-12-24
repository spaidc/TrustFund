// Independent check of docs/sepolia: needs no key and no local blockchain.
// For every document: local copy, IPFS copy and the hash stored on-chain must agree.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ethers } = require("ethers");

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), "utf-8"));
const evidence = read("docs/sepolia/evidence.json");
const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://ipfs.io/ipfs/"];
const sha256 = (b) => "0x" + crypto.createHash("sha256").update(b).digest("hex");

let failed = 0;
const report = (ok, text) => {
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "FAIL"} ${text}`);
};

const provider = new ethers.JsonRpcProvider(RPC, 11155111, { staticNetwork: true });
const trustFund = new ethers.Contract(
  evidence.deployment.address,
  read("frontend/src/abi/TrustFund.json").abi,
  provider
);

const [campaign, milestones] = await Promise.all([
  trustFund.getCampaign(evidence.campaignId),
  trustFund.getCampaignMilestones(evidence.campaignId),
]);
const doc = (name) => evidence.documents[name];
for (const [label, onChainHash, onChainCid, name] of [
  ["Milestone 1 estimate", milestones[0].requestProofHash, milestones[0].requestProofCID, "milestone-1-estimate.json"],
  ["Milestone 1 statement", milestones[0].statementHash, milestones[0].statementCID, "milestone-1-statement-round-2.json"],
  ["Milestone 2 estimate", milestones[1].requestProofHash, milestones[1].requestProofCID, "milestone-2-estimate.json"],
  ["Milestone 2 statement", milestones[1].statementHash, milestones[1].statementCID, "milestone-2-statement-round-1.json"],
  ["Due diligence", campaign.dueDiligenceHash, campaign.dueDiligenceCID, "campaign-due-diligence.json"],
]) {
  report(onChainHash === doc(name).hash && onChainCid === doc(name).cid, `on-chain hash: ${label}`);
}

async function fetchIpfs(cid) {
  for (const gateway of GATEWAYS) {
    try {
      const res = await fetch(gateway + cid, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch {
      // try the next gateway
    }
  }
  return null;
}
const files = await Promise.all(
  Object.entries(evidence.documents).map(async ([name, { cid, hash }]) => {
    const local = fs.readFileSync(path.join(repo, "docs/sepolia/documents", name));
    const remote = await fetchIpfs(cid);
    return { name, localOk: sha256(local) === hash, remoteOk: remote !== null && sha256(remote) === hash, found: remote !== null };
  })
);
for (const f of files) {
  report(f.localOk, `file in this repository: ${f.name}`);
  report(f.remoteOk, `file on IPFS: ${f.name}${f.found ? "" : " (no gateway answered)"}`);
}

console.log(failed ? `\n${failed} check(s) failed.` : "\nEverything matches.");
provider.destroy();
process.exitCode = failed ? 1 : 0;
