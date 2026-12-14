export interface UploadedProofResult {
  cid: string;
  sha256Hash: string; // 0x-prefixed 32-byte hex string for Solidity bytes32
  mode: "pinata-proxy" | "shared-store" | "local-fallback";
  fileName: string;
  url: string;
}

const proofJsonCache = new Map<string, unknown>();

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

export function getProofUrl(cid: string): string | null {
  if (!cid) return null;
  return `/api/proofs/${encodeURIComponent(cid)}`;
}

export function getIpfsGatewayUrl(cid: string): string | null {
  if (!cid) return null;
  if (cid.startsWith("Qm") || cid.startsWith("bafy")) {
    return `https://gateway.pinata.cloud/ipfs/${cid}`;
  }
  return getProofUrl(cid);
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

/**
 * Uploads a Structured JSON Proof Bundle to the Shared Proof Server (and server-side Pinata proxy if configured).
 */
export async function uploadStructuredProof(
  fileName: string,
  jsonPayload: unknown
): Promise<UploadedProofResult> {
  const res = await fetch("/api/proofs/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName, json: jsonPayload }),
  });

  if (!res.ok) {
    throw new Error(`Proof server upload failed (${res.status}). Is npm run proofs:server running?`);
  }

  const data = await res.json();
  proofJsonCache.set(data.cid, jsonPayload);
  return {
    cid: data.cid,
    sha256Hash: data.sha256Hash,
    mode: data.mode,
    fileName: data.fileName,
    url: data.url,
  };
}

/**
 * Uploads a raw binary file (PDF/image/txt) to the Shared Proof Server.
 */
export async function uploadProofFile(file: File): Promise<UploadedProofResult> {
  const buffer = await file.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);

  const res = await fetch("/api/proofs/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      base64,
    }),
  });

  if (!res.ok) {
    throw new Error(`Proof server upload failed (${res.status}). Is npm run proofs:server running?`);
  }

  const data = await res.json();
  return {
    cid: data.cid,
    sha256Hash: data.sha256Hash,
    mode: data.mode,
    fileName: data.fileName,
    url: data.url,
  };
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
    const res = await fetch(`/api/proofs/${encodeURIComponent(cid)}`);
    if (!res.ok) return null;
    const text = await res.text();
    const parsed = JSON.parse(text) as T;
    proofJsonCache.set(cid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Fetches exact bytes by CID and computes live SHA-256 digest for 1-click Auto-Verification.
 */
export async function fetchAndHashProof(
  cid: string
): Promise<{ sha256Hash: string; textPreview?: string; contentType: string }> {
  const res = await fetch(`/api/proofs/${encodeURIComponent(cid)}`);
  if (!res.ok) {
    throw new Error(`Could not retrieve proof (${res.status})`);
  }
  const contentType = res.headers.get("content-type") || "application/octet-stream";
  const buffer = await res.arrayBuffer();
  const sha256Hash = await computeBufferSha256(buffer);
  let textPreview: string | undefined;
  if (contentType.includes("json") || contentType.includes("text")) {
    textPreview = new TextDecoder().decode(buffer).slice(0, 4000);
  }
  return { sha256Hash, textPreview, contentType };
}
