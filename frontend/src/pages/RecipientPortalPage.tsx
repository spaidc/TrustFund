import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ethers } from "ethers";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  Receipt,
  ShieldCheck,
  UserPlus,
  Wallet,
  XCircle,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  CONSENT_EIP712_TYPES,
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
  getEip712Domain,
  mapEntity,
} from "../services/contractService";
import { relayMetaTx, uploadStructuredProof } from "../services/ipfsService";
import {
  ApplicationStatus,
  CAMPAIGN_CATEGORIES,
  CampaignData,
  CampaignStatus,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
} from "../types/charity";
import {
  formatAsset,
  formatDateTime,
  formatEth,
  formatTimeRemaining,
  getAssetSymbol,
  isTokenCampaign,
  parseContractError,
  shortAddress,
} from "../utils/format";
import { chainNow } from "../utils/clock";
import { isPaid } from "../utils/statement";
import { TamperCheckerModal } from "../components/TamperCheckerModal";
import { ExpenseStatementCard } from "../components/StructuredProofViewer";
import { StatementForm } from "../components/StatementForm";
import { ConfirmActionModal, ConfirmDialogConfig } from "../components/ConfirmActionModal";

interface AssignedItem {
  campaign: CampaignData;
  milestone: MilestoneData;
}

export const RecipientPortalPage: React.FC = () => {
  const {
    account,
    chainId,
    signer,
    contractAddress,
    readContract,
    writeContract,
    readRegistry,
    writeRegistry,
    isConnected,
    connectWallet,
    refreshTick,
    triggerRefresh,
  } = useWeb3();

  const [myEntity, setMyEntity] = useState<RegisteredEntityData | null>(null);
  const [items, setItems] = useState<AssignedItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Milestone whose statement form is open
  const [activeKey, setActiveKey] = useState<string | null>(null);

  // Consent decline reason
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});

  // Self-application form
  const [appOrgName, setAppOrgName] = useState("");
  const [appCategory, setAppCategory] = useState<string>("Healthcare");
  const [appRegNumber, setAppRegNumber] = useState("");
  const [appJurisdiction, setAppJurisdiction] = useState("");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [tamperModal, setTamperModal] = useState<{
    open: boolean;
    campaignId: number;
    milestone: MilestoneData;
  } | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !readRegistry || !account) {
        setItems([]);
        setMyEntity(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [campaigns, rawEntity] = await Promise.all([
          fetchAllCampaigns(readContract),
          readRegistry.getEntity(account),
        ]);
        const msMap = await fetchAllMilestonesByCampaign(readContract, campaigns);
        const lower = account.toLowerCase();
        const mine: AssignedItem[] = [];
        campaigns.forEach((c) => {
          (msMap[c.id] || []).forEach((ms) => {
            if (ms.recipient.toLowerCase() === lower) mine.push({ campaign: c, milestone: ms });
          });
        });

        if (!active) return;
        setItems(mine);
        setMyEntity(
          rawEntity?.wallet && rawEntity.wallet !== ethers.ZeroAddress ? mapEntity(rawEntity) : null
        );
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
  }, [readContract, readRegistry, account, refreshTick]);

  const pendingConsents = useMemo(
    () =>
      items.filter(
        (i) => i.campaign.status === CampaignStatus.Pending && !i.milestone.recipientAccepted
      ),
    [items]
  );

  const stats = useMemo(() => {
    let receivedEth = 0n;
    let receivedUsdc = 0n;
    let statementsDue = 0;
    let underReview = 0;
    for (const { campaign, milestone } of items) {
      if (isPaid(milestone)) {
        if (isTokenCampaign(campaign.token)) receivedUsdc += milestone.disbursedAmount;
        else receivedEth += milestone.disbursedAmount;
      }
      if (
        !milestone.flagged &&
        (milestone.status === MilestoneStatus.Disbursed ||
          milestone.status === MilestoneStatus.Disputed)
      ) {
        statementsDue++;
      }
      if (milestone.status === MilestoneStatus.Reported) underReview++;
    }
    return { receivedEth, receivedUsdc, statementsDue, underReview };
  }, [items]);

  const fmtUsdc = (v: bigint) => formatAsset(v, "0x0000000000000000000000000000000000000001");

  const runTx = async (label: string, fn: () => Promise<{ wait: () => Promise<unknown> }>) => {
    setBusy(true);
    setNotice(null);
    try {
      const tx = await fn();
      await tx.wait();
      setNotice({ type: "success", text: `${label} confirmed on-chain.` });
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleGaslessAccept = async (campaignId: number, milestoneId: number) => {
    if (!signer || !contractAddress || !account) return;
    setBusy(true);
    setNotice(null);
    try {
      const deadline = BigInt(chainNow() + 3600);
      const sig = await signer.signTypedData(
        getEip712Domain(chainId, contractAddress),
        CONSENT_EIP712_TYPES,
        {
          campaignId: BigInt(campaignId),
          milestoneId: BigInt(milestoneId),
          recipient: account,
          deadline,
        }
      );
      const relayed = await relayMetaTx(chainId, "acceptMilestoneAssignmentBySig", {
        campaignId,
        milestoneId,
        sigDeadline: deadline.toString(),
        recipientSignature: sig,
      });
      setNotice({
        type: "success",
        text: `Assignment accepted. The relayer ${shortAddress(relayed.relayedBy, 4)} paid the gas.`,
      });
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const executeApplyVerification = async () => {
    if (!writeRegistry) return;
    setBusy(true);
    setNotice(null);
    try {
      const kycPayload = {
        type: "entity_kyc",
        orgName: appOrgName.trim(),
        registrationNumber: appRegNumber.trim(),
        jurisdiction: appJurisdiction.trim(),
        submittedAt: new Date().toISOString(),
      };
      const uploaded = await uploadStructuredProof(`kyc-app-${Date.now()}.json`, kycPayload);
      const tx = await writeRegistry.applyForVerification(
        appOrgName.trim(),
        appCategory,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setNotice({
        type: "success",
        text: "Application submitted. The compliance verifier will review it.",
      });
      setAppOrgName("");
      setAppRegNumber("");
      setAppJurisdiction("");
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyVerification = (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeRegistry) return;
    setConfirmConfig({
      title: "Submit KYC Verification Application?",
      description:
        "Your details are stored and their hash is recorded on-chain for KYC review.",
      tone: "indigo",
      confirmLabel: "Submit Application",
      details: [
        { label: "Organization", value: appOrgName.trim() },
        { label: "Registration #", value: appRegNumber.trim() },
      ],
      onConfirm: executeApplyVerification,
    });
  };

  if (!isConnected) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-3">
        <h1 className="text-xl font-bold text-slate-900">Recipient Portal</h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Connect your organization&rsquo;s wallet to accept assignments, receive payouts and file
          expense statements, or to apply for verification.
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

  const nowSec = chainNow();
  const isSuspended =
    myEntity?.applicationStatus === ApplicationStatus.Approved && !myEntity.active;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Recipient Portal
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Accept assignments, receive payouts from escrow, and account for how the money was spent.
          </p>
        </div>

        {myEntity && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs">
            <ShieldCheck
              className={`h-4 w-4 ${myEntity.active ? "text-emerald-600" : "text-amber-500"}`}
            />
            <div>
              <div className="font-bold text-slate-900">{myEntity.orgName}</div>
              <div className="text-[11px] text-slate-500">
                {myEntity.active
                  ? "Verified Active"
                  : myEntity.applicationStatus === ApplicationStatus.Pending
                  ? "Application Pending Review"
                  : isSuspended
                  ? "Suspended"
                  : "Not verified"}
              </div>
            </div>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
            notice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Self-Service Registration Card if not active */}
      {(!myEntity || (!myEntity.active && myEntity.applicationStatus !== ApplicationStatus.Pending)) && (
        <form
          onSubmit={handleApplyVerification}
          className="rounded-2xl border border-indigo-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <UserPlus className="h-4 w-4 text-indigo-600" />
            {isSuspended ? "Apply to be verified again" : "Apply to Join the On-Chain Verified Registry"}
          </div>
          {isSuspended && myEntity && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
              <strong>Your registration is suspended:</strong> {myEntity.statusReason}. You cannot
              receive new payouts. File any missing expense statement below, then apply again.
            </div>
          )}
          {myEntity?.applicationStatus === ApplicationStatus.Rejected && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              Previous application rejected: {myEntity.statusReason}. You may submit a revised application.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Official organization or school name"
              value={appOrgName}
              onChange={(e) => setAppOrgName(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <select
              value={appCategory}
              onChange={(e) => setAppCategory(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white focus:border-emerald-500 focus:outline-none"
            >
              {CAMPAIGN_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Registration / Tax ID (e.g., VN-EDU-2026-99)"
              value={appRegNumber}
              onChange={(e) => setAppRegNumber(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              required
              placeholder="Province / Jurisdiction"
              value={appJurisdiction}
              onChange={(e) => setAppJurisdiction(e.target.value)}
              className="sm:col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !writeRegistry}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {busy ? "Submitting..." : "Submit Verification Application"}
          </button>
        </form>
      )}

      {myEntity?.applicationStatus === ApplicationStatus.Pending && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <strong>Application Under Review:</strong> Your verification request for{" "}
          <strong>{myEntity.orgName}</strong> is waiting for the
          compliance verifier.
        </div>
      )}

      {/* Personal KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Assignments to Accept</div>
          <div className="mt-2 text-2xl font-bold text-amber-600">{pendingConsents.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Received from Escrow</div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {stats.receivedEth > 0n || stats.receivedUsdc === 0n ? (
              <>
                {formatEth(stats.receivedEth)}{" "}
                <span className="text-sm font-medium text-slate-400">ETH</span>
              </>
            ) : (
              <>
                {fmtUsdc(stats.receivedUsdc)}{" "}
                <span className="text-sm font-medium text-slate-400">USDC</span>
              </>
            )}
          </div>
          {stats.receivedEth > 0n && stats.receivedUsdc > 0n && (
            <div className="mt-0.5 text-xs font-bold text-sky-700">
              + {fmtUsdc(stats.receivedUsdc)} USDC
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Statements to File</div>
          <div className="mt-2 text-2xl font-bold text-sky-600">{stats.statementsDue}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Statements Under Review</div>
          <div className="mt-2 text-2xl font-bold text-violet-600">{stats.underReview}</div>
        </div>
      </div>

      {/* Assignments waiting for consent */}
      {pendingConsents.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            Assignments to Accept ({pendingConsents.length})
          </h2>
          {pendingConsents.map(({ campaign, milestone }) => {
            const k = `${campaign.id}-${milestone.id}`;
            return (
              <div
                key={k}
                className="rounded-2xl border border-amber-300 bg-amber-50/40 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                      Consent Required Before Approval
                    </span>
                    <h3 className="mt-1.5 text-base font-bold text-slate-900">
                      {campaign.title} &mdash; Milestone #{milestone.id + 1}: {milestone.title}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Organizer: <strong>{campaign.organizerName}</strong> &bull; You would receive up
                      to{" "}
                      <strong>
                        {formatAsset(milestone.amount, campaign.token)}{" "}
                        {getAssetSymbol(campaign.token)}
                      </strong>{" "}
                      and must file an expense statement within 30 days of the payout.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/60">
                  <button
                    disabled={busy || !writeContract}
                    onClick={() =>
                      setConfirmConfig({
                        title: `Accept Milestone #${milestone.id + 1} Assignment?`,
                        description:
                          "Your organization agrees to receive this money, spend it on the milestone and account for it with invoices within 30 days.",
                        tone: "emerald",
                        confirmLabel: "Accept Assignment",
                        details: [
                          { label: "Campaign", value: campaign.title },
                          { label: "Milestone", value: `M#${milestone.id + 1} · ${milestone.title}` },
                          {
                            label: "Up to",
                            value: `${formatAsset(milestone.amount, campaign.token)} ${getAssetSymbol(campaign.token)}`,
                          },
                        ],
                        onConfirm: () =>
                          runTx(`Accept Milestone #${milestone.id + 1} Assignment`, () =>
                            writeContract!.acceptMilestoneAssignment(campaign.id, milestone.id)
                          ),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Accept Assignment
                  </button>
                  <button
                    disabled={busy || !signer}
                    onClick={() =>
                      setConfirmConfig({
                        title: `Gasless Accept Milestone #${milestone.id + 1}?`,
                        description:
                          "You sign the consent; a relayer submits it and pays the gas.",
                        tone: "indigo",
                        confirmLabel: "Sign & Relay (0 ETH)",
                        details: [
                          { label: "Campaign", value: campaign.title },
                          { label: "Milestone", value: `M#${milestone.id + 1} · ${milestone.title}` },
                        ],
                        onConfirm: () => handleGaslessAccept(campaign.id, milestone.id),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> Gasless Accept (0 ETH)
                  </button>
                  <input
                    type="text"
                    placeholder="Reason if declining (cancels campaign)..."
                    value={declineReasons[k] || ""}
                    onChange={(e) => setDeclineReasons({ ...declineReasons, [k]: e.target.value })}
                    className="flex-1 min-w-[200px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-rose-400 focus:outline-none"
                  />
                  <button
                    disabled={busy || !writeContract || !(declineReasons[k] || "").trim()}
                    onClick={() =>
                      setConfirmConfig({
                        title: `Decline Milestone #${milestone.id + 1} Assignment?`,
                        description:
                          "Declining an assignment immediately cancels this campaign and unlocks 100% refunds for donors.",
                        tone: "rose",
                        confirmLabel: "Decline & Cancel Campaign",
                        details: [
                          { label: "Campaign", value: campaign.title },
                          { label: "Reason", value: declineReasons[k].trim() },
                        ],
                        onConfirm: () =>
                          runTx("Decline Assignment", () =>
                            writeContract!.declineMilestoneAssignment(
                              campaign.id,
                              milestone.id,
                              declineReasons[k].trim()
                            )
                          ),
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Decline
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Assigned Milestones List */}
      {loading ? (
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No milestones assigned to wallet <span className="font-mono">{shortAddress(account || "", 6)}</span> yet.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map(({ campaign, milestone }) => {
            const key = `${campaign.id}-${milestone.id}`;
            const meta = MILESTONE_STATUS_META[milestone.status];
            const shownAmount =
              milestone.disbursedAmount > 0n
                ? milestone.disbursedAmount
                : milestone.requestedAmount > 0n
                ? milestone.requestedAmount
                : milestone.amount;
            const isOverdue =
              milestone.statementDeadline > 0 && nowSec > milestone.statementDeadline;
            const canFile =
              milestone.status === MilestoneStatus.Disbursed ||
              milestone.status === MilestoneStatus.Disputed;

            return (
              <div
                key={key}
                className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/campaign/${campaign.id}`}
                        className="text-xs font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1"
                      >
                        {campaign.title} <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    <h3 className="mt-1 text-base font-bold text-slate-900">
                      Milestone #{milestone.id + 1}: {milestone.title}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">{milestone.description}</p>
                  </div>

                  <div className="text-right">
                    <div className="text-lg font-bold text-slate-900">
                      {formatAsset(shownAmount, campaign.token)} {getAssetSymbol(campaign.token)}
                    </div>
                    <span
                      className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                </div>

                {milestone.flagged && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>
                      A donor flagged this milestone: {milestone.flagReason}. You can file again once a
                      verifier has decided.
                    </span>
                  </div>
                )}

                {canFile && !milestone.flagged && (
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    {milestone.reviewNote && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <strong>Returned by the verifier:</strong> {milestone.reviewNote}
                      </div>
                    )}
                    <div
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isOverdue
                          ? "border-rose-300 bg-rose-50 font-semibold text-rose-800"
                          : "border-sky-200 bg-sky-50 text-sky-900"
                      }`}
                    >
                      {isOverdue ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                      ) : (
                        <Clock className="h-4 w-4 shrink-0 text-sky-600" />
                      )}
                      <span>
                        Expense statement due by {formatDateTime(milestone.statementDeadline)} (
                        {formatTimeRemaining(milestone.statementDeadline)})
                      </span>
                    </div>
                    {activeKey === key ? (
                      <StatementForm
                        campaign={campaign}
                        milestone={milestone}
                        onCancel={() => setActiveKey(null)}
                        onDone={(text) => {
                          setActiveKey(null);
                          setNotice({ type: "success", text });
                          triggerRefresh();
                        }}
                      />
                    ) : (
                      <button
                        onClick={() => setActiveKey(key)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        {milestone.reviewNote ? "Correct the statement" : "File expense statement"}
                      </button>
                    )}
                  </div>
                )}

                {milestone.status === MilestoneStatus.Reported && (
                  <p className="text-xs text-slate-600">
                    Under review until {formatDateTime(milestone.reviewDeadline)}. If no verifier
                    responds and no donor flags it, anyone can settle it after that.
                  </p>
                )}

                {(milestone.status === MilestoneStatus.Reported ||
                  milestone.status === MilestoneStatus.Confirmed) && (
                  <div className="space-y-2.5">
                    <ExpenseStatementCard milestone={milestone} token={campaign.token} />
                    <button
                      onClick={() =>
                        setTamperModal({ open: true, campaignId: campaign.id, milestone })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" /> Verify Statement Hash
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tamperModal && (
        <TamperCheckerModal
          isOpen={tamperModal.open}
          onClose={() => setTamperModal(null)}
          campaignId={tamperModal.campaignId}
          milestoneId={tamperModal.milestone.id}
          milestoneTitle={tamperModal.milestone.title}
          proofType="statement"
          storedCID={tamperModal.milestone.statementCID}
          storedHash={tamperModal.milestone.statementHash}
          readContract={readContract}
        />
      )}

      <ConfirmActionModal
        config={confirmConfig}
        busy={busy}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
