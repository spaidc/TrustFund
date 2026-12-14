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
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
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
  InvoiceLineItem,
  InvoiceProof,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
  getCampaignStatusLabel,
} from "../types/charity";
import {
  formatDateTime,
  formatEth,
  formatTimeRemaining,
  getExplorerTxUrl,
  parseContractError,
  shortAddress,
} from "../utils/format";
import {
  computeDonorAccountPosition,
  computeExpectedMilestonePayout,
} from "../utils/accounting";
import { SegmentedProgressBar } from "../components/SegmentedProgressBar";
import {
  CumulativeDonationsChart,
  DonorVotingPowerChart,
  FundLifecycleDonut,
  computeCampaignBreakdown,
} from "../components/CampaignCharts";
import { FundFlowVisualizer } from "../components/FundFlowVisualizer";
import { TamperCheckerModal } from "../components/TamperCheckerModal";
import { AuditLogTable } from "../components/AuditLogTable";
import {
  DeliveryImpactCard,
  InvoiceProofCard,
  ProposalAndScreeningDrawer,
} from "../components/StructuredProofViewer";

type DetailTab = "milestones" | "analytics" | "audit";

export const CampaignDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const campaignId = Number(id);

  const {
    account,
    chainId,
    provider,
    readContract,
    writeContract,
    contractAddress,
    isConnected,
    isVerifier,
    connectWallet,
    refreshTick,
    triggerRefresh,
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

  // Structured Invoice Request Form (Actual Requested Amount <= Cap!)
  const [activeRequestMsId, setActiveRequestMsId] = useState<number | null>(null);
  const [requestedEth, setRequestedEth] = useState<string>("");
  const [invoiceNumber, setInvoiceNumber] = useState<string>("INV-2026-NEW");
  const [invoiceItems, setInvoiceItems] = useState<InvoiceLineItem[]>([
    { description: "Relief Supplies / Materials", qty: 100, unitEth: "0.003", subtotalEth: "0.30" },
  ]);
  const [invoiceAttachment, setInvoiceAttachment] = useState<File | null>(null);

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
    proofType: "request" | "delivery";
    storedCID: string;
    storedHash: string;
  } | null>(null);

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

        if (account) {
          const [contrib, refundable, claimed, votedCancel, cancelWeight] =
            await Promise.all([
              readContract.donorContributions(campaignId, account),
              readContract.getRefundableAmount(campaignId, account),
              readContract.hasClaimedRefund(campaignId, account),
              readContract.hasVotedToCancel(campaignId, account),
              readContract.getEligibleCancelWeight(campaignId, account),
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
  }, [readContract, provider, campaignId, account, refreshTick]);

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

  const handleDonate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeContract) return;
    await runTx("Donation", () =>
      writeContract.donate(campaignId, donateMessage.trim(), {
        value: ethers.parseEther(donateEth),
      })
    );
    setDonateMessage("");
  };

  const handleRequestRelease = async (ms: MilestoneData) => {
    if (!writeContract) return;
    setTxBusy(true);
    setTxNotice(null);
    try {
      let attachmentCid: string | undefined;
      let attachmentName: string | undefined;
      if (invoiceAttachment) {
        const upFile = await uploadProofFile(invoiceAttachment);
        attachmentCid = upFile.cid;
        attachmentName = upFile.fileName;
      }

      const reqWei = ethers.parseEther(requestedEth);
      const plannedEth = ethers.formatEther(ms.amount);
      const savedWei = ms.amount > reqWei ? ms.amount - reqWei : 0n;

      const invoicePayload: InvoiceProof = {
        type: "invoice",
        invoiceNumber: invoiceNumber.trim() || `INV-C${campaignId}-M${ms.id + 1}`,
        vendor: ms.vendorName,
        beneficiary: ms.beneficiaryName,
        requestedEth,
        plannedEth,
        savingsNote:
          savedWei > 0n
            ? `Saved ${formatEth(savedWei)} ETH under planned budget — kept in escrow for donors!`
            : undefined,
        lineItems: invoiceItems.filter((l) => l.description.trim().length > 0),
        attachmentCid,
        attachmentName,
      };

      const uploaded = await uploadStructuredProof(
        `invoice-c${campaignId}-m${ms.id + 1}.json`,
        invoicePayload
      );

      const tx = await writeContract.requestMilestoneRelease(
        campaignId,
        ms.id,
        reqWei,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setTxNotice({
        type: "success",
        message: `Milestone #${ms.id + 1} opened for donor voting (${requestedEth} ETH requested).`,
        txHash: tx.hash,
      });
      setActiveRequestMsId(null);
      setInvoiceAttachment(null);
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

  const { campaign, milestones, donations, donors, events } = bundle;
  const statusMeta = CAMPAIGN_STATUS_META[campaign.status];
  const remainingNeeded =
    campaign.goalAmount > campaign.raisedAmount
      ? campaign.goalAmount - campaign.raisedAmount
      : 0n;
  const allMilestonesDisbursed =
    milestones.length > 0 &&
    milestones.every(
      (m) =>
        m.status === MilestoneStatus.Disbursed || m.status === MilestoneStatus.Confirmed
    );
  const canAcceptDonations =
    campaign.status === CampaignStatus.Active && !allMilestonesDisbursed;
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
    milestones.some(
      (m) =>
        m.vendor.toLowerCase() === account!.toLowerCase() ||
        m.beneficiary.toLowerCase() === account!.toLowerCase()
    );
  const isDonor = myContribution > 0n;
  const myPosition = computeDonorAccountPosition(campaign, myContribution, myClaimedRefund);

  const breakdown = computeCampaignBreakdown(
    campaign.raisedAmount,
    campaign.disbursedAmount,
    campaign.refundedAmount,
    milestones
  );

  const openTamperChecker = (ms: MilestoneData, proofType: "request" | "delivery") => {
    setTamperModal({
      open: true,
      milestoneId: ms.id,
      milestoneTitle: ms.title,
      proofType,
      storedCID: proofType === "request" ? ms.requestProofCID : ms.deliveryProofCID,
      storedHash: proofType === "request" ? ms.requestProofHash : ms.deliveryProofHash,
    });
  };

  const explorerTxUrl = txNotice?.txHash ? getExplorerTxUrl(chainId, txNotice.txHash) : null;
  const nowSec = Math.floor(Date.now() / 1000);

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
              Fundraising: {formatTimeRemaining(campaign.deadline)}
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
          />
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
                    <strong className="text-slate-800">{formatEth(availableEscrow)} ETH</strong>.
                  </p>
                  {campaign.status === CampaignStatus.Active &&
                    !goalMet &&
                    !campaign.deadlineExtended &&
                    nowSec <= campaign.deadline && (
                      <button
                        disabled={txBusy || !writeContract}
                        onClick={() =>
                          runTx("Extend Fundraising Deadline (+14d)", () =>
                            writeContract!.extendDeadline(campaignId, 14 * 24 * 60 * 60)
                          )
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
                    Verified Partner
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
                  {formatEth(myPosition.refunded)} ETH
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
                      ? "Unspent Savings Refund Available"
                      : "Escrow Refund Available"}
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-rose-700">
                    {formatEth(myRefundable)} ETH
                  </div>
                  <p className="mt-1 text-xs text-rose-700/80">
                    {campaign.status === CampaignStatus.Completed
                      ? "Invoices came in under budget! Claim your share of unspent ETH."
                      : "Withdraw your proportional share directly from escrow."}
                  </p>
                </div>
                <button
                  onClick={() => runTx("Refund", () => writeContract!.claimRefund(campaignId))}
                  disabled={txBusy || !writeContract}
                  className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {txBusy ? "Processing..." : "Claim Refund"}
                </button>
              </div>
            ) : canAcceptDonations ? (
              <form onSubmit={handleDonate} className="space-y-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Support This Campaign</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {remainingNeeded > 0n
                      ? `${formatEth(remainingNeeded)} ETH to reach 100% goal`
                      : "100% goal met! Stretch donations expand remaining budgets."}
                  </p>
                </div>
                <div>
                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    value={donateEth}
                    onChange={(e) => setDonateEth(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold focus:border-emerald-500 focus:outline-none"
                  />
                  <div className="mt-2 flex gap-1.5">
                    {[0.1, 0.25, 0.5, 1].map((preset) => (
                      <button
                        type="button"
                        key={preset}
                        onClick={() => setDonateEth(String(preset))}
                        className="flex-1 rounded-lg bg-slate-100 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
                      >
                        {preset} ETH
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
                {isConnected ? (
                  <button
                    type="submit"
                    disabled={txBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    {txBusy ? "Confirming..." : `Donate ${donateEth || "0"} ETH`}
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
                  {getCampaignStatusLabel(campaign)}
                </div>
              </div>
            )}

            {isConnected && (
              <div className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Your contribution</span>
                  <span className="font-semibold text-slate-900">
                    {formatEth(myContribution)} ETH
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
                            runTx("Donor Cancel Vote", () =>
                              writeContract!.voteToCancel(campaignId)
                            )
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
      <div className="border-b border-slate-200 flex items-center gap-6">
        {[
          { id: "milestones" as DetailTab, label: `Milestones (${milestones.length})` },
          { id: "analytics" as DetailTab, label: "Funds & Flow" },
          { id: "audit" as DetailTab, label: `Audit Log (${events.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`pb-3 text-sm font-semibold border-b-2 transition cursor-pointer ${
              activeTab === tab.id
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Milestones (Structured Invoices, Actual Amounts, Flag/Dispute, Delivery Impact!) */}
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
            const mySnapWeight = snapshotWeightMap[ms.id] ?? 0n;
            const voteWindowClosed = ms.voteDeadline > 0 && nowSec > ms.voteDeadline;
            const expectedPayout = computeExpectedMilestonePayout(
              campaign,
              milestones,
              ms
            );

            const prevDisbursed = milestones
              .slice(0, ms.id)
              .every(
                (prev) =>
                  prev.status === MilestoneStatus.Disbursed ||
                  prev.status === MilestoneStatus.Confirmed
              );

            const canRequest =
              isOrganizer &&
              campaign.status === CampaignStatus.Active &&
              goalMet &&
              !hasAnyVotingMs &&
              prevDisbursed &&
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
                ms.status === MilestoneStatus.Disbursed);
            const canEndorse =
              isVerifier &&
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
              (isOrganizer || isVerifier) &&
              campaign.status === CampaignStatus.Active &&
              ms.status === MilestoneStatus.Approved &&
              !ms.flagged;
            const deliveryOverdue =
              ms.status === MilestoneStatus.Disbursed &&
              ms.deliveryDeadline > 0 &&
              nowSec > ms.deliveryDeadline;
            const canFlagOverdue =
              deliveryOverdue &&
              !ms.deliveryOverdueFlagged &&
              (isDonor || isVerifier);

            return (
              <div
                key={ms.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-400">STEP {ms.id + 1}</span>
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
                      {deliveryOverdue && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                          <AlertTriangle className="h-3 w-3" /> Delivery Overdue
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{ms.title}</h3>
                    <p className="text-xs text-slate-500">{ms.description}</p>
                    <div className="text-xs text-slate-500 pt-0.5">
                      Paid Vendor: <strong className="text-slate-800">{ms.vendorName}</strong>{" "}
                      &rarr; Confirms Delivery:{" "}
                      <strong className="text-emerald-700">{ms.beneficiaryName}</strong>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-lg font-bold text-slate-900">
                      {formatEth(expectedPayout)} ETH
                    </div>
                    {ms.requestedAmount > 0n && ms.requestedAmount < ms.amount && (
                      <div className="text-[10px] font-semibold text-emerald-700">
                        Under budget (cap {formatEth(ms.amount)} ETH)
                      </div>
                    )}
                  </div>
                </div>

                {ms.flagged && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                    <strong>Dispute Flagged by Donor:</strong> {ms.flagReason} (Optimistic pass &amp; payout paused pending Verifier resolution).
                  </div>
                )}

                {/* Inline Readable Structured Invoice Table */}
                {ms.requestProofCID && <InvoiceProofCard cid={ms.requestProofCID} />}

                {/* Inline Readable Structured Delivery & Impact Report */}
                {ms.deliveryProofCID && <DeliveryImpactCard cid={ms.deliveryProofCID} />}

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
                            : `Ends in ${formatTimeRemaining(ms.voteDeadline)}`}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-medium text-emerald-700">
                          Approve: {approvalPct.toFixed(1)}% ({formatEth(ms.approvalWeight)} ETH)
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
                          {formatEth(ms.rejectionWeight)} ETH)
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

                    <div className="flex items-start gap-1.5 text-[11px] text-slate-500">
                      <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                      <span>
                        Passes immediately at &ge;50% Approve. After 7 days, passes optimistically
                        only if unflagged, Reject &lt;25%, AND Verifier-endorsed or &ge;10% turnout.
                      </span>
                    </div>
                  </div>
                )}

                {/* Action & Verification Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    {canRequest && (
                      <button
                        onClick={() => {
                          if (activeRequestMsId === ms.id) {
                            setActiveRequestMsId(null);
                          } else {
                            setActiveRequestMsId(ms.id);
                            setRequestedEth(ethers.formatEther(expectedPayout));
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" /> Submit Itemized Invoice
                      </button>
                    )}

                    {canVote && (
                      <>
                        <button
                          disabled={txBusy}
                          onClick={() =>
                            runTx(`Approve Milestone #${ms.id + 1}`, () =>
                              writeContract!.voteMilestone(campaignId, ms.id, true)
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <ThumbsUp className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          disabled={txBusy}
                          onClick={() =>
                            runTx(`Reject Milestone #${ms.id + 1}`, () =>
                              writeContract!.voteMilestone(campaignId, ms.id, false)
                            )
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
                          runTx(`Verifier Endorse Milestone #${ms.id + 1}`, () =>
                            writeContract!.verifierEndorseMilestone(campaignId, ms.id)
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-semibold text-purple-800 hover:bg-purple-100 cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" /> Endorse Invoice
                      </button>
                    )}

                    {canFinalizeVote && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          runTx(`Finalize Vote #${ms.id + 1}`, () =>
                            writeContract!.finalizeMilestoneVote(campaignId, ms.id)
                          )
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
                          runTx(`Pay Vendor ${ms.vendorName}`, () =>
                            writeContract!.releaseMilestoneFunds(campaignId, ms.id)
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" /> Pay {formatEth(expectedPayout)} ETH to
                        Vendor
                      </button>
                    )}

                    {canFlagOverdue && (
                      <button
                        disabled={txBusy}
                        onClick={() =>
                          runTx(`Flag Overdue Delivery`, () =>
                            writeContract!.flagOverdueDelivery(campaignId, ms.id)
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                      >
                        <Flag className="h-3.5 w-3.5" /> Flag Overdue &amp; Suspend Vendor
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
                        Verify Invoice Hash
                      </button>
                    )}
                    {ms.deliveryProofCID && (
                      <button
                        onClick={() => openTamperChecker(ms, "delivery")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                      >
                        <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                        Verify Delivery Hash
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Donor Flag Form */}
                {flaggingMsId === ms.id && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5">
                    <div className="text-xs font-bold text-amber-900">
                      Flag Suspicious Activity to Verifier Queue
                    </div>
                    <input
                      type="text"
                      placeholder="Describe the discrepancy (e.g., inflated price, missing vendor signature)..."
                      value={flagReasonInput}
                      onChange={(e) => setFlagReasonInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        disabled={txBusy || !flagReasonInput.trim()}
                        onClick={() =>
                          runTx("Flag Milestone Dispute", () =>
                            writeContract!.flagMilestone(
                              campaignId,
                              ms.id,
                              flagReasonInput.trim()
                            )
                          ).then(() => setFlaggingMsId(null))
                        }
                        className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                      >
                        Submit Flag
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

                {/* Inline Structured Invoice Request Builder (Actual Amount <= Cap!) */}
                {activeRequestMsId === ms.id && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Structured Invoice Release Request (Max: {formatEth(expectedPayout)} ETH)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setInvoiceItems([
                            ...invoiceItems,
                            { description: "", qty: 1, unitEth: "0.01", subtotalEth: "0.01" },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                      >
                        <Plus className="h-3 w-3" /> Add Line Item
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Actual Invoice Amount (ETH, &le; {formatEth(expectedPayout)})
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0.0001"
                          max={ethers.formatEther(expectedPayout)}
                          value={requestedEth}
                          onChange={(e) => setRequestedEth(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Invoice Reference #
                        </label>
                        <input
                          type="text"
                          value={invoiceNumber}
                          onChange={(e) => setInvoiceNumber(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {invoiceItems.map((line, i) => (
                        <div key={i} className="grid grid-cols-12 gap-1.5 items-center">
                          <input
                            type="text"
                            placeholder="Item description"
                            value={line.description}
                            onChange={(e) =>
                              setInvoiceItems(
                                invoiceItems.map((x, idx) =>
                                  idx === i ? { ...x, description: e.target.value } : x
                                )
                              )
                            }
                            className="col-span-6 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                          />
                          <input
                            type="number"
                            placeholder="Qty"
                            value={line.qty}
                            onChange={(e) =>
                              setInvoiceItems(
                                invoiceItems.map((x, idx) =>
                                  idx === i ? { ...x, qty: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="col-span-2 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Subtotal ETH"
                            value={line.subtotalEth}
                            onChange={(e) =>
                              setInvoiceItems(
                                invoiceItems.map((x, idx) =>
                                  idx === i ? { ...x, subtotalEth: e.target.value } : x
                                )
                              )
                            }
                            className="col-span-3 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                          />
                          {invoiceItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setInvoiceItems(invoiceItems.filter((_, idx) => idx !== i))
                              }
                              className="col-span-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <input
                      type="file"
                      onChange={(e) => setInvoiceAttachment(e.target.files?.[0] || null)}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-3 py-1.5 file:text-xs file:font-semibold file:text-white"
                    />

                    <div className="flex gap-2">
                      <button
                        disabled={txBusy || !requestedEth}
                        onClick={() => handleRequestRelease(ms)}
                        className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                      >
                        {txBusy ? "Anchoring Invoice..." : `Request ${requestedEth} ETH Release`}
                      </button>
                      <button
                        onClick={() => setActiveRequestMsId(null)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-200 cursor-pointer"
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
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <FundLifecycleDonut
              totalRaisedWei={campaign.raisedAmount}
              confirmedWei={breakdown.confirmedWei}
              disbursedPendingWei={breakdown.disbursedPendingWei}
              escrowWei={breakdown.escrowWei}
              refundedWei={breakdown.refundedWei}
              title="Fund Allocation"
            />
            <DonorVotingPowerChart donors={donors} />
          </div>
          <CumulativeDonationsChart donations={donations} />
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
    </div>
  );
};
