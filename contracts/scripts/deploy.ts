import { ethers, network, artifacts } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const chainId = network.config.chainId ?? 31337;

  console.log("====================================================");
  console.log(`Deploying TrustFund v3.2 (P0 + P1 + P2) to: ${network.name} (chainId: ${chainId})`);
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

  // 4b. Deploy AidVoucher1155 (Closed-Loop ERC-1155 Last-Mile Humanitarian Vouchers)
  const VoucherFactory = await ethers.getContractFactory("AidVoucher1155");
  const voucherContract = await VoucherFactory.deploy(registryAddress);
  await voucherContract.waitForDeployment();
  const voucherAddress = await voucherContract.getAddress();

  // 5. Deploy GovernanceMultisigTimelock
  let owners: string[];
  let threshold: number;
  let minDelay: number;

  if (chainId === 31337 && signers.length >= 12) {
    owners = [signers[0].address, signers[9].address, signers[10].address];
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

  if (chainId === 31337 && signers.length >= 12) {
    const entityVerifier2 = signers[9];
    const invoiceVerifier = signers[10];
    const pauser = signers[11];

    await (await registry.addEntityVerifier(entityVerifier2.address)).wait();
    await (await registry.addInvoiceVerifier(invoiceVerifier.address)).wait();
    await (await registry.removeInvoiceVerifier(deployer.address)).wait();
    await (await registry.addPauser(pauser.address)).wait();
    await (await registry.removePauser(deployer.address)).wait();
    await (await registry.transferAdmin(timelockAddress)).wait();

    console.log("Configured strict role separation on local network:");
    console.log(`  Entity Verifier #1 (#0):  ${deployer.address}`);
    console.log(`  Entity Verifier #2 (#9):  ${entityVerifier2.address}`);
    console.log(`  Invoice Verifier   (#10): ${invoiceVerifier.address}`);
    console.log(`  Emergency Pauser   (#11): ${pauser.address}`);
    console.log(`  Admin (2/3 Multisig+TL):  ${timelockAddress} (delay=${minDelay}s)`);
  }

  console.log(`RecipientRegistry  deployed at: ${registryAddress}`);
  console.log(`TrustFundLib       deployed at: ${libraryAddress}`);
  console.log(`TrustFund          deployed at: ${charityAddress}`);
  console.log(`MockUSDC (6 dec)   deployed at: ${usdcAddress}`);
  console.log(`AidVoucher1155     deployed at: ${voucherAddress}`);
  console.log(`GovernanceTimelock deployed at: ${timelockAddress}`);
  console.log(`Deployment Block:               ${deployBlock}`);

  const frontendAbiDir = path.resolve(__dirname, "../../frontend/src/abi");
  fs.mkdirSync(frontendAbiDir, { recursive: true });

  const charityArtifact = await artifacts.readArtifact("TrustFund");
  const registryArtifact = await artifacts.readArtifact("RecipientRegistry");
  const timelockArtifact = await artifacts.readArtifact("GovernanceMultisigTimelock");
  const usdcArtifact = await artifacts.readArtifact("MockUSDC");
  const voucherArtifact = await artifacts.readArtifact("AidVoucher1155");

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
  fs.writeFileSync(
    path.join(frontendAbiDir, "AidVoucher1155.json"),
    JSON.stringify(
      { contractName: voucherArtifact.contractName, abi: voucherArtifact.abi },
      null,
      2
    )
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
      voucherAddress?: string;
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
    voucherAddress,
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
