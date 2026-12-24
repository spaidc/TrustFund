import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ethers } from "ethers";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Flag,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllEntities,
  fetchAllMilestonesByCampaign,
  fetchSeparatedRoles,
  fetchTimelockState,
} from "../services/contractService";
import { uploadStructuredProof } from "../services/ipfsService";
import {
  ApplicationStatus,
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_STATUS_META,
  CampaignData,
  CampaignStatus,
  DueDiligenceProof,
  GovernanceProposalData,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
  getCampaignStatusLabel,
} from "../types/charity";
import {
  formatAsset,
  formatDateTime,
  formatEth,
  getAssetSymbol,
  isTokenCampaign,
  parseContractError,
  shortAddress,
} from "../utils/format";
import { FundLifecycleDonut } from "../components/CampaignCharts";
import {
  EstimateCard,
  ExpenseStatementCard,
  ProposalAndScreeningDrawer,
} from "../components/StructuredProofViewer";
import { StatementReviewActions } from "../components/StatementReviewActions";
import { chainNow } from "../utils/clock";
import { ConfirmActionModal, ConfirmDialogConfig } from "../components/ConfirmActionModal";

type AdminTab = "campaigns" | "statements" | "disputes" | "registry" | "verifiers";

export const AdminPanelPage: React.FC = () => {
  const {
    account,
    readContract,
    writeContract,
    readRegistry,
    writeRegistry,
    readTimelock,
    writeTimelock,
    registryAddress,
    timelockAddress,
    isAdmin,
    isEntityVerifier,
    isInvoiceVerifier,
    isPauser,
    isMultisigOwner,
    isPaused,
    refreshTick,
    triggerRefresh,
  } = useWeb3();

  const [tab, setTab] = useState<AdminTab>("campaigns");
  const [campaigns, setCampaigns] = useState<CampaignData[]>([]);
  const [milestonesMap, setMilestonesMap] = useState<Record<number, MilestoneData[]>>({});
  const [entities, setEntities] = useState<RegisteredEntityData[]>([]);
  const [entityVerifiers, setEntityVerifiers] = useState<string[]>([]);
  const [invoiceVerifiers, setInvoiceVerifiers] = useState<string[]>([]);
  const [pausers, setPausers] = useState<string[]>([]);
  const [forfeitedBonds, setForfeitedBonds] = useState<bigint>(0n);
  const [timelockInfo, setTimelockInfo] = useState<{
    owners: string[];
    threshold: number;
    minDelay: number;
    proposals: GovernanceProposalData[];
  } | null>(null);
  const [confirmedByMe, setConfirmedByMe] = useState<Record<number, boolean>>({});

  const [cancelReasons, setCancelReasons] = useState<Record<number, string>>({});
  const [ddNotes, setDdNotes] = useState<Record<number, string>>({});
  const [appRejectReasons, setAppRejectReasons] = useState<Record<string, string>>({});
  const [flagNotes, setFlagNotes] = useState<Record<string, string>>({});

  // Register new entity form
  const [newRecWallet, setNewRecWallet] = useState("");
  const [newRecName, setNewRecName] = useState("");
  const [newRecCategory, setNewRecCategory] = useState<string>("Disaster Relief");
  const [newRecLegalRef, setNewRecLegalRef] = useState("");

  // Governance role proposal form
  const [newRoleAddr, setNewRoleAddr] = useState("");
  const [newRoleKind, setNewRoleKind] = useState<"entity" | "invoice" | "pauser">("entity");

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !readRegistry) return;
      try {
        const [list, entityList, roles, forfeited, tlState] = await Promise.all([
          fetchAllCampaigns(readContract),
          fetchAllEntities(readRegistry),
          fetchSeparatedRoles(readRegistry),
          readContract.forfeitedFlagBonds().catch(() => 0n),
          readTimelock ? fetchTimelockState(readTimelock).catch(() => null) : Promise.resolve(null),
        ]);
        const msMap = await fetchAllMilestonesByCampaign(readContract, list);
        const confMap: Record<number, boolean> = {};
        if (tlState && readTimelock && account) {
          const checks = await Promise.all(
            tlState.proposals.map((p) => readTimelock.hasConfirmed(p.id, account).catch(() => false))
          );
          tlState.proposals.forEach((p, idx) => {
            confMap[p.id] = Boolean(checks[idx]);
          });
        }
        if (!active) return;
        setCampaigns(list);
        setMilestonesMap(msMap);
        setEntities(entityList);
        setEntityVerifiers(roles.entityVerifiers);
        setInvoiceVerifiers(roles.invoiceVerifiers);
        setPausers(roles.pausers);
        setForfeitedBonds(BigInt(forfeited));
        setTimelockInfo(tlState);
        setConfirmedByMe(confMap);
      } catch (err) {
        console.error(err);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [readContract, readRegistry, readTimelock, account, refreshTick]);

  const exec = async (label: string, fn: () => Promise<{ wait: () => Promise<unknown> }>) => {
    setBusy(true);
    setNotice(null);
    try {
      const tx = await fn();
      await tx.wait();
      setNotice({ type: "success", text: `${label} succeeded on-chain.` });
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveCampaign = async (c: CampaignData) => {
    if (!writeContract) return;
    setBusy(true);
    setNotice(null);
    try {
      const ddPayload: DueDiligenceProof = {
        type: "due_diligence",
        reviewedBy: "TrustFund Platform Verifier",
        checks: [
          { label: "Organizer identity & proposal scope verified", passed: true },
          { label: "Every recipient is active in the Verified Registry", passed: true },
          { label: "Every recipient accepted its assignment on-chain", passed: true },
          { label: "Milestone budgets & execution timeline reviewed", passed: true },
        ],
        notes:
          (ddNotes[c.id] || "").trim() ||
          `Approved campaign #${c.id} after checking its recipients and budget.`,
      };
      const uploaded = await uploadStructuredProof(`dd-campaign-${c.id}.json`, ddPayload);
      const tx = await writeContract.approveCampaign(c.id, uploaded.cid, uploaded.sha256Hash);
      await tx.wait();
      setNotice({
        type: "success",
        text: `Campaign #${c.id} approved with Due-Diligence Proof (${uploaded.cid})!`,
      });
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const executeRegisterEntity = async () => {
    if (!writeRegistry) return;
    setBusy(true);
    setNotice(null);
    try {
      const kycPayload = {
        type: "entity_kyc",
        orgName: newRecName.trim(),
        registrationNumber: newRecLegalRef.trim() || "VERIFIED-BY-ADMIN",
        verifiedAt: new Date().toISOString(),
      };
      const uploaded = await uploadStructuredProof(`kyc-${Date.now()}.json`, kycPayload);
      const tx = await writeRegistry.registerEntity(
        newRecWallet.trim(),
        newRecName.trim(),
        newRecCategory,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setNotice({ type: "success", text: `Registered ${newRecName} in Verified Registry!` });
      setNewRecWallet("");
      setNewRecName("");
      setNewRecLegalRef("");
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterEntity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeRegistry) return;
    if (!ethers.isAddress(newRecWallet.trim())) {
      setNotice({ type: "error", text: "Invalid Ethereum wallet address." });
      return;
    }
    setConfirmConfig({
      title: "Register a verified recipient?",
      description:
        "Grants on-chain Verified Registry status under your attestor address (verifiedBy) with KYC proof anchored.",
      tone: "emerald",
      confirmLabel: "Register Recipient",
      details: [
        { label: "Organization", value: newRecName.trim() },
        { label: "Category", value: newRecCategory },
        { label: "Wallet", value: newRecWallet.trim() },
      ],
      onConfirm: executeRegisterEntity,
    });
  };

  const platformMetrics = useMemo(() => {
    let totalRaised = 0n;
    let totalDisbursed = 0n;
    let totalRefunded = 0n;
    let totalConfirmed = 0n;
    let usdcRaised = 0n;
    let usdcDisbursed = 0n;
    let usdcRefunded = 0n;

    for (const c of campaigns) {
      if (isTokenCampaign(c.token)) {
        usdcRaised += c.raisedAmount;
        usdcDisbursed += c.disbursedAmount;
        usdcRefunded += c.refundedAmount;
        continue;
      }
      totalRaised += c.raisedAmount;
      totalDisbursed += c.disbursedAmount;
      totalRefunded += c.refundedAmount;
      for (const m of milestonesMap[c.id] || []) {
        if (m.status === MilestoneStatus.Confirmed) {
          totalConfirmed += m.disbursedAmount > 0n ? m.disbursedAmount : m.amount;
        }
      }
    }

    const disbursedPending =
      totalDisbursed > totalConfirmed ? totalDisbursed - totalConfirmed : 0n;
    const totalEscrow =
      totalRaised > totalDisbursed + totalRefunded
        ? totalRaised - totalDisbursed - totalRefunded
        : 0n;
    const usdcEscrow =
      usdcRaised > usdcDisbursed + usdcRefunded
        ? usdcRaised - usdcDisbursed - usdcRefunded
        : 0n;

    return {
      totalRaised,
      totalDisbursed,
      totalRefunded,
      totalConfirmed,
      disbursedPending,
      totalEscrow,
      usdcRaised,
      usdcDisbursed,
      usdcEscrow,
    };
  }, [campaigns, milestonesMap]);

  const fmtUsdc = (v: bigint) => formatAsset(v, "0x0000000000000000000000000000000000000001");

  const pendingCampaigns = campaigns.filter((c) => c.status === CampaignStatus.Pending);
  const activeCampaigns = campaigns.filter((c) => c.status === CampaignStatus.Active);
  const pendingApplications = entities.filter(
    (e) => e.applicationStatus === ApplicationStatus.Pending
  );

  const statementsToReview = campaigns.flatMap((campaign) =>
    (milestonesMap[campaign.id] || [])
      .filter((m) => m.status === MilestoneStatus.Reported)
      .map((milestone) => ({ campaign, milestone }))
  );

  const nowSec = chainNow();
  const disputeAlerts = useMemo(() => {
    const list: Array<{ campaign: CampaignData; milestone: MilestoneData; kind: "flag" | "overdue" }> = [];
    campaigns.forEach((c) => {
      (milestonesMap[c.id] || []).forEach((m) => {
        if (m.flagged) list.push({ campaign: c, milestone: m, kind: "flag" });
        if (
          m.status === MilestoneStatus.Disbursed &&
          m.statementDeadline > 0 &&
          nowSec > m.statementDeadline
        ) {
          list.push({ campaign: c, milestone: m, kind: "overdue" });
        }
      });
    });
    return list;
  }, [campaigns, milestonesMap, nowSec]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Admin &amp; Verifier Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Approve campaigns, review expense statements, resolve donor flags, and verify recipients.
          </p>
        </div>

        {isPauser && writeContract && (
          <button
            disabled={busy}
            onClick={() =>
              setConfirmConfig({
                title: isPaused ? "Resume Protocol Operations?" : "Trigger Emergency Pause?",
                description: isPaused
                  ? "Unpauses TrustFund so donations, voting, and milestone payouts can resume."
                  : "Immediately freezes all state-changing protocol actions (donations, releases, votes) across TrustFund.",
                tone: isPaused ? "emerald" : "rose",
                confirmLabel: isPaused ? "Resume Protocol" : "Pause Protocol",
                onConfirm: () =>
                  exec(isPaused ? "Unpause Contract" : "Emergency Pause", () =>
                    isPaused ? writeContract.unpause() : writeContract.pause()
                  ),
              })
            }
            className={`inline-flex items-center gap-2 self-start rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 ${
              isPaused ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
            }`}
          >
            {isPaused ? (
              <>
                <PlayCircle className="h-4 w-4" /> Resume Protocol (PAUSER)
              </>
            ) : (
              <>
                <PauseCircle className="h-4 w-4" /> Emergency Pause (PAUSER)
              </>
            )}
          </button>
        )}
      </div>

      {/* Active Role Separation Banner */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-600">Your Active Governance Roles:</span>
          {isEntityVerifier && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-bold text-emerald-800">
              Recipient KYC
            </span>
          )}
          {isInvoiceVerifier && (
            <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 font-bold text-indigo-800">
              Campaign &amp; Statement Verifier
            </span>
          )}
          {isPauser && (
            <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-bold text-rose-800">
              Emergency Pauser
            </span>
          )}
          {isMultisigOwner && (
            <span className="rounded-full bg-purple-100 px-2.5 py-0.5 font-bold text-purple-800">
              Multisig+Timelock Signer
            </span>
          )}
          {!isEntityVerifier && !isInvoiceVerifier && !isPauser && !isMultisigOwner && !isAdmin && (
            <span className="text-amber-800 font-medium">
              Read-only viewer — switch to Platform Admin (#0) or Compliance Co-Admin (#9) in the top-right menu.
            </span>
          )}
        </div>
        {isEntityVerifier && !isInvoiceVerifier && (
          <p className="text-[11px] text-slate-500">
            <strong>Compliance Co-Admin scope:</strong> you verify and revoke recipients under{" "}
            <em>Registry &amp; Apps</em> and co-sign 2-of-2 multisig proposals. Whoever verifies a
            recipient cannot approve its spending, so campaign approval and statement review belong
            to <strong>Platform Admin (#0)</strong>.
          </p>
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

      {/* Platform Treasury Overview */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-5 grid grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
            <span className="text-xs font-medium text-slate-500">Platform Total Raised</span>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {formatEth(platformMetrics.totalRaised)}{" "}
              <span className="text-sm font-medium text-slate-400">ETH</span>
            </div>
            {platformMetrics.usdcRaised > 0n && (
              <div className="mt-0.5 text-xs font-bold text-sky-700">
                + {fmtUsdc(platformMetrics.usdcRaised)} USDC
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
            <span className="text-xs font-medium text-slate-500">Paid to Recipients</span>
            <div className="mt-2 text-2xl font-bold text-emerald-600">
              {formatEth(platformMetrics.totalDisbursed)}{" "}
              <span className="text-sm font-medium text-emerald-400">ETH</span>
            </div>
            {platformMetrics.usdcDisbursed > 0n && (
              <div className="mt-0.5 text-xs font-bold text-emerald-700">
                + {fmtUsdc(platformMetrics.usdcDisbursed)} USDC
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
            <span className="text-xs font-medium text-slate-500">Locked in Escrow</span>
            <div className="mt-2 text-2xl font-bold text-amber-600">
              {formatEth(platformMetrics.totalEscrow)}{" "}
              <span className="text-sm font-medium text-amber-400">ETH</span>
            </div>
            {platformMetrics.usdcEscrow > 0n && (
              <div className="mt-0.5 text-xs font-bold text-amber-700">
                + {fmtUsdc(platformMetrics.usdcEscrow)} USDC
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
            <span className="text-xs font-medium text-slate-500">Waiting for Action</span>
            <div className="mt-2 text-2xl font-bold text-purple-600">
              {disputeAlerts.length + pendingApplications.length + statementsToReview.length}
            </div>
          </div>
        </div>
        <div className="lg:col-span-7">
          <FundLifecycleDonut
            totalRaisedWei={platformMetrics.totalRaised}
            confirmedWei={platformMetrics.totalConfirmed}
            disbursedPendingWei={platformMetrics.disbursedPending}
            escrowWei={platformMetrics.totalEscrow}
            refundedWei={platformMetrics.totalRefunded}
            title="Platform-Wide Fund Lifecycle Breakdown"
          />
        </div>
      </section>

      {/* Admin Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6 overflow-x-auto">
        {[
          { id: "campaigns" as AdminTab, label: `Campaigns (${pendingCampaigns.length} pending)` },
          {
            id: "statements" as AdminTab,
            label: `Statements (${statementsToReview.length} to review)`,
          },
          { id: "disputes" as AdminTab, label: `Alerts & Disputes (${disputeAlerts.length})` },
          {
            id: "registry" as AdminTab,
            label: `Registry & Apps (${pendingApplications.length} new)`,
          },
          {
            id: "verifiers" as AdminTab,
            label: `Roles & Multisig (${entityVerifiers.length + invoiceVerifiers.length + pausers.length})`,
          },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap pb-3 text-sm font-semibold border-b-2 transition cursor-pointer ${
              tab === t.id
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Campaign Screening (with Proposal JSON + Milestone Consent Status!) */}
      {tab === "campaigns" && (
        <div className="space-y-6">
          {!isInvoiceVerifier && isEntityVerifier && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <strong>Read-only view for Compliance Co-Admin:</strong> Approving, rejecting, or
              cancelling campaigns requires <code>INVOICE_VERIFIER_ROLE</code> (held by{" "}
              <strong>Platform Admin #0</strong>).
            </div>
          )}
          <section className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              Pending Verification Queue ({pendingCampaigns.length})
            </h2>
            {pendingCampaigns.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                No pending campaigns awaiting review.
              </div>
            ) : (
              pendingCampaigns.map((c) => {
                const msList = milestonesMap[c.id] || [];
                const allConsented = msList.every((m) => m.recipientAccepted);
                return (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-amber-200 bg-white p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          #{c.id} &bull; {c.category}
                        </span>
                        <Link
                          to={`/campaign/${c.id}`}
                          className="mt-1 block text-base font-bold text-slate-900 hover:text-emerald-700"
                        >
                          {c.title}
                        </Link>
                        <p className="text-xs text-slate-500 mt-0.5">{c.description}</p>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-bold text-slate-900">
                          {formatAsset(c.goalAmount, c.token)} {getAssetSymbol(c.token)}
                        </div>
                        <div className="text-xs text-slate-500">{c.milestoneCount} milestone(s)</div>
                      </div>
                    </div>

                    <ProposalAndScreeningDrawer proposalCID={c.metadataCID} dueDiligenceCID="" />

                    {/* Recipient consent per milestone */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-slate-400">
                        Milestones &amp; Recipient Consent
                      </div>
                      {msList.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div>
                            <strong>
                              M{m.id + 1}: {m.title}
                            </strong>{" "}
                            ({formatAsset(m.amount, c.token)} {getAssetSymbol(c.token)}) &mdash;{" "}
                            <span className="font-medium">{m.recipientName}</span>
                          </div>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              m.recipientAccepted
                                ? "bg-emerald-100 text-emerald-700"
                                : "bg-amber-100 text-amber-700"
                            }`}
                          >
                            {m.recipientAccepted ? "Recipient accepted" : "Waiting for recipient"}
                          </span>
                        </div>
                      ))}
                    </div>

                    {isInvoiceVerifier && writeContract && (
                      <div className="space-y-2.5 pt-3 border-t border-slate-100">
                        {!allConsented && (
                          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                            You can approve once every recipient has accepted its assignment in the Recipient Portal.
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Structured Due-Diligence screening notes (stored & hashed on-chain)..."
                            value={ddNotes[c.id] || ""}
                            onChange={(e) => setDdNotes({ ...ddNotes, [c.id]: e.target.value })}
                            className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                          />
                          <button
                            disabled={busy || !allConsented}
                            onClick={() =>
                              setConfirmConfig({
                                title: `Approve & Publish Campaign #${c.id}?`,
                                description:
                                  "Stores your due-diligence checklist on-chain and opens the campaign for public donations.",
                                tone: "emerald",
                                confirmLabel: "Approve & Publish",
                                details: [
                                  { label: "Campaign", value: `#${c.id} · ${c.title}` },
                                  {
                                    label: "Goal",
                                    value: `${formatAsset(c.goalAmount, c.token)} ${getAssetSymbol(c.token)}`,
                                  },
                                ],
                                onConfirm: () => handleApproveCampaign(c),
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Publish
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Rejection reason..."
                            value={cancelReasons[c.id] || ""}
                            onChange={(e) =>
                              setCancelReasons({ ...cancelReasons, [c.id]: e.target.value })
                            }
                            className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                          />
                          <button
                            disabled={busy || !(cancelReasons[c.id] || "").trim()}
                            onClick={() =>
                              setConfirmConfig({
                                title: `Reject Campaign #${c.id}?`,
                                description:
                                  "Permanently cancels this pending campaign proposal with your stated reason.",
                                tone: "rose",
                                confirmLabel: "Confirm Reject",
                                details: [
                                  { label: "Campaign", value: `#${c.id} · ${c.title}` },
                                  { label: "Reason", value: cancelReasons[c.id].trim() },
                                ],
                                onConfirm: () =>
                                  exec(`Reject Campaign #${c.id}`, () =>
                                    writeContract.cancelCampaign(c.id, cancelReasons[c.id].trim())
                                  ),
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              Active Campaigns Oversight ({activeCampaigns.length})
            </h2>
            {activeCampaigns.map((c) => {
              const meta = CAMPAIGN_STATUS_META[c.status];
              return (
                <div
                  key={c.id}
                  className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        {getCampaignStatusLabel(c)}
                      </span>
                      <Link
                        to={`/campaign/${c.id}`}
                        className="ml-2 text-sm font-bold text-slate-900 hover:text-emerald-700 inline-flex items-center gap-1"
                      >
                        #{c.id}: {c.title} <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    <div className="text-xs text-slate-600">
                      Raised: <strong>{formatAsset(c.raisedAmount, c.token)}</strong> /{" "}
                      {formatAsset(c.goalAmount, c.token)} {getAssetSymbol(c.token)}
                    </div>
                  </div>
                  {isInvoiceVerifier && writeContract && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <input
                        type="text"
                        placeholder="Compliance cancellation reason..."
                        value={cancelReasons[c.id] || ""}
                        onChange={(e) =>
                          setCancelReasons({ ...cancelReasons, [c.id]: e.target.value })
                        }
                        className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                      />
                      <button
                        disabled={busy || !(cancelReasons[c.id] || "").trim()}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Cancel Active Campaign #${c.id}?`,
                            description:
                              "Immediately halts the campaign and unlocks 100% proportional escrow refunds for donors. This cannot be undone.",
                            tone: "rose",
                            confirmLabel: "Cancel Campaign & Unlock Refunds",
                            details: [
                              { label: "Campaign", value: `#${c.id} · ${c.title}` },
                              {
                                label: "Escrow Raised",
                                value: `${formatAsset(c.raisedAmount, c.token)} ${getAssetSymbol(c.token)}`,
                              },
                              { label: "Reason", value: cancelReasons[c.id].trim() },
                            ],
                            onConfirm: () =>
                              exec(`Cancel Campaign #${c.id}`, () =>
                                writeContract.cancelCampaign(c.id, cancelReasons[c.id].trim())
                              ),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Cancel &amp; Refund
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </div>
      )}

      {/* TAB 2: Expense statements waiting for a verifier */}
      {tab === "statements" && (
        <div className="space-y-4">
          <p className="max-w-3xl text-sm text-slate-600">
            Compare each invoice with the approved estimate and open the files. Look e-invoices up on
            the tax authority portal. Accepting a statement settles the milestone and unlocks the next
            one.
          </p>
          {!isInvoiceVerifier && isEntityVerifier && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              Read-only for you: the wallet that verifies recipients cannot also accept their
              spending. <strong>Platform Admin (#0)</strong> reviews statements.
            </div>
          )}
          {statementsToReview.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No statement is waiting for review.
            </div>
          ) : (
            statementsToReview.map(({ campaign, milestone }) => (
              <div
                key={`${campaign.id}-${milestone.id}`}
                className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Link
                      to={`/campaign/${campaign.id}`}
                      className="text-base font-bold text-slate-900 hover:text-emerald-700"
                    >
                      {campaign.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      Milestone #{milestone.id + 1}: {milestone.title} &bull; {milestone.recipientName}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-bold tabular-nums text-slate-900">
                      {formatAsset(milestone.spentAmount, campaign.token)}{" "}
                      {getAssetSymbol(campaign.token)}
                    </div>
                    <div className="text-xs text-slate-500">
                      spent of {formatAsset(milestone.disbursedAmount, campaign.token)} paid
                    </div>
                  </div>
                </div>
                <EstimateCard
                  cid={milestone.requestProofCID}
                  assetSymbol={getAssetSymbol(campaign.token)}
                />
                <ExpenseStatementCard milestone={milestone} token={campaign.token} />
                <StatementReviewActions
                  campaign={campaign}
                  milestone={milestone}
                  busy={busy}
                  runTx={exec}
                />
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: Alerts & Donor Disputes Queue */}
      {tab === "disputes" && (
        <div className="space-y-4">
          {!isInvoiceVerifier && isEntityVerifier && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <strong>Read-only view for Compliance Co-Admin:</strong> Resolving donor dispute flags
              requires <code>INVOICE_VERIFIER_ROLE</code> (held by <strong>Platform Admin #0</strong>).
            </div>
          )}
          {disputeAlerts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No open donor flags or overdue statements.
            </div>
          ) : (
            disputeAlerts.map(({ campaign, milestone, kind }) => {
              const k = `${campaign.id}-${milestone.id}-${kind}`;
              return (
                <div
                  key={k}
                  className="rounded-2xl border border-rose-200 bg-white p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                        {kind === "flag" ? (
                          <>
                            <Flag className="h-3 w-3" /> Donor Flagged Dispute
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="h-3 w-3" /> Statement Overdue
                          </>
                        )}
                      </span>
                      <Link
                        to={`/campaign/${campaign.id}`}
                        className="mt-1.5 block text-base font-bold text-slate-900 hover:text-emerald-700"
                      >
                        {campaign.title} &mdash; Milestone #{milestone.id + 1}: {milestone.title}
                      </Link>
                      {kind === "flag" && (
                        <p className="text-xs text-rose-800 mt-1">
                          <strong>Flag Reason:</strong> {milestone.flagReason}
                        </p>
                      )}
                      {kind === "overdue" && (
                        <p className="text-xs text-rose-800 mt-1">
                          {milestone.recipientName} received{" "}
                          {formatAsset(milestone.disbursedAmount, campaign.token)}{" "}
                          {getAssetSymbol(campaign.token)}. The statement was due{" "}
                          {formatDateTime(milestone.statementDeadline)}.
                        </p>
                      )}
                    </div>
                  </div>

                  {kind === "flag" && isInvoiceVerifier && writeContract && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <input
                        type="text"
                        placeholder="Resolution note..."
                        value={flagNotes[k] || ""}
                        onChange={(e) => setFlagNotes({ ...flagNotes, [k]: e.target.value })}
                        className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                      />
                      <button
                        disabled={busy || !(flagNotes[k] || "").trim()}
                        onClick={() =>
                          setConfirmConfig({
                            title: "Dismiss Donor Dispute Flag?",
                            description:
                              "Marks the flag invalid, forfeits the reporter's 0.01 ETH anti-spam bond, and unblocks the milestone.",
                            tone: "amber",
                            confirmLabel: "Dismiss Flag",
                            details: [
                              {
                                label: "Milestone",
                                value: `${campaign.title} · M#${milestone.id + 1}`,
                              },
                              { label: "Resolution Note", value: flagNotes[k].trim() },
                            ],
                            onConfirm: () =>
                              exec("Dismiss Dispute Flag", () =>
                                writeContract.resolveFlag(
                                  campaign.id,
                                  milestone.id,
                                  true,
                                  flagNotes[k].trim()
                                )
                              ),
                          })
                        }
                        className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        Dismiss Flag
                      </button>
                      <button
                        disabled={busy || !(flagNotes[k] || "").trim()}
                        onClick={() =>
                          setConfirmConfig({
                            title: "Uphold Flag & Reject Milestone?",
                            description:
                              "Confirms the dispute, automatically refunds the 0.01 ETH bond to the reporting donor, and rejects/suspends the milestone.",
                            tone: "rose",
                            confirmLabel: "Uphold Flag & Reject",
                            details: [
                              {
                                label: "Milestone",
                                value: `${campaign.title} · M#${milestone.id + 1}`,
                              },
                              { label: "Resolution Note", value: flagNotes[k].trim() },
                            ],
                            onConfirm: () =>
                              exec("Uphold Flag & Reject Milestone", () =>
                                writeContract.resolveFlag(
                                  campaign.id,
                                  milestone.id,
                                  false,
                                  flagNotes[k].trim()
                                )
                              ),
                          })
                        }
                        className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                      >
                        Uphold &amp; Reject Milestone
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: Registry & Pending Self-Applications */}
      {tab === "registry" && (
        <div className="space-y-6">
          {pendingApplications.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                Pending Verification Applications ({pendingApplications.length})
              </h2>
              {pendingApplications.map((app) => (
                <div
                  key={app.wallet}
                  className="rounded-2xl border border-indigo-200 bg-indigo-50/30 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{app.orgName}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {app.category} &bull; <span className="font-mono">{app.wallet}</span>
                      </div>
                    </div>
                  </div>
                  {isEntityVerifier && writeRegistry && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-indigo-100">
                      <button
                        disabled={busy}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Approve KYC for ${app.orgName}?`,
                            description:
                              "Activates this organization in the Verified Registry under your attestor wallet.",
                            tone: "emerald",
                            confirmLabel: "Approve Entity",
                            details: [
                              { label: "Organization", value: app.orgName },
                              { label: "Wallet", value: app.wallet },
                            ],
                            onConfirm: () =>
                              exec(`Approve ${app.orgName}`, () =>
                                writeRegistry.approveApplication(app.wallet)
                              ),
                          })
                        }
                        className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        Approve Entity
                      </button>
                      <input
                        type="text"
                        placeholder="Rejection reason..."
                        value={appRejectReasons[app.wallet] || ""}
                        onChange={(e) =>
                          setAppRejectReasons({
                            ...appRejectReasons,
                            [app.wallet]: e.target.value,
                          })
                        }
                        className="flex-1 min-w-[180px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        disabled={busy || !(appRejectReasons[app.wallet] || "").trim()}
                        onClick={() =>
                          setConfirmConfig({
                            title: `Reject KYC Application for ${app.orgName}?`,
                            description:
                              "Declines this verification request and records the rejection reason on-chain.",
                            tone: "rose",
                            confirmLabel: "Reject Application",
                            details: [
                              { label: "Organization", value: app.orgName },
                              { label: "Wallet", value: app.wallet },
                              { label: "Reason", value: appRejectReasons[app.wallet].trim() },
                            ],
                            onConfirm: () =>
                              exec(`Reject ${app.orgName}`, () =>
                                writeRegistry.rejectApplication(
                                  app.wallet,
                                  appRejectReasons[app.wallet].trim()
                                )
                              ),
                          })
                        }
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}

          {isEntityVerifier && writeRegistry && (
            <form
              onSubmit={handleRegisterEntity}
              className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <UserPlus className="h-4 w-4 text-emerald-600" />
                Register a Verified Recipient
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Wallet Address (0x...)"
                  value={newRecWallet}
                  onChange={(e) => setNewRecWallet(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Official organization name"
                  value={newRecName}
                  onChange={(e) => setNewRecName(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <select
                  value={newRecCategory}
                  onChange={(e) => setNewRecCategory(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
                >
                  {CAMPAIGN_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Legal Registration ID / Tax Ref (stored in KYC JSON)"
                  value={newRecLegalRef}
                  onChange={(e) => setNewRecLegalRef(e.target.value)}
                  className="sm:col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                Register Recipient
              </button>
            </form>
          )}

          <div className="space-y-3">
            {entities
              .filter((e) => e.applicationStatus !== ApplicationStatus.Pending)
              .map((rec) => (
                <div
                  key={rec.wallet}
                  className="rounded-2xl border border-slate-200/80 bg-white p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldCheck
                        className={`h-4 w-4 ${rec.active ? "text-emerald-600" : "text-slate-400"}`}
                      />
                      <span className="text-sm font-bold text-slate-900">{rec.orgName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          rec.active ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {rec.active ? "Active" : "Revoked / Inactive"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {rec.category} &bull; <span className="font-mono">{rec.wallet}</span>
                      {rec.verifiedBy && rec.verifiedBy !== ethers.ZeroAddress && (
                        <>
                          {" "}
                          &bull; Attested by{" "}
                          <span className="font-mono text-slate-700">
                            {shortAddress(rec.verifiedBy, 4)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {isEntityVerifier && writeRegistry && rec.active && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        setConfirmConfig({
                          title: `Revoke Verified Status for ${rec.orgName}?`,
                          description:
                            "Deactivates this entity in the Verified Registry and immediately blocks any pending milestone payout to this wallet.",
                          tone: "rose",
                          confirmLabel: "Confirm Revoke",
                          details: [
                            { label: "Organization", value: rec.orgName },
                            { label: "Wallet", value: rec.wallet },
                          ],
                          onConfirm: () =>
                            exec(`Revoke ${rec.orgName}`, () =>
                              writeRegistry.revokeEntity(rec.wallet, "Revoked by compliance verifier")
                            ),
                        })
                      }
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* TAB 5: Separated Roles & Multisig + Timelock Governance */}
      {tab === "verifiers" && (
        <div className="space-y-6">
          {/* Separated Least-Privilege Role Roster */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                title: "Recipient KYC Verifiers",
                subtitle: "Verify and revoke recipient organizations",
                list: entityVerifiers,
                badge: "bg-emerald-100 text-emerald-800",
                removeFn: "removeEntityVerifier",
              },
              {
                title: "Campaign & Statement Verifiers",
                subtitle: "Approve campaigns, review statements and resolve flags",
                list: invoiceVerifiers,
                badge: "bg-indigo-100 text-indigo-800",
                removeFn: "removeInvoiceVerifier",
              },
              {
                title: "Emergency Pausers",
                subtitle: "Pause / unpause TrustFund only",
                list: pausers,
                badge: "bg-rose-100 text-rose-800",
                removeFn: "removePauser",
              },
            ].map((group) => (
              <div
                key={group.title}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3"
              >
                <div>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${group.badge}`}>
                    {group.title} ({group.list.length})
                  </span>
                  <p className="text-[11px] text-slate-500 mt-1">{group.subtitle}</p>
                </div>
                <div className="space-y-2">
                  {group.list.map((v) => (
                    <div
                      key={v}
                      className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2"
                    >
                      <span className="font-mono text-[11px] font-semibold text-slate-800">
                        {shortAddress(v, 6)}
                      </span>
                      {isAdmin && writeRegistry && group.list.length > 1 && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            setConfirmConfig({
                              title: `Remove ${group.title} Member?`,
                              description:
                                "Revokes this role immediately from the selected address.",
                              tone: "rose",
                              confirmLabel: "Remove Role",
                              details: [
                                { label: "Role Group", value: group.title },
                                { label: "Address", value: v },
                              ],
                              onConfirm: () =>
                                exec(`Remove ${shortAddress(v)}`, () =>
                                  writeRegistry[group.removeFn](v)
                                ),
                            })
                          }
                          className="text-rose-600 hover:text-rose-800 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Governance Multisig + Timelock Panel */}
          <div className="rounded-2xl border border-purple-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Admin Governance: Multisig + Timelock Controller
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  DEFAULT_ADMIN_ROLE is controlled by{" "}
                  <span className="font-mono font-semibold text-purple-800">
                    {timelockAddress ? shortAddress(timelockAddress, 6) : "Not deployed"}
                  </span>
                  {timelockInfo && (
                    <>
                      {" "}
                      &bull; <strong>{timelockInfo.threshold}-of-{timelockInfo.owners.length}</strong>{" "}
                      signers &bull; <strong>{timelockInfo.minDelay}s</strong> timelock delay
                    </>
                  )}
                </p>
              </div>
              <div className="rounded-xl bg-purple-50 border border-purple-200 px-3 py-1.5 text-xs">
                Forfeited Spam Bonds:{" "}
                <strong className="text-purple-900">{formatEth(forfeitedBonds)} ETH</strong>
              </div>
            </div>

            {isMultisigOwner && writeTimelock && readRegistry && registryAddress && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!ethers.isAddress(newRoleAddr.trim())) {
                    setNotice({ type: "error", text: "Invalid Ethereum address." });
                    return;
                  }
                  const fnName =
                    newRoleKind === "entity"
                      ? "addEntityVerifier"
                      : newRoleKind === "invoice"
                      ? "addInvoiceVerifier"
                      : "addPauser";
                  const target = newRoleAddr.trim();
                  const calldata = readRegistry.interface.encodeFunctionData(fnName, [target]);
                  setConfirmConfig({
                    title: "Submit Multisig Role Proposal?",
                    description:
                      "Creates a governance proposal in GovernanceMultisigTimelock. Co-signers must confirm and wait for the timelock delay before execution.",
                    tone: "indigo",
                    confirmLabel: "Submit Proposal",
                    details: [
                      { label: "Action", value: fnName },
                      { label: "Target Wallet", value: target },
                    ],
                    onConfirm: () =>
                      exec("Propose Governance Role Change", () =>
                        writeTimelock.proposeTransaction(
                          registryAddress,
                          0,
                          calldata,
                          `${fnName}(${shortAddress(target, 5)})`
                        )
                      ).then(() => setNewRoleAddr("")),
                  });
                }}
                className="flex flex-wrap gap-2.5 items-center rounded-xl bg-slate-50 border border-slate-200 p-3"
              >
                <select
                  value={newRoleKind}
                  onChange={(e) =>
                    setNewRoleKind(e.target.value as "entity" | "invoice" | "pauser")
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
                >
                  <option value="entity">Add Recipient KYC Verifier</option>
                  <option value="invoice">Add Campaign &amp; Statement Verifier</option>
                  <option value="pauser">Add Emergency Pauser</option>
                </select>
                <input
                  type="text"
                  required
                  placeholder="Target Wallet Address (0x...)"
                  value={newRoleAddr}
                  onChange={(e) => setNewRoleAddr(e.target.value)}
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-700 disabled:opacity-50 cursor-pointer"
                >
                  Propose via Multisig
                </button>
              </form>
            )}

            {timelockInfo && timelockInfo.proposals.length > 0 ? (
              <div className="space-y-2.5">
                {timelockInfo.proposals.map((p) => {
                  const ready =
                    !p.executed &&
                    !p.cancelled &&
                    p.confirmations >= timelockInfo.threshold &&
                    p.eta > 0 &&
                    nowSec >= p.eta;
                  return (
                    <div
                      key={p.id}
                      className="rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          Proposal #{p.id}: {p.description}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Confirmations: <strong>{p.confirmations}/{timelockInfo.threshold}</strong>
                          {p.eta > 0 && <> &bull; ETA: {formatDateTime(p.eta)}</>}
                          {" "}&bull; Status:{" "}
                          <strong>
                            {p.executed
                              ? "Executed"
                              : p.cancelled
                              ? "Cancelled"
                              : ready
                              ? "Ready to Execute"
                              : p.eta > 0
                              ? "Queued (Timelock)"
                              : "Awaiting Confirmations"}
                          </strong>
                        </div>
                      </div>

                      {isMultisigOwner && writeTimelock && !p.executed && !p.cancelled && (
                        <div className="flex gap-2">
                          {!confirmedByMe[p.id] && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                setConfirmConfig({
                                  title: `Confirm Multisig Proposal #${p.id}?`,
                                  description: p.description,
                                  tone: "indigo",
                                  confirmLabel: `Confirm (${p.confirmations + 1}/${timelockInfo.threshold})`,
                                  details: [
                                    { label: "Proposal", value: `#${p.id}` },
                                    {
                                      label: "Signatures",
                                      value: `${p.confirmations + 1} / ${timelockInfo.threshold}`,
                                    },
                                  ],
                                  onConfirm: () =>
                                    exec(`Confirm Proposal #${p.id}`, () =>
                                      writeTimelock.confirmTransaction(p.id)
                                    ),
                                })
                              }
                              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                            >
                              Confirm ({p.confirmations + 1}/{timelockInfo.threshold})
                            </button>
                          )}
                          {ready && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                setConfirmConfig({
                                  title: `Execute Multisig Proposal #${p.id}?`,
                                  description: `Timelock elapsed. Executing: ${p.description}`,
                                  tone: "emerald",
                                  confirmLabel: "Execute Proposal",
                                  onConfirm: () =>
                                    exec(`Execute Proposal #${p.id}`, () =>
                                      writeTimelock.executeTransaction(p.id)
                                    ),
                                })
                              }
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              Execute
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No Multisig+Timelock proposals queued yet. Any Multisig signer (#0 or #9) can propose role changes above.
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmActionModal
        config={confirmConfig}
        busy={busy}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
