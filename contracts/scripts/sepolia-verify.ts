import { ethers, network, run } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/** Publishes the contract source code, so block explorers can show it and decode the calls. */
async function main() {
  const d = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../../frontend/src/abi/deployments.json"), "utf-8")
  )[String(network.config.chainId)];
  const signers = await ethers.getSigners();
  const targets: [string, string, unknown[], Record<string, string>?][] = [
    ["RecipientRegistry", d.registryAddress, []],
    ["TrustFundLib", d.libraryAddress, []],
    ["TrustFund", d.address, [d.registryAddress], { TrustFundLib: d.libraryAddress }],
    ["MockUSDC", d.usdcAddress, []],
    [
      "GovernanceMultisigTimelock",
      d.timelockAddress,
      [[signers[0].address, signers[9].address], 2, 3600],
    ],
  ];
  for (const [name, address, constructorArguments, libraries] of targets) {
    console.log(`\n--- ${name} ${address}`);
    try {
      await run("verify:verify", {
        address,
        contract: `contracts/${name}.sol:${name}`,
        constructorArguments,
        libraries,
      });
    } catch (err) {
      console.error((err as Error).message);
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
