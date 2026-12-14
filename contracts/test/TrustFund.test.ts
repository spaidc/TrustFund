import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { TrustFund, RecipientRegistry } from "../typechain-types";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("TrustFund v3 — Modular Phase B (Vendor/Beneficiary Cross-Verification + P1–P7 & Q1–Q6)", function () {
  let registry: RecipientRegistry;
  let trustFund: TrustFund;
  let admin: SignerWithAddress;
  let organizer: SignerWithAddress;
  let donor1: SignerWithAddress;
  let donor2: SignerWithAddress;
  let beneficiary1: SignerWithAddress;
  let beneficiary2: SignerWithAddress;
  let vendor1: SignerWithAddress;
  let vendor2: SignerWithAddress;
  let stranger: SignerWithAddress;

  const GOAL = ethers.parseEther("1.0");
  const MS1_AMOUNT = ethers.parseEther("0.4");
  const MS2_AMOUNT = ethers.parseEther("0.6");
  const DURATION = 14 * 24 * 60 * 60;
  const EXEC_DURATION = 90 * 24 * 60 * 60;
  const VOTE_WINDOW = 7 * 24 * 60 * 60;
  const DELIVERY_WINDOW = 30 * 24 * 60 * 60;
  const CANCEL_HOLD = 24 * 60 * 60;

  const CID = "proof-demo-structured-json";
  const HASH_1 = ethers.sha256(ethers.toUtf8Bytes("proof-1"));
  const HASH_2 = ethers.sha256(ethers.toUtf8Bytes("proof-2"));
  const DD_HASH = ethers.sha256(ethers.toUtf8Bytes("due-diligence-1"));

  beforeEach(async function () {
    [
      admin,
      organizer,
      donor1,
      donor2,
      beneficiary1,
      beneficiary2,
      vendor1,
      vendor2,
      stranger,
    ] = await ethers.getSigners();

    const RegFactory = await ethers.getContractFactory("RecipientRegistry");
    registry = (await RegFactory.deploy()) as RecipientRegistry;
    await registry.waitForDeployment();

    const CharityFactory = await ethers.getContractFactory("TrustFund");
    trustFund = (await CharityFactory.deploy(await registry.getAddress())) as TrustFund;
    await trustFund.waitForDeployment();

    await registry.connect(admin).setProtocolContract(await trustFund.getAddress());

    // 0 = Vendor, 1 = Beneficiary, 2 = Both
    await registry
      .connect(admin)
      .registerEntity(beneficiary1.address, "Local Red Cross", "Disaster Relief", 1, CID, HASH_1);
    await registry
      .connect(admin)
      .registerEntity(beneficiary2.address, "Ban X School Board", "Education", 1, CID, HASH_2);
    await registry
      .connect(admin)
      .registerEntity(vendor1.address, "Central Relief Supplier", "Disaster Relief", 0, CID, HASH_1);
    await registry
      .connect(admin)
      .registerEntity(vendor2.address, "Highland Builders", "Education", 0, CID, HASH_2);
  });

  async function createCampaign(accept = true, approve = true, execDuration = EXEC_DURATION) {
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Central Vietnam Flood Relief 2026",
      "Cross-verified Vendor/Beneficiary charity tracking.",
      "Disaster Relief",
      CID,
      GOAL,
      DURATION,
      execDuration,
      [
        {
          title: "200 Relief Packages",
          description: "Vendor supplies; Red Cross confirms",
          amount: MS1_AMOUNT,
          vendor: vendor1.address,
          beneficiary: beneficiary1.address,
        },
        {
          title: "School Roof Repair",
          description: "Builders repair; School confirms",
          amount: MS2_AMOUNT,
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
      await trustFund.connect(admin).approveCampaign(id, CID, DD_HASH);
    }
    return id;
  }

  describe("1. RecipientRegistry: Self-Application Queue & Verifier Management", function () {
    it("Should support self-service verification application -> approve/reject & verifier list", async function () {
      await expect(
        registry
          .connect(stranger)
          .applyForVerification("Mekong Clinic", "Healthcare", 1, CID, HASH_1)
      ).to.emit(registry, "EntityApplied");

      expect(await registry.isActiveBeneficiary(stranger.address)).to.equal(false);
      await registry.connect(admin).approveApplication(stranger.address);
      expect(await registry.isActiveBeneficiary(stranger.address)).to.equal(true);

      await registry.connect(admin).addVerifier(donor2.address);
      expect(await registry.getVerifiers()).to.include(donor2.address);
      await registry.connect(admin).removeVerifier(donor2.address);
      expect(await registry.isVerifier(donor2.address)).to.equal(false);
    });
  });

  describe("2. Phase B Core: Beneficiary Consent, Vendor/Beneficiary Cross-Check, Actual Invoice & Disputes", function () {
    it("Should require Beneficiary Consent before Verifier can approve, and allow Beneficiary to decline", async function () {
      const id1 = await createCampaign(false, false);

      // Admin cannot approve until BOTH beneficiaries accept
      await expect(
        trustFund.connect(admin).approveCampaign(id1, CID, DD_HASH)
      ).to.be.revertedWithCustomError(trustFund, "BeneficiaryConsentPending");

      // Unauthorized beneficiary declines -> cancels pending campaign immediately
      await expect(
        trustFund
          .connect(beneficiary1)
          .declineMilestoneAssignment(id1, 0, "No partnership agreement with organizer")
      ).to.emit(trustFund, "MilestoneAssignmentDeclined");
      expect((await trustFund.getCampaign(id1)).status).to.equal(3); // Cancelled
    });

    it("Should pay Vendor directly while ONLY independent Beneficiary can confirm delivery, and refund unspent savings", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: ethers.parseEther("0.6") });
      await trustFund.connect(donor2).donate(id, "D2", { value: ethers.parseEther("0.4") });

      // Organizer requests ACTUAL invoice 0.35 ETH (< 0.40 ETH budget — saving 0.05 ETH!)
      await trustFund
        .connect(organizer)
        .requestMilestoneRelease(id, 0, ethers.parseEther("0.35"), CID, HASH_1);
      await trustFund.connect(donor1).voteMilestone(id, 0, true);

      // ETH flows directly to VENDOR 1 (0.35 ETH), NOT organizer and NOT beneficiary
      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.changeEtherBalance(vendor1, ethers.parseEther("0.35"));

      // Vendor CANNOT self-confirm delivery! ONLY independent Beneficiary 1 can!
      await expect(
        trustFund.connect(vendor1).confirmReceipt(id, 0, CID, HASH_2)
      ).to.be.revertedWithCustomError(trustFund, "Unauthorized");

      await expect(
        trustFund.connect(beneficiary1).confirmReceipt(id, 0, CID, HASH_2)
      ).to.emit(trustFund, "ReceiptConfirmed");

      // Milestone 2: Organizer requests exact 0.55 ETH (< 0.60 ETH — another 0.05 ETH saved!)
      await trustFund
        .connect(organizer)
        .requestMilestoneRelease(id, 1, ethers.parseEther("0.55"), CID, HASH_2);
      await trustFund.connect(donor1).voteMilestone(id, 1, true);
      await expect(() =>
        trustFund.connect(organizer).releaseMilestoneFunds(id, 1)
      ).to.changeEtherBalance(vendor2, ethers.parseEther("0.55"));

      await expect(
        trustFund.connect(beneficiary2).confirmReceipt(id, 1, CID, HASH_2)
      ).to.emit(trustFund, "CampaignCompleted");

      // Total saved = 0.10 ETH in escrow -> Donors claim unspent savings proportionally (0.06 & 0.04 ETH)!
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

    it("Should allow donor to flag suspicious milestone (blocking optimistic pass) until Verifier resolves", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "D1", { value: GOAL });

      await trustFund
        .connect(organizer)
        .requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1);
      await trustFund.connect(admin).verifierEndorseMilestone(id, 0);

      // Donor flags suspicious invoice
      await expect(
        trustFund.connect(donor1).flagMilestone(id, 0, "Inflated unit price on line 2")
      ).to.emit(trustFund, "MilestoneFlagged");

      await time.increase(VOTE_WINDOW + 10);

      // Optimistic finalization is BLOCKED while milestone is flagged!
      await expect(
        trustFund.finalizeMilestoneVote(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "MilestoneUnderDispute");

      // Verifier upholds flag (dismissFlag = false) -> rejects milestone immediately!
      await expect(
        trustFund.connect(admin).resolveFlag(id, 0, false, "Confirmed inflated pricing")
      )
        .to.emit(trustFund, "MilestoneFlagResolved")
        .and.to.emit(trustFund, "MilestoneRejected");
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
          GOAL,
          DURATION,
          EXEC_DURATION,
          [{ title: "M", description: "D", amount: GOAL, vendor: stranger.address, beneficiary: beneficiary1.address }]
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

    it("Blocks revoked vendor payout (Q2), parallel voting & 0-vote drain (Q3), late whale snapshot (P5), and flags overdue delivery (Q6)", async function () {
      const id = await createCampaign(true, true);
      await trustFund.connect(donor1).donate(id, "Honest", { value: GOAL });
      await trustFund.connect(organizer).requestMilestoneRelease(id, 0, MS1_AMOUNT, CID, HASH_1);

      // Q3: parallel voting blocked
      await expect(
        trustFund.connect(organizer).requestMilestoneRelease(id, 1, MS2_AMOUNT, CID, HASH_2)
      ).to.be.revertedWithCustomError(trustFund, "AnotherMilestoneVoting");

      // P5: late whale blocked at snapshot
      await trustFund.connect(donor2).donate(id, "Late whale", { value: ethers.parseEther("2.0") });
      await expect(
        trustFund.connect(donor2).voteMilestone(id, 0, true)
      ).to.be.revertedWithCustomError(trustFund, "NotEligibleAtSnapshot");

      // Approve M1 then test Q2 (revoked vendor blocked)
      await trustFund.connect(donor1).voteMilestone(id, 0, true);
      await registry.connect(admin).revokeEntity(vendor1.address, "Fraud");
      await expect(
        trustFund.connect(organizer).releaseMilestoneFunds(id, 0)
      ).to.be.revertedWithCustomError(trustFund, "VendorNotVerified");

      // Re-register vendor1, disburse, then test Q6 (overdue delivery auto-suspends vendor1 on Registry!)
      await registry
        .connect(admin)
        .registerEntity(vendor1.address, "Central Relief Supplier", "Disaster Relief", 0, CID, HASH_1);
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
      await trustFund.connect(admin).cancelCampaign(id, "Audit cancel");

      await attacker.triggerRefundAttack(id);
      expect(await ethers.provider.getBalance(await attacker.getAddress())).to.equal(
        ethers.parseEther("0.5")
      );
      expect(await ethers.provider.getBalance(await trustFund.getAddress())).to.equal(
        ethers.parseEther("0.5")
      );
    });
  });
});
