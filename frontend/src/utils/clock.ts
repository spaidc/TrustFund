import { Provider } from "ethers";

/**
 * Deadlines are enforced against block time, not the browser clock. The two differ on a local
 * chain that has been fast-forwarded, so the UI follows whichever is ahead.
 */
let aheadBySeconds = 0;

export async function syncChainClock(provider?: Provider | null): Promise<void> {
  if (!provider) return;
  try {
    const block = await provider.getBlock("latest");
    if (block) {
      aheadBySeconds = Math.max(0, Number(block.timestamp) - Math.floor(Date.now() / 1000));
    }
  } catch {
    // keep the previous offset
  }
}

export function chainNow(): number {
  return Math.floor(Date.now() / 1000) + aheadBySeconds;
}
