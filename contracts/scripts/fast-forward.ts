import { network } from "hardhat";

/**
 * Utility script for Local Hardhat Network:
 * Advances block timestamp by 25 days to test/demonstrate Expired Campaign -> Claim Refund
 * without waiting in real time.
 */
async function main() {
  const seconds = 25 * 24 * 60 * 60;
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
  console.log(`Fast-forwarded local blockchain time by 25 days (${seconds}s).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
