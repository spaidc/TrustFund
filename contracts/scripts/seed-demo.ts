import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

const STORAGE_DIR = path.resolve(__dirname, "../../storage/proofs");

function storeStructuredProof(fileName: string, payload: unknown): { cid: string; hash: string } {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const content = Buffer.from(JSON.stringify(payload, null, 2), "utf-8");
  const hash = "0x" + crypto.createHash("sha256").update(content).digest("hex");
  const cid = `proof-${hash.slice(2, 18)}`;

  fs.writeFileSync(path.join(STORAGE_DIR, `${cid}.bin`), content);
  fs.writeFileSync(
    path.join(STORAGE_DIR, `${cid}.meta.json`),
    JSON.stringify(
      {
        cid,
        fileName,
        mimeType: "application/json",
        sha256Hash: hash,
        uploadedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  return { cid, hash };
}

async function main() {
  const chainId = String(network.config.chainId ?? 31337);
  const deploymentsPath = path.resolve(__dirname, "../../frontend/src/abi/deployments.json");
  if (!fs.existsSync(deploymentsPath)) {
    throw new Error("deployments.json not found. Run deploy:local first!");
  }

  const deployments = JSON.parse(fs.readFileSync(deploymentsPath, "utf-8"));
  const deployment = deployments[chainId];
  if (!deployment?.address || !deployment?.registryAddress) {
    throw new Error(`Missing v3 deployment for chainId ${chainId}`);
  }

  const [
    admin,
    organizer,
    donor1,
    donor2,
    beneficiary1, // #4 Local Red Cross Relief Unit
    beneficiary2, // #5 Ban X Primary School Board
    vendor1, // #6 Central Relief Logistics Supplier
    vendor2, // #7 Highland Builders & School Supply Co.
    applicant, // #8 Pending Verification Applicant (Mekong Community Clinic)
  ] = await ethers.getSigners();

  const registry = await ethers.getContractAt("RecipientRegistry", deployment.registryAddress);
  const trustFund = await ethers.getContractAt("TrustFund", deployment.address);

  console.log(`Seeding TrustFund v3 at ${deployment.address}...`);

  // -------------------------------------------------------------------------
  // 1. Register Verified Beneficiaries & Vendors with Structured KYC JSON
  // -------------------------------------------------------------------------
  const kycBen1 = storeStructuredProof("kyc-red-cross.json", {
    type: "entity_kyc",
    orgName: "Local Red Cross Relief Unit",
    entityRole: "Beneficiary",
    registrationNumber: "VN-RC-2026-041",
    jurisdiction: "Quang Tri Province, Vietnam",
    verifiedDocuments: ["Charitable Organization Charter", "Provincial Relief Authorization"],
  });
  const kycBen2 = storeStructuredProof("kyc-ban-x-school.json", {
    type: "entity_kyc",
    orgName: "Ban X Primary School Board",
    entityRole: "Beneficiary",
    registrationNumber: "VN-EDU-2026-108",
    jurisdiction: "Quang Binh Highland District, Vietnam",
    verifiedDocuments: ["Ministry of Education School Charter", "Principal Appointment Decision"],
  });
  const kycVen1 = storeStructuredProof("kyc-central-logistics.json", {
    type: "entity_kyc",
    orgName: "Central Relief Logistics Supplier",
    entityRole: "Vendor",
    registrationNumber: "VN-TAX-0318492011",
    jurisdiction: "Da Nang, Vietnam",
    verifiedDocuments: ["Business License", "Food Safety Wholesale Certificate"],
  });
  const kycVen2 = storeStructuredProof("kyc-highland-builders.json", {
    type: "entity_kyc",
    orgName: "Highland Builders & School Supply Co.",
    entityRole: "Vendor",
    registrationNumber: "VN-TAX-0402918472",
    jurisdiction: "Hue, Vietnam",
    verifiedDocuments: ["Construction Contractor License", "VAT Tax Compliance Certificate"],
  });

  // EntityType: 0 = Vendor, 1 = Beneficiary, 2 = Both
  await (
    await registry
      .connect(admin)
      .registerEntity(
        beneficiary1.address,
        "Local Red Cross Relief Unit",
        "Disaster Relief",
        2, // Both (can confirm delivery & receive direct cash aid if needed)
        kycBen1.cid,
        kycBen1.hash
      )
  ).wait();
  await (
    await registry
      .connect(admin)
      .registerEntity(
        beneficiary2.address,
        "Ban X Primary School Board",
        "Education",
        1, // Beneficiary
        kycBen2.cid,
        kycBen2.hash
      )
  ).wait();
  await (
    await registry
      .connect(admin)
      .registerEntity(
        vendor1.address,
        "Central Relief Logistics Supplier",
        "Disaster Relief",
        0, // Vendor
        kycVen1.cid,
        kycVen1.hash
      )
  ).wait();
  await (
    await registry
      .connect(admin)
      .registerEntity(
        vendor2.address,
        "Highland Builders & School Supply Co.",
        "Education",
        0, // Vendor
        kycVen2.cid,
        kycVen2.hash
      )
  ).wait();

  // Seed 1 Pending Self-Registration Application for Admin Applications Queue
  const kycApplicant = storeStructuredProof("kyc-mekong-clinic-app.json", {
    type: "entity_kyc",
    orgName: "Mekong Rural Health Clinic",
    entityRole: "Beneficiary",
    registrationNumber: "VN-MOH-2026-882",
    jurisdiction: "Can Tho, Vietnam",
    verifiedDocuments: ["Clinic Operating License", "Local Health Dept Endorsement"],
  });
  await (
    await registry
      .connect(applicant)
      .applyForVerification(
        "Mekong Rural Health Clinic",
        "Healthcare",
        1,
        kycApplicant.cid,
        kycApplicant.hash
      )
  ).wait();

  // -------------------------------------------------------------------------
  // 2. Structured Proof Bundles for Campaigns
  // -------------------------------------------------------------------------
  const proposal1 = storeStructuredProof("campaign1-proposal.json", {
    type: "proposal",
    title: "Central Vietnam Flood Relief 2026 — Emergency Aid & School Reconstruction",
    summary:
      "Two-phase emergency response pairing verified supply vendors with independent local beneficiaries for cross-verified delivery.",
    location: "Quang Tri & Quang Binh Provinces",
    targetBeneficiaries: "200 flood-affected households + 160 primary school students",
    budgetBreakdown: [
      { item: "200 Emergency Food & Clean Water Packages", estimatedEth: "0.40" },
      { item: "Storm-proof Roofing & 40 Student Desks", estimatedEth: "0.60" },
    ],
  });

  const dd1 = storeStructuredProof("campaign1-due-diligence.json", {
    type: "due_diligence",
    reviewedBy: "TrustFund Screening Committee",
    checks: [
      { label: "Organizer identity & nonprofit registration verified", passed: true },
      { label: "Vendors & Beneficiaries cross-checked in Registry", passed: true },
      { label: "Beneficiary on-chain assignment consent confirmed", passed: true },
      { label: "Itemized unit prices benchmarked against local market", passed: true },
    ],
    notes: "All partner organizations independently verified via phone & official charter review.",
  });

  const invoice1 = storeStructuredProof("campaign1-m1-invoice.json", {
    type: "invoice",
    invoiceNumber: "INV-2026-001",
    vendor: "Central Relief Logistics Supplier",
    beneficiary: "Local Red Cross Relief Unit",
    requestedEth: "0.38",
    plannedEth: "0.40",
    savingsNote: "Negotiated 5% bulk humanitarian discount — 0.02 ETH saved in escrow!",
    lineItems: [
      { description: "Rice (10kg bags) & Dry Rations", qty: 200, unitEth: "0.0011", subtotalEth: "0.22" },
      { description: "Clean Drinking Water Cartons (24x500ml)", qty: 200, unitEth: "0.0005", subtotalEth: "0.10" },
      { description: "First-Aid & Hygiene Kits", qty: 200, unitEth: "0.0003", subtotalEth: "0.06" },
    ],
  });

  const delivery1 = storeStructuredProof("campaign1-m1-delivery.json", {
    type: "delivery_impact",
    confirmedBy: "Local Red Cross Relief Unit",
    location: "Hai Lang Commune Cultural Center, Quang Tri",
    deliveryDate: "2026-12-12",
    beneficiariesReached: 200,
    unitLabel: "flood-affected households",
    itemsConfirmed: [
      "200/200 rice & ration packages verified intact",
      "200/200 drinking water cartons distributed",
      "200/200 hygiene kits signed off by village representatives",
    ],
    notes: "Vendor delivered on schedule. Signed household distribution ledger archived on-site.",
  });

  const invoice2 = storeStructuredProof("campaign1-m2-invoice.json", {
    type: "invoice",
    invoiceNumber: "INV-2026-002",
    vendor: "Highland Builders & School Supply Co.",
    beneficiary: "Ban X Primary School Board",
    requestedEth: "0.60",
    plannedEth: "0.60",
    savingsNote: "Standard turnkey quotation including delivery to highland site.",
    lineItems: [
      { description: "Galvanized Storm-Proof Roofing Sheets (m2)", qty: 180, unitEth: "0.0020", subtotalEth: "0.36" },
      { description: "Solid Wood Student Desks & Benches (sets)", qty: 40, unitEth: "0.0045", subtotalEth: "0.18" },
      { description: "Installation Labor & Mountain Transport", qty: 1, unitEth: "0.0600", subtotalEth: "0.06" },
    ],
  });

  // Also save tampered copy in docs/sample-proofs/ for Tamper Checker demonstration
  const sampleProofDir = path.resolve(__dirname, "../../docs/sample-proofs");
  fs.mkdirSync(sampleProofDir, { recursive: true });
  const origInvoice1Bytes = fs.readFileSync(path.join(STORAGE_DIR, `${invoice1.cid}.bin`), "utf-8");
  fs.writeFileSync(path.join(sampleProofDir, "milestone1-invoice-original.json"), origInvoice1Bytes);
  fs.writeFileSync(
    path.join(sampleProofDir, "milestone1-invoice-TAMPERED.json"),
    origInvoice1Bytes.replace('"requestedEth": "0.38"', '"requestedEth": "3.80"')
  );

  const DAY = 24 * 60 * 60;

  // -------------------------------------------------------------------------
  // Campaign #1: Active — Vendor paid 0.38 ETH (saved 0.02 ETH!), Beneficiary confirmed M1; M2 Voting
  // -------------------------------------------------------------------------
  await (
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Central Vietnam Flood Relief 2026 — Emergency Aid & School Reconstruction",
      "Cross-verified flood response: smart contract escrow pays verified supply vendors directly while independent local beneficiaries confirm physical delivery on-chain.",
      "Disaster Relief",
      proposal1.cid,
      ethers.parseEther("1.0"),
      14 * DAY,
      90 * DAY,
      [
        {
          title: "200 Emergency Food & Clean Water Packages",
          description: "Vendor supplies 200 relief packages; Local Red Cross verifies handover to families.",
          amount: ethers.parseEther("0.4"),
          vendor: vendor1.address,
          beneficiary: beneficiary1.address,
        },
        {
          title: "Ban X Primary School Roof & 40 Student Desks",
          description: "Contractor supplies & installs roof + desks; School Board confirms completion.",
          amount: ethers.parseEther("0.6"),
          vendor: vendor2.address,
          beneficiary: beneficiary2.address,
        },
      ]
    )
  ).wait();

  // Beneficiaries accept assignments (Consent!) before Verifier approves
  await (await trustFund.connect(beneficiary1).acceptMilestoneAssignment(1, 0)).wait();
  await (await trustFund.connect(beneficiary2).acceptMilestoneAssignment(1, 1)).wait();
  await (await trustFund.connect(admin).approveCampaign(1, dd1.cid, dd1.hash)).wait();

  // Donations: Donor 1 = 0.6 ETH (60%), Donor 2 = 0.4 ETH (40%)
  await (
    await trustFund
      .connect(donor1)
      .donate(1, "Hope families recover soon!", { value: ethers.parseEther("0.6") })
  ).wait();
  await (
    await trustFund
      .connect(donor2)
      .donate(1, "For the children at Ban X Primary School.", { value: ethers.parseEther("0.4") })
  ).wait();

  // M1: Requested 0.38 ETH (under 0.40 budget — 0.02 ETH saved!), approved, paid to VENDOR 1, confirmed by BENEFICIARY 1
  await (
    await trustFund
      .connect(organizer)
      .requestMilestoneRelease(1, 0, ethers.parseEther("0.38"), invoice1.cid, invoice1.hash)
  ).wait();
  await (await trustFund.connect(donor1).voteMilestone(1, 0, true)).wait();
  await (await trustFund.connect(organizer).releaseMilestoneFunds(1, 0)).wait();
  await (
    await trustFund
      .connect(beneficiary1)
      .confirmReceipt(1, 0, delivery1.cid, delivery1.hash)
  ).wait();

  // M2: Requested 0.60 ETH, Donor 2 voted (40%), Verifier endorsed, waiting for Donor 1!
  await (
    await trustFund
      .connect(organizer)
      .requestMilestoneRelease(1, 1, ethers.parseEther("0.60"), invoice2.cid, invoice2.hash)
  ).wait();
  await (await trustFund.connect(donor2).voteMilestone(1, 1, true)).wait();
  await (await trustFund.connect(admin).verifierEndorseMilestone(1, 1)).wait();

  // -------------------------------------------------------------------------
  // Campaign #2: Active Fundraising Campaign
  // -------------------------------------------------------------------------
  const proposal2 = storeStructuredProof("campaign2-proposal.json", {
    type: "proposal",
    title: "Clean Solar Water Purifiers for Highland Villages",
    summary: "Installing 5 solar-powered filtration stations for 350 remote highland residents.",
    location: "Son La Province",
    targetBeneficiaries: "350 highland residents",
    budgetBreakdown: [
      { item: "5 Solar Filtration Systems (Vendor)", estimatedEth: "1.20" },
      { item: "On-Site Piping & Community Training", estimatedEth: "0.80" },
    ],
  });
  const dd2 = storeStructuredProof("campaign2-due-diligence.json", {
    type: "due_diligence",
    reviewedBy: "TrustFund Screening Committee",
    checks: [
      { label: "Site hydrological survey reviewed", passed: true },
      { label: "Vendor quotation & Beneficiary consent verified", passed: true },
    ],
    notes: "Approved for public fundraising under All-or-Nothing policy.",
  });

  await (
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Clean Solar Water Purifiers for Highland Villages",
      "Installing 5 community-grade solar-powered water filtration stations with independent delivery confirmation by the local Red Cross.",
      "Clean Water",
      proposal2.cid,
      ethers.parseEther("2.0"),
      21 * DAY,
      120 * DAY,
      [
        {
          title: "Solar Filtration Hardware Procurement",
          description: "Vendor delivers 5 certified solar filtration units.",
          amount: ethers.parseEther("1.2"),
          vendor: vendor1.address,
          beneficiary: beneficiary1.address,
        },
        {
          title: "On-Site Installation & Training",
          description: "Contractor installs stations; School Board verifies school tap connection.",
          amount: ethers.parseEther("0.8"),
          vendor: vendor2.address,
          beneficiary: beneficiary2.address,
        },
      ]
    )
  ).wait();
  await (await trustFund.connect(beneficiary1).acceptMilestoneAssignment(2, 0)).wait();
  await (await trustFund.connect(beneficiary2).acceptMilestoneAssignment(2, 1)).wait();
  await (await trustFund.connect(admin).approveCampaign(2, dd2.cid, dd2.hash)).wait();
  await (
    await trustFund
      .connect(donor1)
      .donate(2, "Clean water changes everything!", { value: ethers.parseEther("0.5") })
  ).wait();

  // -------------------------------------------------------------------------
  // Campaign #3: Cancelled Campaign (Refundable Demo)
  // -------------------------------------------------------------------------
  const proposal3 = storeStructuredProof("campaign3-proposal.json", {
    type: "proposal",
    title: "Mobile Medical Clinic Van — Northern Border",
    summary: "Outfitting a mobile diagnostic clinic van for remote border communes.",
    location: "Ha Giang Province",
    targetBeneficiaries: "500 remote villagers",
    budgetBreakdown: [{ item: "Diagnostic Outfitting", estimatedEth: "1.50" }],
  });
  const dd3 = storeStructuredProof("campaign3-due-diligence.json", {
    type: "due_diligence",
    reviewedBy: "TrustFund Screening Committee",
    checks: [{ label: "Initial partner verification completed", passed: true }],
    notes: "Later cancelled when equipment vendor withdrew quote.",
  });
  await (
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Mobile Medical Clinic Van — Northern Border",
      "Cancelled after third-party vehicle supplier withdrew quotation. 100% of donor funds are refundable on-chain.",
      "Healthcare",
      proposal3.cid,
      ethers.parseEther("1.5"),
      10 * DAY,
      60 * DAY,
      [
        {
          title: "Medical Van Outfitting & Diagnostic Kits",
          description: "Outfitting by vendor; confirmed by Local Red Cross.",
          amount: ethers.parseEther("1.5"),
          vendor: vendor1.address,
          beneficiary: beneficiary1.address,
        },
      ]
    )
  ).wait();
  await (await trustFund.connect(beneficiary1).acceptMilestoneAssignment(3, 0)).wait();
  await (await trustFund.connect(admin).approveCampaign(3, dd3.cid, dd3.hash)).wait();
  await (
    await trustFund
      .connect(donor1)
      .donate(3, "Supporting mobile healthcare", { value: ethers.parseEther("0.3") })
  ).wait();
  await (
    await trustFund
      .connect(donor2)
      .donate(3, "Wishing success", { value: ethers.parseEther("0.2") })
  ).wait();
  await (
    await trustFund
      .connect(admin)
      .cancelCampaign(3, "Supplier failed compliance audit — 100% escrow refund unlocked.")
  ).wait();

  // -------------------------------------------------------------------------
  // Campaign #4: Pending — Awaiting Beneficiary Consent (Demo Consent + Admin Approval!)
  // -------------------------------------------------------------------------
  const proposal4 = storeStructuredProof("campaign4-proposal.json", {
    type: "proposal",
    title: "Winter Warm Coats & Textbooks for Sapa Students",
    summary: "300 thermal winter jackets and textbook sets for highland primary students.",
    location: "Lao Cai Province",
    targetBeneficiaries: "300 primary school students",
    budgetBreakdown: [{ item: "300 Jackets + Textbook Sets", estimatedEth: "0.80" }],
  });
  await (
    await trustFund.connect(organizer).createCampaign(
      "Vietnam Hope Foundation",
      "Winter Warm Coats & Textbooks for Sapa Students",
      "Providing 300 thermal winter jackets and full textbook sets for primary students in Lao Cai highlands before winter.",
      "Education",
      proposal4.cid,
      ethers.parseEther("0.8"),
      30 * DAY,
      60 * DAY,
      [
        {
          title: "300 Thermal Jackets & Textbooks Bundle",
          description: "Vendor supplies bundles; Ban X Primary School Board verifies delivery.",
          amount: ethers.parseEther("0.8"),
          vendor: vendor2.address,
          beneficiary: beneficiary2.address,
        },
      ]
    )
  ).wait();

  console.log("\n====================================================");
  console.log("TrustFund v3 seeded successfully!");
  console.log("  Structured JSON Proofs stored in: storage/proofs/");
  console.log("  Campaign #1: Active (M1 paid 0.38 ETH to Vendor #6 & confirmed by Beneficiary #4; M2 Voting)");
  console.log("  Campaign #2: Active (25% funded)");
  console.log("  Campaign #3: Cancelled (0.5 ETH refundable)");
  console.log("  Campaign #4: Pending (Awaiting Beneficiary #5 Consent -> Admin Approve)");
  console.log("  Pending Registry Application: Account #8 (Mekong Rural Health Clinic)");
  console.log("====================================================");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
