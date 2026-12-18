# TrustFund — Transparent End-to-End Charity Tracking DApp

> **Blockchain & Cryptocurrency Course Project (INS3212) — Topic 5:**  
> *"Blockchain for transparent tracking from donor to recipient in charity"*

**TrustFund** is a non-custodial Ethereum DApp designed to improve financial transparency in charity fundraising through **Smart Contract Escrow**, **Stake-Weighted Snapshot Governance**, **Direct-to-Vendor Payouts with Independent Beneficiary Delivery Confirmation**, **Hard Planned Budget Caps**, and **Cryptographic SHA-256 Document Integrity Verification**.

> For an honest analysis of what blockchain enforces vs. off-chain trust assumptions (Oracle / Last-Mile boundaries), see [docs/THREAT_MODEL_AND_LIMITATIONS.md](docs/THREAT_MODEL_AND_LIMITATIONS.md).

---

## Key Features

- **Dual-Asset Non-Custodial Escrow — Native ETH & USDC Stablecoin (`TrustFund.sol`, `MockUSDC.sol`):** Donations (in Native ETH or whitelisted 6-decimal USDC via `SafeERC20`) are locked directly inside the Solidity contract; organizers can never withdraw funds to personal wallets (enforced by on-chain **Anti-Self-Dealing** guards).
- **Strict Vendor/Beneficiary Separation, Dual-Admin Four-Eyes Registry & Multisig Timelock Governance (`RecipientRegistry.sol`, `GovernanceMultisigTimelock.sol`):** Granular on-chain roles (`ENTITY_VERIFIER_ROLE`, `INVOICE_VERIFIER_ROLE`, `PAUSER_ROLE`) are deployed cleanly under a **2-Admin model** (**Platform Admin `#0`** for Beneficiary KYC, approvals, invoice endorsement, disputes & pause + **Compliance Co-Admin `#9`** for independent Vendor KYC), with `DEFAULT_ADMIN_ROLE` governed by a **2-of-2 Multisig + Timelock**. Dual-role (`Both`) wallets are blocked, Vendor and Beneficiary must be attested by two distinct admins (`vendor.verifiedBy != beneficiary.verifiedBy`), and the Vendor's attestor can never endorse that Vendor's invoices (`endorser != vendor.verifiedBy`).
- **EIP-712 Cryptographic Co-Signatures (`TrustFundLib.sol`):** Every milestone release verifies the **Vendor's EIP-712 `InvoiceClaim`** signature on-chain via `ecrecover`, and every delivery confirmation verifies the **Beneficiary's EIP-712 `DeliveryConfirmation`** signature.
- **Anti-Dilution Governance Snapshot, 35% Whale Cap & Mandatory Donor Quorum:** Voting power locks permanently when 100% goal is first reached (blocking late-whale dilution across all milestones), enforces a 35% per-wallet vote cap on multi-donor campaigns (≥ 4 donors), requires ≥ 50% for instant approval, and strictly requires ≥ 20% real donor turnout + capped +20% endorsement for ≥ 40% optimistic approval.
- **Hard Milestone Budget Caps, 90-Day Refund Window & Dust Sweep:** Milestone payouts can never exceed planned budgets (`requestedAmount <= m.amount`). Overfunding & invoice savings refund proportionally via pull-over-push (`claimRefund()`, `ReentrancyGuard` + CEI) within a 90-day window, after which Multisig+Timelock sweeps rounding dust/unclaimed balances cleanly (`disbursed + refunded + swept == raised`).
- **Overdue Delivery Exit Path, Anti-Griefing Dispute Bonds & O(log n) Gas Safety:** Overdue milestones transition `Disbursed -> Disputed -> Unconfirmed` after a 7-day grace period, failing the campaign and unlocking remaining escrow. Donor flags require a `0.01 ETH` refundable/forfeitable bond and 24h cooldown. Checkpoint lookups use O(log n) binary search, all list views support pagination, and strings enforce on-chain length caps.
- **Closed-Loop Last-Mile Aid Vouchers (`AidVoucher1155.sol`) & Gasless Beneficiary Meta-Tx:** Soulbound (non-transferable) ERC-1155 vouchers redeemable exclusively at whitelisted Vendors (WFP *Building Blocks* model), paired with a Paymaster Relayer (`/api/relay/meta-tx`) so 0-ETH rural beneficiaries can sign consent, delivery confirmations, and voucher redemptions gaslessly.
- **Hardened Proof Server, Storage Provenance & Event Indexer (`server/proof-server.mjs`, `subgraph/`):** Enforces JSON schema validation + EIP-191 wallet-signature authentication on uploads, exposes storage provenance (`Pinata IPFS` vs `Local Demo Store`) in the Tamper Checker, and indexes events incrementally via `/api/indexer/events` (plus a production The Graph `subgraph/` manifest).
- **Value-Add Transparency Tools:**
  1. **Interactive End-to-End Fund Flow Visualizer** (`Donor -> Escrow -> Verified Vendor -> Independent Beneficiary`)
  2. **On-Chain Receipt Tamper Checker** (`SHA-256` verification via `verifyMilestoneProofHash()`)
  3. **1-Click On-Chain Audit Statement Export** (`CSV` & `JSON` from Ethereum Event Logs)
  4. **On-Chain Donation Passport** (individual proportional breakdown per `Donation #ID`)
