import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

const STORAGE_DIR = path.resolve(__dirname, "../../storage/proofs");
const SAMPLE_PROOF_DIR = path.resolve(__dirname, "../../docs/sample-proofs");
const DAY = 24 * 60 * 60;

// Illustrative rates, used only to show the VND amount printed on the sample invoices.
const VND_PER_UNIT = { ETH: 80_000_000, USDC: 26_000 };

interface StoredProof {
  cid: string;
  hash: string;
}

function storeProof(fileName: string, content: Buffer, mimeType: string): StoredProof {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const hash = "0x" + crypto.createHash("sha256").update(content).digest("hex");
  const cid = `proof-${hash.slice(2, 18)}`;
  fs.writeFileSync(path.join(STORAGE_DIR, `${cid}.bin`), content);
  fs.writeFileSync(
    path.join(STORAGE_DIR, `${cid}.meta.json`),
    JSON.stringify(
      { cid, fileName, mimeType, sha256Hash: hash, uploadedAt: new Date().toISOString() },
      null,
      2
    )
  );
  return { cid, hash };
}

function storeStructuredProof(fileName: string, payload: unknown): StoredProof {
  return storeProof(
    fileName,
    Buffer.from(JSON.stringify(payload, null, 2), "utf-8"),
    "application/json"
  );
}

