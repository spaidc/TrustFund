# TrustFund v3 — Project Background & AI Agent Handoff Brief

> **Purpose:** Complete technical context for onboarding a new AI Agent to this repository with zero ramp-up guesswork. Covers architecture, security invariants, current git state, local dev commands, demo roles, and known pitfalls.

---

## 1. Project Overview

- **Name:** **TrustFund v3** (Transparent End-to-End Blockchain Charity Tracking DApp — INS3212 Topic 5).
- **Workspace Root:** `c:\Users\Admin\Documents\Codes\Blockchain Project` (Windows / PowerShell).
- **Core Goal:** Track charity funds transparently from **Donor → Smart Contract Escrow → Verified Vendor → Independent Beneficiary**, preventing organizer misappropriation, Sybil/collusion attacks, invoice tampering, and single-admin abuse.
- **Tech Stack:**
  - **Smart Contracts:** Solidity `0.8.24` (`evmVersion: "cancun"`, `viaIR: true`, `optimizer.runs: 1`), Hardhat, OpenZeppelin v5.1, Ethers v6, TypeScript tests (`21/21 passing`).
  - **Off-Chain Server:** Node.js ESM (`server/proof-server.mjs`, zero external runtime deps beyond `contracts/node_modules/ethers`) providing SHA-256 proof storage (optional Pinata IPFS), EIP-191 authenticated donor profiles, Paymaster gasless meta-tx relayer, and JSON event indexer cache.
  - **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS + Recharts + Lucide Icons + Ethers v6 (`frontend/`).
  - **Subgraph Ready:** The Graph schema & manifest in `subgraph/`.

---

## 2. Current Git & Working Tree State

- **Last Commit (`907a93f` on `main`):** `feat(v3): complete TrustFund v3 (P0-P3), USDC display fixes, donor profiles, guest mode, and demo cheat sheet`
  - Contains all completed audit milestones **P0, P1, P2, P3** from `docs/AUDIT_V3_TRUST_MODEL_AND_GAPS.md`, plus:
    1. Donor display name / username feature (`GET/POST /api/profiles`, EIP-191 signed, shown alongside wallet address across campaign views).
    2. Complete ETH (18 dec) vs USDC (6 dec) formatting separation across all pages, charts, passports, and audit logs.
    3. Persistent Guest / Log Out mode (`trustfund_guest_mode` flag in `localStorage`) preventing MetaMask from auto-reconnecting on sign-out.
- **Uncommitted Changes Currently in Working Tree (All Verified Passing):**
  1. **Consolidated 4-Admin setup → 2-Admin Four-Eyes Model** (`#0 Platform Admin` + `#9 Compliance Co-Admin`, **2-of-2 Multisig + Timelock**):
     - `contracts/contracts/RecipientRegistry.sol` (`checkEndorsement` enforces `endorser != v.verifiedBy`, keeping `v.verifiedBy != b.verifiedBy` intact).
     - `contracts/test/TrustFund.test.ts` (updated `N1` test — **21/21 passing**).
     - `contracts/scripts/deploy.ts` & `contracts/scripts/seed-demo.ts` (configured & freshly deployed/seeded onto local Hardhat node, synced to `frontend/src/abi/deployments.json`).
     - `frontend/src/context/Web3Context.tsx`, `frontend/src/pages/AdminPanelPage.tsx` (distinct role badges + clear read-only banners for Co-Admin `#9`).
     - `docs/DEMO_CHEAT_SHEET.md`, `docs/THREAT_MODEL_AND_LIMITATIONS.md`, `README.md`.
  2. **Added Reusable Confirmation Modal (`Confirm / Cancel`) for All Write Actions:**
     - Created `frontend/src/components/ConfirmActionModal.tsx`.
     - Wired into `CampaignDetailPage.tsx`, `AdminPanelPage.tsx`, `RecipientPortalPage.tsx`, and `CreateCampaignPage.tsx` (covers Donate, Revoke, Refund, Vote, Release Funds, Approve/Reject/Cancel Campaign, Pause/Resume, Multisig, Consent, Redeem Voucher, Confirm Delivery, Create Campaign).
  - **Action Note for Next Agent:** If the user asks to commit or before starting another major refactor, these uncommitted changes are clean, tested (`21/21` contract tests + `frontend:build` 0 errors), and ready to commit.

