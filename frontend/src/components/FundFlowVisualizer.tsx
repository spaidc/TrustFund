import React from "react";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Lock,
  Receipt,
  Users,
} from "lucide-react";
import {
  AuditEvent,
  CampaignData,
  DonorShare,
  MILESTONE_STATUS_META,
  MilestoneData,
  MilestoneStatus,
} from "../types/charity";
import { formatAsset, getAssetSymbol, getExplorerTxUrl, shortAddress } from "../utils/format";
import { computeExpectedMilestonePayout } from "../utils/accounting";
import { isPaid } from "../utils/statement";

interface FundFlowVisualizerProps {
  campaign: CampaignData;
  donors: DonorShare[];
  milestones: MilestoneData[];
  events: AuditEvent[];
  contractAddress: string | null;
  chainId: number;
  highlightDonor?: string;
  profiles?: Record<string, string>;
}

/** Donors -> escrow contract -> recipient wallet -> expense statement */
export const FundFlowVisualizer: React.FC<FundFlowVisualizerProps> = ({
  campaign,
  donors,
  milestones,
  events,
  contractAddress,
  chainId,
  highlightDonor,
  profiles = {},
}) => {
  const symbol = getAssetSymbol(campaign.token);
  const fmt = (v: bigint) => `${formatAsset(v, campaign.token)} ${symbol}`;
  const escrowRemaining =
    campaign.raisedAmount > campaign.disbursedAmount + campaign.refundedAmount
      ? campaign.raisedAmount - campaign.disbursedAmount - campaign.refundedAmount
      : 0n;

  const getDisbursementTx = (milestoneId: number) =>
    events.find(
      (e) =>
        e.eventName === "FundsDisbursed" &&
        Number(e.extra?.milestoneId ?? -1) === milestoneId
    )?.txHash;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Money flow: Donors &rarr; Escrow &rarr; Recipient &rarr; Expense statement
          </h3>
          <p className="text-xs text-slate-500">
            The contract pays recipients directly. Each recipient then accounts for the money with
            invoices.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
        {/* Stage 1: Donors */}
        <div className="xl:col-span-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
            <Users className="h-3.5 w-3.5 text-sky-600" />
            1. Donors ({donors.length})
          </div>
          {donors.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
              No donors yet
            </div>
          ) : (
            donors.map((d) => {
              const isHighlighted =
                highlightDonor && d.address.toLowerCase() === highlightDonor.toLowerCase();
              const uname = profiles[d.address.toLowerCase()];
              return (
                <div
                  key={d.address}
                  className={`rounded-xl border p-2.5 ${
                    isHighlighted
                      ? "border-emerald-400 bg-emerald-50/70"
                      : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      {uname && (
                        <div className="font-bold text-slate-900 truncate">{uname}</div>
                      )}
                      <div className="font-mono text-[11px] font-semibold text-slate-600">
                        {shortAddress(d.address, 4)}
                      </div>
                    </div>
                    <span className="font-bold text-slate-900 shrink-0">{fmt(d.amount)}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {d.percentage.toFixed(1)}% voting weight
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Stage 2: Smart Contract Escrow */}
        <div className="xl:col-span-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
            <Lock className="h-3.5 w-3.5 text-amber-600" />
            2. Escrow Vault
          </div>
          <div className="rounded-2xl border-2 border-emerald-500 bg-gradient-to-b from-emerald-50/60 to-white p-4">
            <div className="text-xs font-bold text-slate-900">TrustFund Escrow</div>
            <div className="font-mono text-[11px] text-slate-500">
              {contractAddress ? shortAddress(contractAddress, 5) : "On-Chain"}
            </div>
            <div className="mt-3 space-y-1 border-t border-emerald-100 pt-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Raised:</span>
                <span className="font-bold">{fmt(campaign.raisedAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Paid out:</span>
                <span className="font-bold text-emerald-700">
                  {fmt(campaign.disbursedAmount)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">In Escrow:</span>
                <span className="font-bold text-amber-700">
                  {fmt(escrowRemaining)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Stage 3 & 4: Recipient -> expense statement */}
        <div className="xl:col-span-6 space-y-2.5">
          <div className="grid grid-cols-2 gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            <span className="flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 text-indigo-600" />
              3. Recipient
            </span>
            <span className="flex items-center gap-1.5">
              <Receipt className="h-3.5 w-3.5 text-emerald-600" />
              4. Statement
            </span>
          </div>

          {milestones.map((ms) => {
            const meta = MILESTONE_STATUS_META[ms.status];
            const txHash = getDisbursementTx(ms.id);
            const explorerUrl = txHash ? getExplorerTxUrl(chainId, txHash) : null;
            const amountShown = computeExpectedMilestonePayout(campaign, milestones, ms);

            return (
              <div
                key={ms.id}
                className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center rounded-xl border border-slate-200 bg-slate-50/70 p-3"
              >
                {/* Recipient */}
                <div className="sm:col-span-5 rounded-lg bg-white border border-slate-200 p-2.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-900">
                      M{ms.id + 1}: {ms.recipientName}
                    </span>
                    <span className="text-xs font-bold text-indigo-700 shrink-0">
                      {fmt(amountShown)}
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {shortAddress(ms.recipient, 4)}
                  </div>
                  {txHash && (
                    <div className="mt-1 text-[10px]">
                      {explorerUrl ? (
                        <a
                          href={explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono font-semibold text-indigo-600 hover:underline"
                        >
                          Paid Tx: {shortAddress(txHash, 4)}
                        </a>
                      ) : (
                        <span className="font-mono text-slate-500">
                          Paid Tx: {shortAddress(txHash, 4)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                
                <div className="hidden sm:flex sm:col-span-1 justify-center text-emerald-500">
                  <ArrowRight className="h-4 w-4" />
                </div>

                {/* Statement */}
                <div
                  className={`sm:col-span-5 rounded-lg border p-2.5 ${
                    ms.status === MilestoneStatus.Confirmed
                      ? "border-emerald-300 bg-emerald-50"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="text-[11px] font-bold text-slate-900">
                    {ms.statementCID
                      ? `${fmt(ms.spentAmount)} spent of ${fmt(ms.disbursedAmount)}`
                      : isPaid(ms)
                      ? "Not filed yet"
                      : "After payout"}
                  </div>
                  <span
                    className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                  >
                    {ms.status === MilestoneStatus.Confirmed ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Clock className="h-3 w-3" />
                    )}
                    {meta.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
