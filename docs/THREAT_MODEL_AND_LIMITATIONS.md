# TrustFund v4 — Threat Model, Trust Boundaries and Known Limitations

> **Course project:** INS3212 — *Blockchain for transparent tracking from donor to recipient in charity* (Topic 5)
> **Scope:** `TrustFund.sol`, `TrustFundLib.sol`, `RecipientRegistry.sol`, `GovernanceMultisigTimelock.sol`, `MockUSDC.sol`, `server/proof-server.mjs`, `frontend/`

---

## 1. What is proven, and by whom

| Question | Answered by | How strong is the answer? |
| :--- | :--- | :--- |
| How much was donated and paid out, to whom, when? | The blockchain | Proven. Anyone can recompute it from public transactions |
| Has a filed document changed since it was filed? | SHA-256 hash stored on-chain | Proven |
| Did the recipient itself file this statement? | EIP-712 signature checked by the contract | Proven, as long as its key is safe |
| Do the invoice lines add up to the reported total? | The document server checks when filing; the app checks again when reading | Checked off-chain. The contract only sees the total |
| Is the invoice genuine and the price fair? | Verifier, donors, tax authority e-invoice lookup | **Human judgement** |
| Did goods reach the people in need? | The recipient's statement, field checks | **Human judgement** |

The last two rows are the oracle problem: a contract cannot observe the physical world. The expense statement does not remove that limit. It makes the claims specific enough to be checked: a seller, a tax ID, an invoice number, an amount and a file.

---

## 2. What the contracts enforce

1. **Escrow.** Donations stay in `TrustFund.sol` until a milestone is approved or a refund is claimed. No function sends money to the organizer, and the organizer cannot be a recipient (`SelfDealingNotAllowed`).
2. **Direct payout.** `releaseMilestoneFunds` pays the milestone's recipient. The recipient must be active in `RecipientRegistry` and must have accepted the assignment.
3. **Budget cap.** `requestedAmount` can never exceed the milestone's planned budget. Overfunding stays in escrow and is refunded in proportion.
4. **Advance, then settle.** A milestone can only be requested when the previous one is `Confirmed`, which means its statement was accepted and not merely filed.
5. **Statement rules.** The reported total must be above zero and at most the amount paid. The recipient signs the total and the document hash. If a verifier returns the statement, the round number changes, so the old signature cannot be reused.
6. **Four-eyes rule.** The wallet that KYC-verified a recipient cannot endorse its estimate or review its statement (`SameAttestorNotAllowed`).
7. **Deadlines that work without a verifier.**
   - Statement due 30 days after payout.
   - Review window of 7 days. After it, anyone can settle a statement that nobody flagged.
   - Overdue statement: a donor or verifier can report it, which suspends the recipient. After 7 more days anyone can close the milestone as `Unconfirmed`, the campaign fails and the remaining escrow is refunded.
   - A flag that is dismissed gives the recipient at least 7 more days, so flagging near the deadline cannot make an honest recipient late.
8. **Donor voting.** Weight follows the donation and is fixed once the goal is reached.
   - Immediate approval needs at least 50% of the weight.
   - After 7 days a milestone can also pass with at least 20% real donor turnout, less than 25% rejection, rejection no higher than approval, and at least 40% effective approval. A verifier's endorsement adds at most 20 points and cannot replace the turnout.
   - Campaigns with four or more donors cap each wallet at 35%.
9. **Flags cost something.** A flag needs a 0.01 ETH bond, returned if upheld and lost if dismissed, with a 24-hour cooldown.
10. **Refunds.** Pull payments with a reentrancy guard. After 90 days governance can sweep unclaimed amounts, and `disbursed + refunded + swept == raised` always holds.

---

## 3. Threats by actor