---

## 3. Repository & Architecture Map

### A. Smart Contracts (`contracts/contracts/`)
| Contract | Purpose & Key Mechanics |
| :--- | :--- |
| `TrustFund.sol` | Core escrow (~22,990 bytes — stay under 24,576-byte Spurious Dragon limit!). Multi-asset (`address(0)` = ETH, allowlisted ERC-20 = USDC), milestone lifecycle (`Locked → Voting → Approved → Disbursed → Confirmed / Disputed / Unconfirmed`), snapshot voting, 90-day refund window, anti-spam flag bond (`0.01 ETH`), gasless Beneficiary EIP-712 consent & delivery confirmation. |
| `TrustFundLib.sol` | External linked library holding heavy storage-mutating handlers to keep `TrustFund.sol` under 24KB. **Important:** takes `address registryAddr` (not interface type) to prevent Ethers v6 ABI warnings. |
| `RecipientRegistry.sol` | Verified KYC registry (`EntityType`: `0 = Vendor`, `1 = Beneficiary`; `2 = Both` blocked by protocol). Holds `ENTITY_VERIFIER_ROLE`, `INVOICE_VERIFIER_ROLE`, `PAUSER_ROLE`, `DEFAULT_ADMIN_ROLE` (transferred to `GovernanceMultisigTimelock`). Enforces `checkMilestonePair` (`v.verifiedBy != b.verifiedBy`) and `checkEndorsement` (`endorser != v.verifiedBy`). |
| `GovernanceMultisigTimelock.sol` | M-of-N Multisig + Timelock controller owning `DEFAULT_ADMIN_ROLE` on `RecipientRegistry` (deployed locally as **2-of-2**, `minDelay = 60s`). |
| `MockUSDC.sol` | 6-decimal ERC-20 test stablecoin with public `faucet()` minting `1,000 USDC`. |
| `AidVoucher1155.sol` | Soulbound (non-transferable) ERC-1155 humanitarian vouchers (WFP Building Blocks model) redeemable only at Registry-whitelisted Vendors, supporting gasless EIP-712 `redeemVoucherWithSignature`. |
| `mocks/MaliciousRecipient.sol` | Reentrancy attack contract used only in unit tests. |

### B. Off-Chain Proof, Profile, Relayer & Indexer Server (`server/proof-server.mjs`)
Runs on port `4000` (Vite proxies `/api` → `http://127.0.0.1:4000` in `frontend/vite.config.ts`).
- `GET /api/proofs/health` — Server status & storage mode (`local` or `pinata`).
- `POST /api/proofs/upload` — Uploads JSON/binary proof, validates strict schema for structured proofs (`proposal`, `due_diligence`, `invoice`, `delivery_impact`, `entity_kyc`, `voucher_receipt`), verifies EIP-191 wallet signature (`±5 min` replay window), stores in `storage/proofs/` (or pins to Pinata if `PINATA_JWT` is set), returns `{ cid, sha256Hash }`.
- `GET /api/proofs/:cid` — Serves stored proof bytes for inline viewers and Tamper Checker.
- `GET /api/profiles` & `POST /api/profiles` — Maps wallet address (lowercase) → display name (max 40 chars), EIP-191 signed, persisted to `storage/profiles.json`.
- `POST /api/relay/meta-tx` — Paymaster relayer executing 0-ETH gasless txs for Beneficiaries (`acceptMilestoneAssignmentBySig`, `confirmReceipt`, `redeemVoucherWithSignature`).
- `GET /api/indexer/status` & `GET /api/indexer/events` — Incremental block log cache stored in `storage/index-cache.json`.

