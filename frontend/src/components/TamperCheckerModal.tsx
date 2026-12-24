import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  FileCheck2,
  ShieldAlert,
  Upload,
  X,
  ExternalLink,
  RefreshCw,
  Info,
  Download,
} from "lucide-react";
import { Contract } from "ethers";
import {
  computeFileSha256,
  fetchAndHashProof,
  getProofUrl,
} from "../services/ipfsService";

interface TamperCheckerModalProps {
  isOpen: boolean;
  onClose: () => void;
  campaignId: number;
  milestoneId: number;
  milestoneTitle: string;
  proofType: "request" | "statement";
  storedCID: string;
  storedHash: string;
  readContract: Contract | null;
}

export const TamperCheckerModal: React.FC<TamperCheckerModalProps> = ({
  isOpen,
  onClose,
  campaignId,
  milestoneId,
  milestoneTitle,
  proofType,
  storedCID,
  storedHash,
  readContract,
}) => {
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [computedHash, setComputedHash] = useState<string>("");
  const [previewText, setPreviewText] = useState<string>("");
  const [storageMode, setStorageMode] = useState<"pinata-ipfs" | "local-shared-store" | null>(null);
  const [uploadedBy, setUploadedBy] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<"idle" | "checking" | "verified" | "tampered">("idle");
  const [onChainVerified, setOnChainVerified] = useState<boolean | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const proofUrl = getProofUrl(storedCID);

  const verifyDigest = async (hash: string, label: string) => {
    setUploadedFileName(label);
    setComputedHash(hash);

    let chainMatch = hash.toLowerCase() === storedHash.toLowerCase();
    if (readContract) {
      try {
        chainMatch = Boolean(
          await readContract.verifyMilestoneProofHash(
            campaignId,
            milestoneId,
            hash,
            proofType === "statement"
          )
        );
        setOnChainVerified(chainMatch);
      } catch {
        setOnChainVerified(null);
      }
    }
    setStatus(chainMatch ? "verified" : "tampered");
  };

  const handleAutoFetchVerify = async () => {
    if (!storedCID) return;
    setFetchError(null);
    setStatus("checking");
    try {
      const result = await fetchAndHashProof(storedCID);
      if (result.textPreview) setPreviewText(result.textPreview);
      setStorageMode(result.storageMode);
      setUploadedBy(result.uploadedBy);
      await verifyDigest(result.sha256Hash, `Proof Store (${storedCID})`);
    } catch (err) {
      setStatus("idle");
      setFetchError(err instanceof Error ? err.message : "Could not fetch stored proof.");
    }
  };

  // Auto-fetch & verify immediately on open so visitors can read & verify in 1 second!
  useEffect(() => {
    if (isOpen && storedCID) {
      handleAutoFetchVerify();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, storedCID]);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFetchError(null);
    setStatus("checking");
    const hash = await computeFileSha256(file);
    await verifyDigest(hash, file.name);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4 sticky top-0">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="h-5 w-5 text-emerald-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Cryptographic Proof Viewer &amp; Integrity Verifier
              </h3>
              <p className="text-xs text-slate-500">
                Milestone #{milestoneId + 1}: {milestoneTitle} &bull;{" "}
                {proofType === "request" ? "Estimate" : "Expense statement"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold uppercase tracking-wider text-slate-500">
                On-Chain Anchored Reference
              </span>
              {proofUrl && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleAutoFetchVerify}
                    disabled={status === "checking"}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Re-Verify Live
                  </button>
                  <a
                    href={proofUrl}
                    download={`${storedCID}.json`}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3 w-3" /> Download
                  </a>
                  <a
                    href={proofUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                  >
                    Raw <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
            </div>
            <div>
              <span className="text-slate-500">CID: </span>
              <span className="font-mono font-semibold text-slate-800 break-all">{storedCID}</span>
            </div>
            {storageMode && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                    storageMode === "pinata-ipfs"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  {storageMode === "pinata-ipfs"
                    ? "Decentralized IPFS (Pinata)"
                    : "Local Demo Proof Store (Centralized — set PINATA_JWT for IPFS)"}
                </span>
                {uploadedBy && (
                  <span className="text-[10px] text-slate-500 font-mono">
                    Uploader: {uploadedBy}
                  </span>
                )}
              </div>
            )}
            <div>
              <span className="text-slate-500">Anchored SHA-256 (bytes32): </span>
              <div className="mt-1 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-slate-900 break-all">
                {storedHash}
              </div>
            </div>
            {previewText && (
              <div className="pt-1">
                <div className="text-slate-500 mb-1 font-semibold">Stored Document Content:</div>
                <pre className="max-h-40 overflow-auto rounded-lg bg-white border border-slate-200 p-2.5 text-[11px] text-slate-700 whitespace-pre-wrap">
                  {previewText}
                </pre>
              </div>
            )}
          </div>

          {fetchError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              {fetchError}
            </div>
          )}

          {status === "verified" && (
            <div className="rounded-xl border-2 border-emerald-500 bg-emerald-50 p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5 w-full">
                  <div className="text-sm font-bold text-emerald-900">
                    UNCHANGED SINCE ANCHORING — SHA-256 Hash Matches On-Chain Record
                  </div>
                  <p className="text-xs text-emerald-800">
                    <strong>{uploadedFileName}</strong> matches the immutable bytes32 digest stored
                    on Ethereum{onChainVerified ? " (confirmed via smart contract)" : ""}.
                  </p>
                  <div className="rounded-lg bg-white/80 border border-emerald-200 px-2.5 py-1.5 font-mono text-[11px] text-emerald-900 break-all">
                    Computed SHA-256: {computedHash}
                  </div>
                </div>
              </div>
            </div>
          )}

          {status === "tampered" && (
            <div className="rounded-xl border-2 border-rose-500 bg-rose-50 p-4">
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-6 w-6 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5 w-full">
                  <div className="text-sm font-bold text-rose-900">
                    MODIFICATION DETECTED — SHA-256 Hash Mismatch!
                  </div>
                  <p className="text-xs text-rose-800">
                    <strong>{uploadedFileName}</strong> does NOT match the anchored on-chain digest.
                    Even a 1-byte alteration produces a completely different hash.
                  </p>
                  <div className="rounded-lg bg-white/80 border border-rose-200 px-2.5 py-1.5 font-mono text-[11px] text-rose-900 break-all">
                    Uploaded File Hash: {computedHash}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
              Test Tamper Detection with a Local File
            </label>
            <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-6 py-4 text-center hover:border-emerald-400 hover:bg-emerald-50/30 transition cursor-pointer">
              <Upload className="h-5 w-5 text-slate-400 mb-1" />
              <span className="text-xs font-semibold text-slate-700">
                Upload original or modified file to verify against on-chain SHA-256
              </span>
              <input type="file" onChange={handleFileChange} className="hidden" />
            </label>
          </div>

          <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-[11px] text-slate-500">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-slate-400" />
            <span>
              <strong>Scope of Verification:</strong> A matching SHA-256 hash proves the document
              has not been modified since it was anchored on-chain. It does not prove that an invoice
              is genuine; a verifier reviews each statement, and e-invoices can be looked up on the
              tax authority portal.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
