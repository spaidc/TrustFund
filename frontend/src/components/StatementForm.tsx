import React, { useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";
import { AlertTriangle, CheckCircle2, Plus, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import { STATEMENT_EIP712_TYPES, getEip712Domain } from "../services/contractService";
import {
  fetchProofJson,
  relayMetaTx,
  uploadProofFile,
  uploadStructuredProof,
} from "../services/ipfsService";
import {
  CampaignData,
  EstimateProof,
  ExpenseDocType,
  ExpenseLineItem,
  ExpenseStatementProof,
  MilestoneData,
} from "../types/charity";
import { chainNow } from "../utils/clock";
import {
  formatAsset,
  getAssetDecimals,
  getAssetSymbol,
  isTokenCampaign,
  parseContractError,
  shortAddress,
} from "../utils/format";
import { findLineProblem, sumAmounts } from "../utils/statement";
import { ConfirmActionModal, ConfirmDialogConfig } from "./ConfirmActionModal";

interface StatementFormProps {
  campaign: CampaignData;
  milestone: MilestoneData;
  onDone: (message: string) => void;
  onCancel: () => void;
}

interface DraftLine extends ExpenseLineItem {
  file: File | null;
}

const today = () => new Date(chainNow() * 1000).toISOString().slice(0, 10);

const emptyLine = (): DraftLine => ({
  description: "",
  docType: "e_invoice",
  sellerName: "",
  sellerTaxId: "",
  invoiceSerial: "",
  invoiceNumber: "",
  invoiceDate: today(),
  amount: "",
  file: null,
});

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none";
const labelClass = "mb-1 block text-xs font-medium text-slate-600";

/** Recipient's form to account for a payout: one line per invoice, totals checked before signing. */
export const StatementForm: React.FC<StatementFormProps> = ({
  campaign,
  milestone,
  onDone,
  onCancel,
}) => {
  const { chainId, contractAddress, signer, writeContract } = useWeb3();
  const token = campaign.token;
  const symbol = getAssetSymbol(token) as "ETH" | "USDC";
  const fmt = (v: bigint) => `${formatAsset(v, token)} ${symbol}`;

  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);
  const [location, setLocation] = useState("");
  const [reached, setReached] = useState("");
  const [unitLabel, setUnitLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [vndRate, setVndRate] = useState("");
  const [previousRateNote, setPreviousRateNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);

  // Start from the returned statement if there is one, otherwise from the approved estimate
  useEffect(() => {
    let active = true;
    (async () => {
      if (milestone.statementCID) {
        const previous = await fetchProofJson<ExpenseStatementProof>(milestone.statementCID);
        if (!active) return;
        if (previous?.type === "expense_statement") {
          setLines(previous.lineItems.map((li) => ({ ...li, file: null })));
          setLocation(previous.location);
          setReached(String(previous.beneficiariesReached));
          setUnitLabel(previous.unitLabel);
          setNotes(previous.notes);
          setPreviousRateNote(previous.exchangeRateNote);
          return;
        }
      }
      const estimate = await fetchProofJson<EstimateProof>(milestone.requestProofCID);
      if (!active || estimate?.type !== "estimate") return;
      setLines(
        estimate.lineItems.map((li) => ({
          ...emptyLine(),
          description: li.description,
          amount: li.subtotal,
        }))
      );
    })();
    return () => {
      active = false;
    };
  }, [milestone.statementCID, milestone.requestProofCID]);

  const spent = useMemo(
    () =>
      sumAmounts(
        lines.map((l) => l.amount),
        token
      ),
    [lines, token]
  );
  const overspent = spent !== null && spent > milestone.disbursedAmount;
  const missingFiles = lines.filter((l) => !l.file && !l.attachment).length;

  const problem = useMemo(() => {
    const lineProblem = findLineProblem(lines, token);
    if (lineProblem) return lineProblem;
    if (overspent) return `The total is above the ${fmt(milestone.disbursedAmount)} received.`;
    if (!location.trim()) return "Enter where the money was used.";
    if (!(Number.isInteger(Number(reached)) && Number(reached) > 0)) {
      return "Enter how many people or households were helped.";
    }
    if (!unitLabel.trim()) return "Say who was helped, for example “households”.";
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, token, overspent, location, reached, unitLabel, milestone.disbursedAmount]);

  const updateLine = (idx: number, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const updateVnd = (idx: number, raw: string) => {
    const vnd = Math.round(Number(raw));
    const patch: Partial<DraftLine> = { amountVnd: raw && vnd > 0 ? vnd : undefined };
    const rate = Number(vndRate);
    if (patch.amountVnd && rate > 0) {
      patch.amount = String(Number((vnd / rate).toFixed(isTokenCampaign(token) ? 2 : 6)));
    }
    updateLine(idx, patch);
  };

  const fillSample = () => {
    setLines((prev) =>
      prev.map((l, i) => ({
        ...l,
        docType: "e_invoice",
        sellerName: l.sellerName || `Demo Supplier ${i + 1} Co., Ltd`,
        // Fails the official check digit on purpose, so it cannot belong to a real company
        sellerTaxId: l.sellerTaxId || "6000000050",
        invoiceSerial: l.invoiceSerial || "1C26TDM",
        invoiceNumber: l.invoiceNumber || String(101 + i).padStart(8, "0"),
      }))
    );
    setLocation((v) => v || "Ban X Primary School, Quang Tri Province");
    setReached((v) => v || "160");
    setUnitLabel((v) => v || "students");
  };

  const submit = async (gasless: boolean) => {
    if (!signer || !contractAddress || spent === null) return;
    setBusy(true);
    setError(null);
    try {
      const lineItems: ExpenseLineItem[] = [];
      for (const { file, ...line } of lines) {
        const uploaded = file ? await uploadProofFile(file) : null;
        const isInvoice = line.docType === "e_invoice";
        lineItems.push({
          ...line,
          description: line.description.trim(),
          sellerName: line.sellerName.trim(),
          sellerTaxId: isInvoice ? line.sellerTaxId.trim() : "",
          invoiceSerial: isInvoice ? line.invoiceSerial.trim() : "",
          invoiceNumber: line.invoiceNumber.trim(),
          amount: line.amount.trim(),
          attachment: uploaded
            ? { cid: uploaded.cid, sha256: uploaded.sha256Hash, name: uploaded.fileName }
            : line.attachment,
        });
      }
      const decimals = getAssetDecimals(token);
      const payload: ExpenseStatementProof = {
        type: "expense_statement",
        preparedBy: milestone.recipientName,
        location: location.trim(),
        statementDate: today(),
        asset: symbol,
        receivedAmount: ethers.formatUnits(milestone.disbursedAmount, decimals),
        totalSpent: ethers.formatUnits(spent, decimals),
        exchangeRateNote:
          Number(vndRate) > 0
            ? `Rate used: 1 ${symbol} = ${Number(vndRate).toLocaleString("en-US")} VND`
            : previousRateNote,
        lineItems,
        beneficiariesReached: Number(reached),
        unitLabel: unitLabel.trim(),
        notes: notes.trim(),
      };
      const uploaded = await uploadStructuredProof(
        `statement-c${campaign.id}-m${milestone.id + 1}.json`,
        payload
      );

      const deadline = BigInt(chainNow() + 3600);
      const signature = await signer.signTypedData(
        getEip712Domain(chainId, contractAddress),
        STATEMENT_EIP712_TYPES,
        {
          campaignId: BigInt(campaign.id),
          milestoneId: BigInt(milestone.id),
          statementRound: BigInt(milestone.statementRound),
          recipient: milestone.recipient,
          disbursedAmount: milestone.disbursedAmount,
          spentAmount: spent,
          statementHash: uploaded.sha256Hash,
          deadline,
        }
      );

      if (gasless) {
        const relayed = await relayMetaTx(chainId, "submitStatement", {
          campaignId: campaign.id,
          milestoneId: milestone.id,
          spentAmount: spent.toString(),
          statementCID: uploaded.cid,
          statementHash: uploaded.sha256Hash,
          sigDeadline: deadline.toString(),
          recipientSignature: signature,
        });
        onDone(
          `Statement filed. The relayer ${shortAddress(relayed.relayedBy)} paid the gas. A verifier now has 7 days to review it.`
        );
      } else {
        const tx = await writeContract!.submitStatement(
          campaign.id,
          milestone.id,
          spent,
          uploaded.cid,
          uploaded.sha256Hash,
          deadline,
          signature
        );
        await tx.wait();
        onDone("Statement filed. A verifier now has 7 days to review it.");
      }
    } catch (err) {
      setError(parseContractError(err));
    } finally {
      setBusy(false);
    }
  };

  const askConfirm = (gasless: boolean) =>
    setConfirmConfig({
      title: "File this expense statement?",
      description:
        "You sign the total and the document hash. Once filed, the statement cannot be edited unless the verifier returns it.",
      tone: gasless ? "indigo" : "emerald",
      confirmLabel: gasless ? "Sign & file without gas" : "Sign & file",
      details: [
        { label: "Milestone", value: `${milestone.id + 1} · ${milestone.title}` },
        { label: "Received", value: fmt(milestone.disbursedAmount) },
        { label: "Spent", value: fmt(spent ?? 0n) },
        { label: "Not spent", value: fmt(milestone.disbursedAmount - (spent ?? 0n)) },
        { label: "Documents", value: `${lines.length} (${missingFiles} without a file)` },
      ],
      onConfirm: () => submit(gasless),
    });

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Expense statement</h4>
          <p className="text-xs text-slate-600">
            List every invoice or receipt paid with the {fmt(milestone.disbursedAmount)} you
            received.
          </p>
        </div>
        {chainId === 31337 && (
          <button
            type="button"
            onClick={fillSample}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Fill sample data
          </button>
        )}
      </div>

      <div className="space-y-3">
        {lines.map((line, i) => (
          <fieldset key={i} className="rounded-lg border border-slate-200 bg-white p-3">
            <legend className="sr-only">Document {i + 1}</legend>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-12">
              <label className="col-span-2 sm:col-span-5">
                <span className={labelClass}>What was bought</span>
                <input
                  className={inputClass}
                  value={line.description}
                  onChange={(e) => updateLine(i, { description: e.target.value })}
                />
              </label>
              <label className="sm:col-span-3">
                <span className={labelClass}>Document</span>
                <select
                  className={inputClass}
                  value={line.docType}
                  onChange={(e) => updateLine(i, { docType: e.target.value as ExpenseDocType })}
                >
                  <option value="e_invoice">E-invoice (hóa đơn đỏ)</option>
                  <option value="receipt">Receipt, no e-invoice</option>
                </select>
              </label>
              <label className="sm:col-span-4">
                <span className={labelClass}>Seller</span>
                <input
                  className={inputClass}
                  value={line.sellerName}
                  onChange={(e) => updateLine(i, { sellerName: e.target.value })}
                />
              </label>
              {line.docType === "e_invoice" && (
                <>
                  <label className="sm:col-span-3">
                    <span className={labelClass}>Seller tax ID</span>
                    <input
                      className={inputClass}
                      inputMode="numeric"
                      placeholder="10 digits"
                      value={line.sellerTaxId}
                      onChange={(e) => updateLine(i, { sellerTaxId: e.target.value })}
                    />
                  </label>
                  <label className="sm:col-span-3">
                    <span className={labelClass}>Invoice serial</span>
                    <input
                      className={inputClass}
                      placeholder="1C26TAA"
                      value={line.invoiceSerial}
                      onChange={(e) => updateLine(i, { invoiceSerial: e.target.value })}
                    />
                  </label>
                </>
              )}
              <label className="sm:col-span-3">
                <span className={labelClass}>
                  {line.docType === "e_invoice" ? "Invoice number" : "Receipt number"}
                </span>
                <input
                  className={inputClass}
                  value={line.invoiceNumber}
                  onChange={(e) => updateLine(i, { invoiceNumber: e.target.value })}
                />
              </label>
              <label className="sm:col-span-3">
                <span className={labelClass}>Date</span>
                <input
                  type="date"
                  className={inputClass}
                  value={line.invoiceDate}
                  onChange={(e) => updateLine(i, { invoiceDate: e.target.value })}
                />
              </label>
              <label className="sm:col-span-3">
                <span className={labelClass}>Amount in VND (optional)</span>
                <input
                  type="number"
                  min="0"
                  className={inputClass}
                  value={line.amountVnd ?? ""}
                  onChange={(e) => updateVnd(i, e.target.value)}
                />
              </label>
              <label className="sm:col-span-3">
                <span className={labelClass}>Amount in {symbol}</span>
                <input
                  inputMode="decimal"
                  className={`${inputClass} font-semibold tabular-nums`}
                  value={line.amount}
                  onChange={(e) => updateLine(i, { amount: e.target.value })}
                />
              </label>
              <label className="col-span-2 sm:col-span-5">
                <span className={labelClass}>Scan or PDF</span>
                <input
                  type="file"
                  onChange={(e) => updateLine(i, { file: e.target.files?.[0] ?? null })}
                  className="block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-200 file:px-2.5 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700"
                />
                {!line.file && line.attachment && (
                  <span className="text-xs text-slate-500">Keeping {line.attachment.name}</span>
                )}
              </label>
              {lines.length > 1 && (
                <div className="col-span-2 flex items-end justify-end sm:col-span-1">
                  <button
                    type="button"
                    aria-label={`Remove document ${i + 1}`}
                    onClick={() => setLines(lines.filter((_, idx) => idx !== i))}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </fieldset>
        ))}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <button
            type="button"
            onClick={() => setLines([...lines, emptyLine()])}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Add document
          </button>
          <label className="w-56">
            <span className={labelClass}>VND per 1 {symbol} (converts the VND column)</span>
            <input
              type="number"
              min="0"
              className={inputClass}
              value={vndRate}
              onChange={(e) => setVndRate(e.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-4">
        <label className="sm:col-span-2">
          <span className={labelClass}>Where the money was used</span>
          <input className={inputClass} value={location} onChange={(e) => setLocation(e.target.value)} />
        </label>
        <label>
          <span className={labelClass}>Number helped</span>
          <input
            type="number"
            min="1"
            className={inputClass}
            value={reached}
            onChange={(e) => setReached(e.target.value)}
          />
        </label>
        <label>
          <span className={labelClass}>Who (households, students…)</span>
          <input className={inputClass} value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)} />
        </label>
        <label className="sm:col-span-4">
          <span className={labelClass}>Notes, including what happens to unspent money</span>
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>

      <dl className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200 bg-white text-center">
        {[
          ["Received", fmt(milestone.disbursedAmount), "text-slate-900"],
          ["Total of documents", spent === null ? "—" : fmt(spent), overspent ? "text-rose-700" : "text-emerald-700"],
          [
            "Not spent",
            spent === null || overspent ? "—" : fmt(milestone.disbursedAmount - spent),
            "text-slate-900",
          ],
        ].map(([label, value, color]) => (
          <div key={label} className="px-2 py-2">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={`text-sm font-bold tabular-nums ${color}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {(problem || error) && (
        <p className="flex items-start gap-1.5 text-xs font-medium text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error || problem}
        </p>
      )}
      {!problem && missingFiles > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-slate-600">
          <Upload className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {missingFiles} {missingFiles === 1 ? "document has" : "documents have"} no file attached.
          The verifier may return the statement.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || Boolean(problem) || !writeContract}
          onClick={() => askConfirm(false)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
        >
          <CheckCircle2 className="h-3.5 w-3.5" /> {busy ? "Filing..." : "Sign & file statement"}
        </button>
        <button
          type="button"
          disabled={busy || Boolean(problem) || !signer}
          onClick={() => askConfirm(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
        >
          <ShieldCheck className="h-3.5 w-3.5" /> File without gas
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200 cursor-pointer"
        >
          Cancel
        </button>
      </div>

      <ConfirmActionModal
        config={confirmConfig}
        busy={busy}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
};
