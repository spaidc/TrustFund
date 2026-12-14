import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_DIR = path.resolve(__dirname, "../storage/proofs");
const PORT = Number(process.env.PROOF_SERVER_PORT || 4000);
const PINATA_JWT = process.env.PINATA_JWT || "";
const PINATA_GATEWAY = (
  process.env.PINATA_GATEWAY || "https://gateway.pinata.cloud/ipfs"
).replace(/\/$/, "");

fs.mkdirSync(STORAGE_DIR, { recursive: true });

function sha256Hex(buffer) {
  return "0x" + crypto.createHash("sha256").update(buffer).digest("hex");
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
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

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/api/proofs/health") {
    return sendJson(res, 200, {
      ok: true,
      mode: PINATA_JWT ? "pinata-proxy+local-cache" : "shared-local-store",
      storageDir: STORAGE_DIR,
    });
  }

  // Upload structured JSON or binary file (base64 payload)
  if (req.method === "POST" && url.pathname === "/api/proofs/upload") {
    try {
      const rawBody = await readRequestBody(req);
      const parsed = JSON.parse(rawBody.toString("utf-8"));

      let fileBuffer;
      let mimeType = parsed.mimeType || "application/json";
      let fileName = parsed.fileName || "proof.json";

      if (parsed.json !== undefined) {
        // Canonical deterministic JSON string so SHA-256 is 100% reproducible
        fileBuffer = Buffer.from(JSON.stringify(parsed.json, null, 2), "utf-8");
        mimeType = "application/json";
      } else if (typeof parsed.base64 === "string") {
        fileBuffer = Buffer.from(parsed.base64, "base64");
      } else {
        return sendJson(res, 400, { error: "Provide either `json` or `base64` payload." });
      }

      const hash = sha256Hex(fileBuffer);
      const ipfsCid = await tryPinToPinata(fileBuffer, fileName, mimeType);
      const cid = ipfsCid || `proof-${hash.slice(2, 18)}`;

      // Always store locally under cid so cross-browser & offline verification works 100%
      const safeId = cid.replace(/[^a-zA-Z0-9._-]/g, "_");
      fs.writeFileSync(path.join(STORAGE_DIR, `${safeId}.bin`), fileBuffer);
      fs.writeFileSync(
        path.join(STORAGE_DIR, `${safeId}.meta.json`),
        JSON.stringify({ cid, fileName, mimeType, sha256Hash: hash, uploadedAt: new Date().toISOString() }, null, 2)
      );

      return sendJson(res, 200, {
        cid,
        sha256Hash: hash,
        fileName,
        mimeType,
        mode: ipfsCid ? "pinata-proxy" : "shared-store",
        url: `/api/proofs/${encodeURIComponent(cid)}`,
      });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : "Upload failed" });
    }
  }

  // Retrieve exact stored bytes by CID (falls back to Pinata gateway for external IPFS CIDs)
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
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
          mimeType = meta.mimeType || mimeType;
          fileName = meta.fileName || fileName;
        } catch {
          // ignore
        }
      }
      const data = fs.readFileSync(binPath);
      res.writeHead(200, {
        "Content-Type": mimeType,
        "Content-Disposition": `inline; filename="${fileName.replace(/"/g, "")}"`,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      res.end(data);
      return;
    }

    // Fallback to public IPFS gateway if it looks like an IPFS CID (Qm... or bafy...)
    if (cid.startsWith("Qm") || cid.startsWith("bafy")) {
      try {
        const upstream = await fetch(`${PINATA_GATEWAY}/${cid}`);
        if (upstream.ok) {
          const arr = Buffer.from(await upstream.arrayBuffer());
          res.writeHead(200, {
            "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
            "Access-Control-Allow-Origin": "*",
          });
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
  console.log(`TrustFund Shared Proof Server listening on http://127.0.0.1:${PORT}`);
  console.log(`  Mode: ${PINATA_JWT ? "Pinata Server Proxy + Local Cache" : "Shared Local Proof Store"}`);
  console.log(`  Directory: ${STORAGE_DIR}`);
});
