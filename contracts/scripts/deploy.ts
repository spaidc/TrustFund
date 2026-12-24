import { ethers, network, artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const chainId = network.config.chainId ?? 31337;

  console.log("====================================================");
  console.log(`Deploying TrustFund v4 to: ${network.name} (chainId: ${chainId})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log("====================================================");

  // 1. Deploy RecipientRegistry
  const RegistryFactory = await ethers.getContractFactory("RecipientRegistry");
  const registry = await RegistryFactory.deploy();
  await registry.waitForDeployment();
  const registryAddress = await registry.getAddress();

  // 2. Deploy TrustFundLib (external library for bytecode modularity)
  const LibFactory = await ethers.getContractFactory("TrustFundLib");
  const trustFundLib = await LibFactory.deploy();
  await trustFundLib.waitForDeployment();
  const libraryAddress = await trustFundLib.getAddress();

  // 3. Deploy TrustFund linked to TrustFundLib + RecipientRegistry
  const TrustFundFactory = await ethers.getContractFactory("TrustFund", {
    libraries: { TrustFundLib: libraryAddress },
  });
  const trustFund = await TrustFundFactory.deploy(registryAddress);
  await trustFund.waitForDeployment();
  const charityAddress = await trustFund.getAddress();

  const deployTx = trustFund.deploymentTransaction();
  const receipt = deployTx ? await deployTx.wait() : null;
  const deployBlock = receipt ? Number(receipt.blockNumber) : 0;

  // 4. Deploy MockUSDC (or use configured USDC_ADDRESS on testnet)
  let usdcAddress = (process.env.USDC_ADDRESS || "").trim();
  if (!usdcAddress) {
    const MockUSDCFactory = await ethers.getContractFactory("MockUSDC");
    const mockUsdc = await MockUSDCFactory.deploy();
    await mockUsdc.waitForDeployment();
    usdcAddress = await mockUsdc.getAddress();
  }

  // 5. Deploy GovernanceMultisigTimelock
  let owners: string[];
  let threshold: number;
  let minDelay: number;

  if (chainId === 31337 && signers.length >= 10) {
    owners = [signers[0].address, signers[9].address];
    threshold = 2;
    minDelay = 60;
  } else {
    const envOwners = (process.env.GOVERNANCE_OWNERS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    owners = envOwners.length > 0 ? envOwners : [deployer.address];
    threshold = Math.min(
      owners.length,
      Math.max(1, Number(process.env.GOVERNANCE_THRESHOLD || (owners.length >= 2 ? 2 : 1)))
    );
    minDelay = Math.max(60, Number(process.env.GOVERNANCE_MIN_DELAY || 3600));
  }

  const TimelockFactory = await ethers.getContractFactory("GovernanceMultisigTimelock");
  const timelock = await TimelockFactory.deploy(owners, threshold, minDelay);
  await timelock.waitForDeployment();
  const timelockAddress = await timelock.getAddress();

  // 6. Authorize TrustFund, whitelist USDC (min 1.00 USDC = 1e6), & configure separated roles
  await (await registry.setProtocolContract(charityAddress)).wait();
  await (await registry.setAllowedToken(usdcAddress, true, 1_000_000n)).wait();

  if (chainId === 31337 && signers.length >= 10) {
    const coAdmin = signers[9];

    // Four-eyes separation, enforced on-chain: whoever KYC-verified a recipient cannot
    // endorse that recipient's estimate or review its expense statement.
    // - #9 Compliance Co-Admin: recipient KYC, Multisig #2
    // - #0 Platform Admin: campaign approval, estimate & statement review, disputes, pause, Multisig #1
    await (await registry.addEntityVerifier(coAdmin.address)).wait();
    await (await registry.removeEntityVerifier(deployer.address)).wait();
    await (await registry.transferAdmin(timelockAddress)).wait();

    console.log("Configured role separation on local network:");
    console.log(`  Platform Admin      (#0): ${deployer.address} (Campaign & Statement Verifier, Pauser, Multisig #1)`);
    console.log(`  Compliance Co-Admin (#9): ${coAdmin.address} (Recipient KYC, Multisig #2)`);
    console.log(`  Admin (2/2 Multisig+TL):  ${timelockAddress} (delay=${minDelay}s)`);
  } else {
    const kycVerifier = (process.env.ENTITY_VERIFIER_ADDRESS || "").trim();
    if (kycVerifier && kycVerifier.toLowerCase() !== deployer.address.toLowerCase()) {
      await (await registry.addEntityVerifier(kycVerifier)).wait();
      await (await registry.removeEntityVerifier(deployer.address)).wait();
      console.log(`Recipient KYC role -> ${kycVerifier}; deployer keeps campaign & statement review.`);
    } else {
      console.warn(
        "WARNING: ENTITY_VERIFIER_ADDRESS is not set. The deployer holds every role, so the contract " +
          "will reject its approvals for any recipient it KYC-verified (SameAttestorNotAllowed)."
      );
    }
  }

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
    deployTxHash: deployTx ? deployTx.hash : "",
    deployBlock,
  };

  fs.writeFileSync(deploymentsPath, JSON.stringify(deployments, null, 2));
  console.log(`Synced ABIs & deployments.json (deployBlock=${deployBlock}) -> frontend/src/abi/`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