### C. Frontend (`frontend/src/`)
- **State & Wallet Context:** `context/Web3Context.tsx`
  - Supports **MetaMask** (`BrowserProvider`) and **Local Demo Wallet** (`JsonRpcProvider` using Hardhat signers `#0`–`#9`).
  - Persists explicit Guest mode via `localStorage` key `trustfund_guest_mode`.
  - Loads & caches `userProfiles`, exposes `myUsername`, `getDisplayName(addr)`, `updateMyUsername(name)`.
  - Syncs on-chain roles (`isAdmin`, `isEntityVerifier`, `isInvoiceVerifier`, `isPauser`, `isMultisigOwner`, `isPaused`) from `RecipientRegistry` & `GovernanceMultisigTimelock`.
- **Pages (`pages/`):**
  - `ExplorePage.tsx` (`/`) — Public campaign catalog (hides `Pending` campaigns from non-admins).
  - `CampaignDetailPage.tsx` (`/campaign/:id`) — Full campaign detail, **Campaign Supporters** (username + wallet), ETH/USDC donate card, voting, flagging, refunds, invoice builder, Tamper Checker, Funds & Flow, Audit Log.
  - `TrackerPage.tsx` (`/tracker`) — Donation Passports (searchable by ID, username, wallet, campaign), Fund Flow Map, Global Audit Log + CSV/JSON export.
  - `MyDonationsPage.tsx` (`/my-donations`) — Donor dashboard with Donor Display Name card, separated ETH & USDC KPI totals, action alerts, receipts.
  - `OrganizerDashboardPage.tsx` (`/organizer`) — Organizer console & milestone action queue (ETH/USDC separated).
  - `CreateCampaignPage.tsx` (`/create`) — Multi-milestone ETH/USDC campaign creator with live party-separation & attestor-separation validation.
  - `RecipientPortalPage.tsx` (`/recipient`) — Beneficiary consent (on-chain + gasless), delivery impact confirmation (EIP-712 + gasless), ERC-1155 Aid Voucher redemption (on-chain + gasless), and KYC self-application.
  - `AdminPanelPage.tsx` (`/admin`) — 4 tabs (`Campaigns`, `Alerts & Disputes`, `Registry & Apps`, `Roles & Multisig`), Emergency Pause button, role-scoped banners distinguishing Platform Admin `#0` vs Compliance Co-Admin `#9`.
- **Key Components (`components/`):**
  - `ConfirmActionModal.tsx`, `Navbar.tsx`, `SegmentedProgressBar.tsx`, `FundFlowVisualizer.tsx`, `CampaignCharts.tsx`, `DonationPassportCard.tsx`, `AuditLogTable.tsx`, `StructuredProofViewer.tsx`, `TamperCheckerModal.tsx`.
- **Key Services & Utils:**
  - `services/contractService.ts` (all contract reads, event parsing with per-campaign ETH/USDC token map, EIP-712 typed-data definitions), `services/ipfsService.ts`, `services/profileService.ts`, `services/exportService.ts`.
  - `utils/format.ts` (`isTokenCampaign`, `getAssetSymbol`, `getAssetDecimals`, `formatAsset`, `parseAssetAmount` — **always use these instead of `formatEth` on campaign-scoped values!**), `utils/accounting.ts`.

### D. Documentation (`docs/`)
- `docs/AUDIT_V3_TRUST_MODEL_AND_GAPS.md` — Original P0–P3 audit specification (all items completed).
- `docs/THREAT_MODEL_AND_LIMITATIONS.md` — Threat matrix, security guarantees, and honest residual limitations.
- `docs/DEMO_CHEAT_SHEET.md` — Vietnamese app overview, startup terminal commands, and user-by-user demo playbook.
- `docs/DEMO_AND_SEPOLIA_GUIDE.md` — Sepolia testnet deployment guide.
- `docs/sample-proofs/` — `milestone1-invoice-original.json` & `milestone1-invoice-TAMPERED.json` for Tamper Checker demos.

---

## 4. Non-Negotiable Security & Business Invariants

