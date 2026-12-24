# TrustFund — Transparent Charity Tracking DApp

> **Blockchain & Cryptocurrency Course Project (INS3212) — Topic 5:**
> *"Blockchain for transparent tracking from donor to recipient in charity"*

TrustFund holds charity donations in a smart contract and pays them **straight to the recipient organisation**, one milestone at a time. After each payout the recipient files an **expense statement (sao kê)** listing every invoice. The next milestone stays locked until that statement is accepted.

```text
Donors ──▶ Escrow contract ──▶ Recipient ──▶ Expense statement ──▶ next milestone opens
           (ETH or USDC)       (KYC-verified)  (invoices, reviewed)
```

## The idea in one comparison

A milestone works like a cash advance at a company:

| Step | In a company | In TrustFund |
| :-: | :--- | :--- |
| 1 | Staff request an advance with a quotation (*đề nghị tạm ứng + báo giá*) | The organizer submits an itemized **estimate** |
| 2 | The manager and accountant approve it | A verifier endorses it and donors vote |
| 3 | The company transfers the advance (*tạm ứng*) | The escrow contract pays the recipient's wallet |
| 4 | Staff hand in red invoices to settle it (*hóa đơn đỏ, quyết toán*) | Within 30 days the recipient files a **statement**: seller, tax ID, invoice number, amount, file |
| 5 | No settlement, no new advance | The next milestone stays locked until the statement is accepted |

The blockchain proves how much was paid, to whom and when, and that a filed document has not changed since. It cannot prove that an invoice is genuine; a verifier and the donors check that. See [docs/THREAT_MODEL_AND_LIMITATIONS.md](docs/THREAT_MODEL_AND_LIMITATIONS.md).

---

## See it on a public blockchain

A complete campaign ran on the Sepolia testnet: 1,000 test USDC donated, 980 paid to two recipients and accounted for with 7 documents, 20 refunded. One statement was returned for a missing receipt and corrected.

**➜ [Follow it step by step, with an Etherscan link for every transaction](docs/sepolia/README.md)**

