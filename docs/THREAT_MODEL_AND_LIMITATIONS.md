# TrustFund v3 — Threat Model, Trust Boundaries & Known Limitations

> **Course Project:** INS3212 — *Blockchain for Transparent Tracking from Donor to Recipient in Charity* (Topic 5)
> **Scope:** `RecipientRegistry.sol`, `TrustFund.sol`, `TrustFundLib.sol`, `GovernanceMultisigTimelock.sol`, `MockUSDC.sol`, `AidVoucher1155.sol`, `server/proof-server.mjs`, `subgraph/`, and `frontend/` (complete P0–P3 hardening)

---

## 1. Three-Layer Transparency & Trust Model

A rigorous blockchain system must separate what smart contracts **enforce cryptographically** from what still relies on **human governance and off-chain verification** (the *Oracle / Last-Mile Problem*).

### Layer 1 — What Blockchain Enforces Automatically (On-Chain Guarantees)
1. **Non-Custodial Escrow & Accounting Invariants:** All donated ETH stays inside `TrustFund.sol` until a milestone is approved or a refund is claimed via pull-over-push (`claimRefund`, protected by `ReentrancyGuard` + CEI). Organizers cannot withdraw funds to personal wallets.
2. **Hard Planned Budget Caps (`N3`):** Each milestone payout is strictly capped at its planned budget (`requestedAmount <= m.amount`). Overfunding can never be drained by the final vendor; any surplus above actual disbursed invoices remains locked in escrow for proportional donor refunds after campaign completion.
3. **Stake-Weighted Snapshot Governance with Mandatory Donor Quorum (`N2`):**
   - Voting power is snapshotted at `requestMilestoneRelease` (`snapshotDonationId`), blocking flash-donation / late-whale vote manipulation within a round.
   - Instant approval requires **≥ 50% donor approval** of `snapshotRaised`.
   - Optimistic approval after the 7-day voting window strictly requires **all** of:
     - No active donor dispute flag (`!milestone.flagged`),
     - **≥ 20% real donor turnout** (`MIN_OPTIMISTIC_QUORUM_BPS = 2000`) — zero-donor approval is impossible even if a verifier endorses,
     - Rejection weight **< 25%** (`VETO_THRESHOLD_BPS = 2500`) and `rejectionWeight <= approvalWeight` (verifier endorsement can never override donor majority rejection),
     - **≥ 40% effective approval** (`OPTIMISTIC_APPROVAL_THRESHOLD_BPS = 4000`), where `verifierEndorsed` contributes at most a **capped +20% weight** (`VERIFIER_ENDORSEMENT_WEIGHT_BPS = 2000`).
4. **Strict Vendor / Beneficiary Role & Attestor Separation (`N5`):**
   - `organizer != vendor`, `organizer != beneficiary`, and `vendor != beneficiary` (`SelfDealingNotAllowed`).
   - Dual-role (`EntityType.Both`) wallets are rejected in cross-verified milestones (`DualRoleEntityNotAllowed`).
   - A milestone's Vendor and Beneficiary must be attested by **two distinct Verifiers** in `RecipientRegistry` (`SameAttestorNotAllowed`), checked both at `createCampaign` and again at `approveCampaign`.