When making any future edits, **preserve these invariants**:
1. **2-Admin Four-Eyes Separation:**
   - **Platform Admin (`#0`):** `ENTITY_VERIFIER_ROLE` (Beneficiary KYC) + `INVOICE_VERIFIER_ROLE` + `PAUSER_ROLE` + Multisig Signer #1.
   - **Compliance Co-Admin (`#9`):** `ENTITY_VERIFIER_ROLE` (Vendor KYC) + Multisig Signer #2.
   - `vendor.verifiedBy != beneficiary.verifiedBy` on every milestone (`checkMilestonePair`).
   - `endorser != vendor.verifiedBy` on invoice endorsement (`checkEndorsement`).
   - `DEFAULT_ADMIN_ROLE` is owned by `GovernanceMultisigTimelock` (2-of-2, `60s` local delay).
2. **3-Party Separation & No Dual-Role Entities:** `Organizer != Vendor != Beneficiary`; `EntityType.Both` is forbidden on milestones.
3. **Snapshot Voting & Anti-Whale Rules:**
   - Governance snapshot locks permanently at 100% goal (`goalReachedDonationId`) so late donations cannot dilute votes.
   - 35% anti-whale per-donor cap activates when `goalReachedDonorCount >= 4`.
   - Instant pass at `>= 50%` approval; optimistic pass after 7 days requires: unflagged, `>= 20%` real donor turnout, Reject `< 25%` (and `<= Approve`), and `>= 40%` effective approval (Verifier endorsement adds capped `+20%`).
4. **Strict Budget Cap & Multi-Asset Precision:**
   - Requested milestone amount can NEVER exceed planned `m.amount`; savings/overfunding refund proportionally during the 90-day refund window.
   - ETH = 18 decimals, USDC = 6 decimals. **Never mix or sum raw ETH wei and USDC base units.**
5. **EIP-712 Integrity:**
   - Domain `"TrustFund"` / version `"3.1"` (`InvoiceClaim`, `DeliveryConfirmation`, `MilestoneConsent`).
   - Domain `"AidVoucher1155"` / version `"1"` (`VoucherRedemption`).
6. **UX Standards Agreed With User:**
   - All state-mutating / on-chain actions must pass through `ConfirmActionModal` (**Confirm / Cancel**).
   - Guest / Log Out mode must remain logged out even when MetaMask is installed.
   - Donor usernames must display alongside wallet addresses.

---

## 5. Seeded Local Demo Data (`contracts:seed:local`)

