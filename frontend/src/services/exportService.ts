import { ethers } from "ethers";
import {
  AuditEvent,
  CAMPAIGN_STATUS_META,
  CampaignData,
  DonationData,
  ExpenseStatementProof,
  MILESTONE_STATUS_META,
  MilestoneData,
} from "../types/charity";
import { formatDateTime, getAssetDecimals, getAssetSymbol } from "../utils/format";
import { LedgerRow, StatementTotals } from "../utils/statement";
import { fetchProofJson } from "./ipfsService";

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Exact, unrounded amount without a unit, so exported columns can be summed. */
function exact(amount: bigint, token?: string): string {
  return ethers.formatUnits(amount, getAssetDecimals(token)).replace(/\.0$/, "");
}

function escapeCsv(val: string | number): string {
  let str = String(val ?? "");
  // Keep leading zeros in tax IDs and invoice numbers when the file is opened in Excel
  if (typeof val === "string" && /^(0\d+|\d{12,})$/.test(str)) return `"=""${str}"""`;
  // Donor notes are free text: stop spreadsheets from running them as formulas
  if (typeof val === "string" && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function downloadCsv(rows: Array<Array<string | number>>, fileName: string) {
  // The BOM makes Excel read Vietnamese names as UTF-8
  const csv = "\uFEFF" + rows.map((r) => r.map(escapeCsv).join(",")).join("\r\n");
  triggerDownload(csv, fileName, "text/csv;charset=utf-8;");
}

/** Fund statement (sao ke): escrow ledger, plus one row per invoice behind each payout. */
export async function exportFundStatementCSV(params: {
  campaign: CampaignData;
  milestones: MilestoneData[];
  ledger: LedgerRow[];
}) {
  const { campaign, milestones, ledger } = params;
  const symbol = getAssetSymbol(campaign.token);
  const rows: Array<Array<string | number>> = [
    ["Campaign", `#${campaign.id} ${campaign.title}`],
    ["Asset", symbol],
    [],
    ["Date", "Description", `In (${symbol})`, `Out (${symbol})`, `Balance (${symbol})`, "Transaction"],
    ...ledger.map((r) => [
      formatDateTime(r.timestamp),
      r.description,
      r.moneyIn > 0n ? exact(r.moneyIn, campaign.token) : "",
      r.moneyOut > 0n ? exact(r.moneyOut, campaign.token) : "",
      exact(r.balance, campaign.token),
      r.txHash,
    ]),
    [],
    [
      "Milestone",
      "Recipient",
      "Statement status",
      "Item",
      "Document",
      "Seller",
      "Seller tax ID",
      "Invoice serial",
      "Invoice number",
      "Invoice date",
      `Amount (${symbol})`,
      "Amount (VND)",
    ],
  ];
  for (const m of milestones) {
    if (!m.statementCID) continue;
    const statement = await fetchProofJson<ExpenseStatementProof>(m.statementCID);
    if (statement?.type !== "expense_statement") continue;
    for (const li of statement.lineItems) {
      rows.push([
        m.id + 1,
        m.recipientName,
        MILESTONE_STATUS_META[m.status].label,
        li.description,
        li.docType === "e_invoice" ? "E-invoice" : "Receipt",
        li.sellerName,
        li.sellerTaxId,
        li.invoiceSerial,
        li.invoiceNumber,
        li.invoiceDate,
        li.amount,
        li.amountVnd ?? "",
      ]);
    }
  }
  downloadCsv(rows, `trustfund-campaign-${campaign.id}-statement.csv`);
}

export function exportAuditStatementJSON(params: {
  contractAddress: string;
  chainId: number;
  campaign?: CampaignData;
  totals?: StatementTotals;
  milestones?: MilestoneData[];
  donations?: DonationData[];
  events: AuditEvent[];
}) {
  const token = params.campaign?.token;
  const amt = (v: bigint) => exact(v, token);
  const payload = {
    generatedAt: new Date().toISOString(),
    source: "TrustFund on-chain records",
    networkChainId: params.chainId,
    contractAddress: params.contractAddress,
    campaign: params.campaign
      ? {
          id: params.campaign.id,
          title: params.campaign.title,
          organizer: params.campaign.organizer,
          organizerName: params.campaign.organizerName,
          status: CAMPAIGN_STATUS_META[params.campaign.status].label,
          asset: getAssetSymbol(token),
          goal: amt(params.campaign.goalAmount),
          raised: amt(params.campaign.raisedAmount),
          paidToRecipients: amt(params.campaign.disbursedAmount),
          refunded: amt(params.campaign.refundedAmount),
          accountedFor: params.totals ? amt(params.totals.accounted) : undefined,
          inEscrow: params.totals ? amt(params.totals.inEscrow) : undefined,
        }
      : "All campaigns",
    milestones: params.milestones?.map((m) => ({
      milestoneId: m.id,
      title: m.title,
      recipient: m.recipient,
      recipientName: m.recipientName,
      budget: amt(m.amount),
      paid: amt(m.disbursedAmount),
      reportedSpent: amt(m.spentAmount),
      status: MILESTONE_STATUS_META[m.status].label,
      estimateCID: m.requestProofCID,
      estimateHash: m.requestProofHash,
      statementCID: m.statementCID,
      statementHash: m.statementHash,
      reviewNote: m.reviewNote,
    })),
    donations: params.donations?.map((d) => ({
      donationId: d.donationId,
      campaignId: d.campaignId,
      donor: d.donor,
      amount: amt(d.amount),
      timestamp: formatDateTime(d.timestamp),
      message: d.message,
    })),
    onChainEventLogs: params.events.map((e) => ({
      event: e.eventName,
      campaignId: e.campaignId,
      actor: e.actor,
      amount: e.amount ?? "",
      summary: e.summary,
      txHash: e.txHash,
      blockNumber: e.blockNumber,
      timestamp: formatDateTime(e.timestamp),
    })),
  };

  const name = params.campaign
    ? `trustfund-campaign-${params.campaign.id}-audit.json`
    : `trustfund-global-audit.json`;
  triggerDownload(JSON.stringify(payload, null, 2), name, "application/json");
}

export function exportAuditLogCSV(events: AuditEvent[], filePrefix = "trustfund-audit") {
  downloadCsv(
    [
      ["Block", "Time", "Event", "Campaign", "Actor", "Amount", "Summary", "Transaction"],
      ...events.map((e) => [
        e.blockNumber,
        formatDateTime(e.timestamp),
        e.eventName,
        e.campaignId,
        e.actor,
        e.amount ?? "",
        e.summary,
        e.txHash,
      ]),
    ],
    `${filePrefix}.csv`
  );
}
