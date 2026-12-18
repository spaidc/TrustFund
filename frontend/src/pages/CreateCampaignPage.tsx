import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ethers } from "ethers";
import {
  AlertTriangle,
  Plus,
  PlusCircle,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import { fetchAllEntities } from "../services/contractService";
import { uploadStructuredProof } from "../services/ipfsService";
import {
  CAMPAIGN_CATEGORIES,
  EntityType,
  ProposalProof,
  RegisteredEntityData,
} from "../types/charity";
import { parseAssetAmount, parseContractError, shortAddress } from "../utils/format";
import { ConfirmActionModal, ConfirmDialogConfig } from "../components/ConfirmActionModal";

interface MilestoneDraft {
  title: string;
  description: string;
  amountEth: string;
  vendor: string;
  beneficiary: string;
}

export const CreateCampaignPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    account,
    usdcAddress,
    readRegistry,
    writeContract,
    isConnected,
    connectWallet,
    triggerRefresh,
  } = useWeb3();

  const [entities, setEntities] = useState<RegisteredEntityData[]>([]);
  const [organizerName, setOrganizerName] = useState("Vietnam Hope Foundation");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("Disaster Relief");
  const [currency, setCurrency] = useState<"ETH" | "USDC">("ETH");
  const [location, setLocation] = useState("Central Vietnam");
  const [targetBeneficiaries, setTargetBeneficiaries] = useState("200 flood-affected households");
  const [durationDays, setDurationDays] = useState("14");
  const [executionDays, setExecutionDays] = useState("90");

  const [milestones, setMilestones] = useState<MilestoneDraft[]>([
    {
      title: "Phase 1: Emergency Relief Supplies",
      description: "Vendor supplies relief kits; Beneficiary verifies distribution.",
      amountEth: "0.4",
      vendor: "",
      beneficiary: "",
    },
    {
      title: "Phase 2: School Classroom Repair",
      description: "Contractor delivers materials; School Board confirms completion.",
      amountEth: "0.6",
      vendor: "",
      beneficiary: "",
    },
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readRegistry) return;
      try {
        const list = await fetchAllEntities(readRegistry);
        const activeList = list.filter((e) => e.active);
        if (!active) return;
        setEntities(activeList);

        const vendors = activeList.filter((e) => e.entityType === EntityType.Vendor);
        const beneficiaries = activeList.filter(
          (e) => e.entityType === EntityType.Beneficiary
        );

        setMilestones((prev) =>
          prev.map((m, idx) => {
            const chosenVendor =
              m.vendor || vendors[idx % Math.max(1, vendors.length)]?.wallet || "";
            const chosenVendorEntity = vendors.find(
              (v) => v.wallet.toLowerCase() === chosenVendor.toLowerCase()
            );
            const compatibleBeneficiaries = chosenVendorEntity
              ? beneficiaries.filter(
                  (b) =>
                    b.wallet.toLowerCase() !== chosenVendorEntity.wallet.toLowerCase() &&
                    b.verifiedBy.toLowerCase() !== chosenVendorEntity.verifiedBy.toLowerCase()
                )
              : beneficiaries;
            const fallbackPool =
              compatibleBeneficiaries.length > 0 ? compatibleBeneficiaries : beneficiaries;
            return {
              ...m,
              vendor: chosenVendor,
              beneficiary:
                m.beneficiary || fallbackPool[idx % Math.max(1, fallbackPool.length)]?.wallet || "",
            };
          })
        );
      } catch (err) {
        console.error(err);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [readRegistry]);

  const activeVendors = useMemo(
    () => entities.filter((e) => e.entityType === EntityType.Vendor),
    [entities]
  );

  const activeBeneficiaries = useMemo(
    () => entities.filter((e) => e.entityType === EntityType.Beneficiary),
    [entities]
  );

  const entityByWallet = useMemo(() => {
    const map: Record<string, RegisteredEntityData> = {};
    entities.forEach((e) => {
      map[e.wallet.toLowerCase()] = e;
    });
    return map;
  }, [entities]);

  const totalGoalEth = useMemo(
    () => milestones.reduce((acc, m) => acc + (Number(m.amountEth) || 0), 0),
    [milestones]
  );

  const selfDealViolation = useMemo(() => {
    if (!account) return false;
    const lower = account.toLowerCase();
    return milestones.some(
      (m) => m.vendor.toLowerCase() === lower || m.beneficiary.toLowerCase() === lower
    );
  }, [milestones, account]);

  const partySeparationError = useMemo(() => {
    for (let i = 0; i < milestones.length; i++) {
      const m = milestones[i];
      if (!m.vendor || !m.beneficiary) continue;
      if (m.vendor.toLowerCase() === m.beneficiary.toLowerCase()) {
        return `Milestone #${i + 1}: Vendor and Beneficiary cannot be the same wallet.`;
      }
      const vEnt = entityByWallet[m.vendor.toLowerCase()];
      const bEnt = entityByWallet[m.beneficiary.toLowerCase()];
      if (vEnt && bEnt && vEnt.verifiedBy.toLowerCase() === bEnt.verifiedBy.toLowerCase()) {
        return `Milestone #${i + 1}: Vendor (${vEnt.orgName}) and Beneficiary (${bEnt.orgName}) were attested by the same Verifier (${shortAddress(vEnt.verifiedBy, 4)}). Independent attestors are required.`;
      }
    }
    return null;
  }, [milestones, entityByWallet]);

  const addMilestone = () => {
    if (milestones.length >= 10) return;
    setMilestones([
      ...milestones,
      {
        title: "",
        description: "",
        amountEth: "0.2",
        vendor: activeVendors[0]?.wallet || "",
        beneficiary: activeBeneficiaries[0]?.wallet || "",
      },
    ]);
  };

  const removeMilestone = (idx: number) => {
    if (milestones.length <= 1) return;
    setMilestones(milestones.filter((_, i) => i !== idx));
  };

  const updateMilestone = (idx: number, field: keyof MilestoneDraft, value: string) => {
    setMilestones(milestones.map((m, i) => (i === idx ? { ...m, [field]: value } : m)));
  };

  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  const executeCreateCampaign = async () => {
    if (!writeContract) return;
    setSubmitting(true);
    try {
      const proposalJson: ProposalProof = {
        type: "proposal",
        title: title.trim(),
        summary: description.trim(),
        location: location.trim(),
        targetBeneficiaries: targetBeneficiaries.trim(),
        budgetBreakdown: milestones.map((m) => ({
          item: m.title.trim(),
          estimatedEth: m.amountEth,
        })),
      };

      const uploaded = await uploadStructuredProof(
        `proposal-${Date.now()}.json`,
        proposalJson
      );

      const selectedToken = currency === "USDC" && usdcAddress ? usdcAddress : ethers.ZeroAddress;
      const formattedMilestones = milestones.map((m) => ({
        title: m.title.trim(),
        description: m.description.trim(),
        amount: parseAssetAmount(m.amountEth, selectedToken),
        vendor: m.vendor.trim(),
        beneficiary: m.beneficiary.trim(),
      }));

      const goalWei = formattedMilestones.reduce((acc, m) => acc + m.amount, 0n);
      const durationSec = Math.max(1, Number(durationDays)) * 24 * 60 * 60;
      const executionSec = Math.min(365, Math.max(30, Number(executionDays))) * 24 * 60 * 60;

      const tx = await writeContract.createCampaign(
        organizerName.trim(),
        title.trim(),
        description.trim(),
        category,
        uploaded.cid,
        selectedToken,
        goalWei,
        durationSec,
        executionSec,
        formattedMilestones
      );
      await tx.wait();
      triggerRefresh();
      navigate("/organizer");
    } catch (err) {
      setError(parseContractError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!writeContract) {
      setError("Please connect your wallet first.");
      return;
    }
    if (selfDealViolation) {
      setError("Organizer wallet cannot be listed as Vendor or Beneficiary.");
      return;
    }
    if (partySeparationError) {
      setError(partySeparationError);
      return;
    }

    for (let i = 0; i < milestones.length; i++) {
      if (!ethers.isAddress(milestones[i].vendor) || !ethers.isAddress(milestones[i].beneficiary)) {
        setError(`Milestone #${i + 1} requires both a Verified Vendor and a Verified Beneficiary.`);
        return;
      }
      if ((Number(milestones[i].amountEth) || 0) <= 0) {
        setError(`Milestone #${i + 1} budget must be greater than 0 ${currency}.`);
        return;
      }
    }

    setConfirmConfig({
      title: "Publish New Charity Campaign?",
      description:
        "Uploads your structured proposal JSON and creates the campaign in Pending status (all designated Beneficiaries must consent before Admin approval).",
      tone: "emerald",
      confirmLabel: "Confirm & Publish",
      details: [
        { label: "Title", value: title.trim() },
        { label: "Organizer", value: organizerName.trim() },
        {
          label: "Total Goal",
          value: `${totalGoalEth.toFixed(currency === "USDC" ? 2 : 4)} ${currency}`,
        },
        { label: "Milestones", value: `${milestones.length} milestone(s)` },
      ],
      onConfirm: executeCreateCampaign,
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="pt-2">
        <div className="flex items-center gap-2.5">
          <PlusCircle className="h-6 w-6 text-emerald-600" />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Create Charity Campaign
          </h1>
        </div>
        <p className="text-sm text-slate-500 mt-1">
          Pair a <strong>Verified Vendor</strong> (receives {currency}) with an independent{" "}
          <strong>Verified Beneficiary</strong> (must accept consent &amp; confirm delivery).
        </p>
      </div>

      {!isConnected && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-amber-900 font-medium">
            Connect your Organizer wallet to submit a campaign.
          </div>
          <button
            onClick={connectWallet}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
          >
            <Wallet className="h-4 w-4" /> Connect Wallet
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 space-y-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            1. Structured Campaign Proposal
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Organizer / Charity Name *
              </label>
              <input
                type="text"
                required
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
              >
                {CAMPAIGN_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Campaign Title *
            </label>
            <input
              type="text"
              required
              placeholder="e.g., Central Vietnam Flood Relief 2026"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mission &amp; Impact Plan *
            </label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Target Location *
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expected Beneficiaries *
              </label>
              <input
                type="text"
                required
                value={targetBeneficiaries}
                onChange={(e) => setTargetBeneficiaries(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Escrow Asset *
              </label>
              <select
                value={currency}
                onChange={(e) => {
                  const next = e.target.value as "ETH" | "USDC";
                  setCurrency(next);
                  setMilestones((prev) =>
                    prev.map((m, idx) => ({
                      ...m,
                      amountEth: next === "USDC" ? (idx === 0 ? "800" : "1200") : idx === 0 ? "0.4" : "0.6",
                    }))
                  );
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="ETH">Native ETH</option>
                {usdcAddress && (
                  <option value="USDC">USDC Stablecoin (Recommended — 0 Volatility)</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Fundraising Window (Days) *
              </label>
              <input
                type="number"
                min="1"
                max="365"
                required
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Execution Window (30–365 Days) *
              </label>
              <input
                type="number"
                min="30"
                max="365"
                required
                value={executionDays}
                onChange={(e) => setExecutionDays(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Itemized Milestones — Vendor + Independent Beneficiary */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                2. Cross-Verified Milestones (Vendor &rarr; Beneficiary)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Target Goal:{" "}
                <strong className="text-emerald-700">
                  {totalGoalEth.toFixed(currency === "USDC" ? 2 : 4)} {currency}
                </strong>{" "}
                &bull; Designated Beneficiaries must accept assignment before Invoice Verifier approval.
              </p>
            </div>
            <button
              type="button"
              onClick={addMilestone}
              disabled={milestones.length >= 10}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Milestone
            </button>
          </div>

          {selfDealViolation && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Organizer wallet cannot be listed as Vendor or Beneficiary.
            </div>
          )}

          {partySeparationError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              {partySeparationError}
            </div>
          )}

          <div className="space-y-4">
            {milestones.map((ms, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">MILESTONE #{idx + 1}</span>
                  {milestones.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeMilestone(idx)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-800 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Milestone Title *
                    </label>
                    <input
                      type="text"
                      required
                      value={ms.title}
                      onChange={(e) => updateMilestone(idx, "title", e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Budget Cap ({currency}) *
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      required
                      value={ms.amountEth}
                      onChange={(e) => updateMilestone(idx, "amountEth", e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Deliverable Scope
                  </label>
                  <input
                    type="text"
                    value={ms.description}
                    onChange={(e) => updateMilestone(idx, "description", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Verified Vendor (Receives {currency}) *
                    </label>
                    <select
                      required
                      value={ms.vendor}
                      onChange={(e) => updateMilestone(idx, "vendor", e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">Select verified vendor...</option>
                      {activeVendors.map((v) => (
                        <option key={v.wallet} value={v.wallet}>
                          {v.orgName} ({shortAddress(v.wallet, 4)} · Verifier {shortAddress(v.verifiedBy, 3)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Verified Beneficiary (Confirms Delivery) *
                    </label>
                    <select
                      required
                      value={ms.beneficiary}
                      onChange={(e) => updateMilestone(idx, "beneficiary", e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">Select verified beneficiary...</option>
                      {activeBeneficiaries.map((b) => (
                        <option key={b.wallet} value={b.wallet}>
                          {b.orgName} ({shortAddress(b.wallet, 4)} · Verifier {shortAddress(b.verifiedBy, 3)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>
              Total Target:{" "}
              <strong className="text-slate-900">
                {totalGoalEth.toFixed(currency === "USDC" ? 2 : 4)} {currency}
              </strong>{" "}
              across {milestones.length} milestone(s)
            </span>
          </div>
          <button
            type="submit"
            disabled={!isConnected || submitting || selfDealViolation || Boolean(partySeparationError)}
            className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
          >
            {submitting ? "Publishing Proposal..." : "Create Campaign"}
          </button>
        </div>
      </form>

      <ConfirmActionModal
        config={confirmConfig}
        busy={submitting}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
