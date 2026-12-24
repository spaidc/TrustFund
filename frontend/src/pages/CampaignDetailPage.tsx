import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ethers } from "ethers";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  Flag,
  Info,
  Lock,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  User,
  Users,
  Wallet,
  ExternalLink,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import { fetchCampaignBundle } from "../services/contractService";
import { uploadProofFile, uploadStructuredProof } from "../services/ipfsService";
import {
  CAMPAIGN_STATUS_META,
  CampaignBundle,
  CampaignStatus,
  EstimateLineItem,
  EstimateProof,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
  getCampaignStatusLabel,
} from "../types/charity";
import {
  formatAsset,
  formatDateTime,
  formatTimeRemaining,
  getAssetDecimals,
  getAssetSymbol,
  getExplorerTxUrl,
  isTokenCampaign,
  parseAssetAmount,
  parseContractError,
  shortAddress,
} from "../utils/format";
import {
  computeDonorAccountPosition,
  computeExpectedMilestonePayout,
} from "../utils/accounting";
import { chainNow } from "../utils/clock";
import { isPaid, toUnits } from "../utils/statement";
import { SegmentedProgressBar } from "../components/SegmentedProgressBar";
import {
  CumulativeDonationsChart,
  DonorVotingPowerChart,
  FundLifecycleDonut,
  computeCampaignBreakdown,
} from "../components/CampaignCharts";
import { FundFlowVisualizer } from "../components/FundFlowVisualizer";
import { FundStatement } from "../components/FundStatement";
import { StatementReviewActions } from "../components/StatementReviewActions";
import { TamperCheckerModal } from "../components/TamperCheckerModal";
import { ConfirmActionModal, ConfirmDialogConfig } from "../components/ConfirmActionModal";
import { AuditLogTable } from "../components/AuditLogTable";
import {
  EstimateCard,
  ExpenseStatementCard,
  ProposalAndScreeningDrawer,
} from "../components/StructuredProofViewer";

type DetailTab = "milestones" | "statement" | "analytics" | "audit";

type EstimateDraftLine = Pick<EstimateLineItem, "description"> & { qty: string; unitPrice: string };

/** qty x unit price in the smallest unit, or null while the line is incomplete. */
function estimateSubtotal(line: EstimateDraftLine, token?: string): bigint | null {
  const unit = toUnits(line.unitPrice, token);
  if (unit === null || !/^\d+$/.test(line.qty)) return null;
  return unit * BigInt(line.qty);
}

