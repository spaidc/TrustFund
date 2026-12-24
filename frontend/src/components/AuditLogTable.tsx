import React, { useMemo, useState } from "react";
import { Download, ExternalLink, FileSpreadsheet, FileJson, Filter } from "lucide-react";
import { AuditEvent, CampaignData, DonationData, MilestoneData } from "../types/charity";
import { formatDateTime, getExplorerTxUrl, shortAddress } from "../utils/format";
import { exportAuditLogCSV, exportAuditStatementJSON } from "../services/exportService";

interface AuditLogTableProps {
  events: AuditEvent[];
  chainId: number;
  contractAddress: string | null;
  campaign?: CampaignData;
  milestones?: MilestoneData[];
  donations?: DonationData[];
  profiles?: Record<string, string>;
  title?: string;
}

const EVENT_BADGE_STYLES: Record<string, string> = {
  CampaignCreated: "bg-slate-100 text-slate-700 border-slate-200",
  CampaignApproved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CampaignCancelled: "bg-rose-50 text-rose-700 border-rose-200",
  CampaignFailed: "bg-rose-50 text-rose-700 border-rose-200",
  CampaignCompleted: "bg-blue-50 text-blue-700 border-blue-200",
  DonationReceived: "bg-teal-50 text-teal-700 border-teal-200",
  MilestoneRequested: "bg-amber-50 text-amber-700 border-amber-200",
  MilestoneVoted: "bg-indigo-50 text-indigo-700 border-indigo-200",
  MilestoneApproved: "bg-indigo-100 text-indigo-800 border-indigo-300",
  MilestoneRejected: "bg-orange-50 text-orange-700 border-orange-200",
  FundsDisbursed: "bg-sky-50 text-sky-700 border-sky-200",
  StatementSubmitted: "bg-violet-50 text-violet-700 border-violet-200",
  StatementAccepted: "bg-emerald-100 text-emerald-800 border-emerald-300",
  StatementReturned: "bg-orange-50 text-orange-700 border-orange-200",
  StatementOverdueFlagged: "bg-rose-50 text-rose-700 border-rose-200",
  RefundClaimed: "bg-rose-100 text-rose-800 border-rose-300",
};

/**
 * Every contract event, with CSV/JSON export
 */
export const AuditLogTable: React.FC<AuditLogTableProps> = ({
  events,
  chainId,
  contractAddress,
  campaign,
  milestones,
  donations,
  profiles = {},
  title = "Immutable On-Chain Audit Log",
}) => {
  const [filterType, setFilterType] = useState<string>("ALL");

  const eventTypes = useMemo(() => {
    const unique = Array.from(new Set(events.map((e) => e.eventName)));
    return ["ALL", ...unique];
  }, [events]);

  const filteredEvents = useMemo(() => {
    if (filterType === "ALL") return events;
    return events.filter((e) => e.eventName === filterType);
  }, [events, filterType]);

  const handleExportCsv = () => {
    const prefix = campaign
      ? `trustfund-campaign-${campaign.id}-audit-log`
      : "trustfund-global-audit-log";
    exportAuditLogCSV(filteredEvents, prefix);
  };

  const handleExportJson = () => {
    exportAuditStatementJSON({
      contractAddress: contractAddress || "",
      chainId,
      campaign,
      milestones,
      donations,
      events: filteredEvents,
    });
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">
            Queried directly from Ethereum event logs ({filteredEvents.length} records) — independently verifiable by any auditor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="text-xs font-medium text-slate-700 focus:outline-none bg-transparent"
            >
              {eventTypes.map((type) => (
                <option key={type} value={type}>
                  {type === "ALL" ? "All Events" : type}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleExportCsv}
            disabled={filteredEvents.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 transition cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </button>

          <button
            onClick={handleExportJson}
            disabled={filteredEvents.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
          >
            <FileJson className="h-3.5 w-3.5" />
            <Download className="h-3 w-3" />
            Export JSON
          </button>
        </div>
      </div>

      {filteredEvents.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-400">
          No blockchain events recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Campaign</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Block / Time</th>
                <th className="px-4 py-3 text-right">Tx Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEvents.map((ev) => {
                const badgeClass =
                  EVENT_BADGE_STYLES[ev.eventName] ||
                  "bg-slate-100 text-slate-700 border-slate-200";
                const explorerUrl = getExplorerTxUrl(chainId, ev.txHash);
                return (
                  <tr key={ev.id} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeClass}`}
                      >
                        {ev.eventName}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-700 whitespace-nowrap">
                      #{ev.campaignId}
                    </td>
                    <td className="px-4 py-3 text-slate-800 max-w-md">{ev.summary}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {ev.actor && profiles[ev.actor.toLowerCase()] && (
                        <div className="font-semibold text-slate-900 text-[11px]">
                          {profiles[ev.actor.toLowerCase()]}
                        </div>
                      )}
                      <div className="font-mono text-slate-600">{shortAddress(ev.actor, 4)}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      <div className="font-mono text-[11px] text-slate-700">
                        Block #{ev.blockNumber}
                      </div>
                      <div className="text-[10px]">{formatDateTime(ev.timestamp)}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono whitespace-nowrap">
                      {explorerUrl ? (
                        <a
                          href={explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                        >
                          {shortAddress(ev.txHash, 5)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-slate-500" title={ev.txHash}>
                          {shortAddress(ev.txHash, 5)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