### Demo Accounts (Hardhat `#0` – `#9`)
| Index | Role | Address | Notes |
| :---: | :--- | :--- | :--- |
| `#0` | **Platform Admin** | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | Beneficiary KYC, Approvals, Endorse, Disputes, Pause, Multisig #1 |
| `#9` | **Compliance Co-Admin** | `0xa0Ee7A142d267C1f36714E4a8F75612F20a79720` | Vendor KYC (`verifiedBy` distinct from `#0`), Multisig #2 |
| `#1` | **Charity Organizer** | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | Vietnam Hope Foundation (owns Campaigns #1–#5 & Voucher #1) |
| `#2` | **Donor 1 (Alice)** | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | 60% on #1, donor on #2, 0.3 ETH refund on #3, 1,200 USDC on #5 |
| `#3` | **Donor 2 (Bob)** | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | 40% on #1 (voted Approve M2), 0.2 ETH refund on #3, 10k USDC |
| `#4` | **Beneficiary 1 (Red Cross)** | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | Confirmed M1 on #1; holds 2 ERC-1155 vouchers (50 USDC each) |
| `#5` | **Beneficiary 2 (School Board)** | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | Pending consent on #4; holds 2 ERC-1155 vouchers; M2 on #1 |
| `#6` | **Vendor 1 (Relief Logistics)** | `0x976EA74026E726554dB657fA54763abd0C3a0aa9` | Paid 0.38 ETH on #1 M1; whitelisted voucher vendor |
| `#7` | **Vendor 2 (Highland Builders)** | `0x14dC79964da2C08b23698B3D3cc7Ca32193d9955` | M2 vendor on #1 & #4 vendor |
| `#8` | **Applicant (Mekong Clinic)** | `0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f` | Pending self-registration KYC application |

### Seeded Campaigns
1. **#1 (ETH, Active, 1.0/1.0 ETH):** M1 paid `0.38 ETH` (saved `0.02 ETH`) & confirmed by `#4`; M2 (`0.60 ETH`) in **Voting** (Bob 40% + Platform Admin `#0` Endorsed).
2. **#2 (ETH, Active, 0.5/2.0 ETH):** Open fundraising.
3. **#3 (ETH, Cancelled, 0.5 ETH):** 100% refundable to `#2` & `#3`.
4. **#4 (ETH, Pending, 0.8 ETH):** Awaiting Beneficiary `#5` consent → Platform Admin `#0` approve.
5. **#5 (USDC, Active, 1,200/2,000 USDC):** Stablecoin escrow demo + linked **AidVoucher1155 Program #1** (50 USDC/voucher).

---

## 6. Essential Commands

### Local Development (3 Parallel Terminals)
```powershell
# Terminal 1: Hardhat local blockchain (http://127.0.0.1:8545, chainId 31337)
npm run contracts:node

# Terminal 2: Deploy, seed, and start Proof/Profile/Relayer/Indexer server (:4000)
npm run contracts:deploy:local
npm run contracts:seed:local
npm run proofs:server

# Terminal 3: Vite frontend dev server (http://localhost:5173)
npm run frontend:dev
```

### Verification Commands (Run After Changes)
```powershell
npm --prefix contracts run test          # Compiles Solidity + runs 21/21 Hardhat tests
node --check server/proof-server.mjs     # Syntax check off-chain server
npm --prefix frontend run build          # TypeScript (tsc -b) + Vite production build
npm run contracts:fastforward:local      # Advances Hardhat EVM time for deadline/vote demos
```

---

## 7. Known Gotchas & Engineering Pitfalls

1. **Contract Bytecode Limit (Spurious Dragon 24,576 bytes):** `TrustFund.sol` sits around ~22,990 bytes. Any large new function should go into `TrustFundLib.sol` (external library) rather than bloating `TrustFund.sol`. Keep BPS constants `internal`.
2. **Solidity EVM Target (`cancun`):** OpenZeppelin v5.1 `ERC1155` / `Arrays.sol` uses `mcopy`, which requires `evmVersion: "cancun"` in `contracts/hardhat.config.ts`. Do not downgrade to `paris`.
3. **Standalone `tsc --noEmit` in `contracts/`:** `MaliciousRecipient.sol` defines a `target` getter that collides with Ethers v6 `BaseContract.target` in generated TypeChain types. Always validate contracts with `npm --prefix contracts run compile` and `npm --prefix contracts run test` (which pass cleanly with 0 errors/warnings).
4. **ABI & Deployment Sync:** `contracts/scripts/deploy.ts` automatically writes updated ABIs and `deployments.json` to `frontend/src/abi/`. Whenever contracts are modified, re-run `deploy:local` + `seed:local` AND restart `npm run proofs:server` so the relayer/indexer reloads the new contract addresses.
5. **MetaMask Nonce Mismatch After Restarting Hardhat Node:** Instruct the user to clear MetaMask activity (`Settings → Advanced → Clear activity tab data`) if transactions fail with `Nonce too high`.
6. **Runtime Storage Ignored in Git:** `storage/proofs/*`, `storage/index-cache.json`, and `storage/profiles.json` are gitignored runtime artifacts.

---

## 8. User Preferences & Working Style

- **Language:** User communicates in **Vietnamese** — respond concisely and clearly in Vietnamese with clickable `file://` links.
- **Process:** User prefers incremental/sequential execution, clear architectural explanations when trade-offs exist (e.g., why 2 Admins > 1 Super Admin), and verifying changes with real builds/tests before reporting completion.
