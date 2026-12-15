import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { ethers } = require(path.resolve(__dirname, "../contracts/node_modules/ethers"));

const STORAGE_DIR = path.resolve(__dirname, "../storage/proofs");
const INDEX_CACHE_PATH = path.resolve(__dirname, "../storage/index-cache.json");
const PROFILES_PATH = path.resolve(__dirname, "../storage/profiles.json");
const FRONTEND_ABI_DIR = path.resolve(__dirname, "../frontend/src/abi");

const PORT = Number(process.env.PROOF_SERVER_PORT || 4000);
const RPC_URL = process.env.INDEXER_RPC_URL || "http://127.0.0.1:8545";
const PINATA_JWT = process.env.PINATA_JWT || "";
const PINATA_GATEWAY = (
  process.env.PINATA_GATEWAY || "https://gateway.pinata.cloud/ipfs"
).replace(/\/$/, "");
const REQUIRE_UPLOAD_AUTH = process.env.REQUIRE_UPLOAD_AUTH !== "false";
const MAX_AUTH_SKEW_SECONDS = 300; // 5 minutes replay window

fs.mkdirSync(STORAGE_DIR, { recursive: true });

function sha256Hex(buffer) {
  return "0x" + crypto.createHash("sha256").update(buffer).digest("hex");
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, X-Wallet-Address, X-Wallet-Signature, X-Upload-Timestamp",
    "Access-Control-Expose-Headers": "X-Proof-Storage-Mode, X-Proof-Uploaded-By",
    ...extra,
  };
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, corsHeaders({ "Content-Type": "application/json; charset=utf-8", ...extraHeaders }));
  res.end(JSON.stringify(data));
}

function readRequestBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload exceeds 10MB limit"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// =============================================================================
// N10: Strict Structured Proof JSON Schema Validation
// =============================================================================

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function validateProofSchema(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return "Structured proof must be a JSON object.";
  }
  const type = obj.type;
  switch (type) {
    case "proposal":
      if (!isNonEmptyString(obj.title)) return "proposal.title must be a non-empty string.";
      if (!isNonEmptyString(obj.summary)) return "proposal.summary must be a non-empty string.";
      if (!isNonEmptyString(obj.location)) return "proposal.location must be a non-empty string.";
      if (!isNonEmptyString(obj.targetBeneficiaries)) {
        return "proposal.targetBeneficiaries must be a non-empty string.";
      }
      return null;

    case "due_diligence":
      if (!isNonEmptyString(obj.reviewedBy)) return "due_diligence.reviewedBy is required.";
      if (!Array.isArray(obj.checks) || obj.checks.length === 0) {
        return "due_diligence.checks must be a non-empty array.";
      }
      for (const c of obj.checks) {
        if (!c || !isNonEmptyString(c.label) || typeof c.passed !== "boolean") {
          return "Each due_diligence.checks item requires { label: string, passed: boolean }.";
        }
      }
      if (!isNonEmptyString(obj.notes)) return "due_diligence.notes is required.";
      return null;

    case "invoice":
      if (!isNonEmptyString(obj.invoiceNumber)) return "invoice.invoiceNumber is required.";
      if (!isNonEmptyString(obj.vendor)) return "invoice.vendor is required.";
      if (!isNonEmptyString(obj.beneficiary)) return "invoice.beneficiary is required.";
      if (!isNonEmptyString(obj.requestedEth) || !(Number(obj.requestedEth) > 0)) {
        return "invoice.requestedEth must be a positive numeric string.";
      }
      if (!isNonEmptyString(obj.plannedEth) || !(Number(obj.plannedEth) > 0)) {
        return "invoice.plannedEth must be a positive numeric string.";
      }
      if (!Array.isArray(obj.lineItems) || obj.lineItems.length === 0) {
        return "invoice.lineItems must contain at least one itemized line.";
      }
      for (const li of obj.lineItems) {
        if (!li || !isNonEmptyString(li.description) || !(Number(li.qty) > 0)) {
          return "Each invoice.lineItems entry requires description and qty > 0.";
        }
      }
      return null;

    case "delivery_impact":
      if (!isNonEmptyString(obj.confirmedBy)) return "delivery_impact.confirmedBy is required.";
      if (!isNonEmptyString(obj.location)) return "delivery_impact.location is required.";
      if (!isNonEmptyString(obj.deliveryDate)) return "delivery_impact.deliveryDate is required.";
      if (!Number.isInteger(obj.beneficiariesReached) || obj.beneficiariesReached <= 0) {
        return "delivery_impact.beneficiariesReached must be a positive integer.";
      }
      if (!isNonEmptyString(obj.unitLabel)) return "delivery_impact.unitLabel is required.";
      return null;

    case "entity_kyc":
      if (!isNonEmptyString(obj.orgName)) return "entity_kyc.orgName is required.";
      if (!isNonEmptyString(obj.entityRole)) return "entity_kyc.entityRole is required.";
      if (!isNonEmptyString(obj.registrationNumber)) {
        return "entity_kyc.registrationNumber is required.";
      }
      return null;

    case "voucher_receipt":
      if (!Number.isInteger(obj.programId) || obj.programId <= 0) {
        return "voucher_receipt.programId must be a positive integer.";
      }
      if (!isNonEmptyString(obj.vendor)) return "voucher_receipt.vendor is required.";
      if (!isNonEmptyString(obj.beneficiary)) return "voucher_receipt.beneficiary is required.";
      if (!Array.isArray(obj.items) || obj.items.length === 0) {
        return "voucher_receipt.items must be a non-empty array.";
      }
      return null;

    default:
      return `Unsupported proof schema type "${String(type)}". Allowed: proposal, due_diligence, invoice, delivery_impact, entity_kyc, voucher_receipt.`;
  }
}

