import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
} from "lucide-react";
import { CampaignBundle, MILESTONE_STATUS_META, MilestoneStatus } from "../types/charity";
import { exportAuditStatementJSON, exportFundStatementCSV } from "../services/exportService";
import {
  formatAsset,
  formatDateTime,
  getAssetSymbol,
  getExplorerTxUrl,
  shortAddress,
} from "../utils/format";
import { buildLedger, computeStatementTotals } from "../utils/statement";
import { ExpenseStatementCard } from "./StructuredProofViewer";
import { SettlementExplainer } from "./SettlementExplainer";

interface FundStatementProps {
  bundle: CampaignBundle;
  chainId: number;
  contractAddress: string | null;
  getDisplayName: (address?: string | null) => string | null;
}

/** "Sao ke" of one campaign: bank-style ledger with the invoices behind every payout. */
export const FundStatement: React.FC<FundStatementProps> = ({
  bundle,
  chainId,
  contractAddress,
  getDisplayName,
}) => {
  const { campaign, campaignMeta, milestones, donations, events } = bundle;
  const symbol = getAssetSymbol(campaign.token);
  const fmt = (v: bigint) => formatAsset(v, campaign.token);
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});

  const totals = useMemo(
    () => computeStatementTotals(campaign, milestones, campaignMeta),
    [campaign, milestones, campaignMeta]
  );
  const ledger = useMemo(
    () => buildLedger(events, milestones, getDisplayName),
    [events, milestones, getDisplayName]
  );
  const closingBalance = ledger.length > 0 ? ledger[ledger.length - 1].balance : 0n;
  const reconciled = closingBalance === totals.inEscrow;

  const tiles: Array<{ label: string; value: bigint; note: string; valueClass: string }> = [
    {
      label: "Received from donors",
      value: totals.received,
      note: `${donations.length} ${donations.length === 1 ? "donation" : "donations"}`,
      valueClass: "text-slate-900",
    },
    {
      label: "Paid to recipients",
      value: totals.paid,
      note: "Straight from escrow, no middleman",
      valueClass: "text-sky-700",
    },
    {
      label: "Accounted for with invoices",
      value: totals.accounted,
      note:
        totals.pending > 0n
          ? `${fmt(totals.pending)} ${symbol} paid out, not settled yet`
          : totals.unspent > 0n
          ? `${fmt(totals.unspent)} ${symbol} reported as not spent`
          : "Accepted statements only",
      valueClass: "text-emerald-700",
    },
    {
      label: "Still in escrow",
      value: totals.inEscrow,
      note: totals.refunded > 0n ? `${fmt(totals.refunded)} ${symbol} refunded` : "Held by the contract",
      valueClass: "text-amber-700",
    },
  ];

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Fund statement (sao kê)</h2>
            <p className="text-sm text-slate-500">
              Every movement of money in this campaign, and the invoices behind each payout.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => exportFundStatementCSV({ campaign, milestones, ledger })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              onClick={() =>
                exportAuditStatementJSON({
                  contractAddress: contractAddress || "",
                  chainId,
                  campaign,
                  totals,
                  milestones,
                  donations,
                  events,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <FileJson className="h-3.5 w-3.5" /> Export JSON
            </button>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 border-y border-slate-200 lg:grid-cols-4">
          {tiles.map((t, i) => (
            <div
              key={t.label}
              className={`px-5 py-4 border-slate-200 ${i % 2 === 1 ? "border-l" : ""} ${
                i > 1 ? "border-t lg:border-t-0" : ""
              } ${i === 2 ? "lg:border-l" : ""}`}
            >
              <dt className="text-xs font-medium text-slate-500">{t.label}</dt>
              <dd className={`mt-1 text-xl font-bold tabular-nums ${t.valueClass}`}>
                {fmt(t.value)} <span className="text-sm font-medium text-slate-400">{symbol}</span>
              </dd>
              <dd className="mt-0.5 text-xs text-slate-500">{t.note}</dd>
            </div>
          ))}
        </dl>

        {ledger.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            No money has moved yet. The first donation will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Description</th>
                  <th className="px-3 py-2.5 text-right">In ({symbol})</th>
                  <th className="px-3 py-2.5 text-right">Out ({symbol})</th>
                  <th className="px-3 py-2.5 text-right">Balance ({symbol})</th>
                  <th className="px-5 py-2.5 text-right">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {ledger.map((row) => {
                  const milestone =
                    row.milestoneId !== undefined ? milestones[row.milestoneId] : undefined;
                  const hasStatement = Boolean(milestone?.statementCID);
                  const open = Boolean(openRows[row.id]);
                  const explorerUrl = getExplorerTxUrl(chainId, row.txHash);
                  return (
                    <React.Fragment key={row.id}>
                      <tr>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-500">
                          {formatDateTime(row.timestamp)}
                        </td>
                        <td className="px-3 py-3 text-slate-900">
                          <div className={milestone ? "font-semibold" : ""}>{row.description}</div>
                          {milestone && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                                  MILESTONE_STATUS_META[milestone.status].badgeClass
                                }`}
                              >
                                {MILESTONE_STATUS_META[milestone.status].label}
                              </span>
                              {hasStatement ? (
                                <button
                                  onClick={() => setOpenRows({ ...openRows, [row.id]: !open })}
                                  aria-expanded={open}
                                  className="inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                                >
                                  {open ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  {open ? "Hide invoices" : "Show invoices"}
                                </button>
                              ) : (
                                milestone.status === MilestoneStatus.Disbursed && (
                                  <span className="text-xs text-slate-500">
                                    Statement due by {formatDateTime(milestone.statementDeadline)}
                                  </span>
                                )
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-emerald-700">
                          {row.moneyIn > 0n ? `+${fmt(row.moneyIn)}` : ""}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-900">
                          {row.moneyOut > 0n ? `−${fmt(row.moneyOut)}` : ""}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900">
                          {fmt(row.balance)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-xs">
                          {explorerUrl ? (
                            <a
                              href={explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                            >
                              {shortAddress(row.txHash, 4)} <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-500" title={row.txHash}>
                              {shortAddress(row.txHash, 4)}
                            </span>
                          )}
                        </td>
                      </tr>
                      {open && milestone && (
                        <tr>
                          <td colSpan={6} className="bg-slate-50 px-5 py-4">
                            <ExpenseStatementCard milestone={milestone} token={campaign.token} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {ledger.length > 0 && (
          <div
            className={`flex items-center gap-2 border-t border-slate-200 px-5 py-3 text-xs ${
              reconciled ? "text-slate-600" : "bg-rose-50 font-semibold text-rose-800"
            }`}
          >
            {reconciled ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                The closing balance of {fmt(closingBalance)} {symbol} matches the balance recorded by
                the contract.
              </>
            ) : (
              <>
                <AlertTriangle className="h-4 w-4 shrink-0" />
                The ledger closes at {fmt(closingBalance)} {symbol}, but the contract records{" "}
                {fmt(totals.inEscrow)} {symbol}. Some events may not have loaded; refresh the page.
              </>
            )}
          </div>
        )}
      </section>

      <SettlementExplainer />
    </div>
  );
};
