import * as fs from "fs";
import type { StoredProof } from "./documents";

export interface Evidence {
  chainId: number;
  deployment: {
    address: string;
    registryAddress: string;
    libraryAddress: string;
    timelockAddress: string;
    usdcAddress: string;
    deployTxHash: string;
  };
  wallets: Record<string, string>;
  campaignId: number;
  date: string;
  documents: Record<string, StoredProof>;
  steps: {
    key: string;
    title: string;
    from: string;
    hash: string;
    block?: number;
    time?: string;
    gasUsed?: string;
    feeEth?: string;
  }[];
  results: Record<string, string | number>;
}

const SCAN = "https://sepolia.etherscan.io";
const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-6)}`;
const tx = (hash: string) => `[\`${short(hash)}\`](${SCAN}/tx/${hash})`;
const address = (a: string) => `[\`${a}\`](${SCAN}/address/${a})`;

/** Writes the page a reader opens to check the run without installing anything. */
export function writeReport(e: Evidence, file: string): void {
  const hashOf = (key: string) => e.steps.find((s) => s.key === key)?.hash ?? "";
  const doc = (name: string) =>
    `[${name}](documents/${name}) · [IPFS](https://ipfs.filebase.io/ipfs/${e.documents[name].cid})`;
  const setup = e.steps.filter((s) => /^(fund|kyc|mint|allow)-/.test(s.key));
  const main = e.steps.filter((s) => !setup.includes(s));
  const rows = (steps: Evidence["steps"]) =>
    steps
      .map(
        (s, i) =>
          `| ${i + 1} | ${(s.time ?? "").slice(11, 19)} | ${s.title} | ${Number(s.gasUsed).toLocaleString("en-US")} | ${tx(s.hash)} |`
      )
      .join("\n");
  const gas = e.steps.reduce((sum, s) => sum + Number(s.gasUsed ?? 0), 0);

  fs.writeFileSync(
    file,
    `# TrustFund on the Sepolia testnet

One complete campaign, run on a public blockchain on ${e.steps[0]?.time?.slice(0, 10)}. Every link below opens a public page, so each step can be checked without installing the app.

**What is real and what is not.** The transactions are real and public. The money is test money: the donations use a test USDC token deployed for this project. The organisations, invoices and tax IDs are fictional samples. All wallets belong to the project team, which played every role.

## Follow one donation

Alice donates 600 test USDC to a campaign that raises 1,000.

| What happens | Amount | Proof |
| :--- | ---: | :--- |
| Alice donates to the escrow contract | 600 | ${tx(hashOf("donate-alice"))} |
| Donors vote, then the escrow pays the relief team | 380 | ${tx(hashOf("pay-1"))} |
| The relief team accounts for it with 4 documents | 380 | ${tx(hashOf("statement-1-2"))} |
| The verifier accepts the statement | | ${tx(hashOf("accept-1"))} |
| Donors vote, then the escrow pays the school board | 600 | ${tx(hashOf("pay-2"))} |
| The school board accounts for it with 3 documents | 600 | ${tx(hashOf("statement-2-1"))} |
| Alice gets back 60% of the 20 USDC that was not needed | 12 | ${tx(hashOf("refund-alice"))} |

**The books balance:** 600 + 400 donated = 380 + 600 paid to recipients + 12 + 8 refunded. The escrow holds 0 at the end.

## Two details worth opening

- **A statement was returned.** The first statement for milestone 1 had a receipt without a file. The verifier returned it with a reason (${tx(hashOf("return-1"))}), and the recipient filed a corrected one (${tx(hashOf("statement-1-2"))}). Milestone 2 stayed locked until the correction was accepted.
- **Recipients never needed ETH.** They signed their consent and statements, and a relayer paid the gas. Both recipient wallets hold 0 ETH: ${address(e.wallets["Recipient 1: Quang Tri Relief Team (Demo)"])} and ${address(e.wallets["Recipient 2: Ban X Primary School Board (Demo)"])}.

## Contracts

| Contract | Address |
| :--- | :--- |
| TrustFund | ${address(e.deployment.address)} |
| TrustFundLib | ${address(e.deployment.libraryAddress)} |
| RecipientRegistry | ${address(e.deployment.registryAddress)} |
| GovernanceMultisigTimelock | ${address(e.deployment.timelockAddress)} |
| MockUSDC (test token) | ${address(e.deployment.usdcAddress)} |

## All campaign transactions

Campaign #${e.campaignId}. Times are UTC.

| # | Time | Step | Gas | Transaction |
| :-: | :-: | :--- | ---: | :--- |
${rows(main)}

<details>
<summary>Setup: gas money, recipient KYC and test USDC</summary>

| # | Time | Step | Gas | Transaction |
| :-: | :-: | :--- | ---: | :--- |
${rows(setup)}

</details>

Total: ${e.steps.length} transactions, ${gas.toLocaleString("en-US")} gas.

## Documents

The contract stores the SHA-256 hash of each estimate and statement. A statement contains the hash of every invoice file, so changing any file breaks the chain of hashes.

| Document | SHA-256 |
| :--- | :--- |
${Object.entries(e.documents)
  .map(([name, d]) => `| ${doc(name)} | \`${d.hash}\` |`)
  .join("\n")}

**Check one yourself.** Download the milestone 1 statement and compute its hash (PowerShell):

\`\`\`powershell
Get-FileHash milestone-1-statement-round-2.json -Algorithm SHA256
\`\`\`

The result matches \`statementHash\` in the *StatementSubmitted* event of ${tx(hashOf("statement-1-2"))}. To check every document at once, run \`npm --prefix contracts run sepolia:check\`.

## Wallets

| Role | Address |
| :--- | :--- |
${Object.entries(e.wallets)
  .map(([role, a]) => `| ${role} | ${address(a)} |`)
  .join("\n")}

The raw data behind this page is in [evidence.json](evidence.json).
`
  );
}
