import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  MapPin,
  Paperclip,
  Receipt,
  ShieldCheck,
  Users,
} from "lucide-react";
import { fetchAndHashProof, fetchProofJson, getProofUrl } from "../services/ipfsService";
import {
  DueDiligenceProof,
  EstimateProof,
  ExpenseStatementProof,
  MilestoneData,
  MilestoneStatus,
  ProofAttachment,
  ProposalProof,
} from "../types/charity";
import { formatAsset, getAssetSymbol } from "../utils/format";
import { TAX_PORTAL_URL, sumAmounts, toUnits } from "../utils/statement";

const AttachmentLink: React.FC<{ attachment: ProofAttachment }> = ({ attachment }) => (
  <a
    href={getProofUrl(attachment.cid) || "#"}
    target="_blank"
    rel="noreferrer"
    className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
  >
    <Paperclip className="h-3 w-3 shrink-0" />
    {attachment.name}
  </a>
);

/** Budget request the donors vote on, filed before any money moves. */
export const EstimateCard: React.FC<{ cid: string; assetSymbol: string }> = ({
  cid,
  assetSymbol,
}) => {
  const [proof, setProof] = useState<EstimateProof | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchProofJson<EstimateProof>(cid).then((data) => {
      if (!active) return;
      setProof(data?.type === "estimate" ? data : null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [cid]);

  if (loading) return <div className="h-20 animate-pulse rounded-xl bg-slate-100" />;
  if (!proof) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-800">
          <FileText className="h-4 w-4 text-indigo-600" />
          Estimate {proof.estimateNumber}
          <span className="font-normal text-slate-500">(before payout)</span>
        </div>
        <span className="font-bold text-slate-900">
          Requested: {proof.requestedAmount} {assetSymbol}
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-100">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-slate-500 font-semibold">
            <tr>
              <th className="px-2.5 py-1.5">Item</th>
              <th className="px-2.5 py-1.5 text-right">Qty</th>
              <th className="px-2.5 py-1.5 text-right">Unit price</th>
              <th className="px-2.5 py-1.5 text-right">Subtotal ({assetSymbol})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {proof.lineItems.map((item, idx) => (
              <tr key={idx}>
                <td className="px-2.5 py-1.5 text-slate-800">{item.description}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">{item.qty}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-600">
                  {item.unitPrice}
                </td>
                <td className="px-2.5 py-1.5 text-right tabular-nums font-semibold text-slate-900">
                  {item.subtotal}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
        <span>
          {proof.savingsNote || `Planned budget: ${proof.plannedAmount} ${assetSymbol}`}
        </span>
        {proof.attachment && <AttachmentLink attachment={proof.attachment} />}
      </div>
    </div>
  );
};

const Check: React.FC<{ ok: boolean | null; children: React.ReactNode }> = ({ ok, children }) => (
  <li className="flex items-start gap-1.5">
    {ok === null ? (
      <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-slate-300" />
    ) : ok ? (
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
    ) : (
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
    )}
    <span className={ok === false ? "font-semibold text-rose-800" : "text-slate-600"}>
      {children}
    </span>
  </li>
);

/** Invoices behind one payout, checked live against the amounts and hash stored on-chain. */
export const ExpenseStatementCard: React.FC<{ milestone: MilestoneData; token?: string }> = ({
  milestone,
  token,
}) => {
  const cid = milestone.statementCID;
  const symbol = getAssetSymbol(token);
  const [proof, setProof] = useState<ExpenseStatementProof | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [documentIntact, setDocumentIntact] = useState<boolean | null>(null);
  const [filesIntact, setFilesIntact] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    setState("loading");
    setDocumentIntact(null);
    setFilesIntact(null);
    (async () => {
      const data = await fetchProofJson<ExpenseStatementProof>(cid);
      if (!active) return;
      if (data?.type !== "expense_statement") {
        setState("missing");
        return;
      }
      setProof(data);
      setState("ready");
      try {
        const doc = await fetchAndHashProof(cid);
        if (!active) return;
        setDocumentIntact(doc.sha256Hash.toLowerCase() === milestone.statementHash.toLowerCase());
        const files = data.lineItems.flatMap((li) => (li.attachment ? [li.attachment] : []));
        const matches = await Promise.all(
          files.map(async (f) => {
            const res = await fetchAndHashProof(f.cid).catch(() => null);
            return res?.sha256Hash.toLowerCase() === f.sha256.toLowerCase();
          })
        );
        if (active && files.length > 0) setFilesIntact(matches.every(Boolean));
      } catch {
        if (active) setDocumentIntact(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [cid, milestone.statementHash]);

  if (state === "loading") return <div className="h-24 animate-pulse rounded-xl bg-slate-100" />;
  if (state === "missing" || !proof) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
        The statement file could not be loaded from the proof server. Its hash is still recorded
        on-chain.
      </div>
    );
  }

  const fmt = (v: bigint) => `${formatAsset(v, token)} ${symbol}`;
  const lineSum = sumAmounts(
    proof.lineItems.map((li) => li.amount),
    token
  );
  const sumMatches =
    lineSum === milestone.spentAmount &&
    toUnits(proof.totalSpent, token) === milestone.spentAmount;
  const unspent = milestone.disbursedAmount - milestone.spentAmount;
  const fileCount = proof.lineItems.filter((li) => li.attachment).length;
  const accepted = milestone.status === MilestoneStatus.Confirmed;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <Receipt className="h-4 w-4 text-emerald-600" />
            Expense statement by {proof.preparedBy}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500">
            <span>{proof.statementDate}</span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" /> {proof.location}
            </span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800">
          <Users className="h-3 w-3" />
          {proof.beneficiariesReached.toLocaleString("en-US")} {proof.unitLabel}
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[640px] text-left">
          <thead className="bg-slate-50 text-slate-500 font-semibold">
            <tr>
              <th className="px-3 py-2">Bought</th>
              <th className="px-3 py-2">Seller</th>
              <th className="px-3 py-2">Invoice</th>
              <th className="px-3 py-2">File</th>
              <th className="px-3 py-2 text-right">Amount ({symbol})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {proof.lineItems.map((li, idx) => (
              <tr key={idx}>
                <td className="px-3 py-2 font-medium text-slate-900">{li.description}</td>
                <td className="px-3 py-2 text-slate-700">
                  {li.sellerName}
                  {li.sellerTaxId && (
                    <div className="tabular-nums text-slate-500">Tax ID {li.sellerTaxId}</div>
                  )}
                </td>
                <td className="px-3 py-2 text-slate-700">
                  {li.docType === "e_invoice" ? (
                    <>
                      <span className="tabular-nums">
                        {li.invoiceSerial} / {li.invoiceNumber}
                      </span>
                    </>
                  ) : (
                    <span>Receipt {li.invoiceNumber}</span>
                  )}
                  <div className="text-slate-500">{li.invoiceDate}</div>
                </td>
                <td className="px-3 py-2">
                  {li.attachment ? (
                    <AttachmentLink attachment={li.attachment} />
                  ) : (
                    <span className="font-medium text-amber-700">No file</span>
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  <span className="font-semibold text-slate-900">{li.amount}</span>
                  {li.amountVnd ? (
                    <div className="text-slate-500">{li.amountVnd.toLocaleString("en-US")} VND</div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 tabular-nums">
            <tr>
              <td colSpan={4} className="px-3 py-1.5 text-right text-slate-600">
                Received from escrow
              </td>
              <td className="px-3 py-1.5 text-right font-semibold text-slate-900">
                {formatAsset(milestone.disbursedAmount, token)}
              </td>
            </tr>
            <tr>
              <td colSpan={4} className="px-3 py-1.5 text-right text-slate-600">
                Spent
              </td>
              <td className="px-3 py-1.5 text-right font-semibold text-slate-900">
                {formatAsset(milestone.spentAmount, token)}
              </td>
            </tr>
            <tr>
              <td colSpan={4} className="px-3 py-1.5 text-right text-slate-600">
                Not spent
              </td>
              <td
                className={`px-3 py-1.5 text-right font-semibold ${
                  unspent > 0n ? "text-amber-700" : "text-slate-900"
                }`}
              >
                {formatAsset(unspent, token)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <ul className="space-y-1">
          <Check ok={sumMatches}>
            {sumMatches
              ? `Lines add up to the ${fmt(milestone.spentAmount)} reported on-chain`
              : "Lines do not add up to the total reported on-chain"}
          </Check>
          <Check ok={documentIntact}>
            {documentIntact === false
              ? "The document does not match its on-chain hash"
              : "The document matches its on-chain hash"}
          </Check>
          {fileCount > 0 && (
            <Check ok={filesIntact}>
              {filesIntact === false
                ? "At least one invoice file was changed or is missing"
                : `${fileCount} invoice ${fileCount === 1 ? "file matches" : "files match"} the statement`}
            </Check>
          )}
        </ul>
        <div className="space-y-1 text-slate-500">
          {proof.notes && <p>{proof.notes}</p>}
          {proof.exchangeRateNote && <p>{proof.exchangeRateNote}</p>}
          <p>
            E-invoices can be looked up by tax ID, serial and number on the{" "}
            <a
              href={TAX_PORTAL_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 font-semibold text-indigo-600 hover:underline"
            >
              tax authority portal <ExternalLink className="h-3 w-3" />
            </a>
            .
          </p>
        </div>
      </div>

      {accepted && (
        <div className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {milestone.reviewNote ? (
              <>
                <strong>Accepted by the verifier:</strong> {milestone.reviewNote}
              </>
            ) : (
              "Settled after the 7-day review window. No verifier or donor objected."
            )}
          </span>
        </div>
      )}
    </div>
  );
};

export const ProposalAndScreeningDrawer: React.FC<{
  proposalCID: string;
  dueDiligenceCID: string;
}> = ({ proposalCID, dueDiligenceCID }) => {
  const [proposal, setProposal] = useState<ProposalProof | null>(null);
  const [dd, setDd] = useState<DueDiligenceProof | null>(null);

  useEffect(() => {
    let active = true;
    if (proposalCID) {
      fetchProofJson<ProposalProof>(proposalCID).then((d) => {
        if (active) setProposal(d && d.type === "proposal" ? d : null);
      });
    }
    if (dueDiligenceCID) {
      fetchProofJson<DueDiligenceProof>(dueDiligenceCID).then((d) => {
        if (active) setDd(d && d.type === "due_diligence" ? d : null);
      });
    }
    return () => {
      active = false;
    };
  }, [proposalCID, dueDiligenceCID]);

  if (!proposal && !dd) return null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
      {proposal && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-emerald-600" />
            Campaign Proposal
          </div>
          <div className="text-[11px] text-slate-600">
            <strong>Location:</strong> {proposal.location} &bull;{" "}
            <strong>Target:</strong> {proposal.targetBeneficiaries}
          </div>
          <p className="text-[11px] text-slate-500">{proposal.summary}</p>
        </div>
      )}

      {dd && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-1.5">
          <div className="font-bold text-emerald-900 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Verifier Screening ({dd.reviewedBy})
          </div>
          <ul className="space-y-0.5 text-[11px] text-emerald-800">
            {dd.checks.map((chk, idx) => (
              <li key={idx}>
                {chk.passed ? "✓" : "✗"} {chk.label}
              </li>
            ))}
          </ul>
          {dd.notes && <div className="text-[11px] text-slate-600 italic">{dd.notes}</div>}
        </div>
      )}
    </div>
  );
};
