import React from "react";
import { ethers } from "ethers";
import { MilestoneData, MilestoneStatus } from "../types/charity";
import { formatAsset, getAssetDecimals, getAssetSymbol } from "../utils/format";

interface SegmentedProgressBarProps {
  raisedAmount: bigint;
  goalAmount: bigint;
  disbursedAmount: bigint;
  refundedAmount?: bigint;
  milestones?: MilestoneData[];
  token?: string;
  compact?: boolean;
}

export const SegmentedProgressBar: React.FC<SegmentedProgressBarProps> = ({
  raisedAmount,
  goalAmount,
  disbursedAmount,
  refundedAmount = 0n,
  milestones = [],
  token,
  compact = false,
}) => {
  const dec = getAssetDecimals(token);
  const symbol = getAssetSymbol(token);
  const short = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const goalNum = Number(ethers.formatUnits(goalAmount, dec));
  const raisedNum = Number(ethers.formatUnits(raisedAmount, dec));
  const disbursedNum = Number(ethers.formatUnits(disbursedAmount, dec));
  const refundedNum = Number(ethers.formatUnits(refundedAmount, dec));

  const confirmedNum = milestones
    .filter((m) => m.status === MilestoneStatus.Confirmed)
    .reduce(
      (acc, m) =>
        acc +
        Number(ethers.formatUnits(m.disbursedAmount > 0n ? m.disbursedAmount : m.amount, dec)),
      0
    );

  const disbursedPendingNum = Math.max(0, disbursedNum - confirmedNum);
  const escrowNum = Math.max(0, raisedNum - disbursedNum - refundedNum);
  const rawFundedPct = goalNum > 0 ? (raisedNum / goalNum) * 100 : 0;
  const barScale = Math.max(goalNum, raisedNum);

  const confirmedPct = barScale > 0 ? Math.min(100, (confirmedNum / barScale) * 100) : 0;
  const disbursedPendingPct =
    barScale > 0 ? Math.min(100 - confirmedPct, (disbursedPendingNum / barScale) * 100) : 0;
  const escrowPct =
    barScale > 0
      ? Math.min(100 - confirmedPct - disbursedPendingPct, (escrowNum / barScale) * 100)
      : 0;
  const refundedPct =
    barScale > 0
      ? Math.min(
          100 - confirmedPct - disbursedPendingPct - escrowPct,
          (refundedNum / barScale) * 100
        )
      : 0;

  let runningTotal = 0;
  const markers = milestones.map((m, idx) => {
    runningTotal += Number(ethers.formatUnits(m.amount, dec));
    const pct = barScale > 0 ? Math.min(100, (runningTotal / barScale) * 100) : 0;
    return { label: `M${idx + 1}`, pct };
  });

  return (
    <div className="w-full">
      <div className="flex items-baseline justify-between mb-1.5">
        <div className="flex items-baseline gap-1.5">
          <span className={compact ? "text-sm font-bold text-slate-900" : "text-lg font-bold text-slate-900"}>
            {formatAsset(raisedAmount, token)} {symbol}
          </span>
          <span className="text-xs text-slate-500">
            of {formatAsset(goalAmount, token)} {symbol}
          </span>
        </div>
        <span
          className={`text-xs font-semibold ${
            rawFundedPct > 100 ? "text-emerald-600" : "text-slate-700"
          }`}
        >
          {rawFundedPct.toFixed(0)}%{rawFundedPct > 100 ? " (Overfunded — Excess Refundable)" : ""}
        </span>
      </div>

      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100 flex">
        {confirmedPct > 0 && (
          <div
            style={{ width: `${confirmedPct}%` }}
            className="h-full bg-emerald-500 transition-all duration-500"
            title={`Settled: ${confirmedNum.toFixed(4)} ${symbol}`}
          />
        )}
        {disbursedPendingPct > 0 && (
          <div
            style={{ width: `${disbursedPendingPct}%` }}
            className="h-full bg-sky-500 transition-all duration-500"
            title={`Paid, not settled yet: ${disbursedPendingNum.toFixed(4)} ${symbol}`}
          />
        )}
        {escrowPct > 0 && (
          <div
            style={{ width: `${escrowPct}%` }}
            className="h-full bg-amber-400 transition-all duration-500"
            title={`In Escrow: ${escrowNum.toFixed(4)} ${symbol}`}
          />
        )}
        {refundedPct > 0 && (
          <div
            style={{ width: `${refundedPct}%` }}
            className="h-full bg-rose-400 transition-all duration-500"
            title={`Refunded: ${refundedNum.toFixed(4)} ${symbol}`}
          />
        )}
        {markers.slice(0, -1).map((marker) => (
          <div
            key={marker.label}
            style={{ left: `${marker.pct}%` }}
            className="absolute top-0 bottom-0 w-0.5 bg-white"
          />
        ))}
      </div>

      {!compact && (
        <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Settled ({short(confirmedNum)} {symbol})
          </span>
          {disbursedPendingNum > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-500" />
              Paid, not settled ({short(disbursedPendingNum)} {symbol})
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            In Escrow ({short(escrowNum)} {symbol})
          </span>
          {refundedNum > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-400" />
              Refunded ({short(refundedNum)} {symbol})
            </span>
          )}
        </div>
      )}
    </div>
  );
};
