import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Compass,
  ReceiptText,
  RotateCcw,
  User,
  Vote,
  Wallet,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
} from "../services/contractService";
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
import {
  formatAsset,
  formatDateTime,
  formatEth,
  getAssetSymbol,
  isTokenCampaign,
  shortAddress,
} from "../utils/format";
import { chainNow } from "../utils/clock";
import { computeDonorAccountPosition } from "../utils/accounting";
import { SegmentedProgressBar } from "../components/SegmentedProgressBar";
import { DonationPassportCard } from "../components/DonationPassportCard";

interface SupportedCampaignEntry {
  campaign: CampaignData;
  milestones: MilestoneData[];
  myContribution: bigint;
  myRefundable: bigint;
  claimedRefund: boolean;
  votingWeightPct: number;
  pendingVotes: MilestoneData[];
  openStatements: MilestoneData[];
}

export const MyDonationsPage: React.FC = () => {
  const {
    account,
    readContract,
    isConnected,
    connectWallet,
    refreshTick,
    myUsername,
    getDisplayName,
    updateMyUsername,
  } = useWeb3();

  const [tab, setTab] = useState<"campaigns" | "receipts">("campaigns");
  const [supported, setSupported] = useState<SupportedCampaignEntry[]>([]);
  const [myDonations, setMyDonations] = useState<DonationData[]>([]);
  const [loading, setLoading] = useState(true);
  const [nameInput, setNameInput] = useState<string>(myUsername || "");
  const [savingName, setSavingName] = useState<boolean>(false);
  const [nameSaved, setNameSaved] = useState<boolean>(false);
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    setNameInput(myUsername || "");
  }, [myUsername, account]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingName(true);
    setNameError(null);
    setNameSaved(false);
    try {
      await updateMyUsername(nameInput);
      setNameSaved(true);
      setTimeout(() => setNameSaved(false), 2500);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : "Failed to save display name");
    } finally {
      setSavingName(false);
    }
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !account) {
        setSupported([]);
        setMyDonations([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [allCampaigns, rawMyDonations] = await Promise.all([
          fetchAllCampaigns(readContract),
          readContract.getDonorDonations(account),
        ]);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mappedDonations: DonationData[] = rawMyDonations
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((d: any) => ({
            donationId: Number(d.donationId),
            campaignId: Number(d.campaignId),
            donor: d.donor,
            amount: BigInt(d.amount),
            timestamp: Number(d.timestamp),
            message: d.message,
          }))
          .reverse();

        const contributedIds = new Set(mappedDonations.map((d) => d.campaignId));
        const myCampaigns = allCampaigns.filter((c) => contributedIds.has(c.id));
        const msMap = await fetchAllMilestonesByCampaign(readContract, myCampaigns);

        const entries: SupportedCampaignEntry[] = await Promise.all(
          myCampaigns.map(async (c) => {
            const [contribRaw, refundableRaw, claimedRaw] = await Promise.all([
              readContract.donorContributions(c.id, account),
              readContract.getRefundableAmount(c.id, account),
              readContract.hasClaimedRefund(c.id, account),
            ]);
            const myContribution = BigInt(contribRaw);
            const myRefundable = BigInt(refundableRaw);
            const claimedRefund = Boolean(claimedRaw);
            const milestones = msMap[c.id] || [];

            const votingMilestones = milestones.filter(
              (m) =>
                c.status === CampaignStatus.Active && m.status === MilestoneStatus.Voting
            );
            const voteStates = await Promise.all(
              votingMilestones.map(async (m) => {
                const [voted, snapWeight] = await Promise.all([
                  readContract.hasVoted(c.id, m.id, m.voteRound, account),
                  readContract.getSnapshotWeight(c.id, m.id, account),
                ]);
                return !voted && BigInt(snapWeight) > 0n;
              })
            );
            const pendingVotes = votingMilestones.filter((_, i) => voteStates[i]);
            const openStatements = milestones.filter(
              (m) =>
                c.status === CampaignStatus.Active &&
                m.status === MilestoneStatus.Reported &&
                m.reviewDeadline > chainNow()
            );
            const votingWeightPct =
              c.raisedAmount > 0n
                ? Number((myContribution * 10000n) / c.raisedAmount) / 100
                : 0;

            return {
              campaign: c,
              milestones,
              myContribution,
              myRefundable,
              claimedRefund,
              votingWeightPct,
              pendingVotes,
              openStatements,
            };
          })
        );

        if (!active) return;
        setMyDonations(mappedDonations);
        setSupported(entries);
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

  // B1 Fix: Accurate personal position using per-wallet `claimedRefund`, separated by ETH vs USDC
  const personalStats = useMemo(() => {
    let ethDonated = 0n;
    let ethPaidOut = 0n;
    let ethInEscrow = 0n;
    let ethRefunded = 0n;
    let usdcDonated = 0n;
    let usdcPaidOut = 0n;
    let usdcInEscrow = 0n;
    let usdcRefunded = 0n;
    let actionCount = 0;

    for (const item of supported) {
      const pos = computeDonorAccountPosition(
        item.campaign,
        item.myContribution,
        item.claimedRefund
      );
      if (isTokenCampaign(item.campaign.token)) {
        usdcDonated += item.myContribution;
        usdcPaidOut += pos.disbursed;
        usdcInEscrow += pos.escrow;
        usdcRefunded += pos.refunded;
      } else {
        ethDonated += item.myContribution;
        ethPaidOut += pos.disbursed;
        ethInEscrow += pos.escrow;
        ethRefunded += pos.refunded;
      }
      actionCount +=
        item.pendingVotes.length +
        item.openStatements.length +
        (item.myRefundable > 0n ? 1 : 0);
    }

    return {
      ethDonated,
      ethPaidOut,
      ethInEscrow,
      ethRefunded,
      usdcDonated,
      usdcPaidOut,
      usdcInEscrow,
      usdcRefunded,
      actionCount,
    };
  }, [supported]);

  const formatUsdc = (v: bigint) => formatAsset(v, "0x0000000000000000000000000000000000000001");

  const campaignMap = useMemo(() => {
    const map: Record<
      number,
      { campaign: CampaignData; milestones: MilestoneData[]; claimedRefund: boolean }
    > = {};
    supported.forEach((s) => {
      map[s.campaign.id] = {
        campaign: s.campaign,
        milestones: s.milestones,
        claimedRefund: s.claimedRefund,
      };
    });
    return map;
  }, [supported]);

  if (!isConnected) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-3">
        <h1 className="text-xl font-bold text-slate-900">Your Personal Giving Dashboard</h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Connect your Donor wallet to track the real-time progress of campaigns you support,
          vote on milestone releases, and view your donation receipts.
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
            My Contributions
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track the exact status of your donations, upcoming milestone votes, and receipts.
          </p>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Compass className="h-3.5 w-3.5 text-emerald-600" />
          Explore More Causes
        </Link>
      </div>

      {/* Donor Profile Display Name Card */}
      <form
        onSubmit={handleSaveName}
        className="rounded-2xl border border-slate-200/80 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-emerald-700 shrink-0">
            <User className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900">
              Donor Display Name / Nickname
            </div>
            <div className="text-[11px] text-slate-500">
              Shown alongside your wallet address{" "}
              <span className="font-mono text-slate-700">{shortAddress(account || "", 6)}</span>{" "}
              on campaign supporter lists &amp; donation passports.
            </div>
            {nameError && <div className="text-[11px] text-rose-600 mt-1">{nameError}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            type="text"
            maxLength={40}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Set your display name..."
            className="w-52 rounded-xl border border-slate-200 px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingName}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
          >
            {savingName ? (
              "Saving..."
            ) : nameSaved ? (
              <>
                <Check className="h-3.5 w-3.5" /> Saved
              </>
            ) : (
              "Save Name"
            )}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">My Total Donated</div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {personalStats.ethDonated > 0n || personalStats.usdcDonated === 0n ? (
              <>
                {formatEth(personalStats.ethDonated)}{" "}
                <span className="text-sm font-medium text-slate-400">ETH</span>
              </>
            ) : (
              <>
                {formatUsdc(personalStats.usdcDonated)}{" "}
                <span className="text-sm font-medium text-sky-500">USDC</span>
              </>
            )}
          </div>
          {personalStats.ethDonated > 0n && personalStats.usdcDonated > 0n && (
            <div className="text-xs font-bold text-sky-700 mt-0.5">
              + {formatUsdc(personalStats.usdcDonated)} USDC
            </div>
          )}
          <div className="mt-1 text-[11px] text-slate-400">
            {personalStats.ethRefunded > 0n || personalStats.usdcRefunded > 0n
              ? `Refunded: ${
                  personalStats.ethRefunded > 0n
                    ? `${formatEth(personalStats.ethRefunded)} ETH`
                    : ""
                }${
                  personalStats.ethRefunded > 0n && personalStats.usdcRefunded > 0n ? " + " : ""
                }${
                  personalStats.usdcRefunded > 0n
                    ? `${formatUsdc(personalStats.usdcRefunded)} USDC`
                    : ""
                }`
              : `Across ${supported.length} campaign${supported.length === 1 ? "" : "s"}`}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Reached Recipients</div>
          <div className="mt-2 text-2xl font-bold text-emerald-600">
            {personalStats.ethPaidOut > 0n || personalStats.usdcPaidOut === 0n ? (
              <>
                {formatEth(personalStats.ethPaidOut)}{" "}
                <span className="text-sm font-medium text-emerald-400">ETH</span>
              </>
            ) : (
              <>
                {formatUsdc(personalStats.usdcPaidOut)}{" "}
                <span className="text-sm font-medium text-emerald-400">USDC</span>
              </>
            )}
          </div>
          {personalStats.ethPaidOut > 0n && personalStats.usdcPaidOut > 0n && (
            <div className="text-xs font-bold text-emerald-700 mt-0.5">
              + {formatUsdc(personalStats.usdcPaidOut)} USDC
            </div>
          )}
          <div className="mt-1 text-[11px] text-slate-400">Your share disbursed</div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Protected in Escrow</div>
          <div className="mt-2 text-2xl font-bold text-amber-600">
            {personalStats.ethInEscrow > 0n || personalStats.usdcInEscrow === 0n ? (
              <>
                {formatEth(personalStats.ethInEscrow)}{" "}
                <span className="text-sm font-medium text-amber-400">ETH</span>
              </>
            ) : (
              <>
                {formatUsdc(personalStats.usdcInEscrow)}{" "}
                <span className="text-sm font-medium text-amber-400">USDC</span>
              </>
            )}
          </div>
          {personalStats.ethInEscrow > 0n && personalStats.usdcInEscrow > 0n && (
            <div className="text-xs font-bold text-amber-700 mt-0.5">
              + {formatUsdc(personalStats.usdcInEscrow)} USDC
            </div>
          )}
          <div className="mt-1 text-[11px] text-slate-400">Awaiting milestone approval</div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Action Required</div>
          <div
            className={`mt-2 text-2xl font-bold ${
              personalStats.actionCount > 0 ? "text-indigo-600" : "text-slate-900"
            }`}
          >
            {personalStats.actionCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {personalStats.actionCount > 0 ? "Votes, statements or refunds" : "All caught up"}
          </div>
        </div>
      </div>

      {personalStats.actionCount > 0 && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
            <Bell className="h-4 w-4 text-indigo-600" />
            Needs Your Attention
          </div>
          <div className="space-y-2">
            {supported.map((item) => (
              <React.Fragment key={item.campaign.id}>
                {item.pendingVotes.map((ms) => (
                  <div
                    key={`vote-${item.campaign.id}-${ms.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-indigo-100 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 text-slate-700">
                      <Vote className="h-4 w-4 text-indigo-600 shrink-0" />
                      <span>
                        <strong>{item.campaign.title}</strong> — Milestone #{ms.id + 1} (
                        {formatAsset(ms.amount, item.campaign.token)}{" "}
                        {getAssetSymbol(item.campaign.token)}) is awaiting your vote (
                        <strong>{item.votingWeightPct.toFixed(1)}% weight</strong>).
                      </span>
                    </div>
                    <Link
                      to={`/campaign/${item.campaign.id}`}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Review &amp; Vote
                    </Link>
                  </div>
                ))}
                {item.openStatements.map((ms) => (
                  <div
                    key={`statement-${item.campaign.id}-${ms.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-purple-200 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 text-slate-700">
                      <ReceiptText className="h-4 w-4 text-purple-600 shrink-0" />
                      <span>
                        <strong>{item.campaign.title}</strong> — {ms.recipientName} filed the
                        expense statement for milestone {ms.id + 1}. You can flag a problem until{" "}
                        {formatDateTime(ms.reviewDeadline)}.
                      </span>
                    </div>
                    <Link
                      to={`/campaign/${item.campaign.id}`}
                      className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-700"
                    >
                      Check Statement
                    </Link>
                  </div>
                ))}
                {item.myRefundable > 0n && (
                  <div
                    key={`refund-${item.campaign.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-rose-200 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 text-slate-700">
                      <RotateCcw className="h-4 w-4 text-rose-600 shrink-0" />
                      <span>
                        <strong>{item.campaign.title}</strong> was cancelled/expired —{" "}
                        <strong className="text-rose-700">
                          {formatAsset(item.myRefundable, item.campaign.token)}{" "}
                          {getAssetSymbol(item.campaign.token)}
                        </strong>{" "}
                        is ready to claim back.
                      </span>
                    </div>
                    <Link
                      to={`/campaign/${item.campaign.id}`}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      Claim Refund
                    </Link>
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      <div className="border-b border-slate-200 flex items-center gap-6">
        <button
          onClick={() => setTab("campaigns")}
          className={`pb-3 text-sm font-semibold border-b-2 transition cursor-pointer ${
            tab === "campaigns"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          Supported Campaigns ({supported.length})
        </button>
        <button
          onClick={() => setTab("receipts")}
          className={`pb-3 text-sm font-semibold border-b-2 transition cursor-pointer ${
            tab === "receipts"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          My Donation Receipts ({myDonations.length})
        </button>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-white border border-slate-200" />
      ) : supported.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center space-y-3">
          <p className="text-sm font-medium text-slate-600">
            You haven&rsquo;t supported any charity campaigns yet.
          </p>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Explore Verified Campaigns
          </Link>
        </div>
      ) : tab === "campaigns" ? (
        <div className="space-y-4">
          {supported.map((item) => {
            const meta = CAMPAIGN_STATUS_META[item.campaign.status];
            return (
              <div
                key={item.campaign.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                        {getCampaignStatusLabel(item.campaign)}
                      </span>
                      <span className="text-xs text-slate-400">{item.campaign.category}</span>
                      {item.claimedRefund && (
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          ✓ Refund Claimed
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-base font-bold text-slate-900">
                      {item.campaign.title}
                    </h3>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-slate-500">Your contribution</div>
                    <div className="text-lg font-bold text-emerald-700">
                      {formatAsset(item.myContribution, item.campaign.token)}{" "}
                      {getAssetSymbol(item.campaign.token)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {item.claimedRefund
                        ? "Refunded back to wallet"
                        : `${item.votingWeightPct.toFixed(1)}% voting power`}
                    </div>
                  </div>
                </div>

                <SegmentedProgressBar
                  raisedAmount={item.campaign.raisedAmount}
                  goalAmount={item.campaign.goalAmount}
                  disbursedAmount={item.campaign.disbursedAmount}
                  refundedAmount={item.campaign.refundedAmount}
                  milestones={item.milestones}
                  token={item.campaign.token}
                />

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap gap-2">
                    {item.milestones.map((ms) => {
                      const mMeta = MILESTONE_STATUS_META[ms.status];
                      return (
                        <span
                          key={ms.id}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${mMeta.badgeClass}`}
                        >
                          {ms.status === MilestoneStatus.Confirmed && (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          M{ms.id + 1}: {mMeta.label}
                        </span>
                      );
                    })}
                  </div>
                  <Link
                    to={`/campaign/${item.campaign.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    Open Campaign <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {myDonations.map((donation) => {
            const entry = campaignMap[donation.campaignId];
            if (!entry) return null;
            return (
              <DonationPassportCard
                key={donation.donationId}
                donation={donation}
                campaign={entry.campaign}
                milestones={entry.milestones}
                claimedRefund={entry.claimedRefund}
                donorName={getDisplayName(donation.donor)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