5. **Immutable Proof Hash Anchoring + EIP-712 Co-Signatures (`N1`):** Every proposal, due-diligence report, invoice, and delivery confirmation anchors a `bytes32` SHA-256 hash on-chain. Furthermore, `requestMilestoneRelease` verifies the **Vendor's EIP-712 `InvoiceClaim` signature** (bound to `campaignId`, `milestoneId`, `voteRound`, `requestedAmount`, `proofHash`, `deadline`), and `confirmReceipt` verifies the **Beneficiary's EIP-712 `DeliveryConfirmation` signature** via on-chain `ecrecover`.
6. **Dual-Admin Four-Eyes Role Split & Multisig + Timelock Governance (`N1`):** `ENTITY_VERIFIER_ROLE` (KYC), `INVOICE_VERIFIER_ROLE` (campaign approval/endorsement/disputes), and `PAUSER_ROLE` (emergency pause) are enforced in `RecipientRegistry`, deployed as a streamlined **2-Admin model** (**Platform Admin `#0`** + **Compliance Co-Admin `#9`**). Vendor and Beneficiary must be attested by two distinct admins (`v.verifiedBy != b.verifiedBy`), and an Invoice Verifier endorsing a milestone cannot be the attestor of its Vendor (`checkEndorsement`). `DEFAULT_ADMIN_ROLE` is transferred to `GovernanceMultisigTimelock` (2-of-2 Multisig + Timelock delay), eliminating single-EOA admin control.
7. **Delivery-Overdue Exit Path (`N4`) & Anti-Griefing Flag Bond (`N8`):** Overdue deliveries transition `Disbursed -> Disputed` (suspending the vendor and halting subsequent milestones) and, after the 7-day `DELIVERY_GRACE_PERIOD`, anyone can call `finalizeOverdueMilestone` to mark the milestone `Unconfirmed`, fail the campaign, and unlock proportional donor refunds of remaining escrow. Donor flags require a `0.01 ETH` refundable bond (`FLAG_BOND`) and 24-hour `FLAG_COOLDOWN`; flagging a disbursed milestone moves it to `Disputed`, pauses `confirmReceipt`, and if upheld transitions to `Unconfirmed` + unlocks refunds.
8. **Anti-Dilution Governance Snapshot & Anti-Whale Cap (`N7`):** Governance voting power is permanently pinned to the exact donation (`goalReachedDonationId`) that first achieves 100% goal — post-goal whales can never dilute early donors in subsequent rounds or milestones. On multi-donor campaigns (`≥ 4` donors), each wallet's effective vote weight is capped at **35%** (`MAX_VOTER_WEIGHT_BPS = 3500`), preventing unilateral instant approval.
9. **Closed-Loop Refund Window, Dust Sweep (`N6`), O(log n) Gas Safety (`N9`), and Stablecoin USDC Escrow (§2.3):** Refunds remain open for a bounded `REFUND_WINDOW = 90 days`; once all donors claim or the window closes, `GovernanceMultisigTimelock` can call `sweepUnclaimedAndDust()` to clear rounding dust or expired balances (`disbursed + refunded + swept == raised`). Checkpoint lookups use O(log n) binary search, all array views expose paginated endpoints, strings enforce on-chain length caps, and campaigns can be denominated in whitelisted **6-decimal USDC** (or Native ETH) via `SafeERC20`.
10. **Closed-Loop Last-Mile ERC-1155 Aid Vouchers (`AidVoucher1155.sol`) & Gasless Beneficiary Meta-Tx (P3):** Inspired by UN WFP *Building Blocks*, soulbound (non-transferable) ERC-1155 aid vouchers are backed 1:1 by escrowed USDC/ETH and can **only** be redeemed at active, single-role Vendors in `RecipientRegistry` (blocking cash-out or peer-to-peer resale). Rural beneficiaries with **0.0000 ETH** can execute their entire lifecycle gaslessly via EIP-712 signatures relayed by a Paymaster (`/api/relay/meta-tx`): `acceptMilestoneAssignmentBySig`, `confirmReceipt`, and `redeemVoucherWithSignature`.
11. **Hardened Proof Infrastructure & Event Indexing (`N10`):** `server/proof-server.mjs` enforces strict JSON schema validation on structured proofs, EIP-191 wallet-signature authentication on uploads (`X-Wallet-Address` / `X-Wallet-Signature` / `X-Upload-Timestamp`), transparent storage-mode badges (`Decentralized IPFS (Pinata)` vs `Local Demo Proof Store`) in `TamperCheckerModal`, and an incremental persisted event indexer (`/api/indexer/events`) paired with a Sepolia/Mainnet The Graph specification (`subgraph/`).

### Layer 2 — What Blockchain CANNOT Guarantee (Fundamental Boundaries)
1. **Real-World Identity Binding:** On-chain KYC hashes prove that a Verifier approved a wallet and anchored a JSON document; the EVM cannot independently verify that a wallet belongs to a legitimate real-world legal entity.
2. **Truthfulness of Proof Contents (`Hash != Truth`):** SHA-256 anchoring proves **integrity after publication** (no tampering after anchoring), not that the itemized prices on an invoice were honest or that photos in a delivery report were genuinely taken at the relief site.
3. **Post-Disbursement Cash Flow:** Once ETH transfers from `TrustFund` escrow to a Vendor's wallet, the smart contract cannot observe how the vendor spends those funds off-chain or in fiat banking rails.
4. **Physical Last-Mile Delivery:** `confirmReceipt()` records a Beneficiary wallet's on-chain attestation that goods were received; it cannot physically inspect whether goods actually reached individual households without off-chain auditing or closed-loop voucher redemption.

