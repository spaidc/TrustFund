import React from "react";
import { Link } from "react-router-dom";
import { Award, CheckCircle2, Clock, Lock, RotateCcw, ArrowUpRight } from "lucide-react";
import {
  CAMPAIGN_STATUS_META,
  CampaignData,
  CampaignStatus,
  DonationData,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
  getCampaignStatusLabel,
} from "../types/charity";
import { formatAsset, formatDateTime, getAssetSymbol, shortAddress } from "../utils/format";
import {
  computeDonorAccountPosition,
  computeExpectedMilestonePayout,
} from "../utils/accounting";
import { isPaid } from "../utils/statement";

interface DonationPassportCardProps {
  donation: DonationData;
  campaign: CampaignData;
  milestones: MilestoneData[];
  claimedRefund?: boolean;
  donorName?: string | null;
}

export const DonationPassportCard: React.FC<DonationPassportCardProps> = ({
  donation,
  campaign,
  milestones,
  claimedRefund = false,
  donorName,
}) => {
  const symbol = getAssetSymbol(campaign.token);
  const fmt = (v: bigint) => `${formatAsset(v, campaign.token)} ${symbol}`;
  const raised = campaign.raisedAmount;
  const shareRatio =
    raised > 0n ? Number((donation.amount * 10000n) / raised) / 100 : 0;

  // B1 Fix: Per-wallet claimed refund state instead of prorating campaign.refundedAmount
  const { disbursed: myDisbursed, refunded: myRefunded, escrow: myEscrow } =
    computeDonorAccountPosition(campaign, donation.amount, claimedRefund);

  // Paid milestones use the real split. Unpaid ones are measured against the goal until it is
  // reached, so the shares never add up to more than the donation itself.
  const closed =
    campaign.status === CampaignStatus.Cancelled || campaign.status === CampaignStatus.Failed;
  const planBase = raised > campaign.goalAmount ? raised : campaign.goalAmount;
  const shareLabel = (ms: MilestoneData): string => {
    const paid = isPaid(ms);
    const base = paid ? raised : planBase;
    if (base === 0n || (!paid && closed)) return "Not paid";
    const share =
      (computeExpectedMilestonePayout(campaign, milestones, ms) * donation.amount) / base;
    return paid ? fmt(share) : `Up to ${fmt(share)}`;
  };

  const statusMeta = CAMPAIGN_STATUS_META[campaign.status];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-emerald-200" />
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-100">
              On-Chain Donation Receipt
            </span>
          </div>
          <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-xs font-bold">
            Donation #{donation.donationId}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <div className="text-2xl font-bold">{fmt(donation.amount)}</div>
            <div className="text-xs text-emerald-100 mt-0.5">
              Donor:{" "}
              {donorName && <strong className="text-white mr-1">{donorName}</strong>}
              <span className="font-mono">({shortAddress(donation.donor, 6)})</span> &bull;{" "}
              {formatDateTime(donation.timestamp)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-sm font-bold">{shareRatio.toFixed(1)}% of Campaign Pool</div>
            <div className="text-[11px] text-emerald-100">Proportional Pool Share</div>
          </div>
        </div>
      </div>

      <div className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <div className="text-xs text-slate-500">Campaign #{campaign.id}</div>
            <Link
              to={`/campaign/${campaign.id}`}
              className="text-sm font-bold text-slate-900 hover:text-emerald-600 inline-flex items-center gap-1"
            >
              {campaign.title}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
          >
            {getCampaignStatusLabel(campaign)}
          </span>
        </div>

        {donation.message && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs italic text-slate-600">
            &ldquo;{donation.message}&rdquo;
          </div>
        )}

        <div className="grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
            <div className="text-[11px] font-medium text-emerald-700">To Recipients</div>
            <div className="text-sm font-bold text-emerald-900 mt-0.5">
              {fmt(myDisbursed)}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5">
            <div className="text-[11px] font-medium text-amber-700">In Escrow</div>
            <div className="text-sm font-bold text-amber-900 mt-0.5">
              {fmt(myEscrow)}
            </div>
          </div>
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5">
            <div className="text-[11px] font-medium text-rose-700">Refunded</div>
            <div className="text-sm font-bold text-rose-900 mt-0.5">
              {fmt(myRefunded)}
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Your share of each milestone
            </span>
          </div>
          <div className="space-y-2">
            {milestones.map((ms) => {
              const meta = MILESTONE_STATUS_META[ms.status];
              return (
                <div
                  key={ms.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-800">
                      M{ms.id + 1}: {ms.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Recipient: <strong>{ms.recipientName}</strong>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-slate-900">
                      {shareLabel(ms)}
                    </div>
                    <span
                      className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                    >
                      {ms.status === MilestoneStatus.Confirmed ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : ms.status === MilestoneStatus.Locked ? (
                        <Lock className="h-3 w-3" />
                      ) : (
                        <Clock className="h-3 w-3" />
                      )}
                      {meta.label}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {myRefunded > 0n && (
          <div className="flex items-center gap-1.5 text-xs text-rose-700 font-medium">
            <RotateCcw className="h-3.5 w-3.5" />
            You have claimed {fmt(myRefunded)} back from escrow.
          </div>
        )}
      </div>
    </div>
  );
};
