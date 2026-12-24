import { network } from "hardhat";

/**
 * Utility script for the local Hardhat network: moves block time forward so the
 * deadline-driven flows can be demonstrated without waiting.
 *   default 25 days                 -> expired campaign -> Claim Refund
 *   DAYS=8  (7-day review window)   -> anyone can finalize a filed statement
 *   DAYS=31 (30-day statement time) -> overdue statement can be flagged
 */
async function main() {
  const days = Number(process.env.DAYS || 25);
  if (!Number.isFinite(days) || days <= 0) throw new Error("DAYS must be a positive number");
  const seconds = Math.round(days * 24 * 60 * 60);
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
  console.log(`Fast-forwarded local blockchain time by ${days} days (${seconds}s).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