// =============================================================================
// N10: EIP-191 Wallet-Signature Upload Authentication
// =============================================================================

function verifyUploadAuth(req, payloadHash) {
  const claimedAddress = req.headers["x-wallet-address"];
  const signature = req.headers["x-wallet-signature"];
  const tsRaw = req.headers["x-upload-timestamp"];

  if (!claimedAddress || !signature || !tsRaw) {
    if (!REQUIRE_UPLOAD_AUTH) return { ok: true, uploader: "anonymous" };
    return {
      ok: false,
      error: "Missing wallet auth headers (X-Wallet-Address, X-Wallet-Signature, X-Upload-Timestamp).",
    };
  }

  const ts = Number(tsRaw);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_AUTH_SKEW_SECONDS) {
    return { ok: false, error: "Upload auth timestamp expired or out of window (±5 min)." };
  }

  const message = `TrustFund Proof Upload\nHash: ${payloadHash}\nTimestamp: ${ts}`;
  try {
    const recovered = ethers.verifyMessage(message, String(signature));
    if (recovered.toLowerCase() !== String(claimedAddress).toLowerCase()) {
      return { ok: false, error: "Wallet signature does not match X-Wallet-Address." };
    }
    return { ok: true, uploader: recovered };
  } catch {
    return { ok: false, error: "Invalid EIP-191 upload signature." };
  }
}

async function tryPinToPinata(buffer, fileName, mimeType) {
  if (!PINATA_JWT || PINATA_JWT.trim().length < 10) return null;
  try {
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType || "application/octet-stream" });
    form.append("file", blob, fileName || "proof.json");
    form.append("pinataMetadata", JSON.stringify({ name: `TrustFund_${fileName}` }));
    const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
      method: "POST",
      headers: { Authorization: `Bearer ${PINATA_JWT.trim()}` },
      body: form,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json.IpfsHash || null;
  } catch {
    return null;
  }
}

// =============================================================================
// N10: Incremental On-Chain Event Indexer (Persisted Cache)
// =============================================================================