### Layer 3 — How TrustFund Mitigates Layer 2 & Residual Risk
| Off-Chain Gap | Current Mitigation in TrustFund v3 | Residual Risk |
|---|---|---|
| Organizer steals funds | Direct-to-Vendor escrow transfer; `SelfDealingNotAllowed` | Organizer could still collude off-chain with an external vendor |
| Impersonating reputable charities | On-chain Beneficiary Consent (`acceptMilestoneAssignment`) required before approval | Compromised beneficiary private key |
| Closed-loop fake delivery (Vendor = Beneficiary) | Strict single-role enforcement (`DualRoleEntityNotAllowed`), distinct wallet check, and distinct Verifier attestation (`SameAttestorNotAllowed`) | Off-chain collusion between two separate legal entities and/or two compromised verifiers |
| Silent drain with disengaged donors | Mandatory **≥ 20% donor turnout** + capped **+20%** verifier endorsement + donor `flagMilestone` dispute pause | If ≥ 20% of donated stake is itself controlled by a malicious organizer (sybil self-donation), they can help meet quorum |
| Post-hoc invoice falsification | SHA-256 hash anchored on-chain + automatic Tamper Checker | Fabricated invoice *before* anchoring still requires human/donor scrutiny |
| Unspent/overfunded escrow drain | Hard cap `requestedAmount <= m.amount` + proportional pull refunds + 90-day refund window & Multisig dust sweep (`N6`) | Unclaimed funds after 90 days rely on Multisig+Timelock sweeping to a legitimate charity treasury |

---

## 2. Threat Matrix by Actor

| Threat Actor | Attack Vector | Status in v3 (Post-P0) | Reference |
|---|---|---|---|
| **Malicious Organizer** | Withdraw escrow to personal wallet | **Mitigated** — no organizer withdrawal function; payouts go only to verified Vendor | `TrustFund.sol` (`releaseMilestoneFunds`) |
| **Malicious Organizer** | List reputable charity as beneficiary without consent | **Mitigated** — Beneficiary must call `acceptMilestoneAssignment`; can decline to cancel | `TrustFund.sol` (`approveCampaign`, `declineMilestoneAssignment`) |
| **Malicious Organizer** | Drain overfunded ETH via final milestone invoice | **Mitigated (P0-N3)** — `_computeMilestoneMaxBudget` strictly caps at `min(availableEscrow, m.amount)` | `TrustFund.sol` (`_computeMilestoneMaxBudget`) |
| **Colluding Organizer + Verifier** | Pass milestone with 0% donor votes via endorsement | **Mitigated (P0-N2)** — `finalizeMilestoneVote` mandates ≥ 20% real donor turnout and caps endorsement at +20% | `TrustFund.sol` (`finalizeMilestoneVote`) |
| **Colluding Vendor + Beneficiary** | Register one wallet as `Both` or get both attested by one compromised verifier | **Mitigated (P0-N5)** — `DualRoleEntityNotAllowed` & `SameAttestorNotAllowed` enforced at creation and approval | `TrustFund.sol` (`_validateMilestoneParties`) |
| **Late Whale / Flash-Loan Attacker** | Donate after release request or after goal to hijack M2+ or cancel immediately | **Mitigated (P2-N7)** — governance snapshot locks permanently at 100% goal across ALL milestones/rounds; 35% single-voter cap applies when ≥ 4 donors participate; 24h holding period blocks instant cancel. *Residual:* a whale splitting funds across multiple sybil wallets before goal is reached can still accumulate weight | `TrustFund.sol` (`_recordDonation`, `_effectiveVoterWeight`, `voteToCancel`) |
| **Malicious / Compromised Admin or Verifier** | Abuse `DEFAULT_ADMIN_ROLE` or single-verifier collusion without co-signatures | **Largely Mitigated (P1-N1)** — `DEFAULT_ADMIN_ROLE` moved to `GovernanceMultisigTimelock` (2-of-2 + delay); two distinct admins attest Vendor vs Beneficiary; Vendor attestor cannot endorse Vendor invoices; Vendor & Beneficiary must sign EIP-712 typed data. *Residual:* Verifiers still do not post staked economic bonds/slashing | `GovernanceMultisigTimelock.sol`, `RecipientRegistry.sol`, `TrustFundLib.sol` |
| **Unresponsive Vendor / Beneficiary** | Vendor fails to deliver after payout or Beneficiary never confirms receipt | **Mitigated (P1-N4)** — `flagOverdueDelivery` moves milestone to `Disputed` (suspending vendor & halting M2+); after `DELIVERY_GRACE_PERIOD`, permissionless `finalizeOverdueMilestone` marks it `Unconfirmed` and transitions Active campaign to `Failed` to unlock remaining escrow refunds. *Residual:* already-disbursed ETH cannot be clawed back without vendor stake/bond | `TrustFund.sol` (`flagOverdueDelivery`, `finalizeOverdueMilestone`) |
| **Griefing Small Donor** | Repeatedly call `flagMilestone` at zero cost to block finalization indefinitely | **Mitigated (P1-N8)** — requires `0.01 ETH` `FLAG_BOND` (refunded if upheld, forfeited if dismissed) + 24h `FLAG_COOLDOWN`; flagging `Disbursed` moves to `Disputed` and pauses `confirmReceipt` | `TrustFundLib.sol` (`flagMilestone`, `resolveFlag`) |
| **Proof Server Outage / Spam** | Local `proof-server.mjs` goes offline (when Pinata IPFS is not configured) or receives unauthenticated spam uploads | **Mitigated (P3-N10)** — strict JSON schema validation rejects garbage payloads; EIP-191 wallet signature authentication required for uploads; UI explicitly discloses whether a CID is on Pinata IPFS or local demo storage; incremental event indexer (`/api/indexer/events`) + `subgraph/` avoid full-chain log re-scans. *Residual:* local demo storage remains centralized unless `PINATA_JWT` is set in production | `server/proof-server.mjs`, `TamperCheckerModal.tsx`, `subgraph/` |