| Actor | Attempt | Result | What remains |
| :--- | :--- | :--- | :--- |
| **Organizer** | Withdraw the escrow | Not possible | Can collude with a recipient outside the system |
| **Organizer** | Use a known charity's name without asking | The recipient must accept before the campaign can be approved | A stolen recipient key |
| **Organizer** | Donate to its own campaign to win votes | Needs real money at stake; other donors can flag | Splitting funds across many wallets |
| **Recipient** | Take the money and file nothing | Suspended; later milestones never open; remaining escrow is refunded | **The milestone already paid cannot be recovered on-chain** |
| **Recipient** | File a false or inflated invoice | Verifier review, donor flags, tax ID and invoice number to look up | A convincing fake that nobody checks |
| **Recipient** | Edit the invoice after filing | The hash no longer matches | None |
| **Recipient** | Spend less and keep the rest | The unspent amount is shown publicly | The contract cannot force its return |
| **Verifier** | Accept bad statements | Cannot review recipients it verified; every decision and note is public | A verifier can accept at once, which ends the donors' chance to flag |
| **Verifier** | Do nothing | Anyone can settle after 7 days | An unread statement can then be settled if no donor looks at it |
| **Both verifiers together** | Verify a fake recipient and accept its statements | Donors still vote on each payout and can flag | Off-chain collusion |
| **Donor** | Flag repeatedly to block a payout | Bond and cooldown | Delay while a verifier decides |
| **Late large donor** | Take over the vote | Weight is fixed at the goal; 35% cap | Splitting across wallets before the goal is reached |
| **Admin** | Change roles alone | A 2-of-2 multisig with a time delay controls roles (60 s locally, 1 hour on Sepolia) | See 4.6 |

---

## 4. Known limitations

1. **Paid money cannot be clawed back.** Small milestones limit the loss to one payout.
2. **No return path for unspent money.** The statement shows the difference. A repayment function is future work.
3. **Invoice authenticity is not automatic.** The app links to the tax authority portal but does not query it.
4. **Amounts in VND are informational.** The contract only knows ETH or USDC. The exchange rate in a statement is what the recipient states.
5. **Local document storage is centralized.** Without a Pinata key, files live on the document server. If it goes down, hashes stay on-chain but the files are unavailable.
6. **One team holds every demo wallet.** On Sepolia the roles sit in separate wallets and the contract enforces the separation, but all the wallets belong to the project team. Real independence needs separate organisations.
7. **Relayer.** The gasless relayer pays for others. It has no spending limits suitable for production.
8. **Gas cost.** A first USDC donation used 2.4 million gas on Sepolia, which already charges more for new storage (EIP-8037). Small donations need a layer-2 network.
9. **Public IPFS access depends on gateways.** The hashes and CIDs stay valid, but some public gateways refuse PDF files or limit traffic. Copies of the Sepolia documents are in this repository.
10. **No external audit.** The contracts have been tested but not audited. Do not use them with real money.

---

## 5. Changes from v3

| v3 | v4 | Reason |
| :--- | :--- | :--- |
| Escrow → Vendor → Beneficiary | Escrow → Recipient | The vendor step duplicated what the public cash flow already shows |
| Vendor signs an invoice before payout | Organizer submits an estimate before payout; recipient files real invoices after | Invoices exist after a purchase, not before it |
| Beneficiary confirms delivery, milestone closes at once | Statement is reviewed by a verifier, donors can flag for up to 7 days | Self-confirmation had no check |
| Next milestone could be paid before the previous one was settled | Blocked until `Confirmed` | No settlement, no new advance |
| No way to flag after confirmation | Flags allowed while the statement is under review | Donors see the invoices before it is settled |
| Aid voucher contract deployed | Moved to `docs/future-work/` | It depended on vendors and was not linked to campaign money |

---

## 6. Test coverage

`npm run contracts:test` runs 28 tests in `contracts/test/TrustFund.test.ts`.

| Section | Covers |
| :--- | :--- |
| 1 | Recipient applications and verifier roles |
| 2 | Full lifecycle: consent, payout, statement, refund, flags |
| 3 | Unverified and revoked recipients, vote snapshots, overdue flags, reentrancy, balance invariant |
| 4 | Turnout and endorsement limits, budget cap, self-dealing, four-eyes rule |
| 5 | Forged and expired signatures, overdue exit, late filing, flag bonds, multisig and timelock |
| 6 | Vote cap, refund window, dust sweep, pagination, string limits, USDC |
| 7 | Expense statement: locking, amount limits, return and replay, flags, idle verifier, deadlines |
| 8 | Consent and statement filed by a wallet with no ETH |
