import { ethers } from "ethers";
import {
  AuditEvent,
  CampaignData,
  CampaignMetaData,
  ExpenseLineItem,
  MilestoneData,
  MilestoneStatus,
} from "../types/charity";
import { getAssetDecimals, shortAddress } from "./format";

export const TAX_PORTAL_URL = "https://hoadondientu.gdt.gov.vn/";

// Vietnamese tax codes: 10 digits, 10 digits + "-" + 3-digit branch, or a 12-digit personal ID
const TAX_ID_PATTERN = /^\d{10}(-\d{3})?$|^\d{12}$/;

/** Exact decimal string -> smallest unit, or null when it is not a plain decimal number. */
export function toUnits(value: string, token?: string): bigint | null {
  const decimals = getAssetDecimals(token);
  const v = value.trim();
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  if ((v.split(".")[1]?.length ?? 0) > decimals) return null;
  return ethers.parseUnits(v, decimals);
}

/** Exact sum of decimal strings. Null if any entry is not a valid amount. */
export function sumAmounts(values: string[], token?: string): bigint | null {
  let sum = 0n;
  for (const v of values) {
    const units = toUnits(v, token);
    if (units === null) return null;
    sum += units;
  }
  return sum;
}

/** First problem found in the invoice lines, or null when they are complete. */
export function findLineProblem(lines: ExpenseLineItem[], token?: string): string | null {
  if (lines.length === 0) return "Add at least one invoice or receipt.";
  const seen = new Set<string>();
  for (const [i, line] of lines.entries()) {
    const at = `Line ${i + 1}`;
    if (!line.description.trim()) return `${at}: describe what was bought.`;
    if (!line.sellerName.trim()) return `${at}: enter the seller's name.`;
    if (!line.invoiceNumber.trim()) return `${at}: enter the invoice or receipt number.`;
    if (!line.invoiceDate) return `${at}: enter the invoice date.`;
    if (line.docType === "e_invoice") {
      if (!TAX_ID_PATTERN.test(line.sellerTaxId.trim())) {
        return `${at}: the seller tax ID must be 10 digits, 10 digits plus "-001", or 12 digits.`;
      }
      if (!line.invoiceSerial.trim()) return `${at}: enter the invoice serial.`;
      const key = `${line.sellerTaxId.trim()}|${line.invoiceSerial.trim()}|${line.invoiceNumber.trim()}`;
      if (seen.has(key)) return `${at}: this invoice is already listed.`;
      seen.add(key);
    }
    const units = toUnits(line.amount, token);
    if (units === null || units === 0n) return `${at}: enter an amount above zero.`;
  }
  return null;
}

const PAID_STATUSES = [
  MilestoneStatus.Disbursed,
  MilestoneStatus.Reported,
  MilestoneStatus.Confirmed,
  MilestoneStatus.Disputed,
  MilestoneStatus.Unconfirmed,
];

export function isPaid(m: MilestoneData): boolean {
  return PAID_STATUSES.includes(m.status) && m.disbursedAmount > 0n;
}

export interface StatementTotals {
  received: bigint;
  paid: bigint;
  /** Backed by a statement that was accepted */
  accounted: bigint;
  /** Paid out, but no accepted statement yet */
  pending: bigint;
  /** Accepted statements that reported less than was paid */
  unspent: bigint;
  refunded: bigint;
  inEscrow: bigint;
}

export function computeStatementTotals(
  campaign: CampaignData,
  milestones: MilestoneData[],
  meta?: CampaignMetaData
): StatementTotals {
  let accounted = 0n;
  let pending = 0n;
  let unspent = 0n;
  for (const m of milestones) {
    if (!isPaid(m)) continue;
    if (m.status === MilestoneStatus.Confirmed) {
      accounted += m.spentAmount;
      unspent += m.disbursedAmount - m.spentAmount;
    } else {
      pending += m.disbursedAmount;
    }
  }
  const refunded = campaign.refundedAmount + (meta?.sweptAmount ?? 0n);
  return {
    received: campaign.raisedAmount,
    paid: campaign.disbursedAmount,
    accounted,
    pending,
    unspent,
    refunded,
    inEscrow: campaign.raisedAmount - campaign.disbursedAmount - refunded,
  };
}

export interface LedgerRow {
  id: string;
  kind: "donation" | "payout" | "refund" | "sweep";
  timestamp: number;
  description: string;
  moneyIn: bigint;
  moneyOut: bigint;
  balance: bigint;
  txHash: string;
  milestoneId?: number;
}

/** Bank-statement view of the campaign escrow: every movement of money, oldest first. */
export function buildLedger(
  events: AuditEvent[],
  milestones: MilestoneData[],
  nameOf: (address: string) => string | null
): LedgerRow[] {
  const label = (address: string) => {
    const name = nameOf(address);
    return name ? `${name} (${shortAddress(address)})` : shortAddress(address);
  };
  let balance = 0n;
  const rows: LedgerRow[] = [];
  // Events arrive newest first
  for (const ev of [...events].reverse()) {
    if (ev.rawAmount === undefined) continue;
    let kind: LedgerRow["kind"];
    let description: string;
    let milestoneId: number | undefined;
    switch (ev.eventName) {
      case "DonationReceived":
        kind = "donation";
        description = `Donation from ${label(ev.actor)}`;
        break;
      case "FundsDisbursed": {
        kind = "payout";
        milestoneId = Number(ev.extra?.milestoneId);
        const m = milestones[milestoneId];
        description = `Milestone ${milestoneId + 1} paid to ${m?.recipientName ?? shortAddress(ev.actor)}`;
        break;
      }
      case "RefundClaimed":
        kind = "refund";
        description = `Refund to ${label(ev.actor)}`;
        break;
      case "UnclaimedFundsSwept":
        kind = "sweep";
        description = `Unclaimed refunds moved to ${shortAddress(ev.actor)} after the 90-day window`;
        break;
      default:
        continue;
    }
    const moneyIn = kind === "donation" ? ev.rawAmount : 0n;
    const moneyOut = kind === "donation" ? 0n : ev.rawAmount;
    balance += moneyIn - moneyOut;
    rows.push({
      id: ev.id,
      kind,
      timestamp: ev.timestamp,
      description,
      moneyIn,
      moneyOut,
      balance,
      txHash: ev.txHash,
      milestoneId,
    });
  }
  return rows;
}