function loadDeployment(chainId = "31337") {
  const p = path.join(FRONTEND_ABI_DIR, "deployments.json");
  if (!fs.existsSync(p)) return null;
  const map = JSON.parse(fs.readFileSync(p, "utf-8"));
  return map[String(chainId)] || null;
}

function loadAbi(name) {
  const p = path.join(FRONTEND_ABI_DIR, `${name}.json`);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf-8")).abi;
}

let indexState = {
  chainId: "31337",
  contractAddress: "",
  lastIndexedBlock: -1,
  events: [],
};

if (fs.existsSync(INDEX_CACHE_PATH)) {
  try {
    indexState = JSON.parse(fs.readFileSync(INDEX_CACHE_PATH, "utf-8"));
  } catch {
    // start fresh
  }
}

// =============================================================================
// Wallet-Authenticated Donor / User Display Name Profiles
// =============================================================================

let userProfiles = {};
if (fs.existsSync(PROFILES_PATH)) {
  try {
    userProfiles = JSON.parse(fs.readFileSync(PROFILES_PATH, "utf-8"));
  } catch {
    userProfiles = {};
  }
}

function saveProfiles() {
  fs.writeFileSync(PROFILES_PATH, JSON.stringify(userProfiles, null, 2));
}

async function syncEventIndex(chainId = "31337") {
  const dep = loadDeployment(chainId);
  const abi = loadAbi("TrustFund");
  if (!dep?.address || !abi) return indexState;

  // Reset cache if contract was redeployed
  if (
    indexState.chainId !== String(chainId) ||
    indexState.contractAddress.toLowerCase() !== dep.address.toLowerCase()
  ) {
    indexState = {
      chainId: String(chainId),
      contractAddress: dep.address,
      lastIndexedBlock: (dep.deployBlock ?? 0) - 1,
      events: [],
    };
  }

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const latestBlock = await provider.getBlockNumber();
  const fromBlock = Math.max(dep.deployBlock ?? 0, indexState.lastIndexedBlock + 1);
  if (fromBlock > latestBlock) return indexState;

  const iface = new ethers.Interface(abi);
  const logs = await provider.getLogs({
    address: dep.address,
    fromBlock,
    toBlock: latestBlock,
  });

  const blockTsCache = new Map();
  const getTs = async (bn) => {
    if (blockTsCache.has(bn)) return blockTsCache.get(bn);
    const blk = await provider.getBlock(bn);
    const ts = blk ? Number(blk.timestamp) : 0;
    blockTsCache.set(bn, ts);
    return ts;
  };

  for (const log of logs) {
    let parsed;
    try {
      parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
    } catch {
      continue;
    }
    if (!parsed) continue;
    const argsObj = {};
    parsed.fragment.inputs.forEach((inp, idx) => {
      const val = parsed.args[idx];
      argsObj[inp.name] = typeof val === "bigint" ? val.toString() : val;
    });
    const timestamp =
      argsObj.timestamp !== undefined ? Number(argsObj.timestamp) : await getTs(log.blockNumber);
    indexState.events.push({
      id: `${log.transactionHash}-${log.index}`,
      eventName: parsed.name,
      campaignId: argsObj.campaignId !== undefined ? Number(argsObj.campaignId) : 0,
      args: argsObj,
      txHash: log.transactionHash,
      blockNumber: log.blockNumber,
      timestamp,
    });
  }

  indexState.lastIndexedBlock = latestBlock;
  fs.writeFileSync(INDEX_CACHE_PATH, JSON.stringify(indexState, null, 2));
  return indexState;
}

// =============================================================================
// P3 (§2.3): Gasless Paymaster / Meta-Tx Relayer for 0-ETH Beneficiaries
// =============================================================================

