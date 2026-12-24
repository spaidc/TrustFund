import * as crypto from "crypto";

/** Where a document was stored, and the SHA-256 that goes on-chain. */
export interface StoredProof {
  cid: string;
  hash: string;
}

export type StoreFile = (
  fileName: string,
  content: Buffer,
  mimeType: string
) => Promise<StoredProof>;

export type Asset = "ETH" | "USDC";

// Illustrative rates, used only to show the VND amount printed on the sample invoices.
const VND_PER_UNIT: Record<Asset, number> = { ETH: 80_000_000, USDC: 26_000 };

export const sha256Hex = (content: Buffer): string =>
  "0x" + crypto.createHash("sha256").update(content).digest("hex");

export function storeJson(
  store: StoreFile,
  fileName: string,
  payload: unknown
): Promise<StoredProof> {
  return store(fileName, Buffer.from(JSON.stringify(payload, null, 2), "utf-8"), "application/json");
}

/** Minimal one-page PDF, so every sample invoice line has a real file to open and hash. */
export function buildPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const text = lines.map((l, i) => `${i === 0 ? "" : "T* "}(${esc(l)}) Tj`).join("\n");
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

export interface SampleInvoice {
  description: string;
  docType: "e_invoice" | "receipt";
  sellerName: string;
  // The sample tax IDs all fail the official check digit, so none can belong to a real company.
  sellerTaxId?: string;
  invoiceSerial?: string;
  invoiceNumber: string;
  amount: string;
  /** Leaves the line without a file, to show a statement that gets returned. */
  withoutFile?: boolean;
}

export interface StatementHeader {
  receivedAmount: string;
  totalSpent: string;
  location: string;
  beneficiariesReached: number;
  unitLabel: string;
  notes: string;
}

/** Builds a statement whose lines each carry a PDF; the file hashes sit inside the hashed JSON. */
export async function storeStatement(
  store: StoreFile,
  fileName: string,
  asset: Asset,
  invoiceDate: string,
  buyer: string,
  header: StatementHeader,
  invoices: SampleInvoice[]
): Promise<StoredProof> {
  const lineItems = [];
  for (const inv of invoices) {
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
    const stored = inv.withoutFile ? null : await store(name, pdf, "application/pdf");
    lineItems.push({
      description: inv.description,
      docType: inv.docType,
      sellerName: inv.sellerName,
      sellerTaxId: inv.sellerTaxId ?? "",
      invoiceSerial: inv.invoiceSerial ?? "",
      invoiceNumber: inv.invoiceNumber,
      invoiceDate,
      amount: inv.amount,
      amountVnd,
      ...(stored ? { attachment: { cid: stored.cid, sha256: stored.hash, name } } : {}),
    });
  }
  return storeJson(store, fileName, {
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

const recipientField = [
  { name: "campaignId", type: "uint256" },
  { name: "milestoneId", type: "uint256" },
];

/** EIP-712 types signed by recipients; they must match the typehashes in TrustFundLib.sol. */
export const CONSENT_TYPES = {
  MilestoneConsent: [
    ...recipientField,
    { name: "recipient", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

export const STATEMENT_TYPES = {
  ExpenseStatement: [
    ...recipientField,
    { name: "statementRound", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "disbursedAmount", type: "uint256" },
    { name: "spentAmount", type: "uint256" },
    { name: "statementHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
};

export const eip712Domain = (chainId: number, verifyingContract: string) => ({
  name: "TrustFund",
  version: "4.0",
  chainId,
  verifyingContract,
});
