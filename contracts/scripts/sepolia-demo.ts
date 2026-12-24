/**
 * Runs one complete campaign on Sepolia and writes the evidence to docs/sepolia/:
 * donate -> estimate -> vote -> pay the recipient -> expense statement -> review -> refund.
 *
 * Every transaction and document is journaled in evidence.json, so a run that stops halfway
 * (network error, no test ETH left) continues where it stopped when started again.
 *
 * `npm run sepolia:rehearse` runs the same steps on the local node, without IPFS.
 */
import { ethers, network } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { TransactionReceipt, TransactionRequest } from "ethers";
import * as fs from "fs";
import * as path from "path";
import {
  CONSENT_TYPES,
  STATEMENT_TYPES,
  SampleInvoice,
  StatementHeader,
  StoreFile,
  StoredProof,
  eip712Domain,
  sha256Hex,
  storeJson,
  storeStatement,
} from "./lib/documents";
import { broadcast, isLocal, retry, sleep, waitForReceipt } from "./lib/tx";
import { Evidence, writeReport } from "./lib/sepolia-report";

const REPO = path.resolve(__dirname, "../..");
const OUT_DIR = isLocal
  ? path.join(REPO, "storage/sepolia-rehearsal")
  : path.join(REPO, "docs/sepolia");
const DOC_DIR = path.join(OUT_DIR, "documents");
const EVIDENCE_PATH = path.join(OUT_DIR, "evidence.json");
const PINATA_JWT = (process.env.PINATA_JWT || "").trim();
const DAY = 24 * 60 * 60;

const Status = { Disbursed: 3n, Reported: 7n };
const usd = (v: string) => ethers.parseUnits(v, 6);

async function pinToIpfs(fileName: string, content: Buffer, mimeType: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(content)], { type: mimeType }), fileName);
  form.append("pinataMetadata", JSON.stringify({ name: `trustfund-demo-${fileName}` }));
  const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
    method: "POST",
    headers: { Authorization: `Bearer ${PINATA_JWT}` },
    body: form,
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new Error(`Pinata refused ${fileName} (HTTP ${res.status}): ${detail}`);
  }
  return ((await res.json()) as { IpfsHash: string }).IpfsHash;
}

