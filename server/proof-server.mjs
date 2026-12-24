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
// The app can be open on the local chain or on Sepolia, so each chain has its own endpoint.
const RPC_URLS = {
  31337: process.env.INDEXER_RPC_URL || "http://127.0.0.1:8545",
  11155111: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
};
const LOG_CHUNK_BLOCKS = 40_000; // public endpoints limit the block range of one log query
const PINATA_JWT = process.env.PINATA_JWT || "";
// Pinata's own public gateway refuses PDF files
const IPFS_GATEWAY = (process.env.IPFS_GATEWAY || "https://ipfs.filebase.io/ipfs").replace(/\/$/, "");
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

/** Decimal string -> exact integer (18 decimals), or null. Avoids float rounding in sum checks. */
function toUnits(v) {
  if (typeof v !== "string" || !/^\d+(\.\d{1,18})?$/.test(v)) return null;
  return ethers.parseUnits(v, 18);
}

// Vietnamese tax codes: 10 digits, 10 digits + "-" + 3-digit branch, or a 12-digit personal ID
const TAX_ID_PATTERN = /^\d{10}(-\d{3})?$|^\d{12}$/;

/** Every line must be positive and the lines must add up to `total` exactly. */
function checkLineSum(lineItems, amountKey, total) {
  let sum = 0n;
  for (const li of lineItems) {
    const units = toUnits(li?.[amountKey]);
    if (units === null || units <= 0n) return `each line needs a positive decimal "${amountKey}"`;
    sum += units;
  }
  return sum === total ? null : `line items add up to ${ethers.formatUnits(sum, 18)}, not ${ethers.formatUnits(total, 18)}`;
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

    case "estimate": {
      if (!isNonEmptyString(obj.estimateNumber)) return "estimate.estimateNumber is required.";
      if (!isNonEmptyString(obj.recipient)) return "estimate.recipient is required.";
      if (obj.asset !== "ETH" && obj.asset !== "USDC") return "estimate.asset must be ETH or USDC.";
      const requested = toUnits(obj.requestedAmount);
      const planned = toUnits(obj.plannedAmount);
      if (!requested) return "estimate.requestedAmount must be a positive decimal string.";
      if (!planned) return "estimate.plannedAmount must be a positive decimal string.";
      if (!Array.isArray(obj.lineItems) || obj.lineItems.length === 0) {
        return "estimate.lineItems must contain at least one line.";
      }
      for (const li of obj.lineItems) {
        if (!li || !isNonEmptyString(li.description) || !(Number(li.qty) > 0)) {
          return "Each estimate line requires a description and qty > 0.";
        }
      }
      const sumError = checkLineSum(obj.lineItems, "subtotal", requested);
      return sumError ? `estimate.lineItems: ${sumError}.` : null;
    }

    case "expense_statement": {
      if (!isNonEmptyString(obj.preparedBy)) return "expense_statement.preparedBy is required.";
      if (!isNonEmptyString(obj.location)) return "expense_statement.location is required.";
      if (!isNonEmptyString(obj.statementDate)) return "expense_statement.statementDate is required.";
      if (obj.asset !== "ETH" && obj.asset !== "USDC") {
        return "expense_statement.asset must be ETH or USDC.";
      }
      const received = toUnits(obj.receivedAmount);
      const spent = toUnits(obj.totalSpent);
      if (!received) return "expense_statement.receivedAmount must be a positive decimal string.";
      if (!spent) return "expense_statement.totalSpent must be a positive decimal string.";
      if (spent > received) return "expense_statement.totalSpent cannot exceed receivedAmount.";
      if (!Array.isArray(obj.lineItems) || obj.lineItems.length === 0) {
        return "expense_statement.lineItems must contain at least one invoice or receipt.";
      }
      const seen = new Set();
      for (const [i, li] of obj.lineItems.entries()) {
        const at = `expense_statement.lineItems[${i}]`;
        if (!li || !isNonEmptyString(li.description)) return `${at}.description is required.`;
        if (!isNonEmptyString(li.sellerName)) return `${at}.sellerName is required.`;
        if (!isNonEmptyString(li.invoiceNumber)) return `${at}.invoiceNumber is required.`;
        if (!isNonEmptyString(li.invoiceDate)) return `${at}.invoiceDate is required.`;
        if (li.docType === "e_invoice") {
          if (!TAX_ID_PATTERN.test(String(li.sellerTaxId || ""))) {
            return `${at}.sellerTaxId must be 10 digits, 10 digits + "-" + 3 digits, or 12 digits.`;
          }
          if (!isNonEmptyString(li.invoiceSerial)) return `${at}.invoiceSerial is required.`;
          const key = `${li.sellerTaxId}|${li.invoiceSerial}|${li.invoiceNumber}`;
          if (seen.has(key)) return `${at} repeats an invoice that is already listed.`;
          seen.add(key);
        } else if (li.docType !== "receipt") {
          return `${at}.docType must be "e_invoice" or "receipt".`;
        }
      }
      const sumError = checkLineSum(obj.lineItems, "amount", spent);
      if (sumError) return `expense_statement.lineItems: ${sumError}.`;
      if (!Number.isInteger(obj.beneficiariesReached) || obj.beneficiariesReached <= 0) {
        return "expense_statement.beneficiariesReached must be a positive integer.";
      }
      if (!isNonEmptyString(obj.unitLabel)) return "expense_statement.unitLabel is required.";
      return null;
    }

    case "entity_kyc":
      if (!isNonEmptyString(obj.orgName)) return "entity_kyc.orgName is required.";
      if (!isNonEmptyString(obj.registrationNumber)) {
        return "entity_kyc.registrationNumber is required.";
      }
      return null;

    default:
      return `Unsupported proof schema type "${String(type)}". Allowed: proposal, due_diligence, estimate, expense_statement, entity_kyc.`;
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

/** One index per chain ID. */
let indexStates = {};
if (fs.existsSync(INDEX_CACHE_PATH)) {
  try {
    const saved = JSON.parse(fs.readFileSync(INDEX_CACHE_PATH, "utf-8"));
    if (!saved.events) indexStates = saved; // older versions cached a single chain
  } catch {
    // start fresh
  }
}

function getProvider(chainId) {
  const url = RPC_URLS[chainId];
  if (!url) throw new Error(`No RPC endpoint configured for chainId ${chainId}`);
  return new ethers.JsonRpcProvider(url, Number(chainId), { staticNetwork: true });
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

// Requests share one sync at a time, so the same logs are never appended twice.
const syncsInFlight = new Map();
function syncEventIndex(chainId) {
  if (!syncsInFlight.has(chainId)) {
    const sync = runEventSync(chainId).finally(() => syncsInFlight.delete(chainId));
    syncsInFlight.set(chainId, sync);
  }
  return syncsInFlight.get(chainId);
}

async function runEventSync(chainId) {
  const dep = loadDeployment(chainId);
  const abi = loadAbi("TrustFund");
  if (!dep?.address || !abi) throw new Error(`No deployment found for chainId ${chainId}`);

  const provider = getProvider(chainId);
  let indexState = indexStates[chainId];

  // Drop the cache if it belongs to another chain. A restarted local node gives the contract the
  // same address and block numbers, so only the block hash tells the old chain from the new one.
  const lastBlock =
    indexState?.lastIndexedBlockHash
      ? await provider.getBlock(indexState.lastIndexedBlock)
      : null;
  if (
    !lastBlock ||
    indexState.contractAddress.toLowerCase() !== dep.address.toLowerCase() ||
    lastBlock.hash !== indexState.lastIndexedBlockHash
  ) {
    indexState = {
      chainId,
      contractAddress: dep.address,
      lastIndexedBlock: (dep.deployBlock ?? 0) - 1,
      lastIndexedBlockHash: "",
      events: [],
    };
  }

  const latest = await provider.getBlock("latest");
  const latestBlock = latest.number;
  const fromBlock = Math.max(dep.deployBlock ?? 0, indexState.lastIndexedBlock + 1);
  if (fromBlock > latestBlock) return indexState;

  const iface = new ethers.Interface(abi);
  const logs = [];
  for (let start = fromBlock; start <= latestBlock; start += LOG_CHUNK_BLOCKS) {
    const toBlock = Math.min(latestBlock, start + LOG_CHUNK_BLOCKS - 1);
    logs.push(...(await provider.getLogs({ address: dep.address, fromBlock: start, toBlock })));
  }

  const blockTsCache = new Map();
  const getTs = async (bn) => {
    if (blockTsCache.has(bn)) return blockTsCache.get(bn);
    const blk = await provider.getBlock(bn);
    const ts = blk ? Number(blk.timestamp) : 0;
    blockTsCache.set(bn, ts);
    return ts;
  };

  // Collected first, so a request that fails halfway leaves the index unchanged
  const newEvents = [];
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
    newEvents.push({
      id: `${log.transactionHash}-${log.index}`,
      eventName: parsed.name,
      campaignId: argsObj.campaignId !== undefined ? Number(argsObj.campaignId) : 0,
      args: argsObj,
      txHash: log.transactionHash,
      blockNumber: log.blockNumber,
      timestamp,
    });
  }

  indexState.events.push(...newEvents);
  indexState.lastIndexedBlock = latestBlock;
  indexState.lastIndexedBlockHash = latest.hash;
  indexStates[chainId] = indexState;
  fs.writeFileSync(INDEX_CACHE_PATH, JSON.stringify(indexStates, null, 2));
  return indexState;
}

// =============================================================================
// P3 (§2.3): Gasless Paymaster / Meta-Tx Relayer for 0-ETH Recipients
// =============================================================================

async function handleMetaTxRelay(parsed) {
  const chainId = String(parsed.chainId || "31337");
  const dep = loadDeployment(chainId);
  if (!dep?.address) throw new Error(`No deployment found for chainId ${chainId}`);

  const provider = getProvider(chainId);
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
      params.recipientSignature
    );
    await tx.wait();
    return { txHash: tx.hash, relayedBy: relayerAddress, action };
  }

  if (action === "submitStatement") {
    const trustFund = new ethers.Contract(dep.address, loadAbi("TrustFund"), relayer);
    const tx = await trustFund.submitStatement(
      params.campaignId,
      params.milestoneId,
      params.spentAmount,
      params.statementCID,
      params.statementHash,
      params.sigDeadline,
      params.recipientSignature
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
      gaslessRelayerEnabled: Boolean(process.env.RELAYER_PRIVATE_KEY) || RPC_URLS[31337].includes("127.0.0.1"),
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
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));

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
      let storageMode = cid.startsWith("Qm") || cid.startsWith("baf")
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

    if (cid.startsWith("Qm") || cid.startsWith("baf")) {
      try {
        const upstream = await fetch(`${IPFS_GATEWAY}/${cid}`);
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
  console.log(`  Schema Validation:  Strict (proposal, due_diligence, estimate, expense_statement, entity_kyc)`);
  console.log(`  Event Indexer:      GET /api/indexer/events (local: ${RPC_URLS[31337]}, Sepolia: ${RPC_URLS[11155111]})`);
  console.log(`  Gasless Relayer:    POST /api/relay/meta-tx`);
});
