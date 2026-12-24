import React from "react";
import { ethers } from "ethers";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  AreaChart,
  Area,
} from "recharts";
import { DonationData, DonorShare, MilestoneData, MilestoneStatus } from "../types/charity";
import {
  formatDateTime,
  getAssetDecimals,
  getAssetSymbol,
  isTokenCampaign,
  shortAddress,
} from "../utils/format";

interface FundLifecycleDonutProps {
  totalRaisedWei: bigint;
  confirmedWei: bigint;
  disbursedPendingWei: bigint;
  escrowWei: bigint;
  refundedWei: bigint;
  token?: string;
  title?: string;
}

/**
 * Chart #2: Fund Lifecycle Breakdown Donut Chart ("Where is the money now?")
 */
export const FundLifecycleDonut: React.FC<FundLifecycleDonutProps> = ({
  totalRaisedWei,
  confirmedWei,
  disbursedPendingWei,
  escrowWei,
  refundedWei,
  token,
  title = "Fund Allocation & Escrow Status",
}) => {
  const dec = getAssetDecimals(token);
  const symbol = getAssetSymbol(token);
  const precision = isTokenCampaign(token) ? 2 : 4;
  const totalAmount = Number(ethers.formatUnits(totalRaisedWei, dec));

  const slices = [
    {
      name: "Settled with statement",
      value: Number(ethers.formatUnits(confirmedWei, dec)),
      color: "#10b981",
    },
    {
      name: "Paid, not settled yet",
      value: Number(ethers.formatUnits(disbursedPendingWei, dec)),
      color: "#0284c7",
    },
    {
      name: "Locked in Escrow",
      value: Number(ethers.formatUnits(escrowWei, dec)),
      color: "#f59e0b",
    },
    {
      name: "Refunded to Donors",
      value: Number(ethers.formatUnits(refundedWei, dec)),
      color: "#f43f5e",
    },
  ].filter((s) => s.value > 0);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">Live breakdown of all on-chain {symbol}</p>
        </div>
      </div>

      {totalAmount === 0 ? (
        <div className="flex h-52 items-center justify-center text-sm text-slate-400">
          No donations recorded yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
          <div className="relative h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={56}
                  outerRadius={82}
                  paddingAngle={2}
                  // The entry animation restarts on every parent re-render and leaves the ring empty
                  isAnimationActive={false}
                >
                  {slices.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: number) => [`${value.toFixed(precision)} ${symbol}`, "Amount"]}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[11px] font-medium text-slate-500">Total Raised</span>
              <span className="text-lg font-bold text-slate-900">
                {totalAmount.toFixed(2)} {symbol}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {slices.map((s) => {
              const pct = totalAmount > 0 ? (s.value / totalAmount) * 100 : 0;
              return (
                <div
                  key={s.name}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="font-medium text-slate-700">{s.name}</span>
                  </div>
                  <div className="text-right font-semibold text-slate-900">
                    {s.value.toFixed(isTokenCampaign(token) ? 2 : 3)} {symbol}{" "}
                    <span className="text-slate-500">({pct.toFixed(1)}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Chart #3: Donor Contribution & Stake-Weighted Voting Power Chart
 */
export const DonorVotingPowerChart: React.FC<{
  donors: DonorShare[];
  token?: string;
  profiles?: Record<string, string>;
}> = ({ donors, token, profiles = {} }) => {
  const dec = getAssetDecimals(token);
  const symbol = getAssetSymbol(token);
  const precision = isTokenCampaign(token) ? 2 : 4;

  const data = donors.slice(0, 8).map((d) => {
    const uname = profiles[d.address.toLowerCase()];
    const shortAddr = shortAddress(d.address, 4);
    return {
      donor: uname ? `${uname}` : shortAddr,
      donorWithAddr: uname ? `${uname} (${shortAddr})` : shortAddr,
      fullAddress: d.address,
      amountNum: Number(ethers.formatUnits(d.amount, dec)),
      votingPower: d.percentage,
    };
  });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="mb-3">
        <h3 className="text-sm font-bold text-slate-900">
          Donor Share &amp; Stake-Weighted Voting Power
        </h3>
        <p className="text-xs text-slate-500">
          Milestone approval requires &ge; 50% cumulative donor weight (anti-Sybil protection)
        </p>
      </div>

      {data.length === 0 ? (
        <div className="flex h-52 items-center justify-center text-sm text-slate-400">
          No donors yet. Be the first to contribute!
        </div>
      ) : (
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ left: 10, right: 20, top: 22, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
              <XAxis
                type="number"
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fontSize: 11, fill: "#64748b" }}
              />
              <YAxis
                type="category"
                dataKey="donor"
                width={100}
                tick={{ fontSize: 11, fill: "#334155" }}
              />
              <Tooltip<number, string>
                labelFormatter={(label, payload) =>
                  payload?.[0]?.payload?.donorWithAddr || String(label)
                }
                formatter={(value, _name, item) => [
                  `${Number(value).toFixed(1)}% (${Number(item?.payload?.amountNum ?? 0).toFixed(precision)} ${symbol})`,
                  "Voting Weight",
                ]}
              />
              <ReferenceLine
                x={50}
                stroke="#10b981"
                strokeDasharray="4 4"
                label={{
                  value: "50% Quorum",
                  position: "top",
                  fill: "#059669",
                  fontSize: 10,
                }}
              />
              <Bar dataKey="votingPower" fill="#0ea5e9" radius={[0, 6, 6, 0]} barSize={20} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

/**
 * Chart #4: Cumulative Donations Over Time Area Chart
 */
export const CumulativeDonationsChart: React.FC<{
  donations: DonationData[];
  token?: string;
}> = ({ donations, token }) => {
  const dec = getAssetDecimals(token);
  const symbol = getAssetSymbol(token);
  const precision = isTokenCampaign(token) ? 2 : 4;

  const sorted = [...donations].sort((a, b) => a.timestamp - b.timestamp);
  let cumulative = 0;
  const data = sorted.map((d, idx) => {
    const gift = Number(ethers.formatUnits(d.amount, dec));
    cumulative += gift;
    return {
      label: `#${d.donationId}`,
      time: formatDateTime(d.timestamp),
      cumulativeAmt: Number(cumulative.toFixed(precision)),
      giftAmt: gift,
      step: idx + 1,
    };
  });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="mb-3">
        <h3 className="text-sm font-bold text-slate-900">
          Cumulative On-Chain Donations Over Time
        </h3>
        <p className="text-xs text-slate-500">
          Derived directly from immutable DonationReceived block timestamps
        </p>
      </div>

      {data.length === 0 ? (
        <div className="flex h-48 items-center justify-center text-sm text-slate-400">
          Waiting for first on-chain donation.
        </div>
      ) : (
        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ left: 0, right: 16, top: 10, bottom: 0 }}>
              <defs>
                <linearGradient id="ethGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} />
              <YAxis
                tickFormatter={(v) => `${v} ${symbol}`}
                tick={{ fontSize: 11, fill: "#64748b" }}
                width={72}
              />
              <Tooltip
                formatter={(val: number) => [`${val} ${symbol}`, "Cumulative Raised"]}
                labelFormatter={(label, payload) =>
                  payload?.[0]?.payload
                    ? `Donation ${label} (${payload[0].payload.time})`
                    : String(label)
                }
              />
              <Area
                type="monotone"
                isAnimationActive={false}
                dataKey="cumulativeAmt"
                stroke="#059669"
                strokeWidth={2.5}
                fill="url(#ethGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

export function computeCampaignBreakdown(
  raisedAmount: bigint,
  disbursedAmount: bigint,
  refundedAmount: bigint,
  milestones: MilestoneData[]
) {
  const confirmedWei = milestones
    .filter((m) => m.status === MilestoneStatus.Confirmed)
    .reduce((acc, m) => acc + (m.disbursedAmount > 0n ? m.disbursedAmount : m.amount), 0n);

  const disbursedPendingWei =
    disbursedAmount > confirmedWei ? disbursedAmount - confirmedWei : 0n;

  const escrowWei =
    raisedAmount > disbursedAmount + refundedAmount
      ? raisedAmount - disbursedAmount - refundedAmount
      : 0n;

  return { confirmedWei, disbursedPendingWei, escrowWei, refundedWei: refundedAmount };
}
