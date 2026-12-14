import {
  AuditEvent,
  CAMPAIGN_STATUS_META,
  CampaignData,
  DonationData,
  MILESTONE_STATUS_META,
  MilestoneData,
} from "../types/charity";
import { formatDateTime, formatEth } from "../utils/format";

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

function escapeCsv(val: string | number): string {
  const str = String(val ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAuditStatementJSON(params: {
  contractAddress: string;
  chainId: number;
  campaign?: CampaignData;
  milestones?: MilestoneData[];
  donations?: DonationData[];
  events: AuditEvent[];
}) {
  const payload = {
    generatedAt: new Date().toISOString(),
    source: "TrustFund On-Chain Verifiable Audit Statement",
    networkChainId: params.chainId,
    contractAddress: params.contractAddress,
    campaign: params.campaign
      ? {
          id: params.campaign.id,
          title: params.campaign.title,
          organizer: params.campaign.organizer,
          organizerName: params.campaign.organizerName,
          status: CAMPAIGN_STATUS_META[params.campaign.status].label,
          goalEth: formatEth(params.campaign.goalAmount),
          raisedEth: formatEth(params.campaign.raisedAmount),
          disbursedEth: formatEth(params.campaign.disbursedAmount),
          refundedEth: formatEth(params.campaign.refundedAmount),
          escrowRemainingEth: formatEth(
            params.campaign.raisedAmount -
              params.campaign.disbursedAmount -
              params.campaign.refundedAmount
          ),
        }
      : "Global Multi-Campaign Audit",
    milestones: params.milestones?.map((m) => ({
      milestoneId: m.id,
      title: m.title,
      amountEth: formatEth(m.amount),
      recipient: m.recipient,
      recipientName: m.recipientName,
      status: MILESTONE_STATUS_META[m.status].label,
      requestProofCID: m.requestProofCID,
      requestProofHash: m.requestProofHash,
      deliveryProofCID: m.deliveryProofCID,
      deliveryProofHash: m.deliveryProofHash,
    })),
    donations: params.donations?.map((d) => ({
      donationId: d.donationId,
      campaignId: d.campaignId,
      donor: d.donor,
      amountEth: formatEth(d.amount),
      timestamp: formatDateTime(d.timestamp),
      message: d.message,
    })),
    onChainEventLogs: params.events.map((e) => ({
      event: e.eventName,
      campaignId: e.campaignId,
      actor: e.actor,
      amountEth: e.amountEth ?? "",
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

export function exportAuditStatementCSV(events: AuditEvent[], filePrefix = "trustfund-audit") {
  const headers = [
    "BlockNumber",
    "Timestamp",
    "EventType",
    "CampaignID",
    "ActorAddress",
    "AmountETH",
    "Summary",
    "TransactionHash",
  ];
  const rows = events.map((e) =>
    [
      e.blockNumber,
      formatDateTime(e.timestamp),
      e.eventName,
      e.campaignId,
      e.actor,
      e.amountEth ?? "",
      e.summary,
      e.txHash,
    ]
      .map(escapeCsv)
      .join(",")
  );

  const csv = [headers.join(","), ...rows].join("\n");
  triggerDownload(csv, `${filePrefix}.csv`, "text/csv;charset=utf-8;");
}
