import { ethers, network } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { TransactionReceipt, TransactionRequest } from "ethers";

export const isLocal = network.config.chainId === 31337;
const POLL_MS = isLocal ? 50 : 3000;
const RECEIPT_TIMEOUT_MS = 5 * 60_000;

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A public RPC endpoint is many servers, and some lag a block behind. Reads and gas estimates made
 * right after a transaction can therefore fail once and succeed a few seconds later.
 */
export async function retry<T>(what: string, fn: () => Promise<T>, tries = isLocal ? 1 : 8): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw new Error(`${what}: ${(err as Error).message}`, { cause: err });
      await sleep(POLL_MS);
    }
  }
}

export async function waitForReceipt(hash: string): Promise<TransactionReceipt> {
  const giveUpAt = Date.now() + RECEIPT_TIMEOUT_MS;
  while (Date.now() < giveUpAt) {
    const receipt = await ethers.provider.getTransactionReceipt(hash).catch(() => null);
    if (receipt) {
      if (receipt.status !== 1) throw new Error(`Transaction ${hash} reverted`);
      return receipt as unknown as TransactionReceipt;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`Transaction ${hash} is still not mined. Run the script again to keep waiting.`);
}

// Counted here because a lagging server can report an old nonce.
const nextNonce = new Map<string, number>();

/** Sends one transaction and returns its hash without waiting for it to be mined. */
export async function broadcast(
  signer: HardhatEthersSigner,
  what: string,
  build: () => Promise<TransactionRequest>
): Promise<string> {
  const request = await retry(what, async () => {
    const tx = await build();
    const gas = await signer.estimateGas(tx);
    return { ...tx, gasLimit: (gas * 12n) / 10n };
  });
  const pending = await ethers.provider.getTransactionCount(signer.address, "pending");
  const nonce = Math.max(pending, nextNonce.get(signer.address) ?? 0);
  const sent = await signer.sendTransaction({ ...request, nonce });
  nextNonce.set(signer.address, nonce + 1);
  return sent.hash;
}
