import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import {
  TrustFund,
  RecipientRegistry,
  GovernanceMultisigTimelock,
  MockUSDC,
} from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("TrustFund v4 — Donor -> Escrow -> Recipient -> Expense Statement", function () {
  let registry: RecipientRegistry;
  let trustFund: TrustFund;
  let timelock: GovernanceMultisigTimelock;
  let usdc: MockUSDC;

  let entityVerifier1: SignerWithAddress; // #0 (Recipient KYC attestor, Multisig Owner 1)
  let organizer: SignerWithAddress;       // #1
  let donor1: SignerWithAddress;          // #2
  let donor2: SignerWithAddress;          // #3
  let recipient1: SignerWithAddress;      // #4
  let recipient2: SignerWithAddress;      // #5
  let stranger: SignerWithAddress;        // #8
  let entityVerifier2: SignerWithAddress; // #9 (Second entity verifier, Multisig Owner 2)
  let invoiceVerifier: SignerWithAddress; // #10 (Independent Invoice Verifier, Multisig Owner 3)
  let pauser: SignerWithAddress;          // #11 (Dedicated Emergency Pauser)

  const GOAL = ethers.parseEther("1.0");
  const MS1_AMOUNT = ethers.parseEther("0.4");
  const MS2_AMOUNT = ethers.parseEther("0.6");
  const FLAG_BOND = ethers.parseEther("0.01");
  const DURATION = 14 * 24 * 60 * 60;
  const EXEC_DURATION = 90 * 24 * 60 * 60;
  const VOTE_WINDOW = 7 * 24 * 60 * 60;
  const STATEMENT_WINDOW = 30 * 24 * 60 * 60;
  const STATEMENT_GRACE = 7 * 24 * 60 * 60;
  const REVIEW_WINDOW = 7 * 24 * 60 * 60;
  const REFUND_WINDOW = 90 * 24 * 60 * 60;
  const CANCEL_HOLD = 24 * 60 * 60;
  const FLAG_COOLDOWN = 24 * 60 * 60;
  const TIMELOCK_DELAY = 120;

  const CID = "proof-demo-structured-json";
  const HASH_1 = ethers.sha256(ethers.toUtf8Bytes("proof-1"));
  const HASH_2 = ethers.sha256(ethers.toUtf8Bytes("proof-2"));
  const DD_HASH = ethers.sha256(ethers.toUtf8Bytes("due-diligence-1"));

  const STATEMENT_TYPES = {
    ExpenseStatement: [
      { name: "campaignId", type: "uint256" },
      { name: "milestoneId", type: "uint256" },
      { name: "statementRound", type: "uint256" },
      { name: "recipient", type: "address" },
      { name: "disbursedAmount", type: "uint256" },
      { name: "spentAmount", type: "uint256" },
      { name: "statementHash", type: "bytes32" },
      { name: "deadline", type: "uint256" },
    ],
  };

  async function eip712Domain() {
    const net = await ethers.provider.getNetwork();
    return {
      name: "TrustFund",
      version: "4.0",
      chainId: Number(net.chainId),
      verifyingContract: await trustFund.getAddress(),
    };
  }

  interface StatementParams {
    campaignId: number;
    milestoneId: number;
    recipient: string;
    disbursedAmount: bigint;
    spentAmount?: bigint;
    statementHash?: string;
    statementRound?: number;
    deadline?: bigint;
  }

  async function signStatement(
    signer: { signTypedData: SignerWithAddress["signTypedData"] },
    params: StatementParams
  ) {
    const deadline = params.deadline ?? BigInt((await time.latest()) + 3600);
    const spentAmount = params.spentAmount ?? params.disbursedAmount;
    const statementHash = params.statementHash ?? HASH_2;
    const sig = await signer.signTypedData(await eip712Domain(), STATEMENT_TYPES, {
      campaignId: BigInt(params.campaignId),
      milestoneId: BigInt(params.milestoneId),
      statementRound: BigInt(params.statementRound ?? 1),
      recipient: params.recipient,
      disbursedAmount: params.disbursedAmount,
      spentAmount,
      statementHash,
      deadline,
    });
    return { deadline, sig, spentAmount, statementHash };
  }

  async function requestRelease(
    campaignId: number,
    milestoneId: number,
    amount: bigint,
    proofHash = HASH_1
  ) {
    return trustFund
      .connect(organizer)
      .requestMilestoneRelease(campaignId, milestoneId, amount, CID, proofHash);
  }

  /** Recipient signs and files its expense statement (status -> Reported). */
  async function fileStatement(
    campaignId: number,
    milestoneId: number,
    recipient: SignerWithAddress,
    disbursedAmount: bigint,
    opts: { spentAmount?: bigint; statementRound?: number; submitter?: SignerWithAddress } = {}
  ) {
    const s = await signStatement(recipient, {
      campaignId,
      milestoneId,
      recipient: recipient.address,
      disbursedAmount,
      spentAmount: opts.spentAmount,
      statementRound: opts.statementRound,
    });
    return trustFund
      .connect(opts.submitter ?? recipient)
      .submitStatement(
        campaignId,
        milestoneId,
        s.spentAmount,
        CID,
        s.statementHash,
        s.deadline,
        s.sig
      );
  }

  /** Files the statement and has the independent verifier accept it (status -> Confirmed). */
  async function settle(
    campaignId: number,
    milestoneId: number,
    recipient: SignerWithAddress,
    disbursedAmount: bigint
  ) {
    await fileStatement(campaignId, milestoneId, recipient, disbursedAmount);
    return trustFund
      .connect(invoiceVerifier)
      .reviewStatement(campaignId, milestoneId, true, "Invoices match the payout");
  }

  /** Funds the campaign (60/40), gets M1 approved and pays recipient1. */
  async function fundAndPayFirstMilestone() {
    const id = await createCampaign(true, true);
    await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
    await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });
    await requestRelease(id, 0, MS1_AMOUNT);
    await trustFund.connect(donor1).voteMilestone(id, 0, true);
    await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
    return id;
  }

  const statusOf = async (id: number, m: number) =>
    Number((await trustFund.getCampaignMilestones(id))[m].status);

  beforeEach(async function () {
    [
      entityVerifier1,
      organizer,
      donor1,
      donor2,
      recipient1,
      recipient2,
      ,
      ,
      stranger,
      entityVerifier2,
      invoiceVerifier,
      pauser,
    ] = await ethers.getSigners();

    const RegFactory = await ethers.getContractFactory("RecipientRegistry");
    registry = (await RegFactory.deploy()) as RecipientRegistry;
    await registry.waitForDeployment();

    const LibFactory = await ethers.getContractFactory("TrustFundLib");
    const lib = await LibFactory.deploy();
    await lib.waitForDeployment();

    const CharityFactory = await ethers.getContractFactory("TrustFund", {
      libraries: { TrustFundLib: await lib.getAddress() },
    });
    trustFund = (await CharityFactory.deploy(await registry.getAddress())) as TrustFund;
    await trustFund.waitForDeployment();

    const TimelockFactory = await ethers.getContractFactory("GovernanceMultisigTimelock");
    timelock = (await TimelockFactory.deploy(
      [entityVerifier1.address, entityVerifier2.address, invoiceVerifier.address],
      2,
      TIMELOCK_DELAY
    )) as GovernanceMultisigTimelock;
    await timelock.waitForDeployment();

    const UsdcFactory = await ethers.getContractFactory("MockUSDC");
    usdc = (await UsdcFactory.deploy()) as MockUSDC;
    await usdc.waitForDeployment();

    await registry.connect(entityVerifier1).setProtocolContract(await trustFund.getAddress());
    await registry
      .connect(entityVerifier1)
      .setAllowedToken(await usdc.getAddress(), true, 1_000_000n);

    // Configure strict role separation:
    // - Entity Verifiers: entityVerifier1 (#0) & entityVerifier2 (#9)
    // - Invoice Verifier: invoiceVerifier (#10) ONLY
    // - Emergency Pauser: pauser (#11) ONLY
    await registry.connect(entityVerifier1).addEntityVerifier(entityVerifier2.address);
    await registry.connect(entityVerifier1).addInvoiceVerifier(invoiceVerifier.address);
    await registry.connect(entityVerifier1).removeInvoiceVerifier(entityVerifier1.address);
    await registry.connect(entityVerifier1).addPauser(pauser.address);
    await registry.connect(entityVerifier1).removePauser(entityVerifier1.address);

    // entityVerifier1 performs KYC on both recipients
    await registry
      .connect(entityVerifier1)
      .registerEntity(recipient1.address, "Local Red Cross", "Disaster Relief", CID, HASH_1);
    await registry
      .connect(entityVerifier1)
      .registerEntity(recipient2.address, "Ban X School Board", "Education", CID, HASH_2);
  });

  async function createCampaign(
    accept = true,
    approve = true,
    execDuration = EXEC_DURATION,
    token: string = ethers.ZeroAddress,
    ms1Amt: bigint = MS1_AMOUNT,
    ms2Amt: bigint = MS2_AMOUNT
  ) {
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Central Vietnam Flood Relief 2026",
      "Escrow pays recipients directly; recipients account for spending.",
      "Disaster Relief",
      CID,
      token,
      ms1Amt + ms2Amt,
      DURATION,
      execDuration,
      [
        {
          title: "200 Relief Packages",
          description: "Red Cross buys and distributes packages",
          amount: ms1Amt,
          recipient: recipient1.address,
        },
        {
          title: "School Roof Repair",
          description: "School Board repairs the roof",
          amount: ms2Amt,
          recipient: recipient2.address,
        },
      ]
    );
    const id = Number(await trustFund.campaignCount());
    if (accept) {
      await trustFund.connect(recipient1).acceptMilestoneAssignment(id, 0);
      await trustFund.connect(recipient2).acceptMilestoneAssignment(id, 1);
    }
    if (approve) {
      await trustFund.connect(invoiceVerifier).approveCampaign(id, CID, DD_HASH);
    }
    return id;
  }

  describe("1. RecipientRegistry: Self-Application Queue & Role Management", function () {
    it("Should support self-service verification application -> approve/reject & separated role lists", async function () {
      await expect(
        registry
          .connect(stranger)
          .applyForVerification("Mekong Clinic", "Healthcare", CID, HASH_1)
      ).to.emit(registry, "EntityApplied");

      expect(await registry.isActiveRecipient(stranger.address)).to.equal(false);
      await registry.connect(entityVerifier1).approveApplication(stranger.address);
      expect(await registry.isActiveRecipient(stranger.address)).to.equal(true);

      await registry.connect(entityVerifier1).addEntityVerifier(donor2.address);
      expect(await registry.getEntityVerifiers()).to.include(donor2.address);
      await registry.connect(entityVerifier1).removeEntityVerifier(donor2.address);
      expect(await registry.isEntityVerifier(donor2.address)).to.equal(false);
    });
  });

  describe("2. Core Lifecycle: Recipient Consent, Direct Payout, Expense Statement & Disputes", function () {
    it("Should require Recipient consent before the Verifier can approve, and allow a Recipient to decline", async function () {
      const id1 = await createCampaign(false, false);

      await expect(
        trustFund.connect(invoiceVerifier).approveCampaign(id1, CID, DD_HASH)
      ).to.be.revertedWithCustomError(trustFund, "RecipientConsentPending");

      await expect(
        trustFund
          .connect(recipient1)
          .declineMilestoneAssignment(id1, 0, "No partnership agreement with organizer")
      ).to.emit(trustFund, "MilestoneAssignmentDeclined");
      expect((await trustFund.getCampaign(id1)).status).to.equal(3); // Cancelled
    });

    it("Should pay the Recipient directly from escrow, settle with an expense statement, and refund unspent savings", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      const m1Actual = ethers.parseEther("0.35");
      await requestRelease(id, 0, m1Actual);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);

      // Money goes escrow -> recipient wallet; the organizer never touches it
      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.changeEtherBalances([trustFund, recipient1], [-m1Actual, m1Actual]);

      await expect(fileStatement(id, 0, recipient1, m1Actual)).to.emit(
        trustFund,
        "StatementSubmitted"
      );
      expect(await statusOf(id, 0)).to.equal(7); // Reported, NOT yet Confirmed
      await expect(
        trustFund.connect(invoiceVerifier).reviewStatement(id, 0, true, "Invoices verified")
      ).to.emit(trustFund, "StatementAccepted");
      expect(await statusOf(id, 0)).to.equal(4); // Confirmed

      const m2Actual = ethers.parseEther("0.55");
      await requestRelease(id, 1, m2Actual);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 1)
      ).to.changeEtherBalance(recipient2, m2Actual);

      await expect(
        settle(id, 1, recipient2, m2Actual)
      ).to.emit(trustFund, "CampaignCompleted");

      await expect(() => trustFund.connect(donor1).claimRefund(id)).to.changeEtherBalance(
        donor1,
        ethers.parseEther("0.06")
      );
      await expect(() => trustFund.connect(donor2).claimRefund(id)).to.changeEtherBalance(
        donor2,
        ethers.parseEther("0.04")
      );
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(0n);
    });

    it("Should allow donor to flag suspicious milestone with bond (blocking optimistic pass) until Invoice Verifier resolves", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);

      await expect(
        trustFund
          .connect(donor1)
          .flagMilestone(id, 0, "Inflated unit price on line 2", { value: FLAG_BOND })
      ).to.emit(trustFund, "MilestoneFlagged");

      await time.increase(VOTE_WINDOW + 10);

      await expect(
        trustFund.finalizeMilestoneVote(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "MilestoneUnderDispute");

      // Invoice Verifier upholds flag -> rejects milestone & refunds FLAG_BOND to donor1!
      await expect(() =>
        trustFund
          .connect(invoiceVerifier)
          .resolveFlag(id, 0, false, "Confirmed inflated pricing")
      ).to.changeEtherBalance(donor1, FLAG_BOND);
    });
  });

  describe("3. Security & Regression Protections (P1–P7, Q1–Q6, Reentrancy & Invariant)", function () {
    it("Blocks unverified recipient (P1), 1-wei spam (P7), and immediate whale cancel griefing (Q1)", async function () {
      await expect(
        trustFund.connect(organizer).createCampaign(
          "Fake",
          "Bad",
          "Desc",
          "Other",
          "",
          ethers.ZeroAddress,
          GOAL,
          DURATION,
          EXEC_DURATION,
          [
            {
              title: "M",
              description: "D",
              amount: GOAL,
              recipient: stranger.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "RecipientNotVerified");

      const id = await createCampaign(true, true);
      await expect(
        trustFund.connect(donor1).donate(id, "1 wei", { value: 1n })
      ).to.be.revertedWithCustomError(trustFund, "DonationBelowMinimum");

      await trustFund.connect(donor1).donate(id, "Honest", { value: GOAL });
      await trustFund.connect(stranger).donate(id, "Grief", { value: ethers.parseEther("2.0") });
      await expect(
        trustFund.connect(stranger).voteToCancel(id)
      ).to.be.revertedWithCustomError(trustFund, "CancelHoldingPeriodNotMet");
    });

    it("Blocks revoked recipient payout (Q2), parallel voting (Q3), late whale snapshot (P5), and flags overdue statement (Q6)", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "Honest", { value: GOAL });
      await requestRelease(id, 0, MS1_AMOUNT);

      await expect(
        requestRelease(id, 1, MS2_AMOUNT)
      ).to.be.revertedWithCustomError(trustFund, "AnotherMilestoneVoting");

      await trustFund.connect(donor2).donate(id, "Late whale", { value: ethers.parseEther("2.0") });
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await registry.connect(entityVerifier1).revokeEntity(recipient1.address, "Fraud");
      await expect(
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "RecipientNotVerified");

      await registry
        .connect(entityVerifier1)
        .registerEntity(recipient1.address, "Local Red Cross", "Disaster Relief", CID, HASH_1);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      await expect(
        trustFund.connect(donor1).flagOverdueStatement(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "StatementNotOverdue");
      await time.increase(STATEMENT_WINDOW + 10);
      await expect(trustFund.connect(donor1).flagOverdueStatement(id, 0)).to.emit(
        trustFund,
        "StatementOverdueFlagged"
      );
      expect(await registry.isActiveRecipient(recipient1.address)).to.equal(false);
    });

    it("Blocks Reentrancy on claimRefund & preserves global balance invariant", async function () {
      const id = await createCampaign(true, true);
      const AttackerFactory = await ethers.getContractFactory("MaliciousRecipient");
      const attacker = await AttackerFactory.deploy(await trustFund.getAddress());
      await attacker.waitForDeployment();

      await trustFund.connect(donor1).donate(id, "Honest", { value: ethers.parseEther("0.5") });
      await attacker.donateToTarget(id, { value: ethers.parseEther("0.5") });

      await time.increase(CANCEL_HOLD + 10);
      await trustFund.connect(invoiceVerifier).cancelCampaign(id, "Audit cancel");

      await attacker.triggerRefundAttack(id);
      expect(await ethers.provider.getBalance(await attacker.getAddress())).to.equal(
        ethers.parseEther("0.5")
      );
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(
        ethers.parseEther("0.5")
      );
    });
  });

  describe("4. P0 Hardening: Optimistic Quorum (N2), Strict Budget Cap (N3), Role & Attestor Separation (N5)", function () {
    it("N2: Blocks optimistic pass with 0% or <20% donor turnout even when verifier endorses", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.85") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.15") });

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);
      await time.increase(VOTE_WINDOW + 10);

      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneRejected");
      let milestones = await trustFund.getCampaignMilestones(id);
      expect(milestones[0].status).to.equal(0);
      expect(milestones[0].voteRound).to.equal(2n);

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);
      await time.increase(VOTE_WINDOW + 10);

      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneRejected");
      milestones = await trustFund.getCampaignMilestones(id);
      expect(milestones[0].status).to.equal(0);
      expect(milestones[0].voteRound).to.equal(3n);
    });

    it("N2: Enforces capped verifier endorsement (+20%) with >=20% donor quorum, and never overrides donor rejection", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.60") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.20") });
      await trustFund.connect(stranger).donate(id, "D3", { value: ethers.parseEther("0.20") });

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneRejected");

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneApproved");

      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await settle(id, 0, recipient1, MS1_AMOUNT);

      await requestRelease(id, 1, MS2_AMOUNT);
      await trustFund.connect(donor2).voteMilestone(id, 1, false);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 1);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 1)).to.emit(trustFund, "MilestoneRejected");

      await requestRelease(id, 1, MS2_AMOUNT);
      await trustFund.connect(donor2).voteMilestone(id, 1, true);
      await trustFund.connect(stranger).voteMilestone(id, 1, true);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 1)).to.emit(trustFund, "MilestoneApproved");
    });

    it("N3: Strictly caps requestedAmount at planned m.amount even when overfunded; refunds surplus proportionally", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("1.2") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.8") });

      expect(await trustFund.getMilestoneMaxBudget(id, 0)).to.equal(MS1_AMOUNT);
      expect(await trustFund.getMilestoneMaxBudget(id, 1)).to.equal(MS2_AMOUNT);

      await expect(
        requestRelease(id, 0, ethers.parseEther("0.41"))
      ).to.be.revertedWithCustomError(trustFund, "RequestedAmountExceedsCap");

      const m1Amt = ethers.parseEther("0.38");
      await requestRelease(id, 0, m1Amt);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await settle(id, 0, recipient1, m1Amt);

      expect(await trustFund.getMilestoneMaxBudget(id, 1)).to.equal(MS2_AMOUNT);
      await expect(
        requestRelease(id, 1, ethers.parseEther("1.62"))
      ).to.be.revertedWithCustomError(trustFund, "RequestedAmountExceedsCap");

      await requestRelease(id, 1, MS2_AMOUNT);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      await expect(
        settle(id, 1, recipient2, MS2_AMOUNT)
      ).to.emit(trustFund, "CampaignCompleted");

      await expect(() => trustFund.connect(donor1).claimRefund(id)).to.changeEtherBalance(
        donor1,
        ethers.parseEther("0.612")
      );
      await expect(() => trustFund.connect(donor2).claimRefund(id)).to.changeEtherBalance(
        donor2,
        ethers.parseEther("0.408")
      );
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(0n);
    });

    it("N5: Organizer cannot name itself recipient, and a recipient's KYC attestor cannot endorse or settle for it", async function () {
      await registry
        .connect(entityVerifier1)
        .registerEntity(organizer.address, "Organizer Shell Org", "Education", CID, HASH_1);
      await expect(
        trustFund.connect(organizer).createCampaign(
          "Org",
          "Self Dealing Test",
          "Desc",
          "Disaster Relief",
          CID,
          ethers.ZeroAddress,
          GOAL,
          DURATION,
          EXEC_DURATION,
          [{ title: "M1", description: "D1", amount: GOAL, recipient: organizer.address }]
        )
      ).to.be.revertedWithCustomError(trustFund, "SelfDealingNotAllowed");

      // Recipient revoked between creation and approval -> approval blocked
      const pendingId = await createCampaign(true, false);
      await registry.connect(entityVerifier1).revokeEntity(recipient2.address, "Licence expired");
      await expect(
        trustFund.connect(invoiceVerifier).approveCampaign(pendingId, CID, DD_HASH)
      ).to.be.revertedWithCustomError(trustFund, "RecipientNotVerified");
      await registry
        .connect(entityVerifier1)
        .registerEntity(recipient2.address, "Ban X School Board", "Education", CID, HASH_2);

      // Four-eyes: entityVerifier1 KYC'd recipient1, so even with INVOICE_VERIFIER_ROLE it is barred
      await registry.connect(entityVerifier1).addInvoiceVerifier(entityVerifier1.address);
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });
      await requestRelease(id, 0, MS1_AMOUNT);
      await expect(
        trustFund.connect(entityVerifier1).verifierEndorseMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "SameAttestorNotAllowed");
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await fileStatement(id, 0, recipient1, MS1_AMOUNT);
      await expect(
        trustFund.connect(entityVerifier1).reviewStatement(id, 0, true, "Looks fine to me")
      ).to.be.revertedWithCustomError(trustFund, "SameAttestorNotAllowed");
    });
  });

  describe("5. P1 Hardening: EIP-712 Statement Signatures (N1), Overdue Exit (N4), Flag Bond & Cooldown (N8), Role Split & Multisig+Timelock (N1)", function () {
    it("N1 (EIP-712): Rejects forged/tampered/expired statement signatures and allows relayed ones", async function () {
      const id = await fundAndPayFirstMilestone();
      const base = {
        campaignId: id,
        milestoneId: 0,
        recipient: recipient1.address,
        disbursedAmount: MS1_AMOUNT,
      };
      const submit = (
        s: Awaited<ReturnType<typeof signStatement>>,
        over: { spent?: bigint; hash?: string } = {}
      ) =>
        trustFund
          .connect(stranger)
          .submitStatement(
            id,
            0,
            over.spent ?? s.spentAmount,
            CID,
            over.hash ?? s.statementHash,
            s.deadline,
            s.sig
          );

      // 1. Organizer cannot forge the recipient's statement
      await expect(submit(await signStatement(organizer, base))).to.be.revertedWithCustomError(
        trustFund,
        "InvalidPartySignature"
      );

      // 2. Relayer cannot change the signed total or swap the document
      const valid = await signStatement(recipient1, {
        ...base,
        spentAmount: ethers.parseEther("0.35"),
      });
      await expect(submit(valid, { spent: MS1_AMOUNT })).to.be.revertedWithCustomError(
        trustFund,
        "InvalidPartySignature"
      );
      await expect(submit(valid, { hash: HASH_1 })).to.be.revertedWithCustomError(
        trustFund,
        "InvalidPartySignature"
      );

      // 3. Expired signature
      const expired = await signStatement(recipient1, {
        ...base,
        deadline: BigInt((await time.latest()) - 10),
      });
      await expect(submit(expired)).to.be.revertedWithCustomError(trustFund, "SignatureExpired");

      // 4. Any relayer can submit the genuine one
      await expect(submit(valid)).to.emit(trustFund, "StatementSubmitted");
      const ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].spentAmount).to.equal(ethers.parseEther("0.35"));
      expect(await trustFund.verifyMilestoneProofHash(id, 0, HASH_2, true)).to.equal(true);
      expect(await trustFund.verifyMilestoneProofHash(id, 0, HASH_1, true)).to.equal(false);
    });

    it("N4 (Overdue Exit): no statement -> Disputed (blocks M2) -> after grace Unconfirmed + Campaign Failed + Donor Refund", async function () {
      const id = await fundAndPayFirstMilestone();

      await time.increase(STATEMENT_WINDOW + 10);
      await trustFund.connect(donor1).flagOverdueStatement(id, 0);
      expect(await statusOf(id, 0)).to.equal(5); // Disputed
      expect(await registry.isActiveRecipient(recipient1.address)).to.equal(false);

      await expect(requestRelease(id, 1, MS2_AMOUNT)).to.be.revertedWithCustomError(
        trustFund,
        "PreviousMilestoneNotSettled"
      );
      await expect(
        trustFund.connect(stranger).finalizeOverdueMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "GracePeriodNotElapsed");

      // After grace period -> ANYONE can finalize -> M1 = Unconfirmed (6), Campaign = Failed (4)!
      await time.increase(STATEMENT_GRACE + 10);
      await expect(trustFund.connect(stranger).finalizeOverdueMilestone(id, 0))
        .to.emit(trustFund, "MilestoneUnconfirmed")
        .and.to.emit(trustFund, "CampaignFailed");
      expect(await statusOf(id, 0)).to.equal(6); // Unconfirmed
      expect((await trustFund.getCampaign(id)).status).to.equal(4); // Failed

      // Remaining 0.60 ETH in escrow is immediately refundable proportionally (0.36 & 0.24 ETH)!
      await expect(() => trustFund.connect(donor1).claimRefund(id)).to.changeEtherBalance(
        donor1,
        ethers.parseEther("0.36")
      );
      await expect(() => trustFund.connect(donor2).claimRefund(id)).to.changeEtherBalance(
        donor2,
        ethers.parseEther("0.24")
      );
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(0n);
    });

    it("N4b: a late statement is still accepted during the grace period", async function () {
      const id = await fundAndPayFirstMilestone();
      await time.increase(STATEMENT_WINDOW + 10);
      await trustFund.connect(donor1).flagOverdueStatement(id, 0);
      await settle(id, 0, recipient1, MS1_AMOUNT);
      expect(await statusOf(id, 0)).to.equal(4);
      // ...but the recipient stays suspended until KYC re-approves it
      expect(await registry.isActiveRecipient(recipient1.address)).to.equal(false);
      await expect(requestRelease(id, 1, MS2_AMOUNT)).to.emit(trustFund, "MilestoneRequested");
    });

    it("N8 (Flag Bond, Cooldown & Flag-on-Disbursed): Enforces bond/cooldown, suspends confirmation, and handles dismiss vs uphold", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      await requestRelease(id, 0, MS1_AMOUNT);

      // 1. Flag without exact FLAG_BOND reverts
      await expect(
        trustFund.connect(donor2).flagMilestone(id, 0, "Free spam")
      ).to.be.revertedWithCustomError(trustFund, "InvalidFlagBond");

      // 2. Dismissed flag forfeits bond and enforces 24h cooldown
      await trustFund
        .connect(donor2)
        .flagMilestone(id, 0, "Unfounded claim", { value: FLAG_BOND });
      await trustFund.connect(invoiceVerifier).resolveFlag(id, 0, true, "Invoice verified valid");
      expect(await trustFund.forfeitedFlagBonds()).to.equal(FLAG_BOND);

      // Immediate re-flag reverts with FlagCooldownActive
      await expect(
        trustFund.connect(donor2).flagMilestone(id, 0, "Spam again", { value: FLAG_BOND })
      ).to.be.revertedWithCustomError(trustFund, "FlagCooldownActive");

      // Approve & disburse M1
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      // Wait for cooldown, then flag M1 while Disbursed -> transitions to Disputed (5)
      await time.increase(FLAG_COOLDOWN + 10);
      await trustFund
        .connect(donor1)
        .flagMilestone(id, 0, "Money spent outside the approved budget", { value: FLAG_BOND });

      let ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(5); // Disputed

      // Filing a statement is paused while flagged!
      await expect(
        fileStatement(id, 0, recipient1, MS1_AMOUNT)
      ).to.be.revertedWithCustomError(trustFund, "MilestoneUnderDispute");

      // M2 request is also blocked while M1 is Disputed!
      await expect(
        requestRelease(id, 1, MS2_AMOUNT)
      ).to.be.revertedWithCustomError(trustFund, "PreviousMilestoneNotSettled");

      // Uphold post-disbursement flag -> M1 becomes Unconfirmed (6), recipient suspended, Campaign Failed, bond refunded!
      await expect(() =>
        trustFund
          .connect(invoiceVerifier)
          .resolveFlag(id, 0, false, "Confirmed misuse of funds")
      ).to.changeEtherBalance(donor1, FLAG_BOND);

      ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(6); // Unconfirmed
      expect(await registry.isActiveRecipient(recipient1.address)).to.equal(false);
      expect((await trustFund.getCampaign(id)).status).to.equal(4); // Failed

      // Remaining 0.60 ETH refunded proportionally to donors!
      expect(await trustFund.getRefundableAmount(id, donor1.address)).to.equal(
        ethers.parseEther("0.36")
      );
    });

    it("N1 (Role Split + Multisig Timelock): Enforces separated Entity/Invoice/Pauser roles and 2-of-3 Timelock admin governance", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });
      await requestRelease(id, 0, MS1_AMOUNT);

      // 1. Entity Verifier CANNOT endorse invoices or pause; Invoice Verifier CANNOT register entities or pause
      await expect(
        trustFund.connect(entityVerifier1).verifierEndorseMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");
      await expect(
        trustFund.connect(entityVerifier1).pause()
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");
      await expect(
        trustFund.connect(invoiceVerifier).pause()
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");
      await expect(
        registry
          .connect(invoiceVerifier)
          .registerEntity(stranger.address, "Rogue", "Other", CID, HASH_1)
      ).to.be.reverted;

      // 3. Dedicated Pauser can pause/unpause, and resolveFlag respects whenNotPaused
      await trustFund.connect(donor1).flagMilestone(id, 0, "Check pause", { value: FLAG_BOND });
      await trustFund.connect(pauser).pause();
      await expect(
        trustFund.connect(invoiceVerifier).resolveFlag(id, 0, true, "Dismiss while paused")
      ).to.be.reverted;
      await trustFund.connect(pauser).unpause();
      await trustFund.connect(invoiceVerifier).resolveFlag(id, 0, true, "Dismiss after unpause");
      expect(await trustFund.forfeitedFlagBonds()).to.equal(FLAG_BOND);

      // 4. Transfer DEFAULT_ADMIN_ROLE to GovernanceMultisigTimelock (2-of-3, 120s delay)
      await registry.connect(entityVerifier1).transferAdmin(await timelock.getAddress());

      // Single EOA can NO LONGER manage roles or withdraw forfeited bonds!
      await expect(registry.connect(entityVerifier1).addPauser(stranger.address)).to.be.reverted;
      await expect(
        trustFund.connect(entityVerifier1).withdrawForfeitedBonds(stranger.address)
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");

      // 5. Execute role change & forfeited bond withdrawal through 2-of-3 Multisig + Timelock
      const addPauserData = registry.interface.encodeFunctionData("addPauser", [stranger.address]);
      await timelock
        .connect(entityVerifier1)
        .proposeTransaction(await registry.getAddress(), 0, addPauserData, "Add backup pauser");

      // 1/2 confirmation cannot execute
      await expect(
        timelock.connect(entityVerifier1).executeTransaction(1)
      ).to.be.revertedWithCustomError(timelock, "InsufficientConfirmations");

      // 2nd owner confirms -> queued with eta = now + TIMELOCK_DELAY
      await expect(timelock.connect(entityVerifier2).confirmTransaction(1)).to.emit(
        timelock,
        "ProposalQueued"
      );

      // Cannot execute before timelock delay elapses
      await expect(
        timelock.connect(entityVerifier1).executeTransaction(1)
      ).to.be.revertedWithCustomError(timelock, "TimelockNotReady");

      // After timelock delay -> executes cleanly!
      await time.increase(TIMELOCK_DELAY + 5);
      await expect(timelock.connect(invoiceVerifier).executeTransaction(1)).to.emit(
        timelock,
        "ProposalExecuted"
      );
      expect(await registry.isPauser(stranger.address)).to.equal(true);

      // Also withdraw forfeitedFlagBonds via Multisig + Timelock
      const withdrawData = trustFund.interface.encodeFunctionData("withdrawForfeitedBonds", [
        stranger.address,
      ]);
      await timelock
        .connect(entityVerifier1)
        .proposeTransaction(await trustFund.getAddress(), 0, withdrawData, "Donate forfeited bonds");
      await timelock.connect(invoiceVerifier).confirmTransaction(2);
      await time.increase(TIMELOCK_DELAY + 5);
      await expect(() =>
        timelock.connect(entityVerifier2).executeTransaction(2)
      ).to.changeEtherBalance(stranger, FLAG_BOND);
      expect(await trustFund.forfeitedFlagBonds()).to.equal(0n);
    });
  });

  describe("6. P2 Hardening: Anti-Dilution & Vote Cap (N7), Refund Window & Dust Sweep (N6), Binary Search + Pagination + String Caps (N9), Stablecoin USDC (§2.3)", function () {
    it("N7: Pins governance snapshot at 100% goal (blocks late whale across ALL milestones) and enforces 35% anti-whale cap for >=4 donors", async function () {
      // Part A: Post-goal whale cannot dilute early donors even in M1 Round 2 or M2!
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "Early honest", { value: GOAL });

      // Whale arrives AFTER goal is already met with 3x stake
      await trustFund.connect(donor2).donate(id, "Post-goal whale", { value: ethers.parseEther("3.0") });

      // M1 Round 1: whale blocked
      await requestRelease(id, 0, MS1_AMOUNT);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Donor 1 rejects M1 Round 1 -> Round 2 opened -> whale STILL blocked!
      await trustFund.connect(donor1).voteMilestone(id, 0, false);
      await requestRelease(id, 0, MS1_AMOUNT);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Donor 1 approves M1 -> disbursed -> settled -> M2 opened -> whale STILL blocked on M2!
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await settle(id, 0, recipient1, MS1_AMOUNT);
      await requestRelease(id, 1, MS2_AMOUNT);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 1, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Part B: 4-donor campaign -> 70% whale is capped at 35% effective vote weight!
      const id2 = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id2, "Whale 70%", { value: ethers.parseEther("0.70") });
      await trustFund.connect(donor2).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });
      await trustFund.connect(stranger).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });
      await trustFund.connect(pauser).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });

      await requestRelease(id2, 0, MS1_AMOUNT);
      expect(await trustFund.getSnapshotWeight(id2, 0, donor1.address)).to.equal(
        ethers.parseEther("0.35")
      );

      // Whale alone CANNOT trigger 50% instant approval!
      await trustFund.connect(donor1).voteMilestone(id2, 0, true);
      let ms = await trustFund.getCampaignMilestones(id2);
      expect(ms[0].status).to.equal(1); // Still Voting (35% < 50%)
      expect(ms[0].approvalWeight).to.equal(ethers.parseEther("0.35"));

      // Two small donors join (35% + 10% + 10% = 55% >= 50%) -> Approved!
      await trustFund.connect(donor2).voteMilestone(id2, 0, true);
      await trustFund.connect(stranger).voteMilestone(id2, 0, true);
      ms = await trustFund.getCampaignMilestones(id2);
      expect(ms[0].status).to.equal(2); // Approved
    });

    it("N6: Enforces 90-day refund window, sweeps rounding dust & unclaimed funds via Multisig+Timelock, and preserves exact wei invariant", async function () {
      // Case 1: Rounding dust sweep after all 3 equal donors claim 0.10 ETH savings (1 wei dust!)
      const id = await createCampaign(true, true);
      const third = ethers.parseEther("0.4"); // 3 * 0.4 = 1.2 ETH raised; M1=0.4, M2=0.6 -> 0.2 ETH surplus -> 0.2/3 = 66666666666666666 wei * 3 + 2 wei dust!
      await trustFund.connect(donor1).donate(id, "D1", { value: third });
      await trustFund.connect(donor2).donate(id, "D2", { value: third });
      await trustFund.connect(stranger).donate(id, "D3", { value: third });

      await requestRelease(id, 0, MS1_AMOUNT);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await settle(id, 0, recipient1, MS1_AMOUNT);

      await requestRelease(id, 1, MS2_AMOUNT);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(donor2).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      await settle(id, 1, recipient2, MS2_AMOUNT);

      await trustFund.connect(donor1).claimRefund(id);
      await trustFund.connect(donor2).claimRefund(id);
      await trustFund.connect(stranger).claimRefund(id);

      const dustLeft = await ethers.provider.getBalance(await trustFund.getAddress());
      expect(dustLeft).to.equal(2n); // 2 wei integer rounding dust

      // All donors have claimed -> admin can sweep exact 2 wei dust immediately!
      await expect(() =>
        trustFund.connect(entityVerifier1).sweepUnclaimedAndDust(id, pauser.address)
      ).to.changeEtherBalance(pauser, dustLeft);
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(0n);

      const camp = await trustFund.getCampaign(id);
      const [meta] = await trustFund.getCampaignMeta(id);
      expect(camp.disbursedAmount + camp.refundedAmount + meta.sweptAmount).to.equal(
        camp.raisedAmount
      );

      // Case 2: Unclaimed refund window expires after 90 days -> claimRefund closed, sweep succeeds
      const id2 = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id2, "D1", { value: ethers.parseEther("0.5") });
      await trustFund.connect(invoiceVerifier).cancelCampaign(id2, "Cancelled test");

      // Cannot sweep before 90-day refund window closes
      await expect(
        trustFund.connect(entityVerifier1).sweepUnclaimedAndDust(id2, pauser.address)
      ).to.be.revertedWithCustomError(trustFund, "RefundWindowNotClosed");

      // Advance past 90 days -> donor can no longer claim, admin sweeps unclaimed 0.5 ETH to treasury
      await time.increase(REFUND_WINDOW + 10);
      expect(await trustFund.getRefundableAmount(id2, donor1.address)).to.equal(0n);
      await expect(
        trustFund.connect(donor1).claimRefund(id2)
      ).to.be.revertedWithCustomError(trustFund, "RefundWindowClosed");

      await expect(() =>
        trustFund.connect(entityVerifier1).sweepUnclaimedAndDust(id2, pauser.address)
      ).to.changeEtherBalance(pauser, ethers.parseEther("0.5"));
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(0n);
    });

    it("N9: Binary search checkpoints, paginated view endpoints, and string length caps", async function () {
      const id = await createCampaign(true, true);

      // String length cap blocks oversized messages (> 160 bytes) and titles (> 128 bytes)
      await expect(
        trustFund.connect(donor1).donate(id, "x".repeat(161), { value: ethers.parseEther("0.1") })
      ).to.be.revertedWithCustomError(trustFund, "StringTooLong");

      await expect(
        trustFund.connect(organizer).createCampaign(
          "Org",
          "T".repeat(129),
          "Desc",
          "Education",
          CID,
          ethers.ZeroAddress,
          GOAL,
          DURATION,
          EXEC_DURATION,
          [
            {
              title: "M1",
              description: "D1",
              amount: GOAL,
              recipient: recipient1.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "StringTooLong");

      // 12 sequential donations by donor1 -> verify O(log n) binary search accuracy
      for (let i = 0; i < 12; i++) {
        await trustFund.connect(donor1).donate(id, `D#${i + 1}`, { value: ethers.parseEther("0.1") });
        await time.increase(3600); // 1 hour apart
      }
      // Goal (1.0 ETH) was reached on the 10th donation (donationId == 10)!
      const [meta] = await trustFund.getCampaignMeta(id);
      expect(meta.goalReachedDonationId).to.equal(10n);
      expect(meta.goalReachedRaised).to.equal(ethers.parseEther("1.0"));

      await requestRelease(id, 0, MS1_AMOUNT);
      // Binary search must return exactly 1.0 ETH (at donation #10), NOT 1.2 ETH (at donation #12)!
      expect(await trustFund.getSnapshotWeight(id, 0, donor1.address)).to.equal(
        ethers.parseEther("1.0")
      );

      // Pagination views
      const [page1, totalDon] = await trustFund.getCampaignDonationsPaginated(id, 0, 5);
      const [page2] = await trustFund.getCampaignDonationsPaginated(id, 5, 5);
      expect(totalDon).to.equal(12n);
      expect(page1.length).to.equal(5);
      expect(page2.length).to.equal(5);
      expect(page1[0].donationId).to.equal(1n);
      expect(page2[0].donationId).to.equal(6n);

      const [donorsPage, amountsPage, totalDonors] = await trustFund.getCampaignDonorsPaginated(
        id,
        0,
        10
      );
      expect(totalDonors).to.equal(1n);
      expect(donorsPage[0]).to.equal(donor1.address);
      expect(amountsPage[0]).to.equal(ethers.parseEther("1.2"));

      const [entPage, totalEnt] = await registry.getEntitiesPaginated(0, 1);
      expect(totalEnt).to.equal(2n);
      expect(entPage.length).to.equal(1);
    });

    it("§2.3 (Stablecoin USDC): Full ERC-20 USDC campaign escrow, direct recipient payout, and proportional surplus refund", async function () {
      const usdcAddr = await usdc.getAddress();
      const MS1_USDC = 800n * 1_000_000n;  // 800 USDC
      const MS2_USDC = 1200n * 1_000_000n; // 1,200 USDC

      // Disallowed token rejected
      await expect(
        createCampaign(false, false, EXEC_DURATION, stranger.address, MS1_USDC, MS2_USDC)
      ).to.be.revertedWithCustomError(trustFund, "TokenNotAllowed");

      // Create & approve whitelisted USDC campaign (2,000 USDC goal)
      const id = await createCampaign(true, true, EXEC_DURATION, usdcAddr, MS1_USDC, MS2_USDC);

      // ETH donate() blocked on USDC campaign
      await expect(
        trustFund.connect(donor1).donate(id, "Wrong asset", { value: ethers.parseEther("1.0") })
      ).to.be.revertedWithCustomError(trustFund, "InvalidAssetPath");

      // Mint USDC to donors & overfund to 2,500 USDC (1,500 + 1,000)
      await usdc.mint(donor1.address, 1500n * 1_000_000n);
      await usdc.mint(donor2.address, 1000n * 1_000_000n);
      await usdc.connect(donor1).approve(await trustFund.getAddress(), 1500n * 1_000_000n);
      await usdc.connect(donor2).approve(await trustFund.getAddress(), 1000n * 1_000_000n);

      await trustFund.connect(donor1).donateToken(id, 1500n * 1_000_000n, "USDC D1");
      await trustFund.connect(donor2).donateToken(id, 1000n * 1_000_000n, "USDC D2");
      expect(await usdc.balanceOf(await trustFund.getAddress())).to.equal(2500n * 1_000_000n);

      // M1 requests 750 USDC (saves 50 USDC under 800 USDC budget) -> Recipient 1 receives 750 USDC
      const m1Actual = 750n * 1_000_000n;
      await requestRelease(id, 0, m1Actual);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      expect(await usdc.balanceOf(recipient1.address)).to.equal(m1Actual);
      await settle(id, 0, recipient1, m1Actual);

      // M2 requests 1,200 USDC -> Recipient 2 receives 1,200 USDC -> Campaign Completed
      await requestRelease(id, 1, MS2_USDC);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      expect(await usdc.balanceOf(recipient2.address)).to.equal(MS2_USDC);
      await expect(
        settle(id, 1, recipient2, MS2_USDC)
      ).to.emit(trustFund, "CampaignCompleted");

      // Total surplus+savings = 2,500 - 1,950 = 550 USDC -> Donor 1 gets 330 USDC (60%), Donor 2 gets 220 USDC (40%)
      await trustFund.connect(donor1).claimRefund(id);
      await trustFund.connect(donor2).claimRefund(id);
      expect(await usdc.balanceOf(donor1.address)).to.equal(330n * 1_000_000n);
      expect(await usdc.balanceOf(donor2.address)).to.equal(220n * 1_000_000n);
      expect(await usdc.balanceOf(await trustFund.getAddress())).to.equal(0n);
    });
  });

  describe("7. Expense Statement Settlement (advance -> spend -> settle)", function () {
    it("Keeps the next tranche locked until the previous statement is ACCEPTED, not merely filed", async function () {
      const id = await fundAndPayFirstMilestone();
      const lockedM2 = () =>
        expect(requestRelease(id, 1, MS2_AMOUNT)).to.be.revertedWithCustomError(
          trustFund,
          "PreviousMilestoneNotSettled"
        );
      await lockedM2(); // paid, nothing reported
      await fileStatement(id, 0, recipient1, MS1_AMOUNT);
      await lockedM2(); // reported, not reviewed
      await trustFund.connect(invoiceVerifier).reviewStatement(id, 0, true, "OK");
      await expect(requestRelease(id, 1, MS2_AMOUNT)).to.emit(trustFund, "MilestoneRequested");
    });

    it("Rejects a reported total that is zero or above the payout, and records partial spending", async function () {
      const id = await fundAndPayFirstMilestone();
      for (const spentAmount of [0n, MS1_AMOUNT + 1n]) {
        await expect(
          fileStatement(id, 0, recipient1, MS1_AMOUNT, { spentAmount })
        ).to.be.revertedWithCustomError(trustFund, "SpentAmountInvalid");
      }
      const spentAmount = ethers.parseEther("0.38");
      await fileStatement(id, 0, recipient1, MS1_AMOUNT, { spentAmount });
      const m = (await trustFund.getCampaignMilestones(id))[0];
      expect(m.disbursedAmount - m.spentAmount).to.equal(ethers.parseEther("0.02"));
    });

    it("Lets the verifier return a statement with a reason; the old signature cannot be replayed", async function () {
      const id = await fundAndPayFirstMilestone();
      const old = await signStatement(recipient1, {
        campaignId: id,
        milestoneId: 0,
        recipient: recipient1.address,
        disbursedAmount: MS1_AMOUNT,
        deadline: BigInt((await time.latest()) + 90 * 86400),
      });
      const submitOld = () =>
        trustFund
          .connect(stranger)
          .submitStatement(id, 0, old.spentAmount, CID, old.statementHash, old.deadline, old.sig);
      await submitOld();

      await expect(
        trustFund.connect(donor1).reviewStatement(id, 0, true, "I am not a verifier")
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");
      await expect(
        trustFund.connect(invoiceVerifier).reviewStatement(id, 0, false, "")
      ).to.be.revertedWithCustomError(trustFund, "EmptyInput");

      // Return on the last day: the recipient still gets a full review window to correct it
      await time.increase(STATEMENT_WINDOW - 3600);
      await trustFund.connect(invoiceVerifier).reviewStatement(id, 0, false, "Invoice 2 is missing");
      let m = (await trustFund.getCampaignMilestones(id))[0];
      expect(m.status).to.equal(3); // back to Disbursed
      expect(m.reviewNote).to.equal("Invoice 2 is missing");
      expect(m.statementDeadline).to.equal(BigInt((await time.latest()) + REVIEW_WINDOW));

      await expect(submitOld()).to.be.revertedWithCustomError(trustFund, "InvalidPartySignature");
      await fileStatement(id, 0, recipient1, MS1_AMOUNT, { statementRound: 2 });
      await trustFund.connect(invoiceVerifier).reviewStatement(id, 0, true, "Corrected");
      m = (await trustFund.getCampaignMilestones(id))[0];
      expect(m.status).to.equal(4);
    });

    it("Lets donors flag a filed statement; dismissed resumes review, upheld fails the campaign", async function () {
      const id = await fundAndPayFirstMilestone();
      await fileStatement(id, 0, recipient1, MS1_AMOUNT);
      await trustFund
        .connect(donor2)
        .flagMilestone(id, 0, "Invoice number does not exist", { value: FLAG_BOND });
      expect(await statusOf(id, 0)).to.equal(5); // Disputed

      // Neither the verifier's normal review nor the timeout can bypass an open flag
      await expect(
        trustFund.connect(invoiceVerifier).reviewStatement(id, 0, true, "OK")
      ).to.be.revertedWithCustomError(trustFund, "InvalidMilestoneStatus");
      await time.increase(REVIEW_WINDOW + 10);
      await expect(trustFund.finalizeStatement(id, 0)).to.be.revertedWithCustomError(
        trustFund,
        "InvalidMilestoneStatus"
      );

      await trustFund.connect(invoiceVerifier).resolveFlag(id, 0, true, "Found on the tax portal");
      expect(await statusOf(id, 0)).to.equal(7); // back under review

      await time.increase(FLAG_COOLDOWN + 10);
      await trustFund
        .connect(donor2)
        .flagMilestone(id, 0, "Supplier denies the sale", { value: FLAG_BOND });
      await expect(
        trustFund.connect(invoiceVerifier).resolveFlag(id, 0, false, "Supplier confirmed: forged")
      ).to.emit(trustFund, "CampaignFailed");
      expect(await statusOf(id, 0)).to.equal(6);
      expect(await registry.isActiveRecipient(recipient1.address)).to.equal(false);
      expect(await trustFund.getRefundableAmount(id, donor2.address)).to.equal(
        ethers.parseEther("0.24")
      );
    });

    it("An idle verifier cannot freeze a campaign: anyone settles after the review window", async function () {
      const id = await fundAndPayFirstMilestone();
      await fileStatement(id, 0, recipient1, MS1_AMOUNT);
      await expect(
        trustFund.connect(stranger).finalizeStatement(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "ReviewWindowStillOpen");
      await time.increase(REVIEW_WINDOW + 10);
      await expect(trustFund.connect(stranger).finalizeStatement(id, 0)).to.emit(
        trustFund,
        "StatementAccepted"
      );
      expect(await statusOf(id, 0)).to.equal(4);
    });

    it("A donor flag near the deadline cannot make an honest recipient overdue", async function () {
      const id = await fundAndPayFirstMilestone();
      await time.increase(STATEMENT_WINDOW - 3600);
      await trustFund.connect(donor2).flagMilestone(id, 0, "Stalling", { value: FLAG_BOND });

      // Deadline + grace pass while the recipient is not allowed to file
      await time.increase(STATEMENT_GRACE + 7200);
      await expect(
        trustFund.connect(donor2).finalizeOverdueMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "MilestoneUnderDispute");

      await trustFund.connect(invoiceVerifier).resolveFlag(id, 0, true, "Unfounded");
      await expect(
        trustFund.connect(donor2).flagOverdueStatement(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "StatementNotOverdue");
      await settle(id, 0, recipient1, MS1_AMOUNT);
      expect(await statusOf(id, 0)).to.equal(4);
    });

    it("A statement under review keeps the campaign alive past its execution deadline", async function () {
      const id = await createCampaign(true, true, 30 * 24 * 60 * 60);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });
      for (const [m, who, amt] of [
        [0, recipient1, MS1_AMOUNT],
        [1, recipient2, MS2_AMOUNT],
      ] as const) {
        await requestRelease(id, m, amt);
        await trustFund.connect(donor1).voteMilestone(id, m, true);
        await trustFund.connect(organizer).releaseMilestoneFunds(id, m);
        if (m === 0) await settle(id, m, who, amt);
      }
      await time.increase(STATEMENT_WINDOW - 3600);
      await fileStatement(id, 1, recipient2, MS2_AMOUNT);
      const c = await trustFund.getCampaign(id);
      await time.increaseTo(c.executionDeadline + 60n);
      expect(await trustFund.getEffectiveStatus(id)).to.equal(1); // still Active
      await expect(trustFund.finalizeStatement(id, 1)).to.emit(trustFund, "CampaignCompleted");
    });
  });

  describe("8. Gasless Recipient Meta-Tx", function () {
    it("0-ETH Recipient completes BOTH consent and expense statement via relayer", async function () {
      const zeroEthRecipient = ethers.Wallet.createRandom();
      const usdcAddr = await usdc.getAddress();
      const budget = 500n * 1_000_000n;
      await registry
        .connect(entityVerifier1)
        .registerEntity(
          zeroEthRecipient.address,
          "Remote Highland Village Committee",
          "Disaster Relief",
          CID,
          HASH_1
        );
      await trustFund.connect(organizer).createCampaign(
        "Vietnam Hope Foundation",
        "Gasless Rural Aid",
        "Recipient signs off-chain with 0 ETH; a relayer submits the transactions.",
        "Disaster Relief",
        CID,
        usdcAddr,
        budget,
        DURATION,
        EXEC_DURATION,
        [
          {
            title: "Solar Lanterns",
            description: "Bought and handed out by the village committee",
            amount: budget,
            recipient: zeroEthRecipient.address,
          },
        ]
      );
      const id = Number(await trustFund.campaignCount());

      const deadline = BigInt((await time.latest()) + 3600);
      const consentSig = await zeroEthRecipient.signTypedData(
        await eip712Domain(),
        {
          MilestoneConsent: [
            { name: "campaignId", type: "uint256" },
            { name: "milestoneId", type: "uint256" },
            { name: "recipient", type: "address" },
            { name: "deadline", type: "uint256" },
          ],
        },
        { campaignId: BigInt(id), milestoneId: 0n, recipient: zeroEthRecipient.address, deadline }
      );
      await expect(
        trustFund.connect(stranger).acceptMilestoneAssignmentBySig(id, 0, deadline, consentSig)
      ).to.emit(trustFund, "MilestoneAssignmentAccepted");

      await trustFund.connect(invoiceVerifier).approveCampaign(id, CID, DD_HASH);
      await usdc.mint(donor1.address, budget);
      await usdc.connect(donor1).approve(await trustFund.getAddress(), budget);
      await trustFund.connect(donor1).donateToken(id, budget, "D1");
      await requestRelease(id, 0, budget);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      expect(await usdc.balanceOf(zeroEthRecipient.address)).to.equal(budget);

      const s = await signStatement(zeroEthRecipient, {
        campaignId: id,
        milestoneId: 0,
        recipient: zeroEthRecipient.address,
        disbursedAmount: budget,
      });
      await expect(
        trustFund
          .connect(stranger)
          .submitStatement(id, 0, s.spentAmount, CID, s.statementHash, s.deadline, s.sig)
      ).to.emit(trustFund, "StatementSubmitted");
      await expect(
        trustFund.connect(invoiceVerifier).reviewStatement(id, 0, true, "OK")
      ).to.emit(trustFund, "CampaignCompleted");

      // The recipient never needed ETH for gas
      expect(await ethers.provider.getBalance(zeroEthRecipient.address)).to.equal(0n);
    });
  });
});
