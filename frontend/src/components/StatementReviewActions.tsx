import React, { useEffect, useState } from "react";
import { CheckCircle2, Clock, Undo2 } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import { CampaignData, MilestoneData, MilestoneStatus } from "../types/charity";
import { chainNow } from "../utils/clock";
import { formatAsset, formatDateTime, formatTimeRemaining, getAssetSymbol } from "../utils/format";
import { ConfirmActionModal, ConfirmDialogConfig } from "./ConfirmActionModal";

interface StatementReviewActionsProps {
  campaign: CampaignData;
  milestone: MilestoneData;
  busy: boolean;
  runTx: (
    label: string,
    fn: () => Promise<{ hash: string; wait: () => Promise<unknown> }>
  ) => Promise<void>;
}

/** Accept / return controls for a filed statement, plus the public timeout once 7 days pass. */
export const StatementReviewActions: React.FC<StatementReviewActionsProps> = ({
  campaign,
  milestone,
  busy,
  runTx,
}) => {
  const { account, isConnected, isInvoiceVerifier, readRegistry, writeContract } = useWeb3();
  const [note, setNote] = useState("");
  const [didKyc, setDidKyc] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  useEffect(() => {
    let active = true;
    if (!isInvoiceVerifier || !readRegistry || !account) {
      setDidKyc(false);
      return;
    }
    readRegistry
      .getEntityVerifier(milestone.recipient)
      .then((v: string) => active && setDidKyc(v.toLowerCase() === account.toLowerCase()))
      .catch(() => active && setDidKyc(false));
    return () => {
      active = false;
    };
  }, [isInvoiceVerifier, readRegistry, account, milestone.recipient]);

  if (milestone.status !== MilestoneStatus.Reported) return null;

  const symbol = getAssetSymbol(campaign.token);
  const fmt = (v: bigint) => `${formatAsset(v, campaign.token)} ${symbol}`;
  const windowClosed = chainNow() > milestone.reviewDeadline;
  const canReview = isInvoiceVerifier && !didKyc && Boolean(writeContract);
  const trimmed = note.trim();
  const details = [
    { label: "Campaign", value: `#${campaign.id} · ${campaign.title}` },
    { label: "Recipient", value: milestone.recipientName },
    { label: "Received", value: fmt(milestone.disbursedAmount) },
    { label: "Spent", value: fmt(milestone.spentAmount) },
  ];

  return (
    <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/60 p-4 text-xs">
      <p className="flex items-start gap-1.5 text-violet-900">
        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          <strong>Waiting for review.</strong>{" "}
          {windowClosed
            ? "The review window has closed, so anyone can now settle this statement."
            : `A verifier can accept or return it until ${formatDateTime(milestone.reviewDeadline)} (${formatTimeRemaining(milestone.reviewDeadline)}). Donors can flag it during this time.`}
        </span>
      </p>

      {isInvoiceVerifier && didKyc && (
        <p className="font-medium text-amber-800">
          You KYC-verified this recipient, so another verifier has to review its statement
          (four-eyes rule).
        </p>
      )}

      {canReview && (
        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block font-medium text-slate-700">
              Review note (recorded on-chain, required)
            </span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder="e.g. 3 documents checked, the total matches the payout"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:border-violet-500 focus:outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={busy || !trimmed}
              onClick={() =>
                setConfirmConfig({
                  title: "Accept this expense statement?",
                  description:
                    "The milestone is settled and the next one can open. Donors can no longer flag this statement.",
                  tone: "emerald",
                  confirmLabel: "Accept statement",
                  details: [...details, { label: "Note", value: trimmed }],
                  onConfirm: () =>
                    runTx("Statement accepted", () =>
                      writeContract!.reviewStatement(campaign.id, milestone.id, true, trimmed)
                    ),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Accept statement
            </button>
            <button
              disabled={busy || !trimmed}
              onClick={() =>
                setConfirmConfig({
                  title: "Return this statement for correction?",
                  description:
                    "The recipient sees your note and gets at least 7 more days to file a corrected statement. The next milestone stays locked.",
                  tone: "amber",
                  confirmLabel: "Return statement",
                  details: [...details, { label: "Reason", value: trimmed }],
                  onConfirm: () =>
                    runTx("Statement returned", () =>
                      writeContract!.reviewStatement(campaign.id, milestone.id, false, trimmed)
                    ),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" /> Return for correction
            </button>
          </div>
        </div>
      )}

      {windowClosed && isConnected && writeContract && (
        <button
          disabled={busy}
          onClick={() =>
            setConfirmConfig({
              title: "Settle this statement?",
              description:
                "No verifier responded within 7 days and no donor flag is open, so the statement is accepted as filed.",
              tone: "indigo",
              confirmLabel: "Settle statement",
              details,
              onConfirm: () =>
                runTx("Statement settled", () =>
                  writeContract.finalizeStatement(campaign.id, milestone.id)
                ),
            })
          }
          className="rounded-lg bg-indigo-600 px-3.5 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
        >
          Settle after review window
        </button>
      )}

      <ConfirmActionModal
        config={confirmConfig}
        busy={busy}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
