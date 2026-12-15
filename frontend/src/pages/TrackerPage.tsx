import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Sparkles } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllDonations,
  fetchAllMilestonesByCampaign,
  fetchAuditEvents,
  fetchCampaignBundle,
} from "../services/contractService";
import {
  AuditEvent,
  CampaignBundle,
  CampaignData,
  DonationData,
  MilestoneData,
} from "../types/charity";
import { DonationPassportCard } from "../components/DonationPassportCard";
import { FundFlowVisualizer } from "../components/FundFlowVisualizer";
import { AuditLogTable } from "../components/AuditLogTable";

type TrackerTab = "passports" | "flow" | "audit";

export const TrackerPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialCampaignParam = searchParams.get("campaign");

  const {
    readContract,
    provider,
    account,
    chainId,
    contractAddress,
    refreshTick,
    userProfiles,
    getDisplayName,
  } = useWeb3();

  const [activeTab, setActiveTab] = useState<TrackerTab>("passports");
  const [campaigns, setCampaigns] = useState<CampaignData[]>([]);
  const [milestonesMap, setMilestonesMap] = useState<Record<number, MilestoneData[]>>({});
  const [allDonations, setAllDonations] = useState<DonationData[]>([]);
  const [refundClaimedMap, setRefundClaimedMap] = useState<Record<string, boolean>>({});
  const [globalEvents, setGlobalEvents] = useState<AuditEvent[]>([]);

  const [selectedCampaignId, setSelectedCampaignId] = useState<number>(
    initialCampaignParam ? Number(initialCampaignParam) : 1
  );
  const [selectedBundle, setSelectedBundle] = useState<CampaignBundle | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract || !provider) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const list = await fetchAllCampaigns(readContract);
        const [msMap, donations, events] = await Promise.all([
          fetchAllMilestonesByCampaign(readContract, list),
          fetchAllDonations(readContract, list),
          fetchAuditEvents(readContract, provider),
        ]);
        if (!active) return;
        // B1 Fix: Load per-wallet refund claimed flags for Donation Passports on Tracker
        const uniquePairs = Array.from(
          new Set(donations.map((d) => `${d.campaignId}:${d.donor.toLowerCase()}`))
        );
        const claimedResults = await Promise.all(
          uniquePairs.map(async (key) => {
            const [cid, donor] = key.split(":");
            const claimed = await readContract.hasClaimedRefund(Number(cid), donor);
            return [key, Boolean(claimed)] as const;
          })
        );
        if (!active) return;
        setRefundClaimedMap(Object.fromEntries(claimedResults));
        setCampaigns(list);
        setMilestonesMap(msMap);
        setAllDonations(donations);
        setGlobalEvents(events);

        const targetId =
          initialCampaignParam && list.some((c) => c.id === Number(initialCampaignParam))
            ? Number(initialCampaignParam)
            : list.length > 0
            ? list[list.length - 1].id
            : 0;
        if (targetId > 0) setSelectedCampaignId(targetId);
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
  }, [readContract, provider, refreshTick, initialCampaignParam]);

  useEffect(() => {
    let active = true;
    const loadBundle = async () => {
      if (!readContract || !provider || !selectedCampaignId) return;
      try {
        const b = await fetchCampaignBundle(readContract, provider, selectedCampaignId);
        if (active) setSelectedBundle(b);
      } catch {
        if (active) setSelectedBundle(null);
      }
    };
    loadBundle();
    return () => {
      active = false;
    };
  }, [readContract, provider, selectedCampaignId, refreshTick]);

  const campaignById = useMemo(() => {
    const map: Record<number, CampaignData> = {};
    campaigns.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [campaigns]);

  const matchedDonations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allDonations.slice(0, 4);

    return allDonations.filter((d) => {
      const idMatch = String(d.donationId) === q || `#${d.donationId}` === q;
      const addrMatch = d.donor.toLowerCase().includes(q);
      const nameMatch = (getDisplayName(d.donor) || "").toLowerCase().includes(q);
      const campaignMatch = campaignById[d.campaignId]?.title.toLowerCase().includes(q);
      return idMatch || addrMatch || nameMatch || Boolean(campaignMatch);
    });
  }, [allDonations, searchQuery, campaignById, getDisplayName]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Track Funds End-to-End
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Look up any donation receipt, visualize fund flows, or export the public audit ledger.
          </p>
        </div>

        {account && (
          <button
            onClick={() => {
              setActiveTab("passports");
              setSearchQuery(account);
            }}
            className="inline-flex items-center gap-1.5 self-start rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" /> My Donations
          </button>
        )}
      </div>

      {/* Clean Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        {[
          { id: "passports" as TrackerTab, label: `Donation Passports (${allDonations.length})` },
          { id: "flow" as TrackerTab, label: "Fund Flow Map" },
          { id: "audit" as TrackerTab, label: `Global Audit Log (${globalEvents.length})` },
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

      {/* TAB 1: Donation Passports */}
      {activeTab === "passports" && (
        <div className="space-y-5">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Donation ID (e.g., 1), Donor Username, Wallet (0x...), or Campaign..."
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {loading ? (
            <div className="h-52 animate-pulse rounded-2xl bg-white border border-slate-200" />
          ) : matchedDonations.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No donations found matching &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {matchedDonations.map((donation) => {
                const campaign = campaignById[donation.campaignId];
                if (!campaign) return null;
                return (
                  <DonationPassportCard
                    key={donation.donationId}
                    donation={donation}
                    campaign={campaign}
                    milestones={milestonesMap[donation.campaignId] || []}
                    claimedRefund={
                      refundClaimedMap[
                        `${donation.campaignId}:${donation.donor.toLowerCase()}`
                      ] || false
                    }
                    donorName={getDisplayName(donation.donor)}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Interactive Fund Flow Map */}
      {activeTab === "flow" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Select campaign to trace</span>
            <select
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(Number(e.target.value))}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.id}: {c.title}
                </option>
              ))}
            </select>
          </div>
          {selectedBundle && (
            <FundFlowVisualizer
              campaign={selectedBundle.campaign}
              donors={selectedBundle.donors}
              milestones={selectedBundle.milestones}
              events={selectedBundle.events}
              contractAddress={contractAddress}
              chainId={chainId}
              highlightDonor={account || undefined}
              profiles={userProfiles}
            />
          )}
        </div>
      )}

      {/* TAB 3: Global Audit Log + Export */}
      {activeTab === "audit" && (
        <AuditLogTable
          events={globalEvents}
          chainId={chainId}
          contractAddress={contractAddress}
          donations={allDonations}
          profiles={userProfiles}
          title="Public On-Chain Audit Statement"
        />
      )}
    </div>
  );
};
