import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import {
  TrustFund,
  RecipientRegistry,
  GovernanceMultisigTimelock,
  MockUSDC,
  AidVoucher1155,
} from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("TrustFund v3.3 — Modular P0 + P1 + P2 + P3 Hardened Suite", function () {
  let registry: RecipientRegistry;
  let trustFund: TrustFund;
  let timelock: GovernanceMultisigTimelock;
  let usdc: MockUSDC;
  let vouchers: AidVoucher1155;

  let entityVerifier1: SignerWithAddress; // #0 (Beneficiary attestor, Multisig Owner 1)
  let organizer: SignerWithAddress;       // #1
  let donor1: SignerWithAddress;          // #2
  let donor2: SignerWithAddress;          // #3
  let beneficiary1: SignerWithAddress;    // #4
  let beneficiary2: SignerWithAddress;    // #5
  let vendor1: SignerWithAddress;         // #6
  let vendor2: SignerWithAddress;         // #7
  let stranger: SignerWithAddress;        // #8
  let entityVerifier2: SignerWithAddress; // #9 (Vendor attestor, Multisig Owner 2)
  let invoiceVerifier: SignerWithAddress; // #10 (Independent Invoice Verifier, Multisig Owner 3)
  let pauser: SignerWithAddress;          // #11 (Dedicated Emergency Pauser)

  const GOAL = ethers.parseEther("1.0");
  const MS1_AMOUNT = ethers.parseEther("0.4");
  const MS2_AMOUNT = ethers.parseEther("0.6");
  const FLAG_BOND = ethers.parseEther("0.01");
  const DURATION = 14 * 24 * 60 * 60;
  const EXEC_DURATION = 90 * 24 * 60 * 60;
  const VOTE_WINDOW = 7 * 24 * 60 * 60;
  const DELIVERY_WINDOW = 30 * 24 * 60 * 60;
  const DELIVERY_GRACE = 7 * 24 * 60 * 60;
  const REFUND_WINDOW = 90 * 24 * 60 * 60;
  const CANCEL_HOLD = 24 * 60 * 60;
  const FLAG_COOLDOWN = 24 * 60 * 60;
  const TIMELOCK_DELAY = 120;

  const CID = "proof-demo-structured-json";
  const HASH_1 = ethers.sha256(ethers.toUtf8Bytes("proof-1"));
  const HASH_2 = ethers.sha256(ethers.toUtf8Bytes("proof-2"));
  const DD_HASH = ethers.sha256(ethers.toUtf8Bytes("due-diligence-1"));

  const INVOICE_TYPES = {
    InvoiceClaim: [
      { name: "campaignId", type: "uint256" },
      { name: "milestoneId", type: "uint256" },
      { name: "voteRound", type: "uint256" },
      { name: "requestedAmount", type: "uint256" },
      { name: "vendor", type: "address" },
      { name: "beneficiary", type: "address" },
      { name: "proofHash", type: "bytes32" },
      { name: "deadline", type: "uint256" },
    ],
  };

  const DELIVERY_TYPES = {
    DeliveryConfirmation: [
      { name: "campaignId", type: "uint256" },
      { name: "milestoneId", type: "uint256" },
      { name: "vendor", type: "address" },
      { name: "beneficiary", type: "address" },
      { name: "disbursedAmount", type: "uint256" },
      { name: "deliveryProofHash", type: "bytes32" },
      { name: "deadline", type: "uint256" },
    ],
  };

  async function eip712Domain() {
    const net = await ethers.provider.getNetwork();
    return {
      name: "TrustFund",
      version: "3.1",
      chainId: Number(net.chainId),
      verifyingContract: await trustFund.getAddress(),
    };
  }

  async function signInvoice(
    signer: SignerWithAddress,
    params: {
      campaignId: number;
      milestoneId: number;
      voteRound?: number;
      requestedAmount: bigint;
      vendor: string;
      beneficiary: string;
      proofHash: string;
      deadline?: bigint;
    }
  ) {
    const deadline = params.deadline ?? BigInt((await time.latest()) + 3600);
    const sig = await signer.signTypedData(await eip712Domain(), INVOICE_TYPES, {
      campaignId: BigInt(params.campaignId),
      milestoneId: BigInt(params.milestoneId),
      voteRound: BigInt(params.voteRound ?? 1),
      requestedAmount: params.requestedAmount,
      vendor: params.vendor,
      beneficiary: params.beneficiary,
      proofHash: params.proofHash,
      deadline,
    });
    return { deadline, sig };
  }

  async function signDelivery(
    signer: SignerWithAddress,
    params: {
      campaignId: number;
      milestoneId: number;
      vendor: string;
      beneficiary: string;
      disbursedAmount: bigint;
      deliveryProofHash: string;
      deadline?: bigint;
    }
  ) {
    const deadline = params.deadline ?? BigInt((await time.latest()) + 3600);
    const sig = await signer.signTypedData(await eip712Domain(), DELIVERY_TYPES, {
      campaignId: BigInt(params.campaignId),
      milestoneId: BigInt(params.milestoneId),
      vendor: params.vendor,
      beneficiary: params.beneficiary,
      disbursedAmount: params.disbursedAmount,
      deliveryProofHash: params.deliveryProofHash,
      deadline,
    });
    return { deadline, sig };
  }

  async function requestRelease(
    campaignId: number,
    milestoneId: number,
    amount: bigint,
    vendorSigner: SignerWithAddress,
    beneficiaryAddr: string,
    proofHash = HASH_1,
    voteRound = 1
  ) {
    const { deadline, sig } = await signInvoice(vendorSigner, {
      campaignId,
      milestoneId,
      voteRound,
      requestedAmount: amount,
      vendor: vendorSigner.address,
      beneficiary: beneficiaryAddr,
      proofHash,
    });
    return trustFund
      .connect(organizer)
      .requestMilestoneRelease(campaignId, milestoneId, amount, CID, proofHash, deadline, sig);
  }

  async function confirmMilestoneDelivery(
    campaignId: number,
    milestoneId: number,
    vendorAddr: string,
    beneficiarySigner: SignerWithAddress,
    disbursedAmount: bigint,
    proofHash = HASH_2,
    submitter: SignerWithAddress = beneficiarySigner
  ) {
    const { deadline, sig } = await signDelivery(beneficiarySigner, {
      campaignId,
      milestoneId,
      vendor: vendorAddr,
      beneficiary: beneficiarySigner.address,
      disbursedAmount,
      deliveryProofHash: proofHash,
    });
    return trustFund
      .connect(submitter)
      .confirmReceipt(campaignId, milestoneId, CID, proofHash, deadline, sig);
  }

  beforeEach(async function () {
    [
      entityVerifier1,
      organizer,
      donor1,
      donor2,
      beneficiary1,
      beneficiary2,
      vendor1,
      vendor2,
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

    const VoucherFactory = await ethers.getContractFactory("AidVoucher1155");
    vouchers = (await VoucherFactory.deploy(await registry.getAddress())) as AidVoucher1155;
    await vouchers.waitForDeployment();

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

    // 0 = Vendor (attested by entityVerifier2), 1 = Beneficiary (attested by entityVerifier1)
    await registry
      .connect(entityVerifier1)
      .registerEntity(beneficiary1.address, "Local Red Cross", "Disaster Relief", 1, CID, HASH_1);
    await registry
      .connect(entityVerifier1)
      .registerEntity(beneficiary2.address, "Ban X School Board", "Education", 1, CID, HASH_2);
    await registry
      .connect(entityVerifier2)
      .registerEntity(vendor1.address, "Central Relief Supplier", "Disaster Relief", 0, CID, HASH_1);
    await registry
      .connect(entityVerifier2)
      .registerEntity(vendor2.address, "Highland Builders", "Education", 0, CID, HASH_2);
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
      "Cross-verified Vendor/Beneficiary charity tracking.",
      "Disaster Relief",
      CID,
      token,
      ms1Amt + ms2Amt,
      DURATION,
      execDuration,
      [
        {
          title: "200 Relief Packages",
          description: "Vendor supplies; Red Cross confirms",
          amount: ms1Amt,
          vendor: vendor1.address,
          beneficiary: beneficiary1.address,
        },
        {
          title: "School Roof Repair",
          description: "Builders repair; School confirms",
          amount: ms2Amt,
          vendor: vendor2.address,
          beneficiary: beneficiary2.address,
        },
      ]
    );
    const id = Number(await trustFund.campaignCount());
    if (accept) {
      await trustFund.connect(beneficiary1).acceptMilestoneAssignment(id, 0);
      await trustFund.connect(beneficiary2).acceptMilestoneAssignment(id, 1);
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
          .applyForVerification("Mekong Clinic", "Healthcare", 1, CID, HASH_1)
      ).to.emit(registry, "EntityApplied");

      expect(await registry.isActiveBeneficiary(stranger.address)).to.equal(false);
      await registry.connect(entityVerifier1).approveApplication(stranger.address);
      expect(await registry.isActiveBeneficiary(stranger.address)).to.equal(true);

      await registry.connect(entityVerifier1).addEntityVerifier(donor2.address);
      expect(await registry.getEntityVerifiers()).to.include(donor2.address);
      await registry.connect(entityVerifier1).removeEntityVerifier(donor2.address);
      expect(await registry.isEntityVerifier(donor2.address)).to.equal(false);
    });
  });

  describe("2. Core Lifecycle: Beneficiary Consent, Cross-Check, Actual Invoice & Disputes", function () {
    it("Should require Beneficiary Consent before Invoice Verifier can approve, and allow Beneficiary to decline", async function () {
      const id1 = await createCampaign(false, false);

      await expect(
        trustFund.connect(invoiceVerifier).approveCampaign(id1, CID, DD_HASH)
      ).to.be.revertedWithCustomError(trustFund, "BeneficiaryConsentPending");

      await expect(
        trustFund
          .connect(beneficiary1)
          .declineMilestoneAssignment(id1, 0, "No partnership agreement with organizer")
      ).to.emit(trustFund, "MilestoneAssignmentDeclined");
      expect((await trustFund.getCampaign(id1)).status).to.equal(3); // Cancelled
    });

    it("Should pay Vendor directly, verify Beneficiary EIP-712 delivery signature, and refund unspent savings", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      const m1Actual = ethers.parseEther("0.35");
      await requestRelease(id, 0, m1Actual, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);

      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.changeEtherBalance(vendor1, m1Actual);

      // Vendor CANNOT forge Beneficiary's EIP-712 delivery signature!
      const badDel = await signDelivery(vendor1, {
        campaignId: id,
        milestoneId: 0,
        vendor: vendor1.address,
        beneficiary: beneficiary1.address,
        disbursedAmount: m1Actual,
        deliveryProofHash: HASH_2,
      });
      await expect(
        trustFund
          .connect(vendor1)
          .confirmReceipt(id, 0, CID, HASH_2, badDel.deadline, badDel.sig)
      ).to.be.revertedWithCustomError(trustFund, "InvalidPartySignature");

      await expect(
        confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, m1Actual, HASH_2)
      ).to.emit(trustFund, "ReceiptConfirmed");

      const m2Actual = ethers.parseEther("0.55");
      await requestRelease(id, 1, m2Actual, vendor2, beneficiary2.address, HASH_2, 1);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 1)
      ).to.changeEtherBalance(vendor2, m2Actual);

      await expect(
        confirmMilestoneDelivery(id, 1, vendor2.address, beneficiary2, m2Actual, HASH_2)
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

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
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
    it("Blocks unverified vendor/beneficiary (P1), 1-wei spam (P7), and immediate whale cancel griefing (Q1)", async function () {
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
              vendor: stranger.address,
              beneficiary: beneficiary1.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "VendorNotVerified");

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

    it("Blocks revoked vendor payout (Q2), parallel voting (Q3), late whale snapshot (P5), and flags overdue delivery (Q6)", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "Honest", { value: GOAL });
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);

      await expect(
        requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1)
      ).to.be.revertedWithCustomError(trustFund, "AnotherMilestoneVoting");

      await trustFund.connect(donor2).donate(id, "Late whale", { value: ethers.parseEther("2.0") });
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await registry.connect(entityVerifier2).revokeEntity(vendor1.address, "Fraud");
      await expect(
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "VendorNotVerified");

      await registry
        .connect(entityVerifier2)
        .registerEntity(
          vendor1.address,
          "Central Relief Supplier",
          "Disaster Relief",
          0,
          CID,
          HASH_1
        );
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      await time.increase(DELIVERY_WINDOW + 10);
      await expect(trustFund.connect(donor1).flagOverdueDelivery(id, 0)).to.emit(
        trustFund,
        "DeliveryOverdueFlagged"
      );
      expect(await registry.isActiveVendor(vendor1.address)).to.equal(false);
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

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);
      await time.increase(VOTE_WINDOW + 10);

      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneRejected");
      let milestones = await trustFund.getCampaignMilestones(id);
      expect(milestones[0].status).to.equal(0);
      expect(milestones[0].voteRound).to.equal(2n);

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 2);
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

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneRejected");

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 2);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 0);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 0)).to.emit(trustFund, "MilestoneApproved");

      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, MS1_AMOUNT, HASH_2);

      await requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1);
      await trustFund.connect(donor2).voteMilestone(id, 1, false);
      await trustFund.connect(invoiceVerifier).verifierEndorseMilestone(id, 1);
      await time.increase(VOTE_WINDOW + 10);
      await expect(trustFund.finalizeMilestoneVote(id, 1)).to.emit(trustFund, "MilestoneRejected");

      await requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 2);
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
        requestRelease(id, 0, ethers.parseEther("0.41"), vendor1, beneficiary1.address, HASH_1, 1)
      ).to.be.revertedWithCustomError(trustFund, "RequestedAmountExceedsCap");

      const m1Amt = ethers.parseEther("0.38");
      await requestRelease(id, 0, m1Amt, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, m1Amt, HASH_2);

      expect(await trustFund.getMilestoneMaxBudget(id, 1)).to.equal(MS2_AMOUNT);
      await expect(
        requestRelease(id, 1, ethers.parseEther("1.62"), vendor2, beneficiary2.address, HASH_2, 1)
      ).to.be.revertedWithCustomError(trustFund, "RequestedAmountExceedsCap");

      await requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      await expect(
        confirmMilestoneDelivery(id, 1, vendor2.address, beneficiary2, MS2_AMOUNT, HASH_2)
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

    it("N5: Blocks dual-role (Both) entities, vendor==beneficiary, and same-attestor vendor/beneficiary pairs", async function () {
      await registry
        .connect(entityVerifier2)
        .registerEntity(stranger.address, "Dual Role Org", "Disaster Relief", 2, CID, HASH_1);

      await expect(
        trustFund.connect(organizer).createCampaign(
          "Org",
          "Dual Vendor Test",
          "Desc",
          "Disaster Relief",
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
              vendor: stranger.address,
              beneficiary: beneficiary1.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "DualRoleEntityNotAllowed");

      await expect(
        trustFund.connect(organizer).createCampaign(
          "Org",
          "Same Addr Test",
          "Desc",
          "Disaster Relief",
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
              vendor: stranger.address,
              beneficiary: stranger.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "SelfDealingNotAllowed");

      await registry
        .connect(entityVerifier1)
        .registerEntity(
          stranger.address,
          "Same Attestor Vendor",
          "Disaster Relief",
          0,
          CID,
          HASH_1
        );

      await expect(
        trustFund.connect(organizer).createCampaign(
          "Org",
          "Same Attestor Test",
          "Desc",
          "Disaster Relief",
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
              vendor: stranger.address,
              beneficiary: beneficiary1.address,
            },
          ]
        )
      ).to.be.revertedWithCustomError(trustFund, "SameAttestorNotAllowed");

      const pendingId = await createCampaign(true, false);
      await registry
        .connect(entityVerifier1)
        .registerEntity(vendor1.address, "Re-attested Vendor", "Disaster Relief", 0, CID, HASH_1);
      await expect(
        trustFund.connect(invoiceVerifier).approveCampaign(pendingId, CID, DD_HASH)
      ).to.be.revertedWithCustomError(trustFund, "SameAttestorNotAllowed");
    });
  });

  describe("5. P1 Hardening: EIP-712 Signatures (N1), Delivery-Overdue Exit (N4), Flag Bond & Cooldown (N8), Role Split & Multisig+Timelock (N1)", function () {
    it("N1 (EIP-712): Rejects forged/tampered/expired/replayed Vendor invoice signatures and allows relayed Beneficiary delivery signatures", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });

      // 1. Forged signature signed by organizer instead of vendor1
      const forged = await signInvoice(organizer, {
        campaignId: id,
        milestoneId: 0,
        requestedAmount: MS1_AMOUNT,
        vendor: vendor1.address,
        beneficiary: beneficiary1.address,
        proofHash: HASH_1,
      });
      await expect(
        trustFund
          .connect(organizer)
          .requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1, forged.deadline, forged.sig)
      ).to.be.revertedWithCustomError(trustFund, "InvalidPartySignature");

      // 2. Tampered requestedAmount with valid vendor1 signature for 0.35 ETH
      const validFor35 = await signInvoice(vendor1, {
        campaignId: id,
        milestoneId: 0,
        requestedAmount: ethers.parseEther("0.35"),
        vendor: vendor1.address,
        beneficiary: beneficiary1.address,
        proofHash: HASH_1,
      });
      await expect(
        trustFund
          .connect(organizer)
          .requestMilestoneRelease(
            id,
            0,
            MS1_AMOUNT,
            CID,
            HASH_1,
            validFor35.deadline,
            validFor35.sig
          )
      ).to.be.revertedWithCustomError(trustFund, "InvalidPartySignature");

      // 3. Expired signature deadline
      const expiredDeadline = BigInt((await time.latest()) - 10);
      const expired = await signInvoice(vendor1, {
        campaignId: id,
        milestoneId: 0,
        requestedAmount: MS1_AMOUNT,
        vendor: vendor1.address,
        beneficiary: beneficiary1.address,
        proofHash: HASH_1,
        deadline: expiredDeadline,
      });
      await expect(
        trustFund
          .connect(organizer)
          .requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1, expired.deadline, expired.sig)
      ).to.be.revertedWithCustomError(trustFund, "SignatureExpired");

      // 4. Valid Round 1 signature -> rejected by donor -> CANNOT be replayed in Round 2!
      const round1Sig = await signInvoice(vendor1, {
        campaignId: id,
        milestoneId: 0,
        voteRound: 1,
        requestedAmount: MS1_AMOUNT,
        vendor: vendor1.address,
        beneficiary: beneficiary1.address,
        proofHash: HASH_1,
        deadline: BigInt((await time.latest()) + 86400),
      });
      await trustFund
        .connect(organizer)
        .requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1, round1Sig.deadline, round1Sig.sig);
      await trustFund.connect(donor1).voteMilestone(id, 0, false); // Rejects Round 1 -> moves to Round 2

      await expect(
        trustFund
          .connect(organizer)
          .requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1, round1Sig.deadline, round1Sig.sig)
      ).to.be.revertedWithCustomError(trustFund, "InvalidPartySignature");

      // 5. Valid Round 2 signature -> disburse -> Beneficiary signs delivery & stranger relays it!
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 2);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      await expect(
        confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, MS1_AMOUNT, HASH_2, stranger)
      ).to.emit(trustFund, "ReceiptConfirmed");
    });

    it("N4 (Delivery-Overdue Exit): Overdue -> Disputed (blocks M2) -> after grace period Unconfirmed + Campaign Failed + Donor Refund", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      // Delivery overdue -> flagOverdueDelivery transitions M1 to Disputed (5) and suspends vendor1
      await time.increase(DELIVERY_WINDOW + 10);
      await trustFund.connect(donor1).flagOverdueDelivery(id, 0);

      let ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(5); // Disputed
      expect(await registry.isActiveVendor(vendor1.address)).to.equal(false);

      // Organizer CANNOT request M2 while M1 is Disputed!
      await expect(
        requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1)
      ).to.be.revertedWithCustomError(trustFund, "PreviousMilestoneNotDisbursed");

      // Before grace period elapses -> finalizeOverdueMilestone reverts
      await expect(
        trustFund.connect(stranger).finalizeOverdueMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "DeliveryGracePeriodNotElapsed");

      // After grace period -> ANYONE can finalize -> M1 = Unconfirmed (6), Campaign = Failed (4)!
      await time.increase(DELIVERY_GRACE + 10);
      await expect(trustFund.connect(stranger).finalizeOverdueMilestone(id, 0))
        .to.emit(trustFund, "MilestoneUnconfirmed")
        .and.to.emit(trustFund, "CampaignFailed");

      ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(6); // Unconfirmed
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

    it("N8 (Flag Bond, Cooldown & Flag-on-Disbursed): Enforces bond/cooldown, suspends confirmation, and handles dismiss vs uphold", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);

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
        .flagMilestone(id, 0, "Vendor delivered damaged goods", { value: FLAG_BOND });

      let ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(5); // Disputed

      // confirmReceipt is paused while flagged!
      await expect(
        confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, MS1_AMOUNT, HASH_2)
      ).to.be.revertedWithCustomError(trustFund, "MilestoneUnderDispute");

      // M2 request is also blocked while M1 is Disputed!
      await expect(
        requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1)
      ).to.be.revertedWithCustomError(trustFund, "PreviousMilestoneNotDisbursed");

      // Uphold post-disbursement flag -> M1 becomes Unconfirmed (6), vendor suspended, Campaign Failed, bond refunded!
      await expect(() =>
        trustFund
          .connect(invoiceVerifier)
          .resolveFlag(id, 0, false, "Confirmed defective goods")
      ).to.changeEtherBalance(donor1, FLAG_BOND);

      ms = await trustFund.getCampaignMilestones(id);
      expect(ms[0].status).to.equal(6); // Unconfirmed
      expect(await registry.isActiveVendor(vendor1.address)).to.equal(false);
      expect((await trustFund.getCampaign(id)).status).to.equal(4); // Failed

      // Remaining 0.60 ETH refunded proportionally to donors!
      expect(await trustFund.getRefundableAmount(id, donor1.address)).to.equal(
        ethers.parseEther("0.36")
      );
    });

    it("N1 (Role Split + Multisig Timelock): Enforces separated Entity/Invoice/Pauser roles and 2-of-3 Timelock admin governance", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);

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
          .registerEntity(stranger.address, "Rogue", "Other", 0, CID, HASH_1)
      ).to.be.reverted;

      // 2. Even if the Vendor's Entity Attestor (#9) is ALSO granted INVOICE_VERIFIER_ROLE,
      //    they CANNOT endorse a milestone invoice for a Vendor they attested!
      await registry.connect(entityVerifier1).addInvoiceVerifier(entityVerifier2.address);
      await expect(
        trustFund.connect(entityVerifier2).verifierEndorseMilestone(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "SameAttestorNotAllowed");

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
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Donor 1 rejects M1 Round 1 -> Round 2 opened -> whale STILL blocked!
      await trustFund.connect(donor1).voteMilestone(id, 0, false);
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 2);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Donor 1 approves M1 -> disbursed -> M2 opened -> whale STILL blocked on M2!
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1);
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 1, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Part B: 4-donor campaign -> 70% whale is capped at 35% effective vote weight!
      const id2 = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id2, "Whale 70%", { value: ethers.parseEther("0.70") });
      await trustFund.connect(donor2).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });
      await trustFund.connect(stranger).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });
      await trustFund.connect(pauser).donate(id2, "Small 10%", { value: ethers.parseEther("0.10") });

      await requestRelease(id2, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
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

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(donor2).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      await confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, MS1_AMOUNT, HASH_2);

      await requestRelease(id, 1, MS2_AMOUNT, vendor2, beneficiary2.address, HASH_2, 1);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(donor2).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      await confirmMilestoneDelivery(id, 1, vendor2.address, beneficiary2, MS2_AMOUNT, HASH_2);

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
              vendor: vendor1.address,
              beneficiary: beneficiary1.address,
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

      await requestRelease(id, 0, MS1_AMOUNT, vendor1, beneficiary1.address, HASH_1, 1);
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

      const [entPage, totalEnt] = await registry.getEntitiesPaginated(0, 2);
      expect(totalEnt).to.equal(4n);
      expect(entPage.length).to.equal(2);
    });

    it("§2.3 (Stablecoin USDC): Full ERC-20 USDC campaign escrow, EIP-712 payout, and proportional surplus refund", async function () {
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

      // M1 requests 750 USDC (saves 50 USDC under 800 USDC budget) -> Vendor 1 receives 750 USDC
      const m1Actual = 750n * 1_000_000n;
      await requestRelease(id, 0, m1Actual, vendor1, beneficiary1.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);
      expect(await usdc.balanceOf(vendor1.address)).to.equal(m1Actual);
      await confirmMilestoneDelivery(id, 0, vendor1.address, beneficiary1, m1Actual, HASH_2);

      // M2 requests 1,200 USDC -> Vendor 2 receives 1,200 USDC -> Campaign Completed
      await requestRelease(id, 1, MS2_USDC, vendor2, beneficiary2.address, HASH_2, 1);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 1);
      expect(await usdc.balanceOf(vendor2.address)).to.equal(MS2_USDC);
      await expect(
        confirmMilestoneDelivery(id, 1, vendor2.address, beneficiary2, MS2_USDC, HASH_2)
      ).to.emit(trustFund, "CampaignCompleted");

      // Total surplus+savings = 2,500 - 1,950 = 550 USDC -> Donor 1 gets 330 USDC (60%), Donor 2 gets 220 USDC (40%)
      await trustFund.connect(donor1).claimRefund(id);
      await trustFund.connect(donor2).claimRefund(id);
      expect(await usdc.balanceOf(donor1.address)).to.equal(330n * 1_000_000n);
      expect(await usdc.balanceOf(donor2.address)).to.equal(220n * 1_000_000n);
      expect(await usdc.balanceOf(await trustFund.getAddress())).to.equal(0n);
    });
  });

  describe("7. P3 Hardening: ERC-1155 Closed-Loop Aid Vouchers (Last-Mile) & Gasless Beneficiary Meta-Tx", function () {
    it("Last-Mile ERC-1155: Enforces soulbound non-transferability, whitelisted-vendor-only redemption, gasless 0-ETH EIP-712 redemption, and expiry reclaim", async function () {
      const usdcAddr = await usdc.getAddress();
      const voucherAddr = await vouchers.getAddress();
      const unitValue = 50n * 1_000_000n; // 50 USDC
      const maxSupply = 10n;
      const totalFund = unitValue * maxSupply; // 500 USDC

      await usdc.mint(organizer.address, totalFund);
      await usdc.connect(organizer).approve(voucherAddr, totalFund);

      await expect(
        vouchers
          .connect(organizer)
          .createProgram(
            1,
            usdcAddr,
            unitValue,
            maxSupply,
            30 * 24 * 60 * 60,
            "Emergency Food Vouchers",
            "Disaster Relief",
            CID
          )
      ).to.emit(vouchers, "VoucherProgramCreated");

      // Create a literally 0.0000 ETH household wallet (no gas!)
      const zeroEthHousehold = ethers.Wallet.createRandom();
      expect(await ethers.provider.getBalance(zeroEthHousehold.address)).to.equal(0n);

      await vouchers
        .connect(organizer)
        .issueVouchers(1, [beneficiary1.address, zeroEthHousehold.address], [2n, 2n]);
      expect(await vouchers.balanceOf(zeroEthHousehold.address, 1)).to.equal(2n);

      // 1. Soulbound check: beneficiary1 CANNOT transfer/resell vouchers to stranger!
      await expect(
        vouchers
          .connect(beneficiary1)
          .safeTransferFrom(beneficiary1.address, stranger.address, 1, 1, "0x")
      ).to.be.revertedWithCustomError(vouchers, "NonTransferableVoucher");

      // 2. Non-whitelisted merchant CANNOT redeem voucher!
      await expect(
        vouchers
          .connect(beneficiary1)
          .redeemVoucher(1, stranger.address, 1, CID, HASH_1)
      ).to.be.revertedWithCustomError(vouchers, "VendorNotWhitelisted");

      // 3. Gasless 0-ETH household redeems 1 voucher at whitelisted Vendor 1 via EIP-712 signature!
      const net = await ethers.provider.getNetwork();
      const vDomain = {
        name: "AidVoucher1155",
        version: "1",
        chainId: Number(net.chainId),
        verifyingContract: voucherAddr,
      };
      const VOUCHER_TYPES = {
        VoucherRedemption: [
          { name: "programId", type: "uint256" },
          { name: "beneficiary", type: "address" },
          { name: "vendor", type: "address" },
          { name: "quantity", type: "uint256" },
          { name: "receiptHash", type: "bytes32" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      };
      const deadline = BigInt((await time.latest()) + 3600);
      const householdSig = await zeroEthHousehold.signTypedData(vDomain, VOUCHER_TYPES, {
        programId: 1n,
        beneficiary: zeroEthHousehold.address,
        vendor: vendor1.address,
        quantity: 1n,
        receiptHash: HASH_1,
        nonce: 0n,
        deadline,
      });

      // Vendor 1 submits tx & pays gas; household pays 0 gas; Vendor 1 atomically receives 50 USDC!
      await expect(
        vouchers
          .connect(vendor1)
          .redeemVoucherWithSignature(
            1,
            zeroEthHousehold.address,
            vendor1.address,
            1,
            CID,
            HASH_1,
            deadline,
            householdSig
          )
      ).to.emit(vouchers, "VoucherRedeemed");

      expect(await vouchers.balanceOf(zeroEthHousehold.address, 1)).to.equal(1n);
      expect(await usdc.balanceOf(vendor1.address)).to.equal(unitValue);
      expect(await ethers.provider.getBalance(zeroEthHousehold.address)).to.equal(0n);

      // Replay of same signature blocked by nonce increment!
      await expect(
        vouchers
          .connect(vendor1)
          .redeemVoucherWithSignature(
            1,
            zeroEthHousehold.address,
            vendor1.address,
            1,
            CID,
            HASH_1,
            deadline,
            householdSig
          )
      ).to.be.revertedWithCustomError(vouchers, "InvalidBeneficiarySignature");

      // 4. After expiry, sponsor reclaims unredeemed 450 USDC
      await time.increase(30 * 24 * 60 * 60 + 10);
      await vouchers.connect(organizer).reclaimExpiredEscrow(1);
      expect(await usdc.balanceOf(organizer.address)).to.equal(9n * unitValue);
      expect(await usdc.balanceOf(voucherAddr)).to.equal(0n);
    });

    it("Gasless Beneficiary Meta-Tx: 0-ETH Beneficiary completes BOTH consent (acceptMilestoneAssignmentBySig) AND delivery (confirmReceipt) via relayer", async function () {
      const zeroEthBeneficiary = ethers.Wallet.createRandom();
      expect(await ethers.provider.getBalance(zeroEthBeneficiary.address)).to.equal(0n);

      await registry
        .connect(entityVerifier1)
        .registerEntity(
          zeroEthBeneficiary.address,
          "Remote Highland Village Committee",
          "Disaster Relief",
          1,
          CID,
          HASH_1
        );

      await trustFund.connect(organizer).createCampaign(
        "Vietnam Hope Foundation",
        "Gasless Rural Aid Delivery",
        "Beneficiary signs off-chain with 0 ETH; relayer submits transactions.",
        "Disaster Relief",
        CID,
        ethers.ZeroAddress,
        MS1_AMOUNT,
        DURATION,
        EXEC_DURATION,
        [
          {
            title: "Solar Lanterns",
            description: "Delivered to remote village",
            amount: MS1_AMOUNT,
            vendor: vendor1.address,
            beneficiary: zeroEthBeneficiary.address,
          },
        ]
      );
      const id = Number(await trustFund.campaignCount());

      // 1. 0-ETH Beneficiary signs MilestoneConsent EIP-712 off-chain -> stranger relays it!
      const CONSENT_TYPES = {
        MilestoneConsent: [
          { name: "campaignId", type: "uint256" },
          { name: "milestoneId", type: "uint256" },
          { name: "beneficiary", type: "address" },
          { name: "deadline", type: "uint256" },
        ],
      };
      const deadline = BigInt((await time.latest()) + 3600);
      const consentSig = await zeroEthBeneficiary.signTypedData(
        await eip712Domain(),
        CONSENT_TYPES,
        {
          campaignId: BigInt(id),
          milestoneId: 0n,
          beneficiary: zeroEthBeneficiary.address,
          deadline,
        }
      );

      await expect(
        trustFund
          .connect(stranger)
          .acceptMilestoneAssignmentBySig(id, 0, deadline, consentSig)
      ).to.emit(trustFund, "MilestoneAssignmentAccepted");

      // Approve, donate, request, vote, disburse
      await trustFund.connect(invoiceVerifier).approveCampaign(id, CID, DD_HASH);
      await trustFund.connect(donor1).donate(id, "D1", { value: MS1_AMOUNT });
      await requestRelease(id, 0, MS1_AMOUNT, vendor1, zeroEthBeneficiary.address, HASH_1, 1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await trustFund.connect(organizer).releaseMilestoneFunds(id, 0);

      // 2. 0-ETH Beneficiary signs DeliveryConfirmation EIP-712 off-chain -> stranger relays it!
      const delSig = await zeroEthBeneficiary.signTypedData(
        await eip712Domain(),
        DELIVERY_TYPES,
        {
          campaignId: BigInt(id),
          milestoneId: 0n,
          vendor: vendor1.address,
          beneficiary: zeroEthBeneficiary.address,
          disbursedAmount: MS1_AMOUNT,
          deliveryProofHash: HASH_2,
          deadline,
        }
      );

      await expect(
        trustFund
          .connect(stranger)
          .confirmReceipt(id, 0, CID, HASH_2, deadline, delSig)
      )
        .to.emit(trustFund, "ReceiptConfirmed")
        .and.to.emit(trustFund, "CampaignCompleted");

      // Confirm Beneficiary STILL has 0 ETH spent on gas!
      expect(await ethers.provider.getBalance(zeroEthBeneficiary.address)).to.equal(0n);
    });
  });
});
