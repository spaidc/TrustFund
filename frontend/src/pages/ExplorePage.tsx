import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Clock, HeartHandshake, Search } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
} from "../services/contractService";
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_STATUS_META,
  CampaignData,
  CampaignStatus,
  MilestoneData,
  MilestoneStatus,
  getCampaignStatusLabel,
} from "../types/charity";
import { chainNow } from "../utils/clock";
import { formatTimeRemaining } from "../utils/format";
import { SegmentedProgressBar } from "../components/SegmentedProgressBar";

const CATEGORIES = ["All", ...CAMPAIGN_CATEGORIES];

export const ExplorePage: React.FC = () => {
  const { readContract, activeRole, refreshTick } = useWeb3();
  const [campaigns, setCampaigns] = useState<CampaignData[]>([]);
  const [milestonesMap, setMilestonesMap] = useState<Record<number, MilestoneData[]>>({});
  const [category, setCategory] = useState<string>("All");
  const [search, setSearch] = useState<string>("");
  const [showAllStatuses, setShowAllStatuses] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!readContract) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const list = await fetchAllCampaigns(readContract);
        const msMap = await fetchAllMilestonesByCampaign(readContract, list);
        if (!active) return;
        setCampaigns(list);
        setMilestonesMap(msMap);
      } catch (err) {
        if (!active) return;
        setError("Unable to reach the blockchain node. Check Hardhat localhost or MetaMask.");
        console.error(err);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [readContract, refreshTick]);

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      // Real-world UX: Donors/Guests don't browse unverified Pending campaigns
      if (
        activeRole !== "admin" &&
        !showAllStatuses &&
        c.status === CampaignStatus.Pending
      ) {
        return false;
      }
      if (category !== "All" && c.category !== category) return false;
      if (
        q &&
        !c.title.toLowerCase().includes(q) &&
        !c.organizerName.toLowerCase().includes(q) &&
        !c.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [campaigns, activeRole, showAllStatuses, category, search]);

  return (
    <div className="space-y-7">
      {/* Clean Discovery Header — No platform revenue clutter */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-2">
        <div className="space-y-1 max-w-xl">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Explore Verified Causes
          </h1>
          <p className="text-sm text-slate-500">
            Support transparent charity campaigns where donors approve every milestone, the money goes straight to the recipient, and every payout is accounted for with invoices.
          </p>
        </div>

        {activeRole === "donor" && (
          <Link
            to="/my-donations"
            className="inline-flex items-center gap-1.5 self-start rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
          >
            <HeartHandshake className="h-4 w-4" />
            View My Contributions
          </Link>
        )}
      </section>

      {/* Search + Category Pills */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                category === cat
                  ? "bg-slate-900 text-white"
                  : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaigns..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Clean Campaign Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-52 animate-pulse rounded-2xl bg-white border border-slate-200"
            />
          ))}
        </div>
      ) : filteredCampaigns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center space-y-2">
          <p className="text-sm text-slate-500">No matching campaigns found.</p>
          {category !== "All" && (
            <button
              onClick={() => setCategory("All")}
              className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
            >
              Reset category filter
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredCampaigns.map((c) => {
            const meta = CAMPAIGN_STATUS_META[c.status];
            const msList = milestonesMap[c.id] || [];
            const confirmedCount = msList.filter(
              (m) => m.status === MilestoneStatus.Confirmed
            ).length;

            return (
              <Link
                key={c.id}
                to={`/campaign/${c.id}`}
                className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 hover:border-emerald-300 hover:shadow-sm transition"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                      {getCampaignStatusLabel(c)}
                    </span>
                    <span className="text-[11px] text-slate-400 font-medium">
                      {c.category}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-slate-900 group-hover:text-emerald-700 transition line-clamp-1">
                    {c.title}
                  </h3>

                  <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                    {c.description}
                  </p>

                  <div className="text-[11px] text-slate-400">
                    Organized by <span className="font-medium text-slate-600">{c.organizerName}</span>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
                  <SegmentedProgressBar
                    raisedAmount={c.raisedAmount}
                    goalAmount={c.goalAmount}
                    disbursedAmount={c.disbursedAmount}
                    refundedAmount={c.refundedAmount}
                    milestones={msList}
                    token={c.token}
                    compact
                  />

                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <div className="flex items-center gap-3">
                      <span>
                        {c.donorCount} {c.donorCount === 1 ? "donor" : "donors"}
                      </span>
                      <span>&bull;</span>
                      <span>
                        {confirmedCount}/{c.milestoneCount} settled
                      </span>
                      <span>&bull;</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {c.status === CampaignStatus.Active && chainNow() <= c.deadline
                          ? formatTimeRemaining(c.deadline)
                          : "Fundraising ended"}
                      </span>
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition" />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {activeRole !== "admin" &&
        campaigns.some((c) => c.status === CampaignStatus.Pending) && (
          <div className="text-center pt-2">
            <button
              onClick={() => setShowAllStatuses((v) => !v)}
              className="text-xs text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              {showAllStatuses
                ? "Hide unverified pending campaigns"
                : "Show campaigns pending verification"}
            </button>
          </div>
        )}
    </div>
  );
};
