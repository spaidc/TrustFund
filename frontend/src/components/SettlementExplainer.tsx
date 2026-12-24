import React from "react";
import { Info } from "lucide-react";

const STEPS: Array<{ company: string; trustFund: string }> = [
  {
    company: "Staff request an advance and attach a quotation (đề nghị tạm ứng + báo giá).",
    trustFund: "The organizer submits an itemized estimate for the milestone.",
  },
  {
    company: "The manager and accountant approve it.",
    trustFund: "A verifier endorses the estimate and donors vote on it.",
  },
  {
    company: "The company transfers the advance (tạm ứng).",
    trustFund: "The escrow contract pays the recipient's wallet directly.",
  },
  {
    company: "Staff hand in red invoices to settle it (nộp hóa đơn đỏ, quyết toán).",
    trustFund:
      "Within 30 days the recipient files a statement: seller, tax ID, invoice number, amount and file.",
  },
  {
    company: "No settlement, no new advance.",
    trustFund: "The next milestone stays locked until the statement is accepted.",
  },
];

/** Explains the expense statement through the company advance-and-settle process people know. */
export const SettlementExplainer: React.FC = () => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
    <div>
      <h3 className="text-base font-bold text-slate-900">How the money is accounted for</h3>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">
        Each milestone works like a cash advance at a company. The recipient gets the money first,
        then settles it with invoices before the next milestone can open.
      </p>
    </div>
    <div className="overflow-hidden rounded-xl border border-slate-200 text-sm">
      <div className="hidden bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-500 sm:grid sm:grid-cols-[2rem_1fr_1fr] sm:gap-3">
        <span>Step</span>
        <span>In a company</span>
        <span>In TrustFund</span>
      </div>
      <ol className="divide-y divide-slate-100">
        {STEPS.map((step, i) => (
          <li key={i} className="grid grid-cols-[2rem_1fr] gap-x-3 gap-y-1.5 px-3 py-2.5 sm:grid-cols-[2rem_1fr_1fr]">
            <span className="font-semibold tabular-nums text-slate-400">{i + 1}</span>
            <span className="text-slate-600">
              <span className="block text-xs font-semibold text-slate-500 sm:hidden">In a company</span>
              {step.company}
            </span>
            <span className="col-start-2 font-medium text-slate-900 sm:col-start-3">
              <span className="block text-xs font-semibold text-slate-500 sm:hidden">In TrustFund</span>
              {step.trustFund}
            </span>
          </li>
        ))}
      </ol>
    </div>
    <p className="flex items-start gap-2 text-xs text-slate-500">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <span>
        The blockchain proves how much was paid, to whom and when, and that a filed document has not
        changed since. It cannot prove that an invoice is genuine, so a verifier checks each
        statement and donors can flag it before it is accepted.
      </span>
    </p>
  </section>
);
