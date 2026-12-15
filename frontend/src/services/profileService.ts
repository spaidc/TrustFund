import { Signer } from "ethers";

export interface UserProfileRecord {
  address: string;
  username: string;
  updatedAt: string;
}

const LOCAL_PROFILES_KEY = "trustfund_user_profiles_v1";

function readLocalProfiles(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LOCAL_PROFILES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeLocalProfiles(map: Record<string, string>): void {
  try {
    localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Fetches all saved wallet -> username mappings from the shared server (merged with local cache).
 */
export async function fetchAllUserProfiles(): Promise<Record<string, string>> {
  const localMap = readLocalProfiles();
  try {
    const res = await fetch("/api/profiles");
    if (!res.ok) return localMap;
    const data = await res.json();
    const merged: Record<string, string> = { ...localMap };
    const rawProfiles = (data?.profiles || {}) as Record<string, UserProfileRecord>;
    Object.entries(rawProfiles).forEach(([addrLower, rec]) => {
      if (rec?.username) {
        merged[addrLower.toLowerCase()] = rec.username;
      }
    });
    writeLocalProfiles(merged);
    return merged;
  } catch {
    return localMap;
  }
}

/**
 * Saves or clears the connected wallet's display name (signed via EIP-191 personal_sign).
 */
export async function saveUserProfile(
  signer: Signer,
  username: string
): Promise<Record<string, string>> {
  const cleanName = username.trim().slice(0, 40);
  const address = await signer.getAddress();
  const key = address.toLowerCase();
  const timestamp = Math.floor(Date.now() / 1000);
  const message = `TrustFund Profile Update\nAddress: ${key}\nUsername: ${cleanName}\nTimestamp: ${timestamp}`;
  const signature = await signer.signMessage(message);

  // Optimistically update local cache so it works even if server is temporarily offline
  const localMap = readLocalProfiles();
  if (cleanName) {
    localMap[key] = cleanName;
  } else {
    delete localMap[key];
  }
  writeLocalProfiles(localMap);

  try {
    const res = await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address,
        username: cleanName,
        timestamp,
        signature,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const rawProfiles = (data?.profiles || {}) as Record<string, UserProfileRecord>;
      const merged: Record<string, string> = { ...localMap };
      Object.entries(rawProfiles).forEach(([addrLower, rec]) => {
        if (rec?.username) merged[addrLower.toLowerCase()] = rec.username;
      });
      if (!cleanName) delete merged[key];
      writeLocalProfiles(merged);
      return merged;
    }
  } catch {
    // Keep local cache if proof server is offline
  }
  return localMap;
}
