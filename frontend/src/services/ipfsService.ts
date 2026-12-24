import { Signer } from "ethers";

export interface UploadedProofResult {
  cid: string;
  sha256Hash: string; // 0x-prefixed 32-byte hex string for Solidity bytes32
  mode: "pinata-proxy" | "shared-store" | "local-fallback";
  storageMode: "pinata-ipfs" | "local-shared-store";
  uploadedBy?: string;
  fileName: string;
  url: string;
}

const proofJsonCache = new Map<string, unknown>();
let activeUploadSigner: Signer | null = null;

export function setProofUploadSigner(signer: Signer | null): void {
  activeUploadSigner = signer;
}

/**
 * Computes cryptographic SHA-256 hash of any File or ArrayBuffer using Web Crypto API.
 */
export async function computeBufferSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hex = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  return computeBufferSha256(buffer);
}

// Pinata's public gateway refuses PDF files, so it is only the fallback
const IPFS_GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/"];

const isIpfsCid = (cid: string): boolean => cid.startsWith("Qm") || cid.startsWith("baf");

/** Public IPFS link when the document is on IPFS, otherwise the local document server. */
export function getProofUrl(cid: string): string | null {
  if (!cid) return null;
  return isIpfsCid(cid) ? IPFS_GATEWAYS[0] + cid : `/api/proofs/${encodeURIComponent(cid)}`;
}

/** Asks the document server first, then public IPFS gateways, so IPFS documents open without it. */
async function fetchProof(cid: string): Promise<Response> {
  const urls = [`/api/proofs/${encodeURIComponent(cid)}`];
  if (isIpfsCid(cid)) urls.push(...IPFS_GATEWAYS.map((gateway) => gateway + cid));
  let failure = "document server unreachable";
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok && !res.headers.get("content-type")?.includes("text/html")) return res;
      failure = `HTTP ${res.status}`;
    } catch {
      // try the next source
    }
  }
  throw new Error(`Could not retrieve proof (${failure})`);
}

export function isPinataConfigured(): boolean {
  return false; // Pinata JWT is strictly kept server-side in server/proof-server.mjs!
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function buildUploadAuthHeaders(
  payloadBuffer: ArrayBuffer,
  signerOverride?: Signer | null
): Promise<Record<string, string>> {
  const signer = signerOverride ?? activeUploadSigner;
  if (!signer) return {};
  const hash = await computeBufferSha256(payloadBuffer);
  const ts = Math.floor(Date.now() / 1000);
  const address = await signer.getAddress();
  const message = `TrustFund Proof Upload\nHash: ${hash}\nTimestamp: ${ts}`;
  const signature = await signer.signMessage(message);
  return {
    "X-Wallet-Address": address,
    "X-Wallet-Signature": signature,
    "X-Upload-Timestamp": String(ts),
  };
}

/**
 * Uploads a Schema-Validated, Wallet-Authenticated Structured JSON Proof Bundle.
 */
export async function uploadStructuredProof(
  fileName: string,
  jsonPayload: unknown,
  signerOverride?: Signer | null
): Promise<UploadedProofResult> {
  const canonicalBytes = new TextEncoder().encode(JSON.stringify(jsonPayload, null, 2));
  const authHeaders = await buildUploadAuthHeaders(canonicalBytes.buffer, signerOverride);

  const res = await fetch("/api/proofs/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({ fileName, json: jsonPayload }),
  });

  if (!res.ok) {
    let errDetail = `Proof server upload failed (${res.status}). Is npm run proofs:server running?`;
    try {
      const errJson = await res.json();
      if (errJson?.error) errDetail = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(errDetail);
  }

  const data = await res.json();
  proofJsonCache.set(data.cid, jsonPayload);
  return {
    cid: data.cid,
    sha256Hash: data.sha256Hash,
    mode: data.mode,
    storageMode: data.storageMode || (data.mode === "pinata-proxy" ? "pinata-ipfs" : "local-shared-store"),
    uploadedBy: data.uploadedBy,
    fileName: data.fileName,
    url: data.url,
  };
}

/**
 * Uploads a raw binary attachment (PDF/image/txt) with EIP-191 wallet authentication.
 */
export async function uploadProofFile(
  file: File,
  signerOverride?: Signer | null
): Promise<UploadedProofResult> {
  const buffer = await file.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  const authHeaders = await buildUploadAuthHeaders(buffer, signerOverride);

  const res = await fetch("/api/proofs/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      base64,
    }),
  });

  if (!res.ok) {
    let errDetail = `Proof server upload failed (${res.status}). Is npm run proofs:server running?`;
    try {
      const errJson = await res.json();
      if (errJson?.error) errDetail = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(errDetail);
  }

  const data = await res.json();
  return {
    cid: data.cid,
    sha256Hash: data.sha256Hash,
    mode: data.mode,
    storageMode: data.storageMode || (data.mode === "pinata-proxy" ? "pinata-ipfs" : "local-shared-store"),
    uploadedBy: data.uploadedBy,
    fileName: data.fileName,
    url: data.url,
  };
}

/**
 * Submits a signed EIP-712 meta-transaction to the Paymaster Relayer (0 ETH gas for the Recipient).
 */
export async function relayMetaTx(
  chainId: number,
  action: "acceptMilestoneAssignmentBySig" | "submitStatement",
  params: Record<string, unknown>
): Promise<{ txHash: string; relayedBy: string; action: string }> {
  const res = await fetch("/api/relay/meta-tx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chainId, action, params }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Gasless relay failed (${res.status})`);
  }
  return data;
}

/**
 * Fetches a Structured JSON Proof from the Shared Proof Server (with in-memory cache).
 */
export async function fetchProofJson<T = Record<string, unknown>>(
  cid: string
): Promise<T | null> {
  if (!cid) return null;
  if (proofJsonCache.has(cid)) {
    return proofJsonCache.get(cid) as T;
  }
  try {
    const res = await fetchProof(cid);
    const text = await res.text();
    const parsed = JSON.parse(text) as T;
    proofJsonCache.set(cid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Fetches exact bytes by CID, computes live SHA-256 digest, and reads storage provenance headers.
 */
export async function fetchAndHashProof(cid: string): Promise<{
  sha256Hash: string;
  textPreview?: string;
  contentType: string;
  storageMode: "pinata-ipfs" | "local-shared-store";
  uploadedBy?: string;
}> {
  const res = await fetchProof(cid);
  const contentType = res.headers.get("content-type") || "application/octet-stream";
  const rawMode = res.headers.get("x-proof-storage-mode");
  const storageMode: "pinata-ipfs" | "local-shared-store" =
    rawMode === "pinata-ipfs" || isIpfsCid(cid)
      ? "pinata-ipfs"
      : "local-shared-store";
  const uploadedBy = res.headers.get("x-proof-uploaded-by") || undefined;

  const buffer = await res.arrayBuffer();
  const sha256Hash = await computeBufferSha256(buffer);
  let textPreview: string | undefined;
  if (contentType.includes("json") || contentType.includes("text")) {
    textPreview = new TextDecoder().decode(buffer).slice(0, 4000);
  }
  return { sha256Hash, textPreview, contentType, storageMode, uploadedBy };
}
