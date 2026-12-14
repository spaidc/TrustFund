import { ethers, network, artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = network.config.chainId ?? 31337;

  console.log("====================================================");
  console.log(`Deploying TrustFund v3 (Modular) to: ${network.name} (chainId: ${chainId})`);
  console.log(`Deployer / Admin / Verifier: ${deployer.address}`);
  console.log("====================================================");

  // 1. Deploy RecipientRegistry
  const RegistryFactory = await ethers.getContractFactory("RecipientRegistry");
  const registry = await RegistryFactory.deploy();
  await registry.waitForDeployment();
  const registryAddress = await registry.getAddress();

  // 2. Deploy TrustFund linked to RecipientRegistry
  const TrustFundFactory = await ethers.getContractFactory("TrustFund");
  const trustFund = await TrustFundFactory.deploy(registryAddress);
  await trustFund.waitForDeployment();
  const charityAddress = await trustFund.getAddress();

  const deployTx = trustFund.deploymentTransaction();
  const receipt = deployTx ? await deployTx.wait() : null;
  const deployBlock = receipt ? Number(receipt.blockNumber) : 0;

  // 3. Authorize TrustFund to auto-suspend overdue vendors on RecipientRegistry
  await (await registry.setProtocolContract(charityAddress)).wait();

  console.log(`RecipientRegistry deployed at: ${registryAddress}`);
  console.log(`TrustFund         deployed at: ${charityAddress}`);
  console.log(`Deployment Block:              ${deployBlock}`);

  const frontendAbiDir = path.resolve(__dirname, "../../frontend/src/abi");
  fs.mkdirSync(frontendAbiDir, { recursive: true });

  const charityArtifact = await artifacts.readArtifact("TrustFund");
  const registryArtifact = await artifacts.readArtifact("RecipientRegistry");

  fs.writeFileSync(
    path.join(frontendAbiDir, "TrustFund.json"),
    JSON.stringify({ contractName: charityArtifact.contractName, abi: charityArtifact.abi }, null, 2)
  );
  fs.writeFileSync(
    path.join(frontendAbiDir, "RecipientRegistry.json"),
    JSON.stringify({ contractName: registryArtifact.contractName, abi: registryArtifact.abi }, null, 2)
  );

  const deploymentsPath = path.join(frontendAbiDir, "deployments.json");
  let deployments: Record<
    string,
    {
      address: string;
      registryAddress: string;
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
    networkName: network.name,
    deployedAt: new Date().toISOString(),
    deployTxHash: deployTx ? deployTx.hash : "",
    deployBlock,
  };

  fs.writeFileSync(deploymentsPath, JSON.stringify(deployments, null, 2));
  console.log(`Synced ABIs & deployments.json (deployBlock=${deployBlock}) -> frontend/src/abi/`);

  if (chainId === 11155111) {
    console.log("\nTo verify on Sepolia Etherscan:");
    console.log(`  npx hardhat verify --network sepolia ${registryAddress}`);
    console.log(`  npx hardhat verify --network sepolia ${charityAddress} ${registryAddress}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