async function handleMetaTxRelay(parsed) {
  const chainId = String(parsed.chainId || "31337");
  const dep = loadDeployment(chainId);
  if (!dep?.address) throw new Error(`No deployment found for chainId ${chainId}`);

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  let relayer;
  if (process.env.RELAYER_PRIVATE_KEY) {
    relayer = new ethers.Wallet(process.env.RELAYER_PRIVATE_KEY, provider);
  } else if (chainId === "31337") {
    // Hardhat Account #12 acts as the local Paymaster Relayer
    relayer = await provider.getSigner(12);
  } else {
    throw new Error("RELAYER_PRIVATE_KEY is not configured for this network.");
  }

  const relayerAddress = await relayer.getAddress();
  const { action, params } = parsed;

  if (action === "acceptMilestoneAssignmentBySig") {
    const trustFund = new ethers.Contract(dep.address, loadAbi("TrustFund"), relayer);
    const tx = await trustFund.acceptMilestoneAssignmentBySig(
      params.campaignId,
      params.milestoneId,
      params.sigDeadline,
      params.beneficiarySignature
    );
    await tx.wait();
    return { txHash: tx.hash, relayedBy: relayerAddress, action };
  }

  if (action === "confirmReceipt") {
    const trustFund = new ethers.Contract(dep.address, loadAbi("TrustFund"), relayer);
    const tx = await trustFund.confirmReceipt(
      params.campaignId,
      params.milestoneId,
      params.deliveryProofCID,
      params.deliveryProofHash,
      params.sigDeadline,
      params.beneficiarySignature
    );
    await tx.wait();
    return { txHash: tx.hash, relayedBy: relayerAddress, action };
  }

  if (action === "redeemVoucherWithSignature") {
    if (!dep.voucherAddress) throw new Error("AidVoucher1155 not deployed on this network.");
    const voucher = new ethers.Contract(dep.voucherAddress, loadAbi("AidVoucher1155"), relayer);
    const tx = await voucher.redeemVoucherWithSignature(
      params.programId,
      params.beneficiary,
      params.vendor,
      params.quantity,
      params.receiptCID,
      params.receiptHash,
      params.sigDeadline,
      params.beneficiarySignature
    );
    await tx.wait();
    return { txHash: tx.hash, relayedBy: relayerAddress, action };
  }

  throw new Error(`Unsupported meta-tx relay action: ${String(action)}`);
}

