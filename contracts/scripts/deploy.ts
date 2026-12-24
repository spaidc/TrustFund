import { ethers, network, artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import type { TransactionRequest } from "ethers";
import { broadcast, isLocal, waitForReceipt } from "./lib/tx";

async function main() {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const chainId = network.config.chainId ?? 31337;

  console.log("====================================================");
  console.log(`Deploying TrustFund v4 to: ${network.name} (chainId: ${chainId})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log("====================================================");

  if (signers.length < 10) {
    throw new Error("Ten accounts are needed so that no wallet holds two conflicting roles.");
  }
  const coAdmin = signers[9];

  const send = async (what: string, build: () => Promise<TransactionRequest>) => {
    const receipt = await waitForReceipt(await broadcast(deployer, what, build));
    console.log(`  ${what}`);
    return receipt;
  };
  const deploy = async (
    name: string,
    args: unknown[] = [],
    libraries: Record<string, string> = {}
  ) => {
    const factory = await ethers.getContractFactory(name, { libraries });
    const receipt = await send(`Deployed ${name}`, () => factory.getDeployTransaction(...args));
    return { address: receipt.contractAddress as string, receipt };
  };

  // 1. Contracts. TrustFund links the external TrustFundLib to stay under the bytecode size limit.
  const { address: registryAddress } = await deploy("RecipientRegistry");
  const { address: libraryAddress } = await deploy("TrustFundLib");
  const { address: charityAddress, receipt } = await deploy("TrustFund", [registryAddress], {
    TrustFundLib: libraryAddress,
  });
  const deployBlock = receipt.blockNumber;

  // 2. Test stablecoin, unless a real token address is configured
  const usdcAddress =
    (process.env.USDC_ADDRESS || "").trim() || (await deploy("MockUSDC")).address;

  // 3. Admin: 2-of-2 multisig with a time delay
  const minDelay = isLocal ? 60 : 3600;
  const { address: timelockAddress } = await deploy("GovernanceMultisigTimelock", [
    [deployer.address, coAdmin.address],
    2,
    minDelay,
  ]);

  // 4. Authorize TrustFund, allow USDC (minimum 1.00 USDC) and separate the roles.
  // The contract enforces the split: whoever KYC-verified a recipient cannot endorse that
  // recipient's estimate or review its expense statement.
  // - #9 Compliance Co-Admin: recipient KYC, Multisig #2
  // - #0 Platform Admin: campaign approval, estimate & statement review, disputes, pause, Multisig #1
  const registry = await ethers.getContractAt("RecipientRegistry", registryAddress);
  await send("Authorized TrustFund", () =>
    registry.setProtocolContract.populateTransaction(charityAddress)
  );
  await send("Allowed USDC", () =>
    registry.setAllowedToken.populateTransaction(usdcAddress, true, 1_000_000n)
  );
  await send("Granted recipient KYC to #9", () =>
    registry.addEntityVerifier.populateTransaction(coAdmin.address)
  );
  await send("Removed recipient KYC from #0", () =>
    registry.removeEntityVerifier.populateTransaction(deployer.address)
  );
  await send("Handed the admin role to the multisig", () =>
    registry.transferAdmin.populateTransaction(timelockAddress)
  );

  console.log("Roles:");
  console.log(`  Platform Admin      (#0): ${deployer.address} (Campaign & Statement Verifier, Pauser, Multisig #1)`);
  console.log(`  Compliance Co-Admin (#9): ${coAdmin.address} (Recipient KYC, Multisig #2)`);
  console.log(`  Admin (2/2 Multisig+TL):  ${timelockAddress} (delay=${minDelay}s)`);
  console.log(`RecipientRegistry  deployed at: ${registryAddress}`);
  console.log(`TrustFundLib       deployed at: ${libraryAddress}`);
  console.log(`TrustFund          deployed at: ${charityAddress}`);
  console.log(`MockUSDC (6 dec)   deployed at: ${usdcAddress}`);
  console.log(`GovernanceTimelock deployed at: ${timelockAddress}`);
  console.log(`Deployment Block:               ${deployBlock}`);

  const frontendAbiDir = path.resolve(__dirname, "../../frontend/src/abi");
  fs.mkdirSync(frontendAbiDir, { recursive: true });

  const charityArtifact = await artifacts.readArtifact("TrustFund");
  const registryArtifact = await artifacts.readArtifact("RecipientRegistry");
  const timelockArtifact = await artifacts.readArtifact("GovernanceMultisigTimelock");
  const usdcArtifact = await artifacts.readArtifact("MockUSDC");

  fs.writeFileSync(
    path.join(frontendAbiDir, "TrustFund.json"),
    JSON.stringify({ contractName: charityArtifact.contractName, abi: charityArtifact.abi }, null, 2)
  );
  fs.writeFileSync(
    path.join(frontendAbiDir, "RecipientRegistry.json"),
    JSON.stringify(
      { contractName: registryArtifact.contractName, abi: registryArtifact.abi },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(frontendAbiDir, "GovernanceMultisigTimelock.json"),
    JSON.stringify(
      { contractName: timelockArtifact.contractName, abi: timelockArtifact.abi },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(frontendAbiDir, "MockUSDC.json"),
    JSON.stringify({ contractName: usdcArtifact.contractName, abi: usdcArtifact.abi }, null, 2)
  );
  const deploymentsPath = path.join(frontendAbiDir, "deployments.json");
  let deployments: Record<
    string,
    {
      address: string;
      registryAddress: string;
      libraryAddress?: string;
      timelockAddress?: string;
      usdcAddress?: string;
      networkName: string;
      deployedAt: string;
      deployTxHash: string;
      deployBlock: number;
    }
  > = {};

  if (fs.existsSync(deploymentsPath)) {
    try {
      deployments = JSON.parse(fs.readFileSync(deploymentsPath, "utf-8"));
    } catch {
      deployments = {};
    }
  }

  deployments[String(chainId)] = {
    address: charityAddress,
    registryAddress,
    libraryAddress,
    timelockAddress,
    usdcAddress,
    networkName: network.name,
    deployedAt: new Date().toISOString(),
    deployTxHash: receipt.hash,
    deployBlock,
  };

  fs.writeFileSync(deploymentsPath, JSON.stringify(deployments, null, 2));
  console.log(`Synced ABIs & deployments.json (deployBlock=${deployBlock}) -> frontend/src/abi/`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
