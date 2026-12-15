import React, { useEffect, useState } from "react";
import { CheckCircle2, FileText, MapPin, ShieldCheck, Users } from "lucide-react";
import { fetchProofJson, getProofUrl } from "../services/ipfsService";
import {
  DeliveryImpactProof,
  DueDiligenceProof,
  InvoiceProof,
  ProposalProof,
} from "../types/charity";

export const InvoiceProofCard: React.FC<{ cid: string; assetSymbol?: string }> = ({
  cid,
  assetSymbol = "ETH",
}) => {
  const [proof, setProof] = useState<InvoiceProof | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchProofJson<InvoiceProof>(cid).then((data) => {
      if (active) {
        setProof(data && data.type === "invoice" ? data : null);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [cid]);

  if (loading) {
    return <div className="h-20 animate-pulse rounded-xl bg-slate-100" />;
  }
  if (!proof) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-800">
          <FileText className="h-4 w-4 text-indigo-600" />
          Itemized Invoice {proof.invoiceNumber}
        </div>
        <div className="text-slate-500">
          Vendor: <strong className="text-slate-800">{proof.vendor}</strong>
        </div>
      </div>

      {proof.lineItems && proof.lineItems.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-100">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-slate-50 text-slate-500 font-semibold">
              <tr>
                <th className="px-2.5 py-1.5">Item</th>
                <th className="px-2.5 py-1.5 text-right">Qty</th>
                <th className="px-2.5 py-1.5 text-right">Unit ({assetSymbol})</th>
                <th className="px-2.5 py-1.5 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {proof.lineItems.map((item, idx) => (
                <tr key={idx}>
                  <td className="px-2.5 py-1.5 text-slate-800">{item.description}</td>
                  <td className="px-2.5 py-1.5 text-right text-slate-600">{item.qty}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-slate-600">
                    {item.unitEth}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-slate-900">
                    {item.subtotalEth} {assetSymbol}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        {proof.savingsNote ? (
          <span className="text-emerald-700 font-medium">{proof.savingsNote}</span>
        ) : (
          <span className="text-slate-500">
            Planned budget: {proof.plannedEth} {assetSymbol}
          </span>
        )}
        <div className="flex items-center gap-3">
          {proof.attachmentCid && (
            <a
              href={getProofUrl(proof.attachmentCid) || "#"}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-indigo-600 hover:underline"
            >
              View Attachment ({proof.attachmentName || "file"})
            </a>
          )}
          <span className="font-bold text-slate-900">
            Requested: {proof.requestedEth} {assetSymbol}
          </span>
        </div>
      </div>
    </div>
  );
};

export const DeliveryImpactCard: React.FC<{ cid: string }> = ({ cid }) => {
  const [proof, setProof] = useState<DeliveryImpactProof | null>(null);

  useEffect(() => {
    let active = true;
    fetchProofJson<DeliveryImpactProof>(cid).then((data) => {
      if (active) setProof(data && data.type === "delivery_impact" ? data : null);
    });
    return () => {
      active = false;
    };
  }, [cid]);

  if (!proof) return null;

  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          Delivery &amp; Impact Report — Confirmed by {proof.confirmedBy}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
          <Users className="h-3 w-3" />
          {proof.beneficiariesReached} {proof.unitLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[11px] text-emerald-800">
        <span className="inline-flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5" /> {proof.location}
        </span>
        <span>Date: {proof.deliveryDate}</span>
      </div>

      {proof.itemsConfirmed?.length > 0 && (
        <ul className="space-y-1 text-[11px] text-slate-700">
          {proof.itemsConfirmed.map((line, idx) => (
            <li key={idx} className="flex items-center gap-1.5">
              <span className="text-emerald-600 font-bold">✓</span> {line}
            </li>
          ))}
        </ul>
      )}

      {proof.notes && <p className="text-[11px] italic text-slate-600">{proof.notes}</p>}
      {proof.attachmentCid && (
        <a
          href={getProofUrl(proof.attachmentCid) || "#"}
          target="_blank"
          rel="noreferrer"
          className="inline-block text-[11px] font-semibold text-indigo-600 hover:underline"
        >
          Open Handover Attachment ({proof.attachmentName || "receipt"})
        </a>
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