// =============================================================================
// HTTP Server
// =============================================================================

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/api/proofs/health") {
    return sendJson(res, 200, {
      ok: true,
      storageMode: PINATA_JWT ? "pinata-ipfs" : "local-shared-store",
      requireUploadAuth: REQUIRE_UPLOAD_AUTH,
      schemaValidation: true,
      indexerEnabled: true,
      gaslessRelayerEnabled: Boolean(process.env.RELAYER_PRIVATE_KEY) || RPC_URL.includes("127.0.0.1"),
      storageDir: STORAGE_DIR,
    });
  }

  // Incremental Event Indexer endpoints (N10)
  if (req.method === "GET" && url.pathname === "/api/indexer/status") {
    try {
      const state = await syncEventIndex(url.searchParams.get("chainId") || "31337");
      return sendJson(res, 200, {
        ok: true,
        chainId: state.chainId,
        contractAddress: state.contractAddress,
        lastIndexedBlock: state.lastIndexedBlock,
        totalEvents: state.events.length,
      });
    } catch (err) {
      return sendJson(res, 503, { error: err instanceof Error ? err.message : "Indexer unavailable" });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/indexer/events") {
    try {
      const chainId = url.searchParams.get("chainId") || "31337";
      const campaignIdParam = url.searchParams.get("campaignId");
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 100)));

      const state = await syncEventIndex(chainId);
      let list = [...state.events].reverse();
      if (campaignIdParam !== null && campaignIdParam !== "") {
        const cid = Number(campaignIdParam);
        list = list.filter((e) => e.campaignId === cid);
      }
      return sendJson(res, 200, {
        lastIndexedBlock: state.lastIndexedBlock,
        total: list.length,
        events: list.slice(offset, offset + limit),
      });
    } catch (err) {
      return sendJson(res, 503, { error: err instanceof Error ? err.message : "Indexer sync failed" });
    }
  }

  // Wallet-Authenticated User Display Name / Nickname Profiles
  if (req.method === "GET" && url.pathname === "/api/profiles") {
    return sendJson(res, 200, { profiles: userProfiles });
  }

  if (req.method === "POST" && url.pathname === "/api/profiles") {
    try {
      const rawBody = await readRequestBody(req, 16 * 1024);
      const parsed = JSON.parse(rawBody.toString("utf-8"));
      const address = String(parsed.address || "").trim();
      const username = String(parsed.username || "").trim();
      const signature = String(parsed.signature || "").trim();
      const ts = Number(parsed.timestamp || 0);

      if (!ethers.isAddress(address)) {
        return sendJson(res, 400, { error: "Invalid wallet address." });
      }
      if (username.length > 40) {
        return sendJson(res, 400, { error: "Username must be 40 characters or fewer." });
      }
      const now = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_AUTH_SKEW_SECONDS) {
        return sendJson(res, 401, { error: "Profile signature timestamp expired." });
      }
      const msg = `TrustFund Profile Update\nAddress: ${address.toLowerCase()}\nUsername: ${username}\nTimestamp: ${ts}`;
      let recovered;
      try {
        recovered = ethers.verifyMessage(msg, signature);
      } catch {
        return sendJson(res, 401, { error: "Invalid wallet signature." });
      }
      if (recovered.toLowerCase() !== address.toLowerCase()) {
        return sendJson(res, 401, { error: "Signature does not match wallet address." });
      }

      const key = address.toLowerCase();
      if (username.length === 0) {
        delete userProfiles[key];
      } else {
        userProfiles[key] = {
          address: ethers.getAddress(address),
          username,
          updatedAt: new Date().toISOString(),
        };
      }
      saveProfiles();
      return sendJson(res, 200, { ok: true, profile: userProfiles[key] || null, profiles: userProfiles });
    } catch (err) {
      return sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Failed to save profile",
      });
    }
  }

  // Gasless Paymaster Meta-Tx Relay endpoint (P3 §2.3)
  if (req.method === "POST" && url.pathname === "/api/relay/meta-tx") {
    try {
      const rawBody = await readRequestBody(req, 256 * 1024);
      const parsed = JSON.parse(rawBody.toString("utf-8"));
      const result = await handleMetaTxRelay(parsed);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Meta-tx relay failed",
      });
    }
  }

  // Authenticated, Schema-Validated Proof Upload (N10)
  if (req.method === "POST" && url.pathname === "/api/proofs/upload") {
    try {
      const rawBody = await readRequestBody(req);
      const parsed = JSON.parse(rawBody.toString("utf-8"));

      let fileBuffer;
      let mimeType = parsed.mimeType || "application/json";
      let fileName = parsed.fileName || "proof.json";

      if (parsed.json !== undefined) {
        const schemaError = validateProofSchema(parsed.json);
        if (schemaError) {
          return sendJson(res, 400, { error: `Schema validation failed: ${schemaError}` });
        }
        fileBuffer = Buffer.from(JSON.stringify(parsed.json, null, 2), "utf-8");
        mimeType = "application/json";
      } else if (typeof parsed.base64 === "string") {
        fileBuffer = Buffer.from(parsed.base64, "base64");
      } else {
        return sendJson(res, 400, { error: "Provide either `json` or `base64` payload." });
      }

      const hash = sha256Hex(fileBuffer);
      const auth = verifyUploadAuth(req, hash);
      if (!auth.ok) {
        return sendJson(res, 401, { error: auth.error });
      }

      const ipfsCid = await tryPinToPinata(fileBuffer, fileName, mimeType);
      const cid = ipfsCid || `proof-${hash.slice(2, 18)}`;
      const storageMode = ipfsCid ? "pinata-ipfs" : "local-shared-store";

      const safeId = cid.replace(/[^a-zA-Z0-9._-]/g, "_");
      fs.writeFileSync(path.join(STORAGE_DIR, `${safeId}.bin`), fileBuffer);
      fs.writeFileSync(
        path.join(STORAGE_DIR, `${safeId}.meta.json`),
        JSON.stringify(
          {
            cid,
            fileName,
            mimeType,
            sha256Hash: hash,
            storageMode,
            uploadedBy: auth.uploader,
            uploadedAt: new Date().toISOString(),
          },
          null,
          2
        )
      );

      return sendJson(res, 200, {
        cid,
        sha256Hash: hash,
        fileName,
        mimeType,
        mode: ipfsCid ? "pinata-proxy" : "shared-store",
        storageMode,
        uploadedBy: auth.uploader,
        url: `/api/proofs/${encodeURIComponent(cid)}`,
      });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : "Upload failed" });
    }
  }

  // Retrieve exact stored bytes by CID + transparent storage-mode headers (N10)
  if (req.method === "GET" && url.pathname.startsWith("/api/proofs/")) {
    const cid = decodeURIComponent(url.pathname.slice("/api/proofs/".length));
    if (!cid || cid.includes("..")) {
      return sendJson(res, 400, { error: "Invalid CID" });
    }
    const safeId = cid.replace(/[^a-zA-Z0-9._-]/g, "_");
    const binPath = path.join(STORAGE_DIR, `${safeId}.bin`);
    const metaPath = path.join(STORAGE_DIR, `${safeId}.meta.json`);

    if (fs.existsSync(binPath)) {
      let mimeType = "application/octet-stream";
      let fileName = safeId;
      let storageMode = cid.startsWith("Qm") || cid.startsWith("bafy")
        ? "pinata-ipfs"
        : "local-shared-store";
      let uploadedBy = "seed-script";
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
          mimeType = meta.mimeType || mimeType;
          fileName = meta.fileName || fileName;
          storageMode = meta.storageMode || storageMode;
          uploadedBy = meta.uploadedBy || uploadedBy;
        } catch {
          // ignore
        }
      }
      const data = fs.readFileSync(binPath);
      res.writeHead(
        200,
        corsHeaders({
          "Content-Type": mimeType,
          "Content-Disposition": `inline; filename="${fileName.replace(/"/g, "")}"`,
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Proof-Storage-Mode": storageMode,
          "X-Proof-Uploaded-By": uploadedBy,
        })
      );
      res.end(data);
      return;
    }

    if (cid.startsWith("Qm") || cid.startsWith("bafy")) {
      try {
        const upstream = await fetch(`${PINATA_GATEWAY}/${cid}`);
        if (upstream.ok) {
          const arr = Buffer.from(await upstream.arrayBuffer());
          res.writeHead(
            200,
            corsHeaders({
              "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
              "X-Proof-Storage-Mode": "pinata-ipfs",
              "X-Proof-Uploaded-By": "ipfs-network",
            })
          );
          res.end(arr);
          return;
        }
      } catch {
        // fall through to 404
      }
    }

    return sendJson(res, 404, { error: `Proof not found for CID: ${cid}` });
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`TrustFund Proof Server, Event Indexer & Gasless Relayer on http://127.0.0.1:${PORT}`);
  console.log(`  Storage Mode:       ${PINATA_JWT ? "Pinata IPFS + Local Cache" : "Local Shared Store (Centralized Demo)"}`);
  console.log(`  Upload Auth:        ${REQUIRE_UPLOAD_AUTH ? "EIP-191 Wallet Signature REQUIRED" : "Disabled"}`);
  console.log(`  Schema Validation:  Strict (proposal, due_diligence, invoice, delivery_impact, entity_kyc, voucher_receipt)`);
  console.log(`  Event Indexer:      GET /api/indexer/events (RPC: ${RPC_URL})`);
  console.log(`  Gasless Relayer:    POST /api/relay/meta-tx`);
});