- **4 Financial Transparency Charts (`recharts`):** Segmented Milestone Progress Bar, Fund Lifecycle Breakdown Donut Chart, Donor Voting Power Share Chart, and Cumulative Donations Over Time.

---

## Project Structure

```text
Blockchain Project/
├── contracts/                  # Hardhat + Solidity 0.8.24 + OpenZeppelin v5
│   ├── contracts/
│   │   ├── TrustFund.sol
│   │   ├── TrustFundLib.sol
│   │   ├── RecipientRegistry.sol
│   │   ├── GovernanceMultisigTimelock.sol
│   │   ├── MockUSDC.sol
│   │   ├── AidVoucher1155.sol
│   │   └── mocks/MaliciousRecipient.sol
│   ├── scripts/
│   │   ├── deploy.ts           # Deploys & auto-syncs ABI + address to frontend
│   │   ├── seed-demo.ts        # Seeds 4 realistic demo campaigns on localhost
│   │   └── fast-forward.ts     # Advances EVM clock 25 days for Expired Refund demo
│   └── test/TrustFund.test.ts
├── frontend/                   # React + Vite + TypeScript + Tailwind + ethers.js v6
├── server/proof-server.mjs     # Schema-validated, wallet-auth proof store + indexer + gasless relayer
├── subgraph/                   # The Graph Subgraph manifest & GraphQL schema for Sepolia/Mainnet
└── docs/
    ├── THREAT_MODEL_AND_LIMITATIONS.md
    ├── DEMO_AND_SEPOLIA_GUIDE.md
    └── sample-proofs/          # Generated by seed-demo.ts for Tamper Checker demo
```

---

## Quick Start (Local Hardhat Demo)

### 1. Install Dependencies
```bash
npm run install:all
```

### 2. Run Smart Contract Tests & Gas Report
```bash
npm run contracts:test
npm run contracts:gas
```

### 3. Start Local Blockchain Node (Terminal 1)
```bash
npm run contracts:node
```
Keep Terminal 1 running. It exposes `http://127.0.0.1:8545` (`Chain ID: 31337`) with 20 pre-funded test accounts (10,000 ETH each).

### 4. Deploy & Seed Demo Data (Terminal 2)
```bash
npm run contracts:deploy:local
npm run contracts:seed:local
```

### 5. Launch Frontend DApp (Terminal 3)
```bash
npm run frontend:dev
```
Open `http://localhost:5173` in your browser and connect MetaMask (Network: `Hardhat Localhost`, RPC: `http://127.0.0.1:8545`, Chain ID: `31337`).

---

## Finalizing on Ethereum Sepolia Testnet (Phase 6)

See [docs/DEMO_AND_SEPOLIA_GUIDE.md](docs/DEMO_AND_SEPOLIA_GUIDE.md) for the complete Sepolia deployment, Etherscan source verification, Pinata IPFS setup, and 12-Screenshot Report Evidence Checklist.