/** Minimal one-page PDF, so every seeded invoice line has a real file to open and hash. */
function buildPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const text = lines
    .map((l, i) => `${i === 0 ? "" : "T* "}(${esc(l)}) Tj`)
    .join("\n");
  const stream = `BT /F1 12 Tf 18 TL 56 780 Td\n${text}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

type Asset = "ETH" | "USDC";

interface SeedInvoice {
  description: string;
  docType: "e_invoice" | "receipt";
  sellerName: string;
  // The seeded tax IDs all fail the official check digit, so none can belong to a real company.
  sellerTaxId?: string;
  invoiceSerial?: string;
  invoiceNumber: string;
  amount: string;
}

/** Builds a statement whose lines each carry a PDF; the file hashes sit inside the hashed JSON. */
function storeStatement(
  fileName: string,
  asset: Asset,
  invoiceDate: string,
  buyer: string,
  header: {
    receivedAmount: string;
    totalSpent: string;
    location: string;
    beneficiariesReached: number;
    unitLabel: string;
    notes: string;
  },
  invoices: SeedInvoice[]
): StoredProof {
  const lineItems = invoices.map((inv) => {
    const amountVnd = Math.round(Number(inv.amount) * VND_PER_UNIT[asset]);
    const pdf = buildPdf([
      inv.docType === "e_invoice" ? "VAT INVOICE (HOA DON GTGT)" : "PAYMENT RECEIPT",
      "SAMPLE FOR A COURSE DEMO - NOT A REAL TAX DOCUMENT",
      "",
      ...(inv.invoiceSerial ? [`Serial: ${inv.invoiceSerial}`] : []),
      `Number: ${inv.invoiceNumber}`,
      `Date: ${invoiceDate}`,
      `Seller: ${inv.sellerName}`,
      ...(inv.sellerTaxId ? [`Seller tax ID: ${inv.sellerTaxId}`] : []),
      `Buyer: ${buyer}`,
      "",
      inv.description,
      `Total: ${amountVnd.toLocaleString("en-US")} VND  (${inv.amount} ${asset})`,
    ]);
    const name = `${inv.docType === "e_invoice" ? "invoice" : "receipt"}-${inv.invoiceNumber}.pdf`;
    const stored = storeProof(name, pdf, "application/pdf");
    return {
      description: inv.description,
      docType: inv.docType,
      sellerName: inv.sellerName,
      sellerTaxId: inv.sellerTaxId ?? "",
      invoiceSerial: inv.invoiceSerial ?? "",
      invoiceNumber: inv.invoiceNumber,
      invoiceDate,
      amount: inv.amount,
      amountVnd,
      attachment: { cid: stored.cid, sha256: stored.hash, name },
    };
  });
  return storeStructuredProof(fileName, {
    type: "expense_statement",
    preparedBy: buyer,
    location: header.location,
    statementDate: invoiceDate,
    asset,
    receivedAmount: header.receivedAmount,
    totalSpent: header.totalSpent,
    exchangeRateNote: `Illustrative demo rate: 1 ${asset} = ${VND_PER_UNIT[asset].toLocaleString("en-US")} VND`,
    lineItems,
    beneficiariesReached: header.beneficiariesReached,
    unitLabel: header.unitLabel,
    notes: header.notes,
  });
}

async function main() {
  const chainId = String(network.config.chainId ?? 31337);
  const deploymentsPath = path.resolve(__dirname, "../../frontend/src/abi/deployments.json");
  if (!fs.existsSync(deploymentsPath)) {
    throw new Error("deployments.json not found. Run deploy:local first!");
  }
  const deployment = JSON.parse(fs.readFileSync(deploymentsPath, "utf-8"))[chainId];
  if (!deployment?.address || !deployment?.registryAddress || !deployment?.usdcAddress) {
    throw new Error(`Missing TrustFund v4 deployment for chainId ${chainId}`);
  }

  const [
    platformAdmin, // #0 Campaign & Statement Verifier, Pauser, Multisig #1
    organizer,     // #1 Charity Organizer
    donor1,        // #2 Donor 1 (Alice)
    donor2,        // #3 Donor 2 (Bob)
    redCross,      // #4 Local Red Cross Relief Unit
    school,        // #5 Ban X Primary School Board
    healthUnit,    // #6 Rural Health Outreach Unit
    waterGroup,    // #7 Highland Village Water Committee
    applicant,     // #8 Pending applicant (Mekong Rural Health Clinic)
    coAdmin,       // #9 Compliance Co-Admin: recipient KYC, Multisig #2
  ] = await ethers.getSigners();

  const registry = await ethers.getContractAt("RecipientRegistry", deployment.registryAddress);
  const trustFund = await ethers.getContractAt("TrustFund", deployment.address);
  const usdc = await ethers.getContractAt("MockUSDC", deployment.usdcAddress);

  const eth = ethers.parseEther;
  const usd = (v: string) => ethers.parseUnits(v, 6);
  const today = new Date(((await ethers.provider.getBlock("latest"))?.timestamp ?? 0) * 1000)
    .toISOString()
    .slice(0, 10);

  const signAndSubmitStatement = async (
    recipient: typeof redCross,
    campaignId: number,
    milestoneId: number,
    spentAmount: bigint,
    proof: StoredProof
  ) => {
    const m = (await trustFund.getCampaignMilestones(campaignId))[milestoneId];
    const deadline = BigInt(((await ethers.provider.getBlock("latest"))?.timestamp ?? 0) + 3600);
    const signature = await recipient.signTypedData(
      {
        name: "TrustFund",
        version: "4.0",
        chainId: Number(chainId),
        verifyingContract: deployment.address,
      },
      {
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
      },
      {
        campaignId: BigInt(campaignId),
        milestoneId: BigInt(milestoneId),
        statementRound: m.statementRound,
        recipient: recipient.address,
        disbursedAmount: m.disbursedAmount,
        spentAmount,
        statementHash: proof.hash,
        deadline,
      }
    );
    await (
      await trustFund
        .connect(recipient)
        .submitStatement(
          campaignId,
          milestoneId,
          spentAmount,
          proof.cid,
          proof.hash,
          deadline,
          signature
        )
    ).wait();
  };

  console.log(`Seeding TrustFund v4 at ${deployment.address}...`);

  // -------------------------------------------------------------------------
  // 1. Recipients (KYC by Compliance Co-Admin #9)
  // -------------------------------------------------------------------------
  const recipients = [
    {
      signer: redCross,
      orgName: "Local Red Cross Relief Unit",
      category: "Disaster Relief",
      registrationNumber: "DEMO-RC-041",
      jurisdiction: "Quang Tri Province, Vietnam",
      verifiedDocuments: ["Charitable organisation charter", "Provincial relief authorisation"],
    },
    {
      signer: school,
      orgName: "Ban X Primary School Board",
      category: "Education",
      registrationNumber: "DEMO-EDU-108",
      jurisdiction: "Highland commune, Quang Tri Province, Vietnam",
      verifiedDocuments: ["School establishment decision", "Principal appointment decision"],
    },
    {
      signer: healthUnit,
      orgName: "Rural Health Outreach Unit",
      category: "Healthcare",
      registrationNumber: "DEMO-MOH-215",
      jurisdiction: "Dak Lak Province, Vietnam",
      verifiedDocuments: ["Medical operating licence", "Provincial health department endorsement"],
    },
    {
      signer: waterGroup,
      orgName: "Highland Village Water Committee",
      category: "Clean Water",
      registrationNumber: "DEMO-WTR-077",
      jurisdiction: "Son La Province, Vietnam",
      verifiedDocuments: ["Commune decision establishing the committee", "Bank account confirmation"],
    },
  ];
  for (const r of recipients) {
    const { signer, category, ...kyc } = r;
    const doc = storeStructuredProof(`kyc-${kyc.registrationNumber.toLowerCase()}.json`, {
      type: "entity_kyc",
      ...kyc,
    });
    await (
      await registry
        .connect(coAdmin)
        .registerEntity(signer.address, kyc.orgName, category, doc.cid, doc.hash)
    ).wait();
  }

  const kycApplicant = storeStructuredProof("kyc-mekong-clinic-app.json", {
    type: "entity_kyc",
    orgName: "Mekong Rural Health Clinic",
    registrationNumber: "DEMO-MOH-882",
    jurisdiction: "Can Tho, Vietnam",
    verifiedDocuments: ["Clinic operating licence", "Local health department endorsement"],
  });
  await (
    await registry
      .connect(applicant)
      .applyForVerification(
        "Mekong Rural Health Clinic",
        "Healthcare",
        kycApplicant.cid,
        kycApplicant.hash
      )
  ).wait();

  interface SeedMilestone {
    title: string;
    description: string;
    amount: bigint;
    recipient: typeof redCross;
  }

  /** Creates a campaign and records every recipient's consent. Returns the campaign id. */
  const createCampaign = async (c: {
    title: string;
    description: string;
    category: string;
    token: string;
    location: string;
    targetBeneficiaries: string;
    summary: string;
    fundraisingDays: number;
    executionDays: number;
    milestones: SeedMilestone[];
    withConsent?: boolean;
  }): Promise<number> => {
    const isEth = c.token === ethers.ZeroAddress;
    const goal = c.milestones.reduce((sum, m) => sum + m.amount, 0n);
    const label = (v: bigint) =>
      isEth ? `${ethers.formatEther(v)} ETH` : `${ethers.formatUnits(v, 6)} USDC`;
    const proposal = storeStructuredProof("campaign-proposal.json", {
      type: "proposal",
      title: c.title,
      summary: c.summary,
      location: c.location,
      targetBeneficiaries: c.targetBeneficiaries,
      budgetBreakdown: c.milestones.map((m) => ({ item: m.title, estimated: label(m.amount) })),
    });
    await (
      await trustFund
        .connect(organizer)
        .createCampaign(
          "Vietnam Hope Foundation",
          c.title,
          c.description,
          c.category,
          proposal.cid,
          c.token,
          goal,
          c.fundraisingDays * DAY,
          c.executionDays * DAY,
          c.milestones.map((m) => ({
            title: m.title,
            description: m.description,
            amount: m.amount,
            recipient: m.recipient.address,
          }))
        )
    ).wait();
    const id = Number(await trustFund.campaignCount());
    if (c.withConsent !== false) {
      for (const [i, m] of c.milestones.entries()) {
        await (await trustFund.connect(m.recipient).acceptMilestoneAssignment(id, i)).wait();
      }
    }
    return id;
  };

  const approve = async (id: number, checks: string[], notes: string) => {
    const dd = storeStructuredProof(`campaign${id}-due-diligence.json`, {
      type: "due_diligence",
      reviewedBy: "TrustFund Screening Committee",
      checks: checks.map((label) => ({ label, passed: true })),
      notes,
    });
    await (await trustFund.connect(platformAdmin).approveCampaign(id, dd.cid, dd.hash)).wait();
  };

  // -------------------------------------------------------------------------
  // Campaign #1 (ETH): M1 paid and settled with an accepted statement; M2 is being voted on
  // -------------------------------------------------------------------------
  const c1 = await createCampaign({
    title: "Central Vietnam Flood Relief 2026 — Emergency Aid & School Reconstruction",
    description:
      "Donations stay in escrow. Each milestone goes straight to the recipient organisation, which must account for every invoice before the next milestone can open.",
    category: "Disaster Relief",
    token: ethers.ZeroAddress,
    location: "Quang Tri Province",
    targetBeneficiaries: "200 flood-affected households and 160 primary school students",
    summary:
      "Two milestones: the local Red Cross buys and hands out relief packages, then the school board repairs the roof and replaces damaged desks.",
    fundraisingDays: 14,
    executionDays: 90,
    milestones: [
      {
        title: "200 Emergency Food & Clean Water Packages",
        description: "The Red Cross unit buys the supplies and hands them to 200 listed households.",
        amount: eth("0.4"),
        recipient: redCross,
      },
      {
        title: "Ban X Primary School Roof & 40 Student Desks",
        description: "The school board hires a local builder, replaces the roof and buys desks.",
        amount: eth("0.6"),
        recipient: school,
      },
    ],
  });
  await approve(
    c1,
    [
      "Organizer identity and nonprofit registration checked",
      "Both recipients are active in the Recipient Registry",
      "Recipient consent recorded on-chain",
      "Unit prices compared with local market prices",
    ],
    "Both recipient organisations were contacted directly and their charters reviewed."
  );
  await (
    await trustFund.connect(donor1).donate(c1, "Hope families recover soon!", { value: eth("0.6") })
  ).wait();
  await (
    await trustFund
      .connect(donor2)
      .donate(c1, "For the children at Ban X Primary School.", { value: eth("0.4") })
  ).wait();

  const estimate1 = storeStructuredProof("campaign1-m1-estimate.json", {
    type: "estimate",
    estimateNumber: "EST-2026-001",
    recipient: "Local Red Cross Relief Unit",
    asset: "ETH",
    requestedAmount: "0.38",
    plannedAmount: "0.4",
    savingsNote: "A bulk discount on rice brings the request 0.02 ETH below the planned budget.",
    lineItems: [
      { description: "Rice, 5 kg bag", qty: 200, unitPrice: "0.0011", subtotal: "0.22" },
      { description: "Drinking water, 2 x 5 L bottles", qty: 200, unitPrice: "0.0005", subtotal: "0.1" },
      { description: "Soap and first-aid pack", qty: 200, unitPrice: "0.000225", subtotal: "0.045" },
      { description: "Boat hire to flooded hamlets", qty: 1, unitPrice: "0.015", subtotal: "0.015" },
    ],
  });
  await (
    await trustFund
      .connect(organizer)
      .requestMilestoneRelease(c1, 0, eth("0.38"), estimate1.cid, estimate1.hash)
  ).wait();
  await (await trustFund.connect(donor1).voteMilestone(c1, 0, true)).wait();
  await (await trustFund.connect(organizer).releaseMilestoneFunds(c1, 0)).wait();

  const statement1 = storeStatement(
    "campaign1-m1-statement.json",
    "ETH",
    today,
    "Local Red Cross Relief Unit",
    {
      receivedAmount: "0.38",
      totalSpent: "0.38",
      location: "Commune cultural centre, Quang Tri Province",
      beneficiariesReached: 200,
      unitLabel: "flood-affected households",
      notes: "Every household signed the handover list, which is kept at the commune office.",
    },
    [
      {
        description: "Rice, 5 kg bag x 200",
        docType: "e_invoice",
        sellerName: "Demo Rice Trading Co., Ltd",
        sellerTaxId: "3200000020",
        invoiceSerial: "1C26TRA",
        invoiceNumber: "00000412",
        amount: "0.22",
      },
      {
        description: "Drinking water, 5 L bottle x 400",
        docType: "e_invoice",
        sellerName: "Demo Pure Water JSC",
        sellerTaxId: "3200000013",
        invoiceSerial: "1C26TPW",
        invoiceNumber: "00001093",
        amount: "0.1",
      },
      {
        description: "Soap and first-aid pack x 200",
        docType: "e_invoice",
        sellerName: "Demo Medical Supplies Co., Ltd",
        sellerTaxId: "3110000033",
        invoiceSerial: "1C26TMS",
        invoiceNumber: "00000077",
        amount: "0.045",
      },
      {
        description: "Boat hire to flooded hamlets, 2 days",
        docType: "receipt",
        sellerName: "Local boat owner (no e-invoice)",
        invoiceNumber: "R-01",
        amount: "0.015",
      },
    ]
  );
  await signAndSubmitStatement(redCross, c1, 0, eth("0.38"), statement1);
  await (
    await trustFund
      .connect(platformAdmin)
      .reviewStatement(c1, 0, true, "4 documents checked; the total matches the payout.")
  ).wait();

  // Sample files for the Tamper Checker: the genuine statement and one with an inflated invoice
  fs.mkdirSync(SAMPLE_PROOF_DIR, { recursive: true });
  const statementText = fs.readFileSync(path.join(STORAGE_DIR, `${statement1.cid}.bin`), "utf-8");
  const tampered = statementText.replace('"amount": "0.22"', '"amount": "2.20"');
  if (tampered === statementText) throw new Error("Tampered sample was not produced");
  fs.writeFileSync(path.join(SAMPLE_PROOF_DIR, "milestone1-statement-original.json"), statementText);
  fs.writeFileSync(path.join(SAMPLE_PROOF_DIR, "milestone1-statement-TAMPERED.json"), tampered);

  const estimate2 = storeStructuredProof("campaign1-m2-estimate.json", {
    type: "estimate",
    estimateNumber: "EST-2026-002",
    recipient: "Ban X Primary School Board",
    asset: "ETH",
    requestedAmount: "0.6",
    plannedAmount: "0.6",
    lineItems: [
      { description: "Galvanised roofing sheet (m2)", qty: 180, unitPrice: "0.002", subtotal: "0.36" },
      { description: "Two-seat desk and bench set", qty: 20, unitPrice: "0.009", subtotal: "0.18" },
      { description: "Installation labour and mountain transport", qty: 1, unitPrice: "0.06", subtotal: "0.06" },
    ],
  });
  await (
    await trustFund
      .connect(organizer)
      .requestMilestoneRelease(c1, 1, eth("0.6"), estimate2.cid, estimate2.hash)
  ).wait();
  await (await trustFund.connect(donor2).voteMilestone(c1, 1, true)).wait();
  await (await trustFund.connect(platformAdmin).verifierEndorseMilestone(c1, 1)).wait();

  // -------------------------------------------------------------------------
  // Campaign #2 (ETH): fundraising, 25% funded
  // -------------------------------------------------------------------------
  const c2 = await createCampaign({
    title: "Clean Solar Water Purifiers for Highland Villages",
    description:
      "Five community solar water filtration stations, bought and maintained by the village water committee.",
    category: "Clean Water",
    token: ethers.ZeroAddress,
    location: "Son La Province",
    targetBeneficiaries: "350 highland residents",
    summary: "Five solar-powered filtration stations for 350 residents of remote villages.",
    fundraisingDays: 21,
    executionDays: 120,
    milestones: [
      {
        title: "5 Solar Filtration Units",
        description: "The water committee buys five certified solar filtration units.",
        amount: eth("1.2"),
        recipient: waterGroup,
      },
      {
        title: "Piping, Installation & Training",
        description: "The committee installs the stations and trains two caretakers per village.",
        amount: eth("0.8"),
        recipient: waterGroup,
      },
    ],
  });
  await approve(
    c2,
    ["Site water survey reviewed", "Recipient consent and quotations checked"],
    "Approved for public fundraising."
  );
  await (
    await trustFund
      .connect(donor1)
      .donate(c2, "Clean water changes everything!", { value: eth("0.5") })
  ).wait();

  // -------------------------------------------------------------------------
  // Campaign #3 (ETH): cancelled, donors can claim refunds
  // -------------------------------------------------------------------------
  const c3 = await createCampaign({
    title: "Mobile Medical Clinic Van — Northern Border",
    description:
      "Cancelled after the vehicle quotation was withdrawn. Donors can claim their full contribution back from escrow.",
    category: "Healthcare",
    token: ethers.ZeroAddress,
    location: "Tuyen Quang Province",
    targetBeneficiaries: "500 remote villagers",
    summary: "Fitting out a mobile diagnostic clinic van for remote border communes.",
    fundraisingDays: 10,
    executionDays: 60,
    milestones: [
      {
        title: "Medical Van Fit-out & Diagnostic Kits",
        description: "The health unit fits out the van and buys the diagnostic kits.",
        amount: eth("1.5"),
        recipient: healthUnit,
      },
    ],
  });
  await approve(c3, ["Initial recipient checks completed"], "Approved for fundraising.");
  await (
    await trustFund
      .connect(donor1)
      .donate(c3, "Supporting mobile healthcare", { value: eth("0.3") })
  ).wait();
  await (
    await trustFund.connect(donor2).donate(c3, "Wishing success", { value: eth("0.2") })
  ).wait();
  await (
    await trustFund
      .connect(platformAdmin)
      .cancelCampaign(c3, "The vehicle quotation was withdrawn; all donations are refundable.")
  ).wait();

  // -------------------------------------------------------------------------
  // Campaign #4 (ETH): pending, waiting for the recipient's consent, then approval
  // -------------------------------------------------------------------------
  await createCampaign({
    title: "Winter Coats & Textbooks for Ban X Students",
    description: "A warm coat and a full textbook set for each of the 160 students at Ban X Primary School.",
    category: "Education",
    token: ethers.ZeroAddress,
    location: "Quang Tri Province",
    targetBeneficiaries: "160 primary school students",
    summary: "160 winter coats and textbook sets, bought and handed out by the school board.",
    fundraisingDays: 30,
    executionDays: 60,
    milestones: [
      {
        title: "160 Winter Coats & Textbook Sets",
        description: "The school board buys the sets and hands them out class by class.",
        amount: eth("0.8"),
        recipient: school,
      },
    ],
    withConsent: false,
  });

  // -------------------------------------------------------------------------
  // Campaign #5 (USDC): fundraising, 60% funded
  // -------------------------------------------------------------------------
  await (await usdc.mint(donor1.address, usd("10000"))).wait();
  await (await usdc.mint(donor2.address, usd("10000"))).wait();
  const donateUsdc = async (donor: typeof donor1, id: number, amount: string, message: string) => {
    await (await usdc.connect(donor).approve(deployment.address, usd(amount))).wait();
    await (await trustFund.connect(donor).donateToken(id, usd(amount), message)).wait();
  };

  const c5 = await createCampaign({
    title: "Maternal Health Diagnostics — USDC Escrow",
    description:
      "Held in USDC, so equipment prices do not move with the ETH price between donation and payout.",
    category: "Healthcare",
    token: deployment.usdcAddress,
    location: "Dak Lak Province",
    targetBeneficiaries: "400 expectant mothers",
    summary: "A portable ultrasound unit and prenatal kits for commune health stations.",
    fundraisingDays: 21,
    executionDays: 90,
    milestones: [
      {
        title: "Portable Ultrasound Unit",
        description: "The health unit buys and installs one portable ultrasound unit.",
        amount: usd("1200"),
        recipient: healthUnit,
      },
      {
        title: "Sterilisation & Prenatal Kits",
        description: "The health unit buys the kits and distributes them to commune stations.",
        amount: usd("800"),
        recipient: healthUnit,
      },
    ],
  });
  await approve(
    c5,
    ["USDC address matches the registry allowlist", "Recipient consent and medical licence checked"],
    "Approved for stablecoin fundraising."
  );
  await donateUsdc(donor1, c5, "1200", "For safer births in the highlands.");

  // -------------------------------------------------------------------------
  // Campaign #6 (USDC): fully funded, M1 paid, statement filed and WAITING FOR REVIEW
  // -------------------------------------------------------------------------
  const c6 = await createCampaign({
    title: "School Kitchen & Meals for Ban X Boarding Students",
    description:
      "A working kitchen first, then one term of lunches. The second milestone opens only after the kitchen spending has been accepted.",
    category: "Education",
    token: deployment.usdcAddress,
    location: "Quang Tri Province",
    targetBeneficiaries: "60 boarding students",
    summary: "Kitchen equipment and one term of hot lunches for 60 boarding students.",
    fundraisingDays: 21,
    executionDays: 90,
    milestones: [
      {
        title: "School Kitchen Equipment",
        description: "The school board buys stoves, a rice steamer, a refrigerator and shelves.",
        amount: usd("900"),
        recipient: school,
      },
      {
        title: "One Term of Hot Lunches",
        description: "The school board buys food weekly for 60 boarding students.",
        amount: usd("600"),
        recipient: school,
      },
    ],
  });
  await approve(
    c6,
    ["Kitchen quotations compared", "Recipient consent recorded on-chain"],
    "Approved for stablecoin fundraising."
  );
  await donateUsdc(donor1, c6, "900", "Hot lunches matter.");
  await donateUsdc(donor2, c6, "600", "Good luck to the school!");

  const estimate6 = storeStructuredProof("campaign6-m1-estimate.json", {
    type: "estimate",
    estimateNumber: "EST-2026-006",
    recipient: "Ban X Primary School Board",
    asset: "USDC",
    requestedAmount: "880",
    plannedAmount: "900",
    lineItems: [
      { description: "Gas stove and rice steamer", qty: 2, unitPrice: "260", subtotal: "520" },
      { description: "Refrigerator, 300 L", qty: 1, unitPrice: "280", subtotal: "280" },
      { description: "Storage shelves made by a local carpenter", qty: 1, unitPrice: "80", subtotal: "80" },
    ],
  });
  await (
    await trustFund
      .connect(organizer)
      .requestMilestoneRelease(c6, 0, usd("880"), estimate6.cid, estimate6.hash)
  ).wait();
  await (await trustFund.connect(donor1).voteMilestone(c6, 0, true)).wait();
  await (await trustFund.connect(organizer).releaseMilestoneFunds(c6, 0)).wait();

  const statement6 = storeStatement(
    "campaign6-m1-statement.json",
    "USDC",
    today,
    "Ban X Primary School Board",
    {
      receivedAmount: "880",
      totalSpent: "868.5",
      location: "Ban X Primary School, Quang Tri Province",
      beneficiariesReached: 60,
      unitLabel: "boarding students",
      notes: "The refrigerator cost less than quoted. 11.50 USDC was not spent.",
    },
    [
      {
        description: "Gas stove and rice steamer x 2",
        docType: "e_invoice",
        sellerName: "Demo Kitchen Equipment Co., Ltd",
        sellerTaxId: "0100000060",
        invoiceSerial: "1C26TKE",
        invoiceNumber: "00000358",
        amount: "520",
      },
      {
        description: "Refrigerator, 300 L",
        docType: "e_invoice",
        sellerName: "Demo Home Appliances JSC",
        sellerTaxId: "5500000049",
        invoiceSerial: "1C26THA",
        invoiceNumber: "00002214",
        amount: "268.5",
      },
      {
        description: "Storage shelves",
        docType: "receipt",
        sellerName: "Local carpenter (no e-invoice)",
        invoiceNumber: "R-02",
        amount: "80",
      },
    ]
  );
  await signAndSubmitStatement(school, c6, 0, usd("868.5"), statement6);

  console.log("\n====================================================");
  console.log("TrustFund v4 seeded successfully!");
  console.log("  Structured proofs and invoice PDFs: storage/proofs/");
  console.log("  Campaign #1: ETH  — M1 paid 0.38 ETH to #4, statement accepted; M2 voting");
  console.log("  Campaign #2: ETH  — fundraising, 25% funded");
  console.log("  Campaign #3: ETH  — cancelled, 0.5 ETH refundable");
  console.log("  Campaign #4: ETH  — pending: #5 consents, then #0 approves");
  console.log("  Campaign #5: USDC — fundraising, 1,200 / 2,000 USDC");
  console.log("  Campaign #6: USDC — M1 paid 880 USDC to #5, statement WAITING for #0 to review");
  console.log("  Pending registry application: account #8 (review as #9)");
  console.log("====================================================");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