---

## 3. P0, P1, P2 & P3 Hardening Verification Summary

| Audit ID | Fix Implemented | Enforcement Location | Verified By |
|---|---|---|---|
| **P0-N2** | Mandatory ≥ 20% real donor turnout (`MIN_OPTIMISTIC_QUORUM_BPS = 2000`), ≥ 40% effective approval (`OPTIMISTIC_APPROVAL_THRESHOLD_BPS = 4000`), capped +20% verifier endorsement (`VERIFIER_ENDORSEMENT_WEIGHT_BPS = 2000`), and strict donor majority precedence | `TrustFund.sol` (`finalizeMilestoneVote`) | `TrustFund.test.ts` Section 4 (`N2` tests) |
| **P0-N3** | Hard cap `requestedAmount <= min(availableEscrow, m.amount)`; all overfunding & under-budget savings stay in escrow for proportional `claimRefund`; clear pre-donation disclosure in UI | `TrustFund.sol` (`getMilestoneMaxBudget`), `TrustFundLib.sol`, `accounting.ts`, `CampaignDetailPage.tsx` | `TrustFund.test.ts` Section 4 (`N3` test) |
| **P0-N5** | Block `vendor == beneficiary`, block dual-role (`EntityType.Both`) entities, and require Vendor & Beneficiary to be attested by two distinct Verifiers (`verifiedBy`) | `RecipientRegistry.sol` (`checkMilestonePair`), `TrustFundLib.sol`, `seed-demo.ts`, `CreateCampaignPage.tsx` | `TrustFund.test.ts` Section 4 (`N5` test) |
| **P1-N1 (EIP-712)** | On-chain EIP-712 `ecrecover` verification of Vendor `InvoiceClaim` (round-bound) and Beneficiary `DeliveryConfirmation` signatures | `TrustFundLib.sol` (`verifyEIP712`, `requestMilestoneRelease`, `confirmReceipt`), `CampaignDetailPage.tsx`, `RecipientPortalPage.tsx` | `TrustFund.test.ts` Section 5 (`N1 EIP-712` test) |
| **P1-N1 (Roles & Governance)** | Separated `ENTITY_VERIFIER_ROLE`, `INVOICE_VERIFIER_ROLE`, `PAUSER_ROLE`; endorser must differ from entity attestors; `DEFAULT_ADMIN_ROLE` transferred to `GovernanceMultisigTimelock` (M-of-N + delay) | `RecipientRegistry.sol`, `GovernanceMultisigTimelock.sol`, `deploy.ts`, `AdminPanelPage.tsx` | `TrustFund.test.ts` Section 5 (`N1 Role Split` test) |
| **P1-N4** | Delivery-overdue `Disputed` -> `Unconfirmed` exit path after `DELIVERY_GRACE_PERIOD`, failing active campaign and unlocking remaining escrow refunds | `TrustFund.sol` (`flagOverdueDelivery`, `finalizeOverdueMilestone`), `TrustFundLib.sol`, `CampaignDetailPage.tsx` | `TrustFund.test.ts` Section 5 (`N4` test) |
| **P1-N8** | `0.01 ETH` refundable/forfeitable `FLAG_BOND`, 24h `FLAG_COOLDOWN`, `resolveFlag` `whenNotPaused`, and `Disputed` suspension on post-disbursement flags (uphold -> `Unconfirmed` + refund) | `TrustFundLib.sol` (`flagMilestone`, `resolveFlag`), `CampaignDetailPage.tsx`, `AdminPanelPage.tsx` | `TrustFund.test.ts` Section 5 (`N8` test) |
| **P2-N7** | Governance snapshot permanently pinned at 100% goal (`goalReachedDonationId`) across all milestones/rounds + 35% anti-whale vote cap for ≥ 4 donors | `TrustFund.sol` (`_recordDonation`, `_effectiveVoterWeight`), `TrustFundLib.sol`, `CampaignDetailPage.tsx` | `TrustFund.test.ts` Section 6 (`N7` test) |
| **P2-N6** | 90-day `REFUND_WINDOW` + `sweepUnclaimedAndDust` via Multisig+Timelock preserving exact `disbursed + refunded + swept == raised` invariant | `TrustFund.sol` (`claimRefund`, `sweepUnclaimedAndDust`), `TrustFundLib.sol` | `TrustFund.test.ts` Section 6 (`N6` test) |
| **P2-N9** | O(log n) binary-search checkpoints, paginated array views on `TrustFund` & `RecipientRegistry`, and strict on-chain string length caps (`StringTooLong`) | `TrustFund.sol`, `TrustFundLib.sol`, `RecipientRegistry.sol`, `contractService.ts` | `TrustFund.test.ts` Section 6 (`N9` test) |
| **P2-§2.3 (USDC)** | Dual-asset ETH + whitelisted 6-decimal ERC-20 Stablecoin (`MockUSDC`) escrow with `SafeERC20`, faucet, and approve+donate UX | `MockUSDC.sol`, `RecipientRegistry.sol`, `TrustFund.sol`, `CreateCampaignPage.tsx`, `CampaignDetailPage.tsx` | `TrustFund.test.ts` Section 6 (`§2.3 USDC` test) |
| **P3 (Last-Mile ERC-1155)** | Soulbound closed-loop `AidVoucher1155` redeemable exclusively at whitelisted Vendors, with gasless EIP-712 redemption and expiry reclaim | `AidVoucher1155.sol`, `deploy.ts`, `seed-demo.ts`, `RecipientPortalPage.tsx` | `TrustFund.test.ts` Section 7 (`ERC-1155` test) |
| **P3 (Gasless Meta-Tx)** | 0-ETH Beneficiaries sign EIP-712 `MilestoneConsent`, `DeliveryConfirmation`, and `VoucherRedemption` relayed via `/api/relay/meta-tx` | `TrustFund.sol` (`acceptMilestoneAssignmentBySig`), `AidVoucher1155.sol`, `proof-server.mjs`, `RecipientPortalPage.tsx` | `TrustFund.test.ts` Section 7 (`Gasless Meta-Tx` test) |
| **P3-N10 (Infra)** | Strict proof JSON schema validation, EIP-191 wallet upload auth, storage provenance badges in UI, incremental event indexer + The Graph `subgraph/` | `server/proof-server.mjs`, `ipfsService.ts`, `TamperCheckerModal.tsx`, `contractService.ts`, `subgraph/` | `node --check` + `npm run build` |

---

## 4. Fundamental Remaining Boundaries (Beyond Smart Contracts)

Even with P0–P3 completed, two irreducible off-chain realities should always be stated transparently:
1. **Economic Verifier Accountability:** While roles are split across Entity Verifiers, Invoice Verifiers, Pausers, and a Multisig+Timelock Admin, Verifiers do not yet lock slashable financial collateral on-chain; off-chain reputation and legal oversight remain necessary.
2. **Physical World Oracle Limit:** Closed-loop ERC-1155 vouchers prove a household wallet redeemed its voucher at a whitelisted merchant before payment was released, eliminating organizer diversion and cash resale — yet verifying the physical quality/weight of goods handed over the counter still relies on field inspections and community reporting.