export const CampaignDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const campaignId = Number(id);

  const {
    account,
    chainId,
    provider,
    readContract,
    writeContract,
    readUsdc,
    writeUsdc,
    contractAddress,
    isConnected,
    isVerifier,
    isInvoiceVerifier,
    connectWallet,
    refreshTick,
    triggerRefresh,
    userProfiles,
    myUsername,
    getDisplayName,
    updateMyUsername,
  } = useWeb3();

  const [activeTab, setActiveTab] = useState<DetailTab>("milestones");
  const [bundle, setBundle] = useState<CampaignBundle | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [myContribution, setMyContribution] = useState<bigint>(0n);
  const [myRefundable, setMyRefundable] = useState<bigint>(0n);
  const [myClaimedRefund, setMyClaimedRefund] = useState<boolean>(false);
  const [myEligibleCancelWeight, setMyEligibleCancelWeight] = useState<bigint>(0n);
  const [hasVotedCancel, setHasVotedCancel] = useState<boolean>(false);
  const [votedMap, setVotedMap] = useState<Record<number, boolean>>({});
  const [snapshotWeightMap, setSnapshotWeightMap] = useState<Record<number, bigint>>({});

  const [donateEth, setDonateEth] = useState<string>("0.2");
  const [donateMessage, setDonateMessage] = useState<string>("");
  const [donorNicknameInput, setDonorNicknameInput] = useState<string>("");
  const [myUsdcBalance, setMyUsdcBalance] = useState<bigint>(0n);

  // Estimate form: the requested amount is always the sum of its lines
  const [activeRequestMsId, setActiveRequestMsId] = useState<number | null>(null);
  const [estimateNumber, setEstimateNumber] = useState<string>("");
  const [estimateLines, setEstimateLines] = useState<EstimateDraftLine[]>([]);
  const [estimateFile, setEstimateFile] = useState<File | null>(null);

  // Donor Flag Milestone inline form
  const [flaggingMsId, setFlaggingMsId] = useState<number | null>(null);
  const [flagReasonInput, setFlagReasonInput] = useState<string>("");

  const [txBusy, setTxBusy] = useState<boolean>(false);
  const [copiedTx, setCopiedTx] = useState<boolean>(false);
  const [txNotice, setTxNotice] = useState<{
    type: "success" | "error";
    message: string;
    txHash?: string;
  } | null>(null);

  const [tamperModal, setTamperModal] = useState<{
    open: boolean;
    milestoneId: number;
    milestoneTitle: string;
    proofType: "request" | "statement";
    storedCID: string;
    storedHash: string;
  } | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !provider || !campaignId) return;
      setLoading(true);
      setError(null);
      try {
        const data = await fetchCampaignBundle(readContract, provider, campaignId);
        if (!active) return;
        setBundle(data);
        if (isTokenCampaign(data.campaign.token)) {
          setDonateEth((prev) => (prev === "0.2" ? "100" : prev));
        }

        if (account) {
          const [contrib, refundable, claimed, votedCancel, cancelWeight, usdcBal] =
            await Promise.all([
              readContract.donorContributions(campaignId, account),
              readContract.getRefundableAmount(campaignId, account),
              readContract.hasClaimedRefund(campaignId, account),
              readContract.hasVotedToCancel(campaignId, account),
              readContract.getEligibleCancelWeight(campaignId, account),
              readUsdc ? readUsdc.balanceOf(account).catch(() => 0n) : Promise.resolve(0n),
            ]);
          const voteChecks = await Promise.all(
            data.milestones.map((m) =>
              readContract.hasVoted(campaignId, m.id, m.voteRound, account)
            )
          );
          const snapChecks = await Promise.all(
            data.milestones.map((m) =>
              readContract.getSnapshotWeight(campaignId, m.id, account)
            )
          );
          if (!active) return;
          setMyContribution(BigInt(contrib));
          setMyRefundable(BigInt(refundable));
          setMyClaimedRefund(Boolean(claimed));
          setHasVotedCancel(Boolean(votedCancel));
          setMyEligibleCancelWeight(BigInt(cancelWeight));
          setMyUsdcBalance(BigInt(usdcBal));
          const map: Record<number, boolean> = {};
          const sMap: Record<number, bigint> = {};
          data.milestones.forEach((m, idx) => {
            map[m.id] = Boolean(voteChecks[idx]);
            sMap[m.id] = BigInt(snapChecks[idx]);
          });
          setVotedMap(map);
          setSnapshotWeightMap(sMap);
        } else {
          setMyContribution(0n);
          setMyRefundable(0n);
          setMyClaimedRefund(false);
          setHasVotedCancel(false);
          setMyEligibleCancelWeight(0n);
          setVotedMap({});
          setSnapshotWeightMap({});
        }
      } catch (err) {
        if (!active) return;
        setError(parseContractError(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [readContract, readUsdc, provider, campaignId, account, refreshTick]);

  const runTx = async (
    actionLabel: string,
    fn: () => Promise<{ hash: string; wait: () => Promise<unknown> }>
  ) => {
    setTxNotice(null);
    setCopiedTx(false);
    setTxBusy(true);
    try {
      const tx = await fn();
      await tx.wait();
      setTxNotice({
        type: "success",
        message: `${actionLabel} confirmed.`,
        txHash: tx.hash,
      });
      triggerRefresh();
    } catch (err) {
      setTxNotice({ type: "error", message: parseContractError(err) });
    } finally {
      setTxBusy(false);
    }
  };

  const executeDonate = async () => {
    if (!writeContract || !bundle) return;

    // If donor typed a display name / nickname inline, save it first (non-blocking if user declines sign)
    if (donorNicknameInput.trim() && donorNicknameInput.trim() !== (myUsername || "")) {
      try {
        await updateMyUsername(donorNicknameInput.trim());
        setDonorNicknameInput("");
      } catch {
        // Continue donation even if profile signature was declined
      }
    }

    const isUsdc = isTokenCampaign(bundle.campaign.token);
    if (isUsdc) {
      if (!writeUsdc || !contractAddress) return;
      const amt = parseAssetAmount(donateEth, bundle.campaign.token);
      setTxBusy(true);
      setTxNotice(null);
      try {
        const allowance: bigint = await writeUsdc.allowance(account, contractAddress);
        if (allowance < amt) {
          const appTx = await writeUsdc.approve(contractAddress, amt);
          await appTx.wait();
        }
        const tx = await writeContract.donateToken(campaignId, amt, donateMessage.trim());
        await tx.wait();
        setTxNotice({
          type: "success",
          message: `USDC Donation (${donateEth} USDC) confirmed.`,
          txHash: tx.hash,
        });
        setDonateMessage("");
        triggerRefresh();
      } catch (err) {
        setTxNotice({ type: "error", message: parseContractError(err) });
      } finally {
        setTxBusy(false);
      }
      return;
    }

    await runTx("Donation", () =>
      writeContract.donate(campaignId, donateMessage.trim(), {
        value: ethers.parseEther(donateEth),
      })
    );
    setDonateMessage("");
  };

  const handleDonate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeContract || !bundle) return;
    const isUsdc = isTokenCampaign(bundle.campaign.token);
    const sym = getAssetSymbol(bundle.campaign.token);
    const displayAs = donorNicknameInput.trim() || myUsername || "Anonymous Donor";
    setConfirmConfig({
      title: `Confirm ${sym} Donation`,
      description: isUsdc
        ? "This will approve USDC allowance (if needed) and deposit your contribution into the campaign's smart-contract escrow."
        : "Your ETH contribution will be locked in the campaign's smart-contract escrow and only released when milestones are approved.",
      tone: "emerald",
      confirmLabel: `Confirm & Donate ${donateEth || "0"} ${sym}`,
      details: [
        { label: "Campaign", value: `#${campaignId} · ${bundle.campaign.title}` },
        { label: "Amount", value: `${donateEth || "0"} ${sym}` },
        { label: "Donor Identity", value: `${displayAs} (${shortAddress(account || "", 4)})` },
        ...(donateMessage.trim()
          ? [{ label: "Support Note", value: donateMessage.trim() }]
          : []),
      ],
      onConfirm: executeDonate,
    });
  };

  const estimateTotal = estimateLines.reduce<bigint | null>((sum, line) => {
    const subtotal = estimateSubtotal(line, bundle?.campaign.token);
    return sum === null || subtotal === null ? null : sum + subtotal;
  }, 0n);

  const handleRequestRelease = async (ms: MilestoneData) => {
    if (!writeContract || !bundle || !estimateTotal) return;
    setTxBusy(true);
    setTxNotice(null);
    try {
      const token = bundle.campaign.token;
      const symbol = getAssetSymbol(token) as "ETH" | "USDC";
      const asText = (v: bigint) => ethers.formatUnits(v, getAssetDecimals(token));
      const file = estimateFile ? await uploadProofFile(estimateFile) : null;
      const saved = ms.amount - estimateTotal;
      const payload: EstimateProof = {
        type: "estimate",
        estimateNumber: estimateNumber.trim() || `EST-C${campaignId}-M${ms.id + 1}`,
        recipient: ms.recipientName,
        asset: symbol,
        requestedAmount: asText(estimateTotal),
        plannedAmount: asText(ms.amount),
        savingsNote:
          saved > 0n
            ? `${formatAsset(saved, token)} ${symbol} below the planned budget; the difference stays in escrow.`
            : undefined,
        lineItems: estimateLines.map((l) => ({
          description: l.description.trim(),
          qty: Number(l.qty),
          unitPrice: l.unitPrice.trim(),
          subtotal: asText(estimateSubtotal(l, token)!),
        })),
        attachment: file
          ? { cid: file.cid, sha256: file.sha256Hash, name: file.fileName }
          : undefined,
      };
      const uploaded = await uploadStructuredProof(
        `estimate-c${campaignId}-m${ms.id + 1}.json`,
        payload
      );
      const tx = await writeContract.requestMilestoneRelease(
        campaignId,
        ms.id,
        estimateTotal,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setTxNotice({
        type: "success",
        message: `Milestone ${ms.id + 1} is open for donor voting (${formatAsset(estimateTotal, token)} ${symbol}).`,
        txHash: tx.hash,
      });
      setActiveRequestMsId(null);
      setEstimateFile(null);
      triggerRefresh();
    } catch (err) {
      setTxNotice({ type: "error", message: parseContractError(err) });
    } finally {
      setTxBusy(false);
    }
  };

  const handleCopyTx = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedTx(true);
      setTimeout(() => setCopiedTx(false), 2000);
    } catch {
      // ignore
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
        <div className="h-64 animate-pulse rounded-2xl bg-white border border-slate-200" />
      </div>
    );
  }

  if (error || !bundle) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-rose-800">{error || "Campaign not found."}</p>
        <Link to="/" className="text-xs font-semibold text-slate-700 hover:underline">
          &larr; Back to Campaigns
        </Link>
      </div>
    );
  }

  const { campaign, campaignMeta, milestones, donations, donors, events } = bundle;
  const isUsdc = isTokenCampaign(campaign.token);
  const assetSymbol = getAssetSymbol(campaign.token);
  const assetDecimals = getAssetDecimals(campaign.token);
  const fmtAmt = (v: bigint) => formatAsset(v, campaign.token);
  const statusMeta = CAMPAIGN_STATUS_META[campaign.status];
  const remainingNeeded =
    campaign.goalAmount > campaign.raisedAmount
      ? campaign.goalAmount - campaign.raisedAmount
      : 0n;
  const allMilestonesDisbursed =
    milestones.length > 0 &&
    milestones.every(
      (m) =>
        m.status === MilestoneStatus.Disbursed ||
        m.status === MilestoneStatus.Reported ||
        m.status === MilestoneStatus.Confirmed
    );
  const canAcceptDonations =
    campaign.status === CampaignStatus.Active &&
    !allMilestonesDisbursed &&
    chainNow() <= campaign.deadline;
  const availableEscrow =
    campaign.raisedAmount > campaign.disbursedAmount
      ? campaign.raisedAmount - campaign.disbursedAmount
      : 0n;
  const hasAnyVotingMs = milestones.some((m) => m.status === MilestoneStatus.Voting);
  const goalMet = campaign.raisedAmount >= campaign.goalAmount;

  const isOrganizer =
    Boolean(account) && account!.toLowerCase() === campaign.organizer.toLowerCase();
  const isRecipientOnCampaign =
    Boolean(account) &&
    milestones.some((m) => m.recipient.toLowerCase() === account!.toLowerCase());
  const isDonor = myContribution > 0n;
  const myPosition = computeDonorAccountPosition(campaign, myContribution, myClaimedRefund);

  const breakdown = computeCampaignBreakdown(
    campaign.raisedAmount,
    campaign.disbursedAmount,
    campaign.refundedAmount,
    milestones
  );

  const openTamperChecker = (ms: MilestoneData, proofType: "request" | "statement") => {
    setTamperModal({
      open: true,
      milestoneId: ms.id,
      milestoneTitle: ms.title,
      proofType,
      storedCID: proofType === "request" ? ms.requestProofCID : ms.statementCID,
      storedHash: proofType === "request" ? ms.requestProofHash : ms.statementHash,
    });
  };

  const explorerTxUrl = txNotice?.txHash ? getExplorerTxUrl(chainId, txNotice.txHash) : null;
  const nowSec = chainNow();

  return (
    <div className="space-y-6">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All Campaigns
      </Link>

      {txNotice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
            txNotice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <span>{txNotice.message}</span>
          {txNotice.txHash && (
            <div className="flex items-center gap-2">
              {explorerTxUrl ? (
                <a
                  href={explorerTxUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono font-semibold text-indigo-700 hover:underline"
                >
                  {shortAddress(txNotice.txHash, 6)} <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="font-mono text-[11px] opacity-85">
                  Tx: {shortAddress(txNotice.txHash, 6)}
                </span>
              )}
              <button
                onClick={() => handleCopyTx(txNotice.txHash!)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                {copiedTx ? (
                  <>
                    <Check className="h-3 w-3" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Top Overview + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-2xl border border-slate-200/80 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                {getCampaignStatusLabel(campaign)}
              </span>
              <span className="text-xs text-slate-400 font-medium">{campaign.category}</span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              {campaign.status === CampaignStatus.Active && chainNow() <= campaign.deadline
                ? `Fundraising: ${formatTimeRemaining(campaign.deadline)}`
                : "Fundraising ended"}
            </span>
          </div>

          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {campaign.title}
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {campaign.description}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>
                By <strong className="text-slate-800">{campaign.organizerName}</strong>
              </span>
              <span>
                {campaign.donorCount} {campaign.donorCount === 1 ? "donor" : "donors"}
              </span>
              <span>
                Execution deadline:{" "}
                <strong className="text-slate-700">
                  {formatDateTime(campaign.executionDeadline)}
                </strong>
              </span>
            </div>
          </div>

          {/* Readable Structured Proposal & Verifier Screening Checklist */}
          <ProposalAndScreeningDrawer
            proposalCID={campaign.metadataCID}
            dueDiligenceCID={campaign.dueDiligenceCID}
          />

          {campaign.cancelReason && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <span>
                <strong>Cancelled:</strong> {campaign.cancelReason}
              </span>
            </div>
          )}

          <SegmentedProgressBar
            raisedAmount={campaign.raisedAmount}
            goalAmount={campaign.goalAmount}
            disbursedAmount={campaign.disbursedAmount}
            refundedAmount={campaign.refundedAmount}
            milestones={milestones}
            token={campaign.token}
          />

          {/* P2 N7 Governance Snapshot & Anti-Whale Cap Banner */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {isUsdc && (
              <span className="rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 font-semibold text-sky-800">
                USDC Stablecoin Escrow (0 FX Volatility)
              </span>
            )}
            {campaignMeta && campaignMeta.goalReachedDonationId > 0 ? (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 font-semibold text-emerald-800">
                Governance Snapshot Locked at Goal (Donation #{campaignMeta.goalReachedDonationId}) — Anti-Dilution Active
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 font-medium text-slate-600">
                Governance Snapshot Locks Permanently at 100% Goal
              </span>
            )}
            {campaignMeta && campaignMeta.goalReachedDonorCount >= 4 && (
              <span className="rounded-full bg-purple-50 border border-purple-200 px-2.5 py-0.5 font-semibold text-purple-800">
                35% Anti-Whale Vote Cap Active
              </span>
            )}
          </div>

          {/* Campaign Supporters (Username + Wallet Address) */}
          {donors.length > 0 && (
            <div className="border-t border-slate-100 pt-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <Users className="h-3.5 w-3.5 text-emerald-600" />
                  Campaign Supporters ({donors.length})
                </h3>
                <span className="text-[11px] text-slate-400">
                  Username &amp; verified wallet address
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {donors.slice(0, 8).map((d) => {
                  const displayName = getDisplayName(d.address);
                  const isMe =
                    Boolean(account) && account!.toLowerCase() === d.address.toLowerCase();
                  const latestNote = [...donations]
                    .reverse()
                    .find(
                      (tx) =>
                        tx.donor.toLowerCase() === d.address.toLowerCase() &&
                        tx.message.trim().length > 0
                    )?.message;
                  return (
                    <div
                      key={d.address}
                      className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isMe
                          ? "border-emerald-200 bg-emerald-50/60"
                          : "border-slate-200/80 bg-slate-50/60"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900 truncate">
                            {displayName || "Anonymous Donor"}
                          </span>
                          {isMe && (
                            <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                              You
                            </span>
                          )}
                        </div>
                        <div
                          className="font-mono text-[11px] text-slate-500"
                          title={d.address}
                        >
                          {shortAddress(d.address, 6)}
                        </div>
                        {latestNote && (
                          <p className="mt-0.5 text-[11px] italic text-slate-500 truncate">
                            &ldquo;{latestNote}&rdquo;
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-bold text-slate-900">
                          {fmtAmt(d.amount)} {assetSymbol}
                        </div>
                        <div className="text-[10px] font-semibold text-emerald-700">
                          {d.percentage.toFixed(1)}% vote
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar */}
        <div className="lg:col-span-4 space-y-4">
          {(isOrganizer || isRecipientOnCampaign || isVerifier) && (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
              {isOrganizer && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                      Organizer
                    </span>
                    <Link
                      to="/organizer"
                      className="text-xs font-semibold text-indigo-700 hover:underline"
                    >
                      My Campaigns &rarr;
                    </Link>
                  </div>
                  <p className="text-xs text-slate-500">
                    Escrow available:{" "}
                    <strong className="text-slate-800">
                      {fmtAmt(availableEscrow)} {assetSymbol}
                    </strong>
                    .
                  </p>
                  {campaign.status === CampaignStatus.Active &&
                    !goalMet &&
                    !campaign.deadlineExtended &&
                    nowSec <= campaign.deadline && (
                      <button
                        disabled={txBusy || !writeContract}
                        onClick={() =>
                          setConfirmConfig({
                            title: "Extend Fundraising Deadline",
                            description:
                              "This adds 14 days to the campaign's fundraising deadline on-chain (one-time extension).",
                            tone: "indigo",
                            confirmLabel: "Extend +14 Days",
                            details: [
                              { label: "Campaign", value: `#${campaign.id} · ${campaign.title}` },
                              { label: "Current Deadline", value: formatDateTime(campaign.deadline) },
                            ],
                            onConfirm: () =>
                              runTx("Extend Fundraising Deadline (+14d)", () =>
                                writeContract!.extendDeadline(campaignId, 14 * 24 * 60 * 60)
                              ),
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" /> Extend Deadline (+14 days)
                      </button>
                    )}
                </>
              )}

              {isRecipientOnCampaign && (
                <div className="flex items-center justify-between">
                  <span className="rounded-md bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-700">
                    Recipient
                  </span>
                  <Link
                    to="/recipient"
                    className="text-xs font-semibold text-sky-700 hover:underline"
                  >
                    Open Portal &rarr;
                  </Link>
                </div>
              )}

              {isVerifier && (
                <div className="flex items-center justify-between">
                  <span className="rounded-md bg-purple-100 px-2 py-0.5 text-[11px] font-bold text-purple-700">
                    Admin / Verifier
                  </span>
                  <Link
                    to="/admin"
                    className="text-xs font-semibold text-purple-700 hover:underline"
                  >
                    Admin Dashboard &rarr;
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Personal Action Card */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 flex flex-col justify-between space-y-4">
            {myClaimedRefund ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  Refund Claimed
                </div>
                <div className="text-xl font-bold text-emerald-900">
                  {fmtAmt(myPosition.refunded)} {assetSymbol}
                </div>
                <p className="text-xs text-emerald-800/80">
                  Your proportional share has been returned to your wallet.
                </p>
              </div>
            ) : myRefundable > 0n ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800">
                    <RotateCcw className="h-4 w-4" />
                    {campaign.status === CampaignStatus.Completed
                      ? "Unspent Savings & Surplus Refund Available"
                      : "Escrow Refund Available"}
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-rose-700">
                    {fmtAmt(myRefundable)} {assetSymbol}
                  </div>
                  <p className="mt-1 text-xs text-rose-700/80">
                    {campaign.status === CampaignStatus.Completed
                      ? `Milestones came in under budget or campaign was overfunded. Claim your proportional share of excess ${assetSymbol}.`
                      : "Withdraw your proportional share directly from escrow."}
                  </p>
                  {campaignMeta && campaignMeta.refundDeadline > 0 && (
                    <p className="mt-1.5 text-[11px] font-semibold text-rose-800">
                      90-Day Refund Window closes: {formatDateTime(campaignMeta.refundDeadline)}
                    </p>
                  )}
                </div>
                <button
                  onClick={() =>
                    setConfirmConfig({
                      title: "Confirm Escrow Refund Claim",
                      description: `Withdraw your proportional ${assetSymbol} share directly from the campaign escrow to your wallet.`,
                      tone: "emerald",
                      confirmLabel: `Claim ${fmtAmt(myRefundable)} ${assetSymbol}`,
                      details: [
                        { label: "Campaign", value: `#${campaign.id} · ${campaign.title}` },
                        { label: "Refundable Amount", value: `${fmtAmt(myRefundable)} ${assetSymbol}` },
                        { label: "Recipient Wallet", value: shortAddress(account || "", 6) },
                      ],
                      onConfirm: () =>
                        runTx("Refund", () => writeContract!.claimRefund(campaignId)),
                    })
                  }
                  disabled={txBusy || !writeContract}
                  className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {txBusy ? "Processing..." : "Claim Refund"}
                </button>
              </div>
            ) : canAcceptDonations ? (
              <form onSubmit={handleDonate} className="space-y-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Support This Campaign ({assetSymbol})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {remainingNeeded > 0n
                      ? `${fmtAmt(remainingNeeded)} ${assetSymbol} to reach 100% goal`
                      : `100% goal met! Payouts stay capped at planned budgets; excess ${assetSymbol} is refunded proportionally after completion.`}
                  </p>
                </div>
                {isUsdc && isConnected && (
                  <div className="flex items-center justify-between rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-900">
                    <span>
                      Your USDC: <strong>{fmtAmt(myUsdcBalance)} USDC</strong>
                    </span>
                    {writeUsdc && (
                      <button
                        type="button"
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: "Mint Test USDC (Faucet)",
                            description:
                              "Mint 1,000 MockUSDC test tokens to your connected wallet for local testing.",
                            tone: "indigo",
                            confirmLabel: "Mint 1,000 USDC",
                            details: [{ label: "Recipient", value: shortAddress(account || "", 6) }],
                            onConfirm: () => runTx("Mint 1,000 Test USDC", () => writeUsdc.faucet()),
                          })
                        }
                        className="rounded bg-sky-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        +1,000 Test USDC
                      </button>
                    )}
                  </div>
                )}
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                  <strong>Escrow Cap &amp; Snapshot Policy:</strong> Milestones cannot exceed planned
                  budgets; excess funds refund proportionally. Governance snapshot locks at 100% goal
                  so post-goal donations cannot dilute early donors.
                </div>
                <div>
                  <input
                    type="number"
                    step="any"
                    min={isUsdc ? "1" : "0.001"}
                    value={donateEth}
                    onChange={(e) => setDonateEth(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold focus:border-emerald-500 focus:outline-none"
                  />
                  <div className="mt-2 flex gap-1.5">
                    {(isUsdc ? [50, 100, 250, 500] : [0.1, 0.25, 0.5, 1]).map((preset) => (
                      <button
                        type="button"
                        key={preset}
                        onClick={() => setDonateEth(String(preset))}
                        className="flex-1 rounded-lg bg-slate-100 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
                      >
                        {preset} {assetSymbol}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  maxLength={140}
                  placeholder="Optional note of support..."
                  value={donateMessage}
                  onChange={(e) => setDonateMessage(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
                {isConnected && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 space-y-1">
                    {myUsername ? (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <User className="h-3 w-3 text-emerald-600" />
                          Donating as <strong className="text-slate-900">{myUsername}</strong>
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {shortAddress(account || "", 4)}
                        </span>
                      </div>
                    ) : (
                      <>
                        <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
                          <User className="h-3 w-3 text-slate-400" />
                          Optional display name (shown with your wallet)
                        </label>
                        <input
                          type="text"
                          maxLength={40}
                          placeholder="e.g. Minh Nguyen (or leave blank)"
                          value={donorNicknameInput}
                          onChange={(e) => setDonorNicknameInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                        />
                      </>
                    )}
                  </div>
                )}
                {isConnected ? (
                  <button
                    type="submit"
                    disabled={txBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    {txBusy
                      ? "Confirming..."
                      : `${isUsdc ? "Approve & Donate" : "Donate"} ${donateEth || "0"} ${assetSymbol}`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={connectWallet}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Wallet className="h-4 w-4" /> Connect Wallet
                  </button>
                )}
              </form>
            ) : (
              <div className="py-4 text-center space-y-1.5">
                <CheckCircle2 className="h-7 w-7 text-emerald-600 mx-auto" />
                <div className="text-sm font-bold text-slate-900">
                  {campaign.status === CampaignStatus.Active
                    ? "Fundraising has ended"
                    : getCampaignStatusLabel(campaign)}
                </div>
                {campaign.status === CampaignStatus.Active && (
                  <p className="text-xs text-slate-500">
                    Milestones are still being paid and accounted for.
                  </p>
                )}
              </div>
            )}

            {isConnected && (
              <div className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Your contribution</span>
                  <span className="font-semibold text-slate-900">
                    {fmtAmt(myContribution)} {assetSymbol}
                    {campaign.status === CampaignStatus.Active &&
                      campaign.raisedAmount > 0n &&
                      myContribution > 0n && (
                        <span className="text-emerald-600 ml-1">
                          (
                          {(
                            Number((myContribution * 10000n) / campaign.raisedAmount) / 100
                          ).toFixed(1)}
                          % vote)
                        </span>
                      )}
                  </span>
                </div>

                {isDonor && campaign.status === CampaignStatus.Active && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">
                        Cancel quorum:{" "}
                        <strong>
                          {campaign.raisedAmount > 0n
                            ? (
                                Number(
                                  (campaign.cancelVoteWeight * 10000n) / campaign.raisedAmount
                                ) / 100
                              ).toFixed(1)
                            : "0.0"}
                          % / 66%
                        </strong>
                      </span>
                      {hasVotedCancel ? (
                        <span className="font-semibold text-rose-600">Voted</span>
                      ) : (
                        <button
                          disabled={txBusy || !writeContract || myEligibleCancelWeight === 0n}
                          onClick={() =>
                            setConfirmConfig({
                              title: "Vote to Cancel Campaign?",
                              description:
                                "Once cancel votes reach 66% quorum, the campaign is cancelled and all unreleased escrow funds become refundable to donors.",
                              tone: "rose",
                              confirmLabel: "Confirm Cancel Vote",
                              details: [
                                { label: "Campaign", value: `#${campaign.id} · ${campaign.title}` },
                                {
                                  label: "Your Eligible Weight",
                                  value: `${fmtAmt(myEligibleCancelWeight)} ${assetSymbol}`,
                                },
                              ],
                              onConfirm: () =>
                                runTx("Donor Cancel Vote", () =>
                                  writeContract!.voteToCancel(campaignId)
                                ),
                            })
                          }
                          className="rounded-lg border border-rose-200 bg-white px-2 py-1 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-45 cursor-pointer"
                        >
                          Vote to Cancel
                        </button>
                      )}
                    </div>
                    {myEligibleCancelWeight === 0n && !hasVotedCancel && (
                      <div className="text-[10px] text-slate-400">
                        24h holding period applies to cancel votes.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Clean Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6 overflow-x-auto">
        {[
          { id: "milestones" as DetailTab, label: `Milestones (${milestones.length})` },
          { id: "statement" as DetailTab, label: "Statement (sao kê)" },
          { id: "analytics" as DetailTab, label: "Funds & Flow" },
          { id: "audit" as DetailTab, label: `Audit Log (${events.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`whitespace-nowrap pb-3 text-sm font-semibold border-b-2 transition cursor-pointer ${
              activeTab === tab.id
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "statement" && (
        <FundStatement
          bundle={bundle}
          chainId={chainId}
          contractAddress={contractAddress}
          getDisplayName={getDisplayName}
        />
      )}

      {/* Milestones: estimate -> vote -> payout -> expense statement */}
      {activeTab === "milestones" && (
        <div className="space-y-4">
          {milestones.map((ms) => {
            const mMeta = MILESTONE_STATUS_META[ms.status];
            const voteBase =
              ms.snapshotRaised > 0n ? ms.snapshotRaised : campaign.raisedAmount;
            const approvalPct =
              voteBase > 0n
                ? Number((ms.approvalWeight * 10000n) / voteBase) / 100
                : 0;
            const rejectionPct =
              voteBase > 0n
                ? Number((ms.rejectionWeight * 10000n) / voteBase) / 100
                : 0;
            const turnoutPct = approvalPct + rejectionPct;
            const effectiveApprovalPct = Math.min(
              100,
              approvalPct + (ms.verifierEndorsed ? 20 : 0)
            );
            const mySnapWeight = snapshotWeightMap[ms.id] ?? 0n;
            const voteWindowClosed = ms.voteDeadline > 0 && nowSec > ms.voteDeadline;
            const expectedPayout = computeExpectedMilestonePayout(
              campaign,
              milestones,
              ms
            );

            const previousUnsettled = milestones
              .slice(0, ms.id)
              .find((prev) => prev.status !== MilestoneStatus.Confirmed);

            const canRequest =
              isOrganizer &&
              campaign.status === CampaignStatus.Active &&
              goalMet &&
              !hasAnyVotingMs &&
              !previousUnsettled &&
              ms.status === MilestoneStatus.Locked &&
              availableEscrow > 0n;
            const canVote =
              mySnapWeight > 0n &&
              campaign.status === CampaignStatus.Active &&
              ms.status === MilestoneStatus.Voting &&
              !voteWindowClosed &&
              !votedMap[ms.id];
            const canFlag =
              isDonor &&
              !ms.flagged &&
              (ms.status === MilestoneStatus.Voting ||
                ms.status === MilestoneStatus.Approved ||
                ms.status === MilestoneStatus.Disbursed ||
                ms.status === MilestoneStatus.Reported);
            const canEndorse =
              isInvoiceVerifier &&
              campaign.status === CampaignStatus.Active &&
              ms.status === MilestoneStatus.Voting &&
              !ms.verifierEndorsed;
            const canFinalizeVote =
              isConnected &&
              campaign.status === CampaignStatus.Active &&
              ms.status === MilestoneStatus.Voting &&
              voteWindowClosed &&
              !ms.flagged;
            const canRelease =
              (isOrganizer || isInvoiceVerifier) &&
              campaign.status === CampaignStatus.Active &&
              ms.status === MilestoneStatus.Approved &&
              !ms.flagged;
            const statementOverdue =
              ms.status === MilestoneStatus.Disbursed &&
              ms.statementDeadline > 0 &&
              nowSec > ms.statementDeadline;
            const canFlagOverdue =
              statementOverdue && !ms.overdueFlagged && (isDonor || isInvoiceVerifier);
            const canFinalizeOverdue =
              isConnected &&
              !ms.flagged &&
              (ms.status === MilestoneStatus.Disbursed ||
                ms.status === MilestoneStatus.Disputed) &&
              ms.statementDeadline > 0 &&
              nowSec > ms.statementDeadline + 7 * 24 * 60 * 60;

            return (
              <div
                key={ms.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-400">MILESTONE {ms.id + 1}</span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${mMeta.badgeClass}`}
                      >
                        {mMeta.label}
                      </span>
                      {ms.status === MilestoneStatus.Voting && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          Round {ms.voteRound}/3
                        </span>
                      )}
                      {ms.verifierEndorsed && ms.status === MilestoneStatus.Voting && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" /> Verifier Endorsed
                        </span>
                      )}
                      {ms.flagged && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <Flag className="h-3 w-3" /> Flagged Under Dispute
                        </span>
                      )}
                      {statementOverdue && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <AlertTriangle className="h-3 w-3" /> Statement Overdue
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{ms.title}</h3>
                    <p className="text-xs text-slate-500">{ms.description}</p>
                    <div className="text-xs text-slate-500 pt-0.5">
                      Recipient: <strong className="text-slate-800">{ms.recipientName}</strong>{" "}
                      <span className="font-mono">({shortAddress(ms.recipient, 4)})</span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-lg font-bold text-slate-900">
                      {fmtAmt(expectedPayout)} {assetSymbol}
                    </div>
                    {ms.requestedAmount > 0n && ms.requestedAmount < ms.amount && (
                      <div className="text-[10px] font-semibold text-emerald-700">
                        Under budget (cap {fmtAmt(ms.amount)} {assetSymbol})
                      </div>
                    )}
                  </div>
                </div>

                {ms.flagged && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                    <strong>Flagged by a donor:</strong> {ms.flagReason}.{" "}
                    Everything on this milestone is paused until a verifier resolves it.
                  </div>
                )}

                {ms.status === MilestoneStatus.Locked &&
                  previousUnsettled &&
                  campaign.status === CampaignStatus.Active && (
                    <p className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      Opens after the expense statement for milestone {previousUnsettled.id + 1} is
                      accepted.
                    </p>
                  )}

                {ms.requestProofCID && (
                  <EstimateCard cid={ms.requestProofCID} assetSymbol={assetSymbol} />
                )}

                {ms.status === MilestoneStatus.Disbursed && !statementOverdue && (
                  <p className="flex items-start gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {ms.recipientName} received {fmtAmt(ms.disbursedAmount)} {assetSymbol} and must
                      file an expense statement by {formatDateTime(ms.statementDeadline)} (
                      {formatTimeRemaining(ms.statementDeadline)}).
                    </span>
                  </p>
                )}
                {(ms.status === MilestoneStatus.Disbursed ||
                  ms.status === MilestoneStatus.Disputed) &&
                  !ms.flagged &&
                  nowSec > ms.statementDeadline && (
                    <p className="flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {ms.recipientName} received {fmtAmt(ms.disbursedAmount)} {assetSymbol} but filed
                        no accepted statement by {formatDateTime(ms.statementDeadline)}.{" "}
                        {ms.overdueFlagged
                          ? "It is suspended and cannot receive new payouts. "
                          : "Any donor or verifier can report this. "}
                        It can still file late. From{" "}
                        {formatDateTime(ms.statementDeadline + 7 * 24 * 60 * 60)}, anyone can close the
                        milestone as not accounted for, and donors get the remaining escrow back.
                      </span>
                    </p>
                  )}
                {ms.status === MilestoneStatus.Disbursed && ms.reviewNote && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    <strong>Statement returned by the verifier:</strong> {ms.reviewNote}
                  </p>
                )}

                {ms.statementCID && isPaid(ms) && (
                  <ExpenseStatementCard milestone={ms} token={campaign.token} />
                )}

                {ms.status === MilestoneStatus.Reported && (
                  <StatementReviewActions
                    campaign={campaign}
                    milestone={ms}
                    busy={txBusy}
                    runTx={runTx}
                  />
                )}

                {/* Voting Panel */}
                {ms.status === MilestoneStatus.Voting && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">
                        Snapshot Voting — Round {ms.voteRound}/3
                      </span>
                      {ms.voteDeadline > 0 && (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                          <Clock className="h-3.5 w-3.5" />
                          {voteWindowClosed
                            ? "Voting window ended"
                            : `Voting: ${formatTimeRemaining(ms.voteDeadline)}`}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-medium text-emerald-700">
                          Approve: {approvalPct.toFixed(1)}% ({fmtAmt(ms.approvalWeight)}{" "}
                          {assetSymbol})
                        </span>
                        <span className="text-slate-400">50% instant approval</span>
                      </div>
                      <div className="relative h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, approvalPct)}%` }}
                          className="h-full bg-emerald-500"
                        />
                        <div
                          style={{ left: "50%" }}
                          className="absolute top-0 bottom-0 w-0.5 bg-slate-600"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-medium text-rose-700">
                          Reject / Veto: {rejectionPct.toFixed(1)}% (
                          {fmtAmt(ms.rejectionWeight)} {assetSymbol})
                        </span>
                        <span className="text-slate-400">25% blocks optimistic pass</span>
                      </div>
                      <div className="relative h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          style={{ width: `${Math.min(100, rejectionPct)}%` }}
                          className="h-full bg-rose-500"
                        />
                        <div
                          style={{ left: "25%" }}
                          className="absolute top-0 bottom-0 w-0.5 bg-rose-800"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5">
                      <span>
                        Donor Turnout:{" "}
                        <strong className={turnoutPct >= 20 ? "text-emerald-700" : "text-amber-700"}>
                          {turnoutPct.toFixed(1)}%
                        </strong>{" "}
                        <span className="text-slate-400">(min 20% required)</span>
                      </span>
                      <span>
                        Effective Optimistic Approval:{" "}
                        <strong
                          className={
                            effectiveApprovalPct >= 40 ? "text-emerald-700" : "text-slate-700"
                          }
                        >
                          {effectiveApprovalPct.toFixed(1)}%
                        </strong>{" "}
                        <span className="text-slate-400">
                          ({ms.verifierEndorsed ? "incl. +20% Verifier cap" : "no endorsement"} / 40% min)
                        </span>
                      </span>
                    </div>

                    <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
                      <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                      <span>
                        Passes immediately at &ge;50% donor Approve. After 7 days, passes
                        optimistically ONLY if unflagged, &ge;20% real donor turnout, Reject &lt;25%
                        (and &le; Approve), and &ge;40% effective approval (Verifier endorsement
                        adds a capped +20% weight and cannot bypass donor quorum).
                      </span>
                    </div>
                  </div>
                )}

                {/* Action & Verification Bar */}
                <div className="hidden has-[button]:flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    {canRequest && (
                      <button
                        onClick={() => {
                          if (activeRequestMsId === ms.id) {
                            setActiveRequestMsId(null);
                          } else {
                            setActiveRequestMsId(ms.id);
                            setEstimateNumber(`EST-C${campaignId}-M${ms.id + 1}`);
                            setEstimateLines([
                              {
                                description: ms.title,
                                qty: "1",
                                unitPrice: ethers
                                  .formatUnits(ms.amount, assetDecimals)
                                  .replace(/\.0$/, ""),
                              },
                            ]);
                            setEstimateFile(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" /> Submit Estimate
                      </button>
                    )}

                    {canVote && (
                      <>
                        <button
                          disabled={txBusy}
                          onClick={() =>
                            setConfirmConfig({
                              title: `Approve Milestone #${ms.id + 1}?`,
                              description:
                                "Your snapshot voting weight will be recorded in favor of paying this milestone to the recipient.",
                              tone: "emerald",
                              confirmLabel: "Confirm Approve Vote",
                              details: [
                                { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                                {
                                  label: "Payout",
                                  value: `${fmtAmt(expectedPayout)} ${assetSymbol} → ${ms.recipientName}`,
                                },
                                {
                                  label: "Your Snapshot Weight",
                                  value: `${fmtAmt(mySnapWeight)} ${assetSymbol}`,
                                },
                              ],
                              onConfirm: () =>
                                runTx(`Approve Milestone #${ms.id + 1}`, () =>
                                  writeContract!.voteMilestone(campaignId, ms.id, true)
                                ),
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <ThumbsUp className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          disabled={txBusy}
                          onClick={() =>
                            setConfirmConfig({
                              title: `Reject (Veto) Milestone #${ms.id + 1}?`,
                              description:
                                "Your snapshot voting weight will be recorded against this payout. Reaching ≥25% rejection blocks optimistic release.",
                              tone: "rose",
                              confirmLabel: "Confirm Reject Vote",
                              details: [
                                { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                                {
                                  label: "Your Snapshot Weight",
                                  value: `${fmtAmt(mySnapWeight)} ${assetSymbol}`,
                                },
                              ],
                              onConfirm: () =>
                                runTx(`Reject Milestone #${ms.id + 1}`, () =>
                                  writeContract!.voteMilestone(campaignId, ms.id, false)
                                ),
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                        >
                          <ThumbsDown className="h-3.5 w-3.5" /> Reject (Veto)
                        </button>
                      </>
                    )}

                    {canFlag && (
                      <button
                        onClick={() => {
                          setFlaggingMsId(flaggingMsId === ms.id ? null : ms.id);
                          setFlagReasonInput("");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                      >
                        <Flag className="h-3.5 w-3.5" /> Flag Issue
                      </button>
                    )}

                    {canEndorse && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Endorse the estimate for milestone ${ms.id + 1}?`,
                            description:
                              "Verifier endorsement adds a capped +20% weight toward optimistic pass (requires ≥20% donor turnout).",
                            tone: "indigo",
                            confirmLabel: "Confirm Endorsement",
                            details: [
                              { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                              { label: "Recipient", value: ms.recipientName },
                            ],
                            onConfirm: () =>
                              runTx(`Verifier Endorse Milestone #${ms.id + 1}`, () =>
                                writeContract!.verifierEndorseMilestone(campaignId, ms.id)
                              ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-800 hover:bg-purple-100 cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" /> Endorse Estimate
                      </button>
                    )}

                    {canFinalizeVote && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Finalize Voting Window #${ms.id + 1}?`,
                            description:
                              "Settles the 7-day voting outcome on-chain based on donor turnout, approval/rejection thresholds, and endorsement.",
                            tone: "amber",
                            confirmLabel: "Finalize Vote",
                            details: [{ label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` }],
                            onConfirm: () =>
                              runTx(`Finalize Vote #${ms.id + 1}`, () =>
                                writeContract!.finalizeMilestoneVote(campaignId, ms.id)
                              ),
                          })
                        }
                        className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                      >
                        Finalize Voting Window
                      </button>
                    )}

                    {canRelease && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Pay ${fmtAmt(expectedPayout)} ${assetSymbol} to the recipient?`,
                            description:
                              "The escrow contract transfers the money straight to the recipient's wallet. The recipient then has 30 days to file an expense statement.",
                            tone: "indigo",
                            confirmLabel: `Pay ${fmtAmt(expectedPayout)} ${assetSymbol}`,
                            details: [
                              { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                              { label: "Amount", value: `${fmtAmt(expectedPayout)} ${assetSymbol}` },
                              {
                                label: "Recipient",
                                value: `${ms.recipientName} (${shortAddress(ms.recipient, 6)})`,
                              },
                            ],
                            onConfirm: () =>
                              runTx(`Payment to ${ms.recipientName}`, () =>
                                writeContract!.releaseMilestoneFunds(campaignId, ms.id)
                              ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" /> Pay {fmtAmt(expectedPayout)} {assetSymbol} to
                        Recipient
                      </button>
                    )}

                    {canFlagOverdue && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Flag overdue statement (milestone ${ms.id + 1})?`,
                            description:
                              "The recipient did not file an expense statement in time. This suspends the recipient and gives it a final 7-day grace period.",
                            tone: "rose",
                            confirmLabel: "Flag Overdue",
                            details: [
                              { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                              { label: "Statement was due", value: formatDateTime(ms.statementDeadline) },
                            ],
                            onConfirm: () =>
                              runTx(`Overdue statement flag`, () =>
                                writeContract!.flagOverdueStatement(campaignId, ms.id)
                              ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                      >
                        <Flag className="h-3.5 w-3.5" /> Flag Overdue Statement
                      </button>
                    )}

                    {canFinalizeOverdue && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          setConfirmConfig({
                            title: "Close as not accounted for?",
                            description:
                              "The grace period is over and no statement was filed. The campaign fails and donors can claim back what is left in escrow.",
                            tone: "rose",
                            confirmLabel: "Confirm & Unlock Refunds",
                            details: [{ label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` }],
                            onConfirm: () =>
                              runTx(`Milestone closed as not accounted for`, () =>
                                writeContract!.finalizeOverdueMilestone(campaignId, ms.id)
                              ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-900 cursor-pointer"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" /> Close &amp; Unlock Refunds
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {ms.requestProofCID && (
                      <button
                        onClick={() => openTamperChecker(ms, "request")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                        Verify Estimate Hash
                      </button>
                    )}
                    {ms.statementCID && (
                      <button
                        onClick={() => openTamperChecker(ms, "statement")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                        Verify Statement Hash
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Donor Flag Form (0.01 ETH refundable bond + 24h cooldown) */}
                {flaggingMsId === ms.id && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5">
                    <div className="text-xs font-bold text-amber-900">
                      Report a problem to the verifier (0.01 ETH anti-spam bond)
                    </div>
                    <p className="text-[11px] text-amber-800/90">
                      The bond is <strong>refunded</strong> if the flag is upheld and{" "}
                      <strong>forfeited</strong> if it is dismissed. While a flag is open, nothing
                      on this milestone can be paid, filed or accepted. You can flag again 24 hours
                      after a decision.
                    </p>
                    <input
                      type="text"
                      placeholder="What is wrong? e.g. inflated price, invoice number does not exist"
                      value={flagReasonInput}
                      onChange={(e) => setFlagReasonInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        disabled={txBusy || !flagReasonInput.trim()}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Submit Dispute Flag (#${ms.id + 1})?`,
                            description:
                              "Requires a 0.01 ETH anti-spam bond (refunded if upheld, forfeited if dismissed) and pauses release/confirmation until resolved.",
                            tone: "amber",
                            confirmLabel: "Submit Flag (0.01 ETH)",
                            details: [
                              { label: "Milestone", value: `#${ms.id + 1} · ${ms.title}` },
                              { label: "Reason", value: flagReasonInput.trim() },
                              { label: "Bond", value: "0.01 ETH" },
                            ],
                            onConfirm: () =>
                              runTx("Flag Milestone Dispute (0.01 ETH bond)", () =>
                                writeContract!.flagMilestone(
                                  campaignId,
                                  ms.id,
                                  flagReasonInput.trim(),
                                  { value: ethers.parseEther("0.01") }
                                )
                              ).then(() => setFlaggingMsId(null)),
                          })
                        }
                        className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                      >
                        Submit Flag (0.01 ETH Bond)
                      </button>
                      <button
                        onClick={() => setFlaggingMsId(null)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {activeRequestMsId === ms.id && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">
                          Estimate for {ms.recipientName}
                        </h4>
                        <p className="text-slate-600">
                          Donors vote on this budget. It can be at most {fmtAmt(ms.amount)}{" "}
                          {assetSymbol}.
                        </p>
                      </div>
                      <label>
                        <span className="mb-1 block font-medium text-slate-600">
                          Estimate number
                        </span>
                        <input
                          value={estimateNumber}
                          onChange={(e) => setEstimateNumber(e.target.value)}
                          className="w-44 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                        />
                      </label>
                    </div>

                    <div className="space-y-1.5">
                      <div className="grid grid-cols-12 gap-1.5 font-medium text-slate-600">
                        <span className="col-span-5">Item</span>
                        <span className="col-span-2">Qty</span>
                        <span className="col-span-2">Unit price</span>
                        <span className="col-span-2 text-right">Subtotal ({assetSymbol})</span>
                      </div>
                      {estimateLines.map((line, i) => {
                        const subtotal = estimateSubtotal(line, campaign.token);
                        const update = (patch: Partial<EstimateDraftLine>) =>
                          setEstimateLines(
                            estimateLines.map((x, idx) => (idx === i ? { ...x, ...patch } : x))
                          );
                        return (
                          <div key={i} className="grid grid-cols-12 items-center gap-1.5">
                            <input
                              aria-label={`Item ${i + 1}`}
                              value={line.description}
                              onChange={(e) => update({ description: e.target.value })}
                              className="col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                            />
                            <input
                              aria-label={`Quantity ${i + 1}`}
                              inputMode="numeric"
                              value={line.qty}
                              onChange={(e) => update({ qty: e.target.value })}
                              className="col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 tabular-nums"
                            />
                            <input
                              aria-label={`Unit price ${i + 1}`}
                              inputMode="decimal"
                              value={line.unitPrice}
                              onChange={(e) => update({ unitPrice: e.target.value })}
                              className="col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 tabular-nums"
                            />
                            <span className="col-span-2 text-right font-semibold tabular-nums text-slate-900">
                              {subtotal === null ? "—" : fmtAmt(subtotal)}
                            </span>
                            {estimateLines.length > 1 && (
                              <button
                                type="button"
                                aria-label={`Remove item ${i + 1}`}
                                onClick={() =>
                                  setEstimateLines(estimateLines.filter((_, idx) => idx !== i))
                                }
                                className="col-span-1 justify-self-center text-rose-600 hover:text-rose-800 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          setEstimateLines([
                            ...estimateLines,
                            { description: "", qty: "1", unitPrice: "" },
                          ])
                        }
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline cursor-pointer"
                      >
                        <Plus className="h-3 w-3" /> Add item
                      </button>
                    </div>

                    <label className="block">
                      <span className="mb-1 block font-medium text-slate-600">
                        Quotation file (optional)
                      </span>
                      <input
                        type="file"
                        onChange={(e) => setEstimateFile(e.target.files?.[0] || null)}
                        className="block w-full text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200 file:px-3 file:py-1.5 file:font-semibold file:text-slate-700"
                      />
                    </label>

                    {estimateTotal !== null && estimateTotal > ms.amount && (
                      <p className="font-semibold text-rose-700">
                        The total of {fmtAmt(estimateTotal)} {assetSymbol} is above the planned budget
                        of {fmtAmt(ms.amount)} {assetSymbol}.
                      </p>
                    )}

                    <div className="flex gap-2">
                      <button
                        disabled={
                          txBusy ||
                          !estimateTotal ||
                          estimateTotal > ms.amount ||
                          estimateLines.some((l) => !l.description.trim())
                        }
                        onClick={() =>
                          setConfirmConfig({
                            title: `Submit the estimate for milestone ${ms.id + 1}?`,
                            description:
                              "The estimate's hash is stored on-chain and a 7-day donor vote opens.",
                            tone: "indigo",
                            confirmLabel: "Submit Estimate",
                            details: [
                              { label: "Milestone", value: `${ms.id + 1} · ${ms.title}` },
                              {
                                label: "Requested",
                                value: `${fmtAmt(estimateTotal ?? 0n)} ${assetSymbol}`,
                              },
                              { label: "Recipient", value: ms.recipientName },
                            ],
                            onConfirm: () => handleRequestRelease(ms),
                          })
                        }
                        className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                      >
                        {txBusy
                          ? "Submitting..."
                          : `Request ${estimateTotal === null ? "—" : fmtAmt(estimateTotal)} ${assetSymbol}`}
                      </button>
                      <button
                        onClick={() => setActiveRequestMsId(null)}
                        className="rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2: Funds & Flow */}
      {activeTab === "analytics" && (
        <div className="space-y-6">
          <FundFlowVisualizer
            campaign={campaign}
            donors={donors}
            milestones={milestones}
            events={events}
            contractAddress={contractAddress}
            chainId={chainId}
            highlightDonor={account || undefined}
            profiles={userProfiles}
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <FundLifecycleDonut
              totalRaisedWei={campaign.raisedAmount}
              confirmedWei={breakdown.confirmedWei}
              disbursedPendingWei={breakdown.disbursedPendingWei}
              escrowWei={breakdown.escrowWei}
              refundedWei={breakdown.refundedWei}
              token={campaign.token}
              title="Fund Allocation"
            />
            <DonorVotingPowerChart
              donors={donors}
              token={campaign.token}
              profiles={userProfiles}
            />
          </div>
          <CumulativeDonationsChart donations={donations} token={campaign.token} />
        </div>
      )}

      {/* TAB 3: Audit Log */}
      {activeTab === "audit" && (
        <AuditLogTable
          events={events}
          chainId={chainId}
          contractAddress={contractAddress}
          campaign={campaign}
          milestones={milestones}
          donations={donations}
          profiles={userProfiles}
          title={`Campaign #${campaign.id} Audit Statement`}
        />
      )}

      {tamperModal && (
        <TamperCheckerModal
          isOpen={tamperModal.open}
          onClose={() => setTamperModal(null)}
          campaignId={campaign.id}
          milestoneId={tamperModal.milestoneId}
          milestoneTitle={tamperModal.milestoneTitle}
          proofType={tamperModal.proofType}
          storedCID={tamperModal.storedCID}
          storedHash={tamperModal.storedHash}
          readContract={readContract}
        />
      )}

      <ConfirmActionModal
        config={confirmConfig}
        busy={txBusy}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