async function main() {
  const chainId = Number(network.config.chainId);
  if (!isLocal && !PINATA_JWT) {
    throw new Error("PINATA_JWT is missing, so nobody could open the documents. Set it first.");
  }
  const deployment = JSON.parse(
    fs.readFileSync(path.join(REPO, "frontend/src/abi/deployments.json"), "utf-8")
  )[String(chainId)];
  if (!deployment?.address) throw new Error(`Deploy the contracts to ${network.name} first.`);

  const s = await ethers.getSigners();
  const [verifier, organizer, alice, bob, relief, school] = s;
  const kycVerifier = s[9];
  const relayer = s[12];
  const trustFund = await ethers.getContractAt("TrustFund", deployment.address);
  const registry = await ethers.getContractAt("RecipientRegistry", deployment.registryAddress);
  const usdc = await ethers.getContractAt("MockUSDC", deployment.usdcAddress);

  // --------------------------------------------------------------------- journal
  fs.mkdirSync(DOC_DIR, { recursive: true });
  let evidence: Evidence = {
    chainId,
    deployment,
    wallets: {},
    campaignId: 0,
    date: "",
    documents: {},
    steps: [],
    results: {},
  };
  if (fs.existsSync(EVIDENCE_PATH)) {
    const saved = JSON.parse(fs.readFileSync(EVIDENCE_PATH, "utf-8")) as Evidence;
    // A new deployment starts a new journal
    if (saved.deployment?.address === deployment.address) evidence = saved;
  }
  const save = () => fs.writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + "\n");
  evidence.wallets = {
    "Campaign & Statement Verifier": verifier.address,
    "Recipient KYC Verifier": kycVerifier.address,
    Organizer: organizer.address,
    "Donor Alice": alice.address,
    "Donor Bob": bob.address,
    "Recipient 1: Quang Tri Relief Team (Demo)": relief.address,
    "Recipient 2: Ban X Primary School Board (Demo)": school.address,
    "Gas relayer": relayer.address,
  };
  // The invoices keep one date even if the run continues on another day
  evidence.date ||= new Date().toISOString().slice(0, 10);
  save();

  /** Sends a transaction once. A finished step is skipped; an unmined one is waited for. */
  const step = async (
    key: string,
    title: string,
    signer: HardhatEthersSigner,
    build: () => Promise<TransactionRequest>
  ): Promise<TransactionReceipt> => {
    let entry = evidence.steps.find((e) => e.key === key);
    if (entry?.block) return waitForReceipt(entry.hash);
    if (entry && !(await ethers.provider.getTransaction(entry.hash))) {
      // The network dropped it, so it has to be sent again
      evidence.steps.splice(evidence.steps.indexOf(entry), 1);
      entry = undefined;
    }
    if (!entry) {
      const hash = await broadcast(signer, title, build);
      entry = { key, title, from: signer.address, hash };
      evidence.steps.push(entry);
      save();
    }
    const receipt = await waitForReceipt(entry.hash);
    const block = await retry("block time", async () => {
      const b = await ethers.provider.getBlock(receipt.blockNumber);
      if (!b) throw new Error("block not available yet");
      return b;
    });
    entry.block = receipt.blockNumber;
    entry.time = new Date(block.timestamp * 1000).toISOString();
    entry.gasUsed = receipt.gasUsed.toString();
    entry.feeEth = ethers.formatEther(receipt.gasUsed * receipt.gasPrice);
    save();
    console.log(`  [${evidence.steps.length}] ${title}  ${entry.hash}`);
    return receipt;
  };

  const store: StoreFile = async (fileName, content, mimeType) => {
    const hash = sha256Hex(content);
    const known = evidence.documents[fileName];
    if (known?.hash === hash) return known;
    const cid = isLocal ? `proof-${hash.slice(2, 18)}` : await pinToIpfs(fileName, content, mimeType);
    fs.writeFileSync(path.join(DOC_DIR, fileName), content);
    evidence.documents[fileName] = { cid, hash };
    save();
    return { cid, hash };
  };

  // --------------------------------------------------------------------- setup
  console.log(`TrustFund ${deployment.address} on ${network.name}`);
  const feeData = await ethers.provider.getFeeData();
  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice ?? 0n;
  // Enough for about 4M gas per wallet at twice the current price, and at least 0.001 ETH
  const floor = ethers.parseEther("0.001");
  const allowance = gasPrice * 8_000_000n > floor ? gasPrice * 8_000_000n : floor;
  for (const [name, w] of Object.entries({ organizer, alice, bob, kycVerifier, relayer })) {
    const started = evidence.steps.some((e) => e.key === `fund-${name}`);
    if (!started && (await ethers.provider.getBalance(w.address)) >= allowance) continue;
    await step(`fund-${name}`, `Send gas money to ${name}`, verifier, async () => ({
      to: w.address,
      value: allowance,
    }));
  }

  const recipients = [
    {
      wallet: relief,
      name: "Quang Tri Relief Team (Demo)",
      category: "Disaster Relief",
      file: "kyc-recipient-1.json",
      registrationNumber: "DEMO-RELIEF-041",
      verifiedDocuments: ["Sample organisation charter", "Sample relief authorisation"],
    },
    {
      wallet: school,
      name: "Ban X Primary School Board (Demo)",
      category: "Education",
      file: "kyc-recipient-2.json",
      registrationNumber: "DEMO-EDU-108",
      verifiedDocuments: ["Sample establishment decision", "Sample principal appointment"],
    },
  ];
  for (const [i, r] of recipients.entries()) {
    const doc = await storeJson(store, r.file, {
      type: "entity_kyc",
      orgName: r.name,
      registrationNumber: r.registrationNumber,
      jurisdiction: "Quang Tri Province, Vietnam",
      verifiedDocuments: r.verifiedDocuments,
    });
    await step(`kyc-${i + 1}`, `KYC verifier registers recipient ${i + 1}`, kycVerifier, () =>
      registry.registerEntity.populateTransaction(r.wallet.address, r.name, r.category, doc.cid, doc.hash)
    );
  }

  // --------------------------------------------------------------------- campaign
  const plan = [
    {
      title: "200 Emergency Food & Clean Water Packages",
      description: "The relief team buys the supplies and hands them to 200 listed households.",
      amount: "400",
    },
    {
      title: "Ban X Primary School Roof & Student Desks",
      description: "The school board hires a local builder, replaces the roof and buys desks.",
      amount: "600",
    },
  ];
  const title = "Central Vietnam Flood Relief — Sepolia Demonstration";
  const proposal = await storeJson(store, "campaign-proposal.json", {
    type: "proposal",
    title,
    summary: "Relief packages for 200 households, then a new roof and desks for a primary school.",
    location: "Quang Tri Province",
    targetBeneficiaries: "200 flood-affected households and 160 primary school students",
    budgetBreakdown: plan.map((m) => ({ item: m.title, estimated: `${m.amount} USDC` })),
  });
  const created = await step("create", "Organizer creates the campaign", organizer, () =>
    trustFund.createCampaign.populateTransaction(
      "TrustFund Demo Organizer",
      title,
      "A course demonstration with test tokens. Each payout goes straight to the recipient, which accounts for every invoice before the next milestone opens.",
      "Disaster Relief",
      proposal.cid,
      deployment.usdcAddress,
      usd("1000"),
      14 * DAY,
      90 * DAY,
      plan.map((m, i) => ({
        title: m.title,
        description: m.description,
        amount: usd(m.amount),
        recipient: recipients[i].wallet.address,
      }))
    )
  );
  const createdLog = created.logs
    .filter((l) => l.address.toLowerCase() === deployment.address.toLowerCase())
    .map((l) => trustFund.interface.parseLog({ topics: [...l.topics], data: l.data }))
    .find((l) => l?.name === "CampaignCreated");
  if (!createdLog) throw new Error("CampaignCreated event not found");
  const id = Number(createdLog.args.campaignId);
  evidence.campaignId = id;
  save();

  const domain = eip712Domain(chainId, deployment.address);
  // Far enough ahead that a resumed run can still use the signature it is about to make
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + (isLocal ? 365 * DAY : DAY));

  for (const [i, r] of recipients.entries()) {
    await step(
      `consent-${i + 1}`,
      `Recipient ${i + 1} accepts by signature; the relayer pays the gas`,
      relayer,
      async () => {
        const until = deadline();
        const signature = await r.wallet.signTypedData(domain, CONSENT_TYPES, {
          campaignId: id,
          milestoneId: i,
          recipient: r.wallet.address,
          deadline: until,
        });
        return trustFund.acceptMilestoneAssignmentBySig.populateTransaction(id, i, until, signature);
      }
    );
  }

  const dueDiligence = await storeJson(store, "campaign-due-diligence.json", {
    type: "due_diligence",
    reviewedBy: "TrustFund Screening Committee (Demo)",
    checks: [
      "Both recipients are active in the Recipient Registry",
      "Recipient consent recorded on-chain",
      "USDC address matches the registry allowlist",
    ].map((label) => ({ label, passed: true })),
    notes: "Demonstration review with sample documents.",
  });
  await step("approve", "Verifier approves the campaign", verifier, () =>
    trustFund.approveCampaign.populateTransaction(id, dueDiligence.cid, dueDiligence.hash)
  );

  // --------------------------------------------------------------------- donations
  for (const [key, name, donor, amount, message] of [
    ["alice", "Alice", alice, "600", "Hope families recover soon!"],
    ["bob", "Bob", bob, "400", "For the children at Ban X Primary School."],
  ] as const) {
    await step(`mint-${key}`, `${name} gets test USDC`, donor, () =>
      usdc.mint.populateTransaction(donor.address, usd(amount))
    );
    await step(`allow-${key}`, `${name} allows the escrow to take ${amount} USDC`, donor, () =>
      usdc.approve.populateTransaction(deployment.address, usd(amount))
    );
    await step(`donate-${key}`, `${name} donates ${amount} USDC`, donor, () =>
      trustFund.donateToken.populateTransaction(id, usd(amount), message)
    );
  }

  // --------------------------------------------------------------------- milestones
  /** Throws until the RPC server shows the expected state; `broadcast` retries. */
  const milestoneWhen = async (index: number, status: bigint, round?: bigint) => {
    const m = (await trustFund.getCampaignMilestones(id))[index];
    if (m.status !== status) throw new Error(`status is ${m.status}, expected ${status}`);
    if (round !== undefined && m.statementRound !== round) {
      throw new Error(`statement round is ${m.statementRound}, expected ${round}`);
    }
    return m;
  };

  const payMilestone = async (index: number, amount: string, estimate: StoredProof) => {
    const n = index + 1;
    await step(`request-${n}`, `Organizer submits the milestone ${n} estimate (${amount} USDC)`, organizer, () =>
      trustFund.requestMilestoneRelease.populateTransaction(id, index, usd(amount), estimate.cid, estimate.hash)
    );
    await step(`endorse-${n}`, `Verifier endorses the milestone ${n} estimate`, verifier, () =>
      trustFund.verifierEndorseMilestone.populateTransaction(id, index)
    );
    // Bob first: Alice's 60% passes the 50% threshold and closes the vote
    await step(`vote-bob-${n}`, `Bob (40%) approves milestone ${n}`, bob, () =>
      trustFund.voteMilestone.populateTransaction(id, index, true)
    );
    await step(`vote-alice-${n}`, `Alice (60%) approves milestone ${n}; the vote passes`, alice, () =>
      trustFund.voteMilestone.populateTransaction(id, index, true)
    );
    await step(`pay-${n}`, `Escrow pays ${amount} USDC straight to recipient ${n}`, organizer, () =>
      trustFund.releaseMilestoneFunds.populateTransaction(id, index)
    );
  };

  const fileStatement = async (
    index: number,
    round: number,
    title: string,
    spent: string,
    header: Omit<StatementHeader, "receivedAmount" | "totalSpent">,
    invoices: SampleInvoice[]
  ) => {
    const n = index + 1;
    const r = recipients[index];
    const doc = await storeStatement(
      store,
      `milestone-${n}-statement-round-${round}.json`,
      "USDC",
      evidence.date,
      r.name,
      { ...header, receivedAmount: spent, totalSpent: spent },
      invoices
    );
    await step(`statement-${n}-${round}`, title, relayer, async () => {
      const m = await milestoneWhen(index, Status.Disbursed, BigInt(round));
      const until = deadline();
      const signature = await r.wallet.signTypedData(domain, STATEMENT_TYPES, {
        campaignId: id,
        milestoneId: index,
        statementRound: m.statementRound,
        recipient: r.wallet.address,
        disbursedAmount: m.disbursedAmount,
        spentAmount: usd(spent),
        statementHash: doc.hash,
        deadline: until,
      });
      return trustFund.submitStatement.populateTransaction(
        id, index, usd(spent), doc.cid, doc.hash, until, signature
      );
    });
  };

  // Milestone 1: paid 20 USDC under budget; the first statement is returned, the second accepted
  const estimate1 = await storeJson(store, "milestone-1-estimate.json", {
    type: "estimate",
    estimateNumber: "EST-SEP-001",
    recipient: recipients[0].name,
    asset: "USDC",
    requestedAmount: "380",
    plannedAmount: "400",
    savingsNote: "A bulk discount on rice brings the request 20 USDC below the planned budget.",
    lineItems: [
      { description: "Rice, 5 kg bag", qty: 200, unitPrice: "1.1", subtotal: "220" },
      { description: "Drinking water, 2 x 5 L bottles", qty: 200, unitPrice: "0.5", subtotal: "100" },
      { description: "Soap and first-aid pack", qty: 200, unitPrice: "0.225", subtotal: "45" },
      { description: "Boat hire to flooded hamlets", qty: 1, unitPrice: "15", subtotal: "15" },
    ],
  });
  await payMilestone(0, "380", estimate1);

  const invoices1 = (receiptAttached: boolean): SampleInvoice[] => [
    {
      description: "Rice, 5 kg bag x 200",
      docType: "e_invoice",
      sellerName: "Demo Rice Trading Co., Ltd",
      sellerTaxId: "3200000020",
      invoiceSerial: "1C26TRA",
      invoiceNumber: "00000412",
      amount: "220",
    },
    {
      description: "Drinking water, 5 L bottle x 400",
      docType: "e_invoice",
      sellerName: "Demo Pure Water JSC",
      sellerTaxId: "3200000013",
      invoiceSerial: "1C26TPW",
      invoiceNumber: "00001093",
      amount: "100",
    },
    {
      description: "Soap and first-aid pack x 200",
      docType: "e_invoice",
      sellerName: "Demo Medical Supplies Co., Ltd",
      sellerTaxId: "3110000033",
      invoiceSerial: "1C26TMS",
      invoiceNumber: "00000077",
      amount: "45",
    },
    {
      description: "Boat hire to flooded hamlets, 2 days",
      docType: "receipt",
      sellerName: "Local boat owner (no e-invoice)",
      invoiceNumber: "R-01",
      amount: "15",
      withoutFile: !receiptAttached,
    },
  ];
  const header1 = {
    location: "Commune cultural centre, Quang Tri Province",
    beneficiariesReached: 200,
    unitLabel: "flood-affected households",
  };
  await fileStatement(
    0, 1, "Recipient 1 files its expense statement without gas", "380",
    { ...header1, notes: "The boat owner's receipt will follow." },
    invoices1(false)
  );
  await step("return-1", "Verifier returns it: one receipt has no file", verifier, async () => {
    await milestoneWhen(0, Status.Reported);
    return trustFund.reviewStatement.populateTransaction(
      id, 0, false, "Receipt R-01 has no file attached. Please attach it and file again."
    );
  });
  await fileStatement(
    0, 2, "Recipient 1 files a corrected statement", "380",
    { ...header1, notes: "Receipt R-01 is now attached. Every household signed the handover list." },
    invoices1(true)
  );
  await step("accept-1", "Verifier accepts it; milestone 2 unlocks", verifier, async () => {
    await milestoneWhen(0, Status.Reported);
    return trustFund.reviewStatement.populateTransaction(
      id, 0, true, "4 documents checked; the total matches the payout."
    );
  });

  // Milestone 2: the full amount is paid and accounted for
  const estimate2 = await storeJson(store, "milestone-2-estimate.json", {
    type: "estimate",
    estimateNumber: "EST-SEP-002",
    recipient: recipients[1].name,
    asset: "USDC",
    requestedAmount: "600",
    plannedAmount: "600",
    lineItems: [
      { description: "Galvanised roofing sheet (m2)", qty: 180, unitPrice: "2", subtotal: "360" },
      { description: "Two-seat desk and bench set", qty: 20, unitPrice: "9", subtotal: "180" },
      { description: "Installation labour", qty: 1, unitPrice: "60", subtotal: "60" },
    ],
  });
  await payMilestone(1, "600", estimate2);
  await fileStatement(
    1, 1, "Recipient 2 files its expense statement without gas", "600",
    {
      location: "Ban X Primary School, Quang Tri Province",
      beneficiariesReached: 160,
      unitLabel: "primary school students",
      notes: "The roof was finished and the desks are in use.",
    },
    [
      {
        description: "Galvanised roofing sheet, 180 m2",
        docType: "e_invoice",
        sellerName: "Demo Building Materials JSC",
        sellerTaxId: "3200000020",
        invoiceSerial: "1C26TBM",
        invoiceNumber: "00000531",
        amount: "360",
      },
      {
        description: "Two-seat desk and bench set x 20",
        docType: "e_invoice",
        sellerName: "Demo School Furniture Co., Ltd",
        sellerTaxId: "3110000033",
        invoiceSerial: "1C26TSF",
        invoiceNumber: "00000218",
        amount: "180",
      },
      {
        description: "Installation labour",
        docType: "receipt",
        sellerName: "Local builder (no e-invoice)",
        invoiceNumber: "R-02",
        amount: "60",
      },
    ]
  );
  await step("accept-2", "Verifier accepts it; the campaign is complete", verifier, async () => {
    await milestoneWhen(1, Status.Reported);
    return trustFund.reviewStatement.populateTransaction(
      id, 1, true, "3 documents checked; the total matches the payout."
    );
  });

  // --------------------------------------------------------------------- refunds
  await step("refund-alice", "Alice claims her share of the unspent 20 USDC", alice, () =>
    trustFund.claimRefund.populateTransaction(id)
  );
  await step("refund-bob", "Bob claims his share of the unspent 20 USDC", bob, () =>
    trustFund.claimRefund.populateTransaction(id)
  );

  // --------------------------------------------------------------------- final state, read back
  await sleep(isLocal ? 0 : 6000);
  const expect = async (name: string, read: () => Promise<bigint | string>, wanted: bigint | string) => {
    const got = await retry(name, async () => {
      const value = await read();
      if (String(value).toLowerCase() !== String(wanted).toLowerCase()) {
        throw new Error(`got ${value}, expected ${wanted}`);
      }
      return value;
    });
    evidence.results[name] = String(got);
    console.log(`  check: ${name} = ${got}`);
  };
  const usdcOf = (a: string) => usdc.balanceOf(a);
  if (!isLocal) {
    await expect("Escrow balance (USDC units)", () => usdcOf(deployment.address), 0n);
    await expect("Recipient 1 balance (USDC units)", () => usdcOf(relief.address), usd("380"));
    await expect("Recipient 2 balance (USDC units)", () => usdcOf(school.address), usd("600"));
    await expect("Alice's refund (USDC units)", () => usdcOf(alice.address), usd("12"));
    await expect("Bob's refund (USDC units)", () => usdcOf(bob.address), usd("8"));
    for (const [i, r] of recipients.entries()) {
      await expect(`Recipient ${i + 1} ETH balance (never needed gas)`, () => ethers.provider.getBalance(r.wallet.address), 0n);
    }
  }
  for (const [i, file] of [
    "milestone-1-statement-round-2.json",
    "milestone-2-statement-round-1.json",
  ].entries()) {
    await expect(
      `Milestone ${i + 1} statement hash on-chain`,
      async () => (await trustFund.getCampaignMilestones(id))[i].statementHash,
      sha256Hex(fs.readFileSync(path.join(DOC_DIR, file)))
    );
  }
  save();
  writeReport(evidence, path.join(OUT_DIR, "README.md"));
  const total = evidence.steps.reduce((sum, e) => sum + ethers.parseEther(e.feeEth ?? "0"), 0n);
  console.log(`Done: ${evidence.steps.length} transactions, ${ethers.formatEther(total)} ETH in fees.`);
  console.log(`Evidence: ${path.join(OUT_DIR, "README.md")}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
