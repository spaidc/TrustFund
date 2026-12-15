import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bell, Plus, Send, Upload, Wallet } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
} from "../services/contractService";
import {
  CAMPAIGN_STATUS_META,
  CampaignData,
  CampaignStatus,
  MilestoneData,
  MilestoneStatus,
} from "../types/charity";
import {
  formatAsset,
  formatEth,
  getAssetSymbol,
  isTokenCampaign,
} from "../utils/format";
import { SegmentedProgressBar } from "../components/SegmentedProgressBar";

export const OrganizerDashboardPage: React.FC = () => {
  const { account, readContract, isConnected, connectWallet, refreshTick } = useWeb3();

  const [myCampaigns, setMyCampaigns] = useState<CampaignData[]>([]);
  const [milestonesMap, setMilestonesMap] = useState<Record<number, MilestoneData[]>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !account) {
        setMyCampaigns([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const all = await fetchAllCampaigns(readContract);
        const mine = all.filter(
          (c) => c.organizer.toLowerCase() === account.toLowerCase()
        );
        const msMap = await fetchAllMilestonesByCampaign(readContract, mine);
        if (!active) return;
        setMyCampaigns(mine);
        setMilestonesMap(msMap);
      } catch (err) {
        console.error(err);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [readContract, account, refreshTick]);

  const stats = useMemo(() => {
    let totalRaisedEth = 0n;
    let totalDisbursedEth = 0n;
    let totalRaisedUsdc = 0n;
    let totalDisbursedUsdc = 0n;
    let pendingReview = 0;
    const actionItems: Array<{
      campaign: CampaignData;
      milestone: MilestoneData;
      type: "request" | "release";
    }> = [];

    for (const c of myCampaigns) {
      if (isTokenCampaign(c.token)) {
        totalRaisedUsdc += c.raisedAmount;
        totalDisbursedUsdc += c.disbursedAmount;
      } else {
        totalRaisedEth += c.raisedAmount;
        totalDisbursedEth += c.disbursedAmount;
      }
      if (c.status === CampaignStatus.Pending) pendingReview++;

      if (c.status === CampaignStatus.Active) {
        const availableEscrow =
          c.raisedAmount > c.disbursedAmount ? c.raisedAmount - c.disbursedAmount : 0n;
        const msList = milestonesMap[c.id] || [];
        const hasVoting = msList.some((m) => m.status === MilestoneStatus.Voting);
        const goalMet = c.raisedAmount >= c.goalAmount;

        for (const ms of msList) {
          const prevDisbursed = msList
            .slice(0, ms.id)
            .every(
              (prev) =>
                prev.status === MilestoneStatus.Disbursed ||
                prev.status === MilestoneStatus.Confirmed
            );
          if (ms.status === MilestoneStatus.Approved) {
            actionItems.push({ campaign: c, milestone: ms, type: "release" });
          } else if (
            goalMet &&
            !hasVoting &&
            prevDisbursed &&
            ms.status === MilestoneStatus.Locked &&
            availableEscrow >= ms.amount
          ) {
            actionItems.push({ campaign: c, milestone: ms, type: "request" });
          }
        }
      }
    }

    return {
      totalRaisedEth,
      totalDisbursedEth,
      totalRaisedUsdc,
      totalDisbursedUsdc,
      pendingReview,
      actionItems,
    };
  }, [myCampaigns, milestonesMap]);

  const fmtUsdc = (v: bigint) => formatAsset(v, "0x0000000000000000000000000000000000000001");

  if (!isConnected) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-3">
        <h1 className="text-xl font-bold text-slate-900">Charity Organizer Console</h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Connect your organization&rsquo;s wallet to manage fundraising campaigns, submit
          milestone invoices, and release donor-approved funds to recipients.
        </p>
        <button
          onClick={connectWallet}
          className="mt-2 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
        >
          <Wallet className="h-4 w-4" /> Connect Wallet
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            My Charity Campaigns
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage campaigns created by your organization, upload invoices, and trigger direct recipient payouts.
          </p>
        </div>
        <Link
          to="/create"
          className="inline-flex items-center gap-1.5 self-start rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" /> New Campaign
        </Link>
      </div>

      {/* Organizer-Scoped Metrics ONLY */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Raised by My Org</div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {formatEth(stats.totalRaisedEth)}{" "}
            <span className="text-sm font-medium text-slate-400">ETH</span>
          </div>
          {stats.totalRaisedUsdc > 0n && (
            <div className="mt-0.5 text-xs font-bold text-sky-700">
              + {fmtUsdc(stats.totalRaisedUsdc)} USDC
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Sent to Recipients</div>
          <div className="mt-2 text-2xl font-bold text-emerald-600">
            {formatEth(stats.totalDisbursedEth)}{" "}
            <span className="text-sm font-medium text-emerald-400">ETH</span>
          </div>
          {stats.totalDisbursedUsdc > 0n && (
            <div className="mt-0.5 text-xs font-bold text-emerald-700">
              + {fmtUsdc(stats.totalDisbursedUsdc)} USDC
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Awaiting Verification</div>
          <div className="mt-2 text-2xl font-bold text-amber-600">
            {stats.pendingReview}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Ready for Action</div>
          <div className="mt-2 text-2xl font-bold text-indigo-600">
            {stats.actionItems.length}
          </div>
        </div>
      </div>

      {/* Action Queue */}
      {stats.actionItems.length > 0 && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
            <Bell className="h-4 w-4 text-indigo-600" />
            Milestones Ready for Next Step
          </div>
          <div className="space-y-2">
            {stats.actionItems.map(({ campaign, milestone, type }) => (
              <div
                key={`${campaign.id}-${milestone.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-indigo-100 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2 text-slate-700">
                  {type === "release" ? (
                    <Send className="h-4 w-4 text-sky-600 shrink-0" />
                  ) : (
                    <Upload className="h-4 w-4 text-indigo-600 shrink-0" />
                  )}
                  <span>
                    <strong>{campaign.title}</strong> — Milestone #{milestone.id + 1} (
                    {formatAsset(milestone.amount, campaign.token)}{" "}
                    {getAssetSymbol(campaign.token)} to {milestone.recipientName}){" "}
                    {type === "release"
                      ? "is approved by donors and ready to disburse!"
                      : "has sufficient escrow funds — submit invoice to open voting."}
                  </span>
                </div>
                <Link
                  to={`/campaign/${campaign.id}`}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white ${
                    type === "release"
                      ? "bg-sky-600 hover:bg-sky-700"
                      : "bg-indigo-600 hover:bg-indigo-700"
                  }`}
                >
                  {type === "release" ? "Release Funds" : "Submit Invoice"}
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* List of My Campaigns */}
      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-white border border-slate-200" />
      ) : myCampaigns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center space-y-3">
          <p className="text-sm font-medium text-slate-600">
            Your wallet has not launched any campaigns yet.
          </p>
          <Link
            to="/create"
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" /> Create Your First Campaign
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {myCampaigns.map((c) => {
            const meta = CAMPAIGN_STATUS_META[c.status];
            const msList = milestonesMap[c.id] || [];
            return (
              <div
                key={c.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                        {meta.label}
                      </span>
                      <span className="text-xs text-slate-400">
                        #{c.id} &bull; {c.category}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-base font-bold text-slate-900">{c.title}</h3>
                  </div>
                  <Link
                    to={`/campaign/${c.id}`}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Manage Milestones <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <SegmentedProgressBar
                  raisedAmount={c.raisedAmount}
                  goalAmount={c.goalAmount}
                  disbursedAmount={c.disbursedAmount}
                  refundedAmount={c.refundedAmount}
                  milestones={msList}
                  token={c.token}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