![The Sepolia campaign's fund statement in the app](docs/screenshots/10-sepolia-fund-statement.png)

The contract source code is verified on Etherscan: [TrustFund](https://sepolia.etherscan.io/address/0x70E776d0C6EcC81108668cb74061b849303c8d55#code). To open the same campaign in the app without a wallet or a local blockchain, run `npm run install:all`, then `npm run frontend:sepolia`, and go to `http://localhost:5173`.

The tokens are test tokens, the organisations and invoices are fictional, and the project team controls every wallet.

---

## What it looks like

**1. The money flow.** Donors fund the escrow contract, the contract pays the recipient, the recipient accounts for it.

![Money flow from donors to escrow to recipient to expense statement](docs/screenshots/02-money-flow.png)

**2. Before a payout.** The organizer submits an itemized estimate, a verifier endorses it and donors vote.

![Estimate and donor vote for a milestone](docs/screenshots/03-estimate-and-vote.png)

**3. After a payout.** The fund statement (*sao kê*) lists every movement and the invoices behind it, and checks the closing balance against the contract.

![Fund statement with invoices](docs/screenshots/06-fund-statement.png)

**4. Checking a document.** Changing one character in a filed statement changes its hash, so the app reports a mismatch with the hash stored on-chain.

![A changed document is detected](docs/screenshots/09-hash-check-changed.png)

<details>
<summary>More screens: campaign list, statement form, verifier review, matching document</summary>

![Campaign list](docs/screenshots/01-explore.png)
![Expense statement form](docs/screenshots/04-expense-statement-form.png)
![Verifier review of a statement](docs/screenshots/05-verifier-review.png)
![A document that matches its on-chain hash](docs/screenshots/08-hash-check-match.png)

</details>

All organisations, invoices and tax IDs in the demo are fictional.

---

## Roles

| Role | What it does |
| :--- | :--- |
| **Donor** | Donates ETH or USDC, votes on each estimate, flags problems, claims refunds |
| **Organizer** | Creates the campaign and submits estimates. Never receives the money |
| **Recipient** | A verified organisation that accepts the assignment, receives the payout and files the statement |
| **Campaign & Statement Verifier** | Approves campaigns, endorses estimates, reviews statements, resolves flags |
| **Recipient KYC Verifier** | Verifies recipient organisations. The contract stops this wallet from also approving that recipient's spending |

## Key features

- **Escrow in ETH or USDC.** The organizer has no way to withdraw, and cannot name itself as a recipient.
- **Expense statement with review.** The contract stores the amount spent and the SHA-256 hash of the statement. A verifier accepts it or returns it with a reason. Donors can flag it during the 7-day review. If nobody responds in 7 days, anyone can settle it, so an idle verifier cannot freeze a campaign.
- **Consequences for silence.** No statement after 30 days: any donor can report it and the recipient is suspended. After 7 more days the campaign can be closed and donors get the remaining escrow back.
- **Fund statement page (sao kê).** A bank-style ledger (date, description, in, out, balance, transaction) with the invoices behind each payout, checked against the contract's own balance. Exports to CSV and JSON.
- **Donor voting by contribution.** Voting weight is fixed when the goal is reached, so late donors cannot dilute earlier ones. Campaigns with four or more donors cap each wallet at 35%.
- **Refunds.** Cancelled or failed campaigns and unspent budget are refunded in proportion to each donation.
- **Document check.** Anyone can upload a file and compare its hash with the one on-chain.
- **No gas needed for recipients.** They sign with EIP-712 and a relayer submits the transaction.

---

## Project structure

```text
Blockchain Project/
├── contracts/                    # Hardhat + Solidity 0.8.24 + OpenZeppelin v5
│   ├── contracts/
│   │   ├── TrustFund.sol                  # Entry point: campaigns, donations, votes, payouts, refunds
│   │   ├── TrustFundLib.sol               # Milestone, statement and dispute logic
│   │   ├── RecipientRegistry.sol          # Recipient KYC and verifier roles
│   │   ├── GovernanceMultisigTimelock.sol # 2-of-2 admin with a time delay
│   │   └── MockUSDC.sol                   # Test stablecoin
│   ├── scripts/                  # deploy.ts, seed-demo.ts, fast-forward.ts
│   └── test/TrustFund.test.ts
├── frontend/                     # React + Vite + TypeScript + Tailwind + ethers v6
├── server/proof-server.mjs       # Document store, event indexer, gasless relayer
├── subgraph/                     # Draft schema for The Graph (not used by the app)
└── docs/
    ├── PROJECT_OVERVIEW.md
    ├── DEMO_CHEAT_SHEET.md
    ├── DEMO_AND_SEPOLIA_GUIDE.md
    ├── THREAT_MODEL_AND_LIMITATIONS.md
    ├── sepolia/                  # Evidence of the public testnet run
    ├── screenshots/
    ├── future-work/              # AidVoucher1155.sol, not deployed
    └── sample-proofs/            # Files for the document check demo
```

---

## Quick start (local)

```bash
npm run install:all              # once
npm run contracts:test           # 28 tests
```

Then use three terminals:

```bash
# Terminal 1: local blockchain (http://127.0.0.1:8545, chain ID 31337)
npm run contracts:node

# Terminal 2: contracts, demo data, document server (port 4000)
npm run contracts:deploy:local
npm run contracts:seed:local
npm run proofs:server

# Terminal 3: web app
npm run frontend:dev
```

Open `http://localhost:5173` and pick a demo account from the menu in the top right corner. MetaMask also works.

The demo script is in [docs/DEMO_CHEAT_SHEET.md](docs/DEMO_CHEAT_SHEET.md). Sepolia deployment is in [docs/DEMO_AND_SEPOLIA_GUIDE.md](docs/DEMO_AND_SEPOLIA_GUIDE.md).

## Tests and measurements

`npm run contracts:test` runs 28 tests covering the full donation-to-statement cycle, refunds, disputes, deadlines, role separation, signatures, reentrancy and vote dilution. Coverage is 81% of lines and 50% of branches, so not every failure path is tested.

Gas per action, on the local test chain and in the Sepolia run of 24 December 2026:

| Action | Paid by | Local | Sepolia |
| :--- | :--- | ---: | ---: |
| Create a campaign (2 milestones) | Organizer | 1,183,329 | 5,264,880 |
| Donate USDC (first donation) | Donor | 538,890 | 2,382,678 |
| Vote on an estimate | Donor | 95,340–107,079 | 191,760–277,119 |
| Pay a milestone | Organizer or verifier | 179,065–196,153 | 547,745–645,653 |
| File a statement (first time) | Recipient, or the relayer | 178,081 | 840,400 |
| Accept a statement | Verifier | 156,443–185,609 | 510,323–634,709 |
| Claim a refund | Donor | 108,444–147,444 | 294,168–501,624 |

The same contract costs up to five times more on Sepolia because that network already runs the Glamsterdam upgrade. [EIP-8037](https://eips.ethereum.org/EIPS/eip-8037) raises the price of each new storage slot from 20,000 to 97,920 gas, and this contract stores a lot: every donation writes a donor record and a voting checkpoint. The upgrade [has no mainnet date yet](https://blog.ethereum.org/2026/12/01/glamsterdam-hoodi-reschedule).

The lesson for a real deployment is to use a layer-2 network, and to keep on-chain only what the contract needs for its decisions.

## Future work

- **Aid vouchers.** `docs/future-work/AidVoucher1155.sol` is a prototype of non-transferable vouchers that households could redeem at local shops. It was written for an earlier version with a vendor role, so it would need changes before it fits the current contracts.
- **Returning unspent money.** A recipient can report spending less than it received, and the app shows the difference, but the contract has no function to send it back.
