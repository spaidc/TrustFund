import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  FileCheck2,
  Upload,
  Wallet,
  ArrowUpRight,
  Clock,
  AlertTriangle,
  ShieldCheck,
  XCircle,
  UserPlus,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
} from "../services/contractService";
import { uploadProofFile, uploadStructuredProof } from "../services/ipfsService";
import {
  ApplicationStatus,
  CAMPAIGN_CATEGORIES,
  CampaignData,
  CampaignStatus,
  DeliveryImpactProof,
  ENTITY_TYPE_LABELS,
  EntityType,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
} from "../types/charity";
import {
  formatDateTime,
  formatEth,
  formatTimeRemaining,
  parseContractError,
  shortAddress,
} from "../utils/format";
import { TamperCheckerModal } from "../components/TamperCheckerModal";
import { DeliveryImpactCard } from "../components/StructuredProofViewer";

interface AssignedItem {
  campaign: CampaignData;
  milestone: MilestoneData;
  asVendor: boolean;
  asBeneficiary: boolean;
}

export const RecipientPortalPage: React.FC = () => {
  const {
    account,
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

  // Delivery & Impact structured form
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [beneficiariesReached, setBeneficiariesReached] = useState("100");
  const [unitLabel, setUnitLabel] = useState("households / students");
  const [itemsConfirmedText, setItemsConfirmedText] = useState("");
  const [deliveryNotes, setDeliveryNotes] = useState("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);

  // Consent decline reason
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});

  // Self-application form
  const [appOrgName, setAppOrgName] = useState("");
  const [appCategory, setAppCategory] = useState<string>("Healthcare");
  const [appEntityType, setAppEntityType] = useState<EntityType>(EntityType.Beneficiary);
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
            const asVendor = ms.vendor.toLowerCase() === lower;
            const asBeneficiary = ms.beneficiary.toLowerCase() === lower;
            if (asVendor || asBeneficiary) {
              mine.push({ campaign: c, milestone: ms, asVendor, asBeneficiary });
            }
          });
        });

        if (!active) return;
        setItems(mine);
        if (rawEntity && rawEntity.wallet && rawEntity.wallet !== "0x0000000000000000000000000000000000000000") {
          setMyEntity({
            wallet: rawEntity.wallet,
            orgName: rawEntity.orgName,
            category: rawEntity.category,
            entityType: Number(rawEntity.entityType) as EntityType,
            legalDocCID: rawEntity.legalDocCID,
            legalDocHash: rawEntity.legalDocHash,
            verifiedBy: rawEntity.verifiedBy,
            verifiedAt: Number(rawEntity.verifiedAt),
            active: Boolean(rawEntity.active),
            applicationStatus: Number(rawEntity.applicationStatus) as ApplicationStatus,
            statusReason: rawEntity.statusReason,
          });
        } else {
          setMyEntity(null);
        }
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
        (i) =>
          i.asBeneficiary &&
          i.campaign.status === CampaignStatus.Pending &&
          !i.milestone.beneficiaryAccepted
      ),
    [items]
  );

  const stats = useMemo(() => {
    let vendorPaidWei = 0n;
    let awaitingConfirmCount = 0;
    let confirmedCount = 0;

    for (const { milestone, asVendor, asBeneficiary } of items) {
      if (asVendor && milestone.status >= MilestoneStatus.Disbursed) {
        vendorPaidWei +=
          milestone.disbursedAmount > 0n ? milestone.disbursedAmount : milestone.amount;
      }
      if (asBeneficiary && milestone.status === MilestoneStatus.Disbursed) awaitingConfirmCount++;
      if (asBeneficiary && milestone.status === MilestoneStatus.Confirmed) confirmedCount++;
    }

    return {
      vendorPaidWei,
      pendingConsentCount: pendingConsents.length,
      awaitingConfirmCount,
      confirmedCount,
    };
  }, [items, pendingConsents]);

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

  const handleConfirmDelivery = async (campaignId: number, milestoneId: number) => {
    if (!writeContract) return;
    setBusy(true);
    setNotice(null);
    try {
      let attachmentCid: string | undefined;
      let attachmentName: string | undefined;
      if (attachmentFile) {
        const upFile = await uploadProofFile(attachmentFile);
        attachmentCid = upFile.cid;
        attachmentName = upFile.fileName;
      }

      const payload: DeliveryImpactProof = {
        type: "delivery_impact",
        confirmedBy: myEntity?.orgName || shortAddress(account || ""),
        location: deliveryLocation.trim() || "Verified Field Site",
        deliveryDate: new Date().toISOString().slice(0, 10),
        beneficiariesReached: Math.max(1, Number(beneficiariesReached) || 1),
        unitLabel: unitLabel.trim() || "beneficiaries",
        itemsConfirmed: itemsConfirmedText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        notes: deliveryNotes.trim(),
        attachmentCid,
        attachmentName,
      };

      const uploaded = await uploadStructuredProof(
        `delivery-c${campaignId}-m${milestoneId + 1}.json`,
        payload
      );

      const tx = await writeContract.confirmReceipt(
        campaignId,
        milestoneId,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setNotice({
        type: "success",
        text: `Delivery & Impact Report anchored on-chain for Milestone #${milestoneId + 1}!`,
      });
      setActiveKey(null);
      setAttachmentFile(null);
      triggerRefresh();
    } catch (err) {
      setNotice({ type: "error", text: parseContractError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!writeRegistry) return;
    setBusy(true);
    setNotice(null);
    try {
      const kycPayload = {
        type: "entity_kyc",
        orgName: appOrgName.trim(),
        entityRole: ENTITY_TYPE_LABELS[appEntityType],
        registrationNumber: appRegNumber.trim(),
        jurisdiction: appJurisdiction.trim(),
        submittedAt: new Date().toISOString(),
      };
      const uploaded = await uploadStructuredProof(`kyc-app-${Date.now()}.json`, kycPayload);
      const tx = await writeRegistry.applyForVerification(
        appOrgName.trim(),
        appCategory,
        appEntityType,
        uploaded.cid,
        uploaded.sha256Hash
      );
      await tx.wait();
      setNotice({
        type: "success",
        text: "Verification application submitted! Awaiting Admin review.",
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

  if (!isConnected) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center space-y-3">
        <h1 className="text-xl font-bold text-slate-900">Beneficiary &amp; Vendor Portal</h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Connect your organization&rsquo;s wallet to accept campaign assignments, confirm
          deliveries, or apply for Verified Registry status.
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

  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Beneficiary &amp; Vendor Portal
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Accept milestone invitations, confirm real-world delivery with structured impact reports, or check Registry status.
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
                {ENTITY_TYPE_LABELS[myEntity.entityType]} &bull;{" "}
                {myEntity.active
                  ? "Verified Active"
                  : myEntity.applicationStatus === ApplicationStatus.Pending
                  ? "Application Pending Review"
                  : "Not Active / Revoked"}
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
            Apply to Join the On-Chain Verified Registry
          </div>
          {myEntity?.applicationStatus === ApplicationStatus.Rejected && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              Previous application rejected: {myEntity.statusReason}. You may submit a revised application.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Official Organization / School / Supplier Name"
              value={appOrgName}
              onChange={(e) => setAppOrgName(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <select
              value={appEntityType}
              onChange={(e) => setAppEntityType(Number(e.target.value) as EntityType)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value={EntityType.Beneficiary}>Beneficiary (Confirms Delivery)</option>
              <option value={EntityType.Vendor}>Vendor (Receives Supply Payouts)</option>
              <option value={EntityType.Both}>Both (Direct Aid Organization)</option>
            </select>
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
          <strong>{myEntity.orgName}</strong> ({ENTITY_TYPE_LABELS[myEntity.entityType]}) is
          currently in the Admin Screening Queue.
        </div>
      )}

      {/* Personal KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Pending Invitations</div>
          <div className="mt-2 text-2xl font-bold text-amber-600">{stats.pendingConsentCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Awaiting Delivery Confirm</div>
          <div className="mt-2 text-2xl font-bold text-sky-600">{stats.awaitingConfirmCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Confirmed Deliveries</div>
          <div className="mt-2 text-2xl font-bold text-emerald-600">{stats.confirmedCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Vendor Payouts Received</div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {formatEth(stats.vendorPaidWei)}{" "}
            <span className="text-sm font-medium text-slate-400">ETH</span>
          </div>
        </div>
      </div>

      {/* Pending Beneficiary Consent Invitations (Phase B!) */}
      {pendingConsents.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">
            Action Required: Campaign Assignment Invitations ({pendingConsents.length})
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
                      Organizer: <strong>{campaign.organizerName}</strong> &bull; Designated
                      Vendor: <strong>{milestone.vendorName}</strong> ({formatEth(milestone.amount)}{" "}
                      ETH)
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/60">
                  <button
                    disabled={busy || !writeContract}
                    onClick={() =>
                      runTx(`Accept Milestone #${milestone.id + 1} Assignment`, () =>
                        writeContract!.acceptMilestoneAssignment(campaign.id, milestone.id)
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Accept Assignment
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
                      runTx("Decline Assignment", () =>
                        writeContract!.declineMilestoneAssignment(
                          campaign.id,
                          milestone.id,
                          declineReasons[k].trim()
                        )
                      )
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
          {items.map(({ campaign, milestone, asVendor, asBeneficiary }) => {
            const key = `${campaign.id}-${milestone.id}`;
            const meta = MILESTONE_STATUS_META[milestone.status];
            const shownAmount =
              milestone.disbursedAmount > 0n
                ? milestone.disbursedAmount
                : milestone.requestedAmount > 0n
                ? milestone.requestedAmount
                : milestone.amount;
            const isOverdue =
              milestone.status === MilestoneStatus.Disbursed &&
              milestone.deliveryDeadline > 0 &&
              nowSec > milestone.deliveryDeadline;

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
                      {asBeneficiary && (
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">
                          Beneficiary
                        </span>
                      )}
                      {asVendor && (
                        <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                          Vendor
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 text-base font-bold text-slate-900">
                      Milestone #{milestone.id + 1}: {milestone.title}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Vendor: <strong>{milestone.vendorName}</strong> &rarr; Beneficiary:{" "}
                      <strong>{milestone.beneficiaryName}</strong>
                    </p>
                  </div>

                  <div className="text-right">
                    <div className="text-lg font-bold text-slate-900">
                      {formatEth(shownAmount)} ETH
                    </div>
                    <span
                      className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>
                </div>

                {/* Beneficiary Structured Delivery & Impact Report Form */}
                {asBeneficiary && milestone.status === MilestoneStatus.Disbursed && (
                  <div className="border-t border-slate-100 pt-3 space-y-3">
                    {milestone.deliveryDeadline > 0 && (
                      <div
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                          isOverdue
                            ? "border-rose-300 bg-rose-50 text-rose-800 font-semibold"
                            : "border-sky-200 bg-sky-50 text-sky-900"
                        }`}
                      >
                        {isOverdue ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                        ) : (
                          <Clock className="h-4 w-4 shrink-0 text-sky-600" />
                        )}
                        <span>
                          Delivery confirmation due by {formatDateTime(milestone.deliveryDeadline)}{" "}
                          ({formatTimeRemaining(milestone.deliveryDeadline)})
                        </span>
                      </div>
                    )}

                    {activeKey === key ? (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                        <div className="text-xs font-bold text-emerald-900">
                          Submit Structured Delivery &amp; Impact Report
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <input
                            type="text"
                            placeholder="Handover Location"
                            value={deliveryLocation}
                            onChange={(e) => setDeliveryLocation(e.target.value)}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="number"
                            min="1"
                            placeholder="Beneficiaries Reached"
                            value={beneficiariesReached}
                            onChange={(e) => setBeneficiariesReached(e.target.value)}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Unit (e.g., students, families)"
                            value={unitLabel}
                            onChange={(e) => setUnitLabel(e.target.value)}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                        <textarea
                          rows={2}
                          placeholder="Items verified (one per line, e.g., 40/40 desks installed)"
                          value={itemsConfirmedText}
                          onChange={(e) => setItemsConfirmedText(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Handover notes..."
                          value={deliveryNotes}
                          onChange={(e) => setDeliveryNotes(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                        />
                        <input
                          type="file"
                          onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                          className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-3 py-1.5 file:text-xs file:font-semibold file:text-white"
                        />
                        <div className="flex gap-2">
                          <button
                            disabled={busy}
                            onClick={() => handleConfirmDelivery(campaign.id, milestone.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {busy ? "Anchoring Report..." : "Sign Delivery & Impact Report"}
                          </button>
                          <button
                            onClick={() => setActiveKey(null)}
                            className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          setActiveKey(key);
                          setAttachmentFile(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" /> Confirm Delivery &amp; Submit Impact Report
                      </button>
                    )}
                  </div>
                )}

                {milestone.status === MilestoneStatus.Confirmed && (
                  <div className="space-y-2.5">
                    <DeliveryImpactCard cid={milestone.deliveryProofCID} />
                    <button
                      onClick={() =>
                        setTamperModal({ open: true, campaignId: campaign.id, milestone })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" /> Verify Hash Integrity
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
          proofType="delivery"
          storedCID={tamperModal.milestone.deliveryProofCID}
          storedHash={tamperModal.milestone.deliveryProofHash}
          readContract={readContract}
        />
      )}
    </div>
  );
};
