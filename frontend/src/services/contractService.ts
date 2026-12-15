import { Contract, EventLog, Log, Provider, Signer, ethers } from "ethers";
import TrustFundArtifact from "../abi/TrustFund.json";
import RecipientRegistryArtifact from "../abi/RecipientRegistry.json";
import GovernanceTimelockArtifact from "../abi/GovernanceMultisigTimelock.json";
import MockUSDCArtifact from "../abi/MockUSDC.json";
import AidVoucherArtifact from "../abi/AidVoucher1155.json";
import deploymentsData from "../abi/deployments.json";
import {
  ApplicationStatus,
  AuditEvent,
  CampaignBundle,
  CampaignData,
  CampaignMetaData,
  CampaignStatus,
  DonationData,
  DonorShare,
  EntityType,
  GovernanceProposalData,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
  VoucherProgramData,
} from "../types/charity";
import { formatAsset, formatEth, getAssetDecimals, getAssetSymbol, shortAddress } from "../utils/format";

export const INVOICE_EIP712_TYPES = {
  InvoiceClaim: [
    { name: "campaignId", type: "uint256" },
    { name: "milestoneId", type: "uint256" },
    { name: "voteRound", type: "uint256" },
    { name: "requestedAmount", type: "uint256" },
    { name: "vendor", type: "address" },
    { name: "beneficiary", type: "address" },
    { name: "proofHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
};

export const DELIVERY_EIP712_TYPES = {
  DeliveryConfirmation: [
    { name: "campaignId", type: "uint256" },
    { name: "milestoneId", type: "uint256" },
    { name: "vendor", type: "address" },
    { name: "beneficiary", type: "address" },
    { name: "disbursedAmount", type: "uint256" },
    { name: "deliveryProofHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
};

export const CONSENT_EIP712_TYPES = {
  MilestoneConsent: [
    { name: "campaignId", type: "uint256" },
    { name: "milestoneId", type: "uint256" },
    { name: "beneficiary", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

export const VOUCHER_REDEEM_EIP712_TYPES = {
  VoucherRedemption: [
    { name: "programId", type: "uint256" },
    { name: "beneficiary", type: "address" },
    { name: "vendor", type: "address" },
    { name: "quantity", type: "uint256" },
    { name: "receiptHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export function getEip712Domain(chainId: number, contractAddress: string) {
  return {
    name: "TrustFund",
    version: "3.1",
    chainId,
    verifyingContract: contractAddress,
  };
}

export function getVoucherEip712Domain(chainId: number, voucherAddress: string) {
  return {
    name: "AidVoucher1155",
    version: "1",
    chainId,
    verifyingContract: voucherAddress,
  };
}

type DeploymentMap = Record<
  string,
  {
    address: string;
    registryAddress?: string;
    libraryAddress?: string;
    timelockAddress?: string;
    usdcAddress?: string;
    voucherAddress?: string;
    networkName: string;
    deployedAt: string;
    deployTxHash: string;
    deployBlock?: number;
  }
>;

const deployments = deploymentsData as DeploymentMap;
const LOG_CHUNK_SIZE = 5000;

export function getContractAddress(chainId: number): string | null {
  return deployments[String(chainId)]?.address || null;
}

export function getRegistryAddress(chainId: number): string | null {
  return deployments[String(chainId)]?.registryAddress || null;
}

export function getTimelockAddress(chainId: number): string | null {
  return deployments[String(chainId)]?.timelockAddress || null;
}

export function getUsdcAddress(chainId: number): string | null {
  return deployments[String(chainId)]?.usdcAddress || null;
}

export function getVoucherAddress(chainId: number): string | null {
  return deployments[String(chainId)]?.voucherAddress || null;
}

export function getDeployBlock(chainId: number): number {
  return deployments[String(chainId)]?.deployBlock ?? 0;
}

export function getTrustFundContract(
  chainId: number,
  runner: Provider | Signer
): Contract | null {
  const address = getContractAddress(chainId);
  if (!address) return null;
  return new Contract(address, TrustFundArtifact.abi, runner);
}

export function getRegistryContract(
  chainId: number,
  runner: Provider | Signer
): Contract | null {
  const address = getRegistryAddress(chainId);
  if (!address) return null;
  return new Contract(address, RecipientRegistryArtifact.abi, runner);
}

export function getTimelockContract(
  chainId: number,
  runner: Provider | Signer
): Contract | null {
  const address = getTimelockAddress(chainId);
  if (!address) return null;
  return new Contract(address, GovernanceTimelockArtifact.abi, runner);
}

export function getUsdcContract(
  chainId: number,
  runner: Provider | Signer
): Contract | null {
  const address = getUsdcAddress(chainId);
  if (!address) return null;
  return new Contract(address, MockUSDCArtifact.abi, runner);
}

export function getVoucherContract(
  chainId: number,
  runner: Provider | Signer
): Contract | null {
  const address = getVoucherAddress(chainId);
  if (!address) return null;
  return new Contract(address, AidVoucherArtifact.abi, runner);
}

export async function fetchVoucherPrograms(
  voucherContract: Contract,
  account?: string | null
): Promise<VoucherProgramData[]> {
  const rawList = await voucherContract.getAllPrograms();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const programs: VoucherProgramData[] = rawList.map((p: any) => ({
    id: Number(p.id),
    campaignId: Number(p.campaignId),
    sponsor: p.sponsor,
    token: p.token,
    unitValue: BigInt(p.unitValue),
    maxSupply: Number(p.maxSupply),
    issuedCount: Number(p.issuedCount),
    redeemedCount: Number(p.redeemedCount),
    expiry: Number(p.expiry),
    title: p.title,
    category: p.category,
    metadataCID: p.metadataCID,
    reclaimed: Boolean(p.reclaimed),
  }));
  if (account && programs.length > 0) {
    const balances = await Promise.all(
      programs.map((p) => voucherContract.balanceOf(account, p.id).catch(() => 0n))
    );
    programs.forEach((p, idx) => {
      p.myBalance = Number(balances[idx]);
    });
  }
  return programs.reverse();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapEntity(raw: any): RegisteredEntityData {
  return {
    wallet: raw.wallet,
    orgName: raw.orgName,
    category: raw.category,
    entityType: Number(raw.entityType) as EntityType,
    legalDocCID: raw.legalDocCID,
    legalDocHash: raw.legalDocHash,
    verifiedBy: raw.verifiedBy,
    verifiedAt: Number(raw.verifiedAt),
    active: Boolean(raw.active),
    applicationStatus: Number(raw.applicationStatus) as ApplicationStatus,
    statusReason: raw.statusReason,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapCampaign(raw: any): CampaignData {
  return {
    id: Number(raw.id),
    organizer: raw.organizer,
    organizerName: raw.organizerName,
    title: raw.title,
    description: raw.description,
    category: raw.category,
    metadataCID: raw.metadataCID,
    dueDiligenceCID: raw.dueDiligenceCID ?? "",
    dueDiligenceHash: raw.dueDiligenceHash,
    token: raw.token ?? ethers.ZeroAddress,
    goalAmount: BigInt(raw.goalAmount),
    raisedAmount: BigInt(raw.raisedAmount),
    disbursedAmount: BigInt(raw.disbursedAmount),
    refundedAmount: BigInt(raw.refundedAmount),
    createdAt: Number(raw.createdAt),
    deadline: Number(raw.deadline),
    executionDeadline: Number(raw.executionDeadline ?? 0),
    deadlineExtended: Boolean(raw.deadlineExtended ?? false),
    status: Number(raw.status) as CampaignStatus,
    milestoneCount: Number(raw.milestoneCount),
    donorCount: Number(raw.donorCount),
    cancelVoteWeight: BigInt(raw.cancelVoteWeight ?? 0),
    cancelReason: raw.cancelReason,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapMilestone(
  campaignId: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  raw: any,
  nameMap?: Record<string, string>
): MilestoneData {
  const vAddr = String(raw.vendor);
  const bAddr = String(raw.beneficiary);
  const vName = nameMap?.[vAddr.toLowerCase()] || shortAddress(vAddr, 5);
  const bName = nameMap?.[bAddr.toLowerCase()] || shortAddress(bAddr, 5);
  return {
    id: Number(raw.id),
    campaignId,
    title: raw.title,
    description: raw.description,
    amount: BigInt(raw.amount),
    requestedAmount: BigInt(raw.requestedAmount ?? 0),
    disbursedAmount: BigInt(raw.disbursedAmount ?? 0),
    vendor: vAddr,
    vendorName: vName,
    beneficiary: bAddr,
    beneficiaryName: bName,
    beneficiaryAccepted: Boolean(raw.beneficiaryAccepted),
    recipient: vAddr,
    recipientName: vName,
    requestProofCID: raw.requestProofCID,
    requestProofHash: raw.requestProofHash,
    deliveryProofCID: raw.deliveryProofCID,
    deliveryProofHash: raw.deliveryProofHash,
    snapshotDonationId: Number(raw.snapshotDonationId ?? 0),
    snapshotRaised: BigInt(raw.snapshotRaised ?? 0),
    approvalWeight: BigInt(raw.approvalWeight),
    rejectionWeight: BigInt(raw.rejectionWeight),
    voteRound: Number(raw.voteRound),
    voteDeadline: Number(raw.voteDeadline ?? 0),
    deliveryDeadline: Number(raw.deliveryDeadline ?? 0),
    verifierEndorsed: Boolean(raw.verifierEndorsed ?? false),
    flagged: Boolean(raw.flagged ?? false),
    flagReason: raw.flagReason ?? "",
    deliveryOverdueFlagged: Boolean(raw.deliveryOverdueFlagged ?? false),
    status: Number(raw.status) as MilestoneStatus,
    requestedAt: Number(raw.requestedAt),
    disbursedAt: Number(raw.disbursedAt),
    confirmedAt: Number(raw.confirmedAt),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapDonation(raw: any): DonationData {
  return {
    donationId: Number(raw.donationId),
    campaignId: Number(raw.campaignId),
    donor: raw.donor,
    amount: BigInt(raw.amount),
    timestamp: Number(raw.timestamp),
    message: raw.message,
  };
}

const PAGE_SIZE = 50;

export async function fetchAllEntities(
  registryContract: Contract
): Promise<RegisteredEntityData[]> {
  const results: RegisteredEntityData[] = [];
  let offset = 0;
  let total = 1;
  while (offset < total) {
    const [page, count] = await registryContract.getEntitiesPaginated(offset, PAGE_SIZE);
    total = Number(count);
    results.push(...page.map(mapEntity));
    offset += PAGE_SIZE;
    if (page.length === 0) break;
  }
  return results;
}

export async function fetchVerifiers(registryContract: Contract): Promise<string[]> {
  const raw = await registryContract.getVerifiers();
  return [...raw];
}

export async function fetchSeparatedRoles(registryContract: Contract): Promise<{
  entityVerifiers: string[];
  invoiceVerifiers: string[];
  pausers: string[];
}> {
  const [ev, iv, ps] = await Promise.all([
    registryContract.getEntityVerifiers(),
    registryContract.getInvoiceVerifiers(),
    registryContract.getPausers(),
  ]);
  return {
    entityVerifiers: [...ev],
    invoiceVerifiers: [...iv],
    pausers: [...ps],
  };
}

export async function fetchTimelockState(timelockContract: Contract): Promise<{
  owners: string[];
  threshold: number;
  minDelay: number;
  proposals: GovernanceProposalData[];
}> {
  const [owners, threshold, minDelay, rawProposals] = await Promise.all([
    timelockContract.getOwners(),
    timelockContract.threshold(),
    timelockContract.minDelay(),
    timelockContract.getAllProposals(),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const proposals: GovernanceProposalData[] = rawProposals.map((p: any) => ({
    id: Number(p.id),
    target: p.target,
    value: BigInt(p.value),
    data: p.data,
    description: p.description,
    confirmations: Number(p.confirmations),
    eta: Number(p.eta),
    executed: Boolean(p.executed),
    cancelled: Boolean(p.cancelled),
  }));
  return {
    owners: [...owners],
    threshold: Number(threshold),
    minDelay: Number(minDelay),
    proposals: proposals.reverse(),
  };
}

export async function fetchAllCampaigns(contract: Contract): Promise<CampaignData[]> {
  const results: CampaignData[] = [];
  let offset = 0;
  let total = 1;
  while (offset < total) {
    const [page, count] = await contract.getCampaignsPaginated(offset, PAGE_SIZE);
    total = Number(count);
    results.push(...page.map(mapCampaign));
    offset += PAGE_SIZE;
    if (page.length === 0) break;
  }
  return results.reverse();
}

async function resolveEntityNameMap(contract: Contract): Promise<Record<string, string>> {
  try {
    const provider = contract.runner?.provider;
    if (!provider) return {};
    const net = await provider.getNetwork();
    const reg = getRegistryContract(Number(net.chainId), provider);
    if (!reg) return {};
    const entities = await fetchAllEntities(reg);
    const map: Record<string, string> = {};
    entities.forEach((e) => {
      map[e.wallet.toLowerCase()] = e.orgName;
    });
    return map;
  } catch {
    return {};
  }
}

export async function fetchCampaignMilestones(
  contract: Contract,
  campaignId: number,
  nameMap?: Record<string, string>
): Promise<MilestoneData[]> {
  const [rawList, resolvedMap] = await Promise.all([
    contract.getCampaignMilestones(campaignId),
    nameMap ? Promise.resolve(nameMap) : resolveEntityNameMap(contract),
  ]);
  return rawList.map((m: unknown) => mapMilestone(campaignId, m, resolvedMap));
}

export async function fetchAllMilestonesByCampaign(
  contract: Contract,
  campaigns: CampaignData[]
): Promise<Record<number, MilestoneData[]>> {
  const nameMap = await resolveEntityNameMap(contract);
  const entries = await Promise.all(
    campaigns.map(
      async (c) => [c.id, await fetchCampaignMilestones(contract, c.id, nameMap)] as const
    )
  );
  return Object.fromEntries(entries);
}

async function fetchCampaignDonationsPaged(
  contract: Contract,
  campaignId: number
): Promise<DonationData[]> {
  const results: DonationData[] = [];
  let offset = 0;
  let total = 1;
  while (offset < total) {
    const [page, count] = await contract.getCampaignDonationsPaginated(
      campaignId,
      offset,
      PAGE_SIZE
    );
    total = Number(count);
    results.push(...page.map(mapDonation));
    offset += PAGE_SIZE;
    if (page.length === 0) break;
  }
  return results;
}

async function fetchCampaignDonorsPaged(
  contract: Contract,
  campaignId: number
): Promise<{ donors: string[]; amounts: bigint[] }> {
  const donors: string[] = [];
  const amounts: bigint[] = [];
  let offset = 0;
  let total = 1;
  while (offset < total) {
    const [dPage, aPage, count] = await contract.getCampaignDonorsPaginated(
      campaignId,
      offset,
      PAGE_SIZE
    );
    total = Number(count);
    donors.push(...dPage);
    amounts.push(...aPage.map((a: unknown) => BigInt(a as string | bigint)));
    offset += PAGE_SIZE;
    if (dPage.length === 0) break;
  }
  return { donors, amounts };
}

export async function fetchAllDonations(
  contract: Contract,
  campaigns: CampaignData[]
): Promise<DonationData[]> {
  const nested = await Promise.all(
    campaigns.map((c) => fetchCampaignDonationsPaged(contract, c.id))
  );
  return nested.flat().sort((a, b) => b.donationId - a.donationId);
}

async function fetchChunkedLogs(
  provider: Provider,
  address: string,
  startBlock: number
): Promise<Log[]> {
  const latestBlock = await provider.getBlockNumber();
  const from = Math.max(0, startBlock);
  if (latestBlock - from <= LOG_CHUNK_SIZE) {
    return provider.getLogs({ address, fromBlock: from, toBlock: latestBlock });
  }
  const allLogs: Log[] = [];
  for (let cursor = from; cursor <= latestBlock; cursor += LOG_CHUNK_SIZE) {
    const toBlock = Math.min(latestBlock, cursor + LOG_CHUNK_SIZE - 1);
    const chunk = await provider.getLogs({ address, fromBlock: cursor, toBlock });
    allLogs.push(...chunk);
  }
  return allLogs;
}

function formatParsedAuditEvent(
  name: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  args: Record<string, any>,
  contractAddress: string,
  campaignId: number,
  campaignToken?: string
): { actor: string; summary: string; amountEth?: string; extra: Record<string, string> } | null {
  let actor = "";
  let summary = "";
  let amountEth: string | undefined;
  const extra: Record<string, string> = {};
  const tok = args.token || campaignToken;
  const sym = getAssetSymbol(tok);
  const fmt = (raw: string | bigint) => `${formatAsset(BigInt(raw), tok)} ${sym}`;

  switch (name) {
    case "CampaignCreated":
      actor = args.organizer;
      amountEth = fmt(args.goalAmount);
      summary = `Created campaign "${args.title}" (Goal: ${amountEth}, ${Number(args.milestoneCount)} milestones)`;
      break;
    case "MilestoneAssignmentAccepted":
      actor = args.beneficiary;
      summary = `Beneficiary consented to Milestone #${Number(args.milestoneId) + 1}`;
      break;
    case "MilestoneAssignmentDeclined":
      actor = args.beneficiary;
      summary = `Beneficiary declined Milestone #${Number(args.milestoneId) + 1}: ${args.reason}`;
      break;
    case "CampaignApproved":
      actor = args.verifier;
      summary = `Invoice Verifier approved campaign #${campaignId} with Due-Diligence Proof (${args.dueDiligenceCID})`;
      break;
    case "CampaignDeadlineExtended":
      actor = contractAddress;
      summary = `Fundraising deadline extended for campaign #${campaignId}`;
      break;
    case "CampaignCancelVoted":
      actor = args.donor;
      amountEth = fmt(args.weight);
      summary = `Donor voted to cancel campaign #${campaignId} (${amountEth} weight)`;
      break;
    case "CampaignCancelled":
      actor = args.cancelledBy;
      summary = `Campaign #${campaignId} cancelled: ${args.reason}`;
      break;
    case "CampaignFailed":
      actor = contractAddress;
      summary = `Campaign #${campaignId} marked Failed — refunds unlocked`;
      break;
    case "CampaignCompleted":
      actor = contractAddress;
      amountEth = fmt(args.totalDisbursed);
      summary = `Campaign #${campaignId} completed (${amountEth} confirmed delivered)`;
      break;
    case "DonationReceived":
      actor = args.donor;
      amountEth = fmt(args.amount);
      summary = `Donation #${Number(args.donationId)}: ${amountEth} locked in escrow${
        args.message ? ` — "${args.message}"` : ""
      }`;
      extra.donationId = String(Number(args.donationId));
      break;
    case "MilestoneRequested":
      actor = args.organizer;
      amountEth = fmt(args.requestedAmount);
      summary = `Requested ${amountEth} for Milestone #${Number(args.milestoneId) + 1} (Round ${Number(args.voteRound)})`;
      extra.proofCID = String(args.proofCID);
      extra.proofHash = String(args.proofHash);
      break;
    case "MilestoneEndorsedByVerifier":
      actor = args.verifier;
      summary = `Invoice Verifier endorsed Milestone #${Number(args.milestoneId) + 1} invoice (Round ${Number(args.voteRound)})`;
      break;
    case "MilestoneFlagged":
      actor = args.flaggedBy;
      summary = `Donor flagged Milestone #${Number(args.milestoneId) + 1}: ${args.reason}`;
      break;
    case "MilestoneFlagResolved":
      actor = args.verifier;
      summary = `Invoice Verifier ${args.dismissed ? "dismissed" : "upheld"} flag on Milestone #${Number(args.milestoneId) + 1}: ${args.resolutionNote}`;
      break;
    case "MilestoneVoted":
      actor = args.donor;
      amountEth = fmt(args.weight);
      summary = `Donor voted ${args.approve ? "APPROVE" : "REJECT"} on Milestone #${
        Number(args.milestoneId) + 1
      } (${amountEth} weight)`;
      break;
    case "MilestoneApproved":
      actor = contractAddress;
      amountEth = fmt(args.approvalWeight);
      summary = args.optimisticPass
        ? `Milestone #${Number(args.milestoneId) + 1} passed optimistically after voting window`
        : `Milestone #${Number(args.milestoneId) + 1} approved by donor consensus (${amountEth})`;
      break;
    case "MilestoneRejected":
      actor = contractAddress;
      summary = `Milestone #${Number(args.milestoneId) + 1} rejected in Round ${Number(args.voteRound)}`;
      break;
    case "FundsDisbursed":
      actor = args.vendor;
      amountEth = fmt(args.amount);
      summary = `Paid ${amountEth} directly to Vendor ${shortAddress(args.vendor)} (Milestone #${
        Number(args.milestoneId) + 1
      }; Beneficiary: ${shortAddress(args.beneficiary)})`;
      extra.milestoneId = String(Number(args.milestoneId));
      extra.vendor = String(args.vendor);
      extra.beneficiary = String(args.beneficiary);
      break;
    case "ReceiptConfirmed":
      actor = args.beneficiary;
      summary = `Independent Beneficiary signed EIP-712 delivery confirmation for Milestone #${
        Number(args.milestoneId) + 1
      }`;
      extra.deliveryProofCID = String(args.deliveryProofCID);
      extra.deliveryProofHash = String(args.deliveryProofHash);
      break;
    case "DeliveryOverdueFlagged":
      actor = args.flaggedBy;
      summary = `Overdue delivery flagged on Milestone #${Number(args.milestoneId) + 1} — moved to Disputed & vendor suspended`;
      break;
    case "MilestoneUnconfirmed":
      actor = args.vendor;
      summary = `Milestone #${Number(args.milestoneId) + 1} marked Unconfirmed (delivery failed) — campaign refunds unlocked`;
      break;
    case "UnclaimedFundsSwept":
      actor = args.treasury;
      amountEth = fmt(args.amount);
      summary = `Governance swept ${amountEth} in expired unclaimed refunds / dust to ${shortAddress(args.treasury)}`;
      break;
    case "ForfeitedBondsWithdrawn":
      actor = args.to;
      amountEth = `${formatEth(BigInt(args.amount))} ETH`;
      summary = `Governance withdrew ${amountEth} in forfeited spam flag bonds to ${shortAddress(args.to)}`;
      break;
    case "RefundClaimed":
      actor = args.donor;
      amountEth = fmt(args.amount);
      summary = `Donor claimed ${amountEth} refund from escrow`;
      break;
    default:
      return null;
  }

  return { actor, summary, amountEth, extra };
}

export async function fetchAuditEvents(
  contract: Contract,
  provider: Provider,
  filterCampaignId?: number,
  campaignToken?: string
): Promise<AuditEvent[]> {
  const [address, network] = await Promise.all([
    contract.getAddress(),
    provider.getNetwork(),
  ]);
  const chainIdNum = Number(network.chainId);

  // Build token map when fetching global events so USDC campaigns format in USDC everywhere
  const tokenMap: Record<number, string> = {};
  if (filterCampaignId !== undefined && campaignToken) {
    tokenMap[filterCampaignId] = campaignToken;
  } else {
    try {
      const allC = await fetchAllCampaigns(contract);
      allC.forEach((c) => {
        tokenMap[c.id] = c.token;
      });
    } catch {
      // ignore
    }
  }

  // N10: Prefer incremental backend Event Indexer for O(1) queries; fallback to RPC chunked logs
  try {
    const qs = new URLSearchParams({ chainId: String(chainIdNum), limit: "200" });
    if (filterCampaignId !== undefined) qs.set("campaignId", String(filterCampaignId));
    const idxRes = await fetch(`/api/indexer/events?${qs.toString()}`);
    if (idxRes.ok) {
      const data = await idxRes.json();
      if (Array.isArray(data.events)) {
        const indexed: AuditEvent[] = [];
        for (const ev of data.events) {
          const fmt = formatParsedAuditEvent(
            ev.eventName,
            ev.args || {},
            address,
            ev.campaignId,
            tokenMap[ev.campaignId]
          );
          if (!fmt) continue;
          indexed.push({
            id: ev.id,
            eventName: ev.eventName,
            campaignId: ev.campaignId,
            actor: fmt.actor,
            summary: fmt.summary,
            amountEth: fmt.amountEth,
            txHash: ev.txHash,
            blockNumber: ev.blockNumber,
            timestamp: ev.timestamp,
            extra: fmt.extra,
          });
        }
        return indexed;
      }
    }
  } catch {
    // Indexer server offline -> fall back seamlessly to direct RPC chunked log scan
  }

  const startBlock = getDeployBlock(chainIdNum);
  const rawLogs = await fetchChunkedLogs(provider, address, startBlock);

  const blockTimestampCache = new Map<number, number>();
  const getBlockTimestamp = async (blockNum: number): Promise<number> => {
    const cached = blockTimestampCache.get(blockNum);
    if (cached !== undefined) return cached;
    const block = await provider.getBlock(blockNum);
    const ts = block ? Number(block.timestamp) : 0;
    blockTimestampCache.set(blockNum, ts);
    return ts;
  };

  const results: AuditEvent[] = [];

  for (const log of rawLogs) {
    let parsed: ethers.LogDescription | null = null;
    try {
      parsed = contract.interface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
    } catch {
      continue;
    }
    if (!parsed) continue;

    const name = parsed.name;
    const args = parsed.args;
    const campaignId = args.campaignId !== undefined ? Number(args.campaignId) : 0;

    if (filterCampaignId !== undefined && campaignId !== filterCampaignId) continue;

    const timestamp =
      args.timestamp !== undefined
        ? Number(args.timestamp)
        : await getBlockTimestamp(log.blockNumber);

    const fmt = formatParsedAuditEvent(name, args, address, campaignId, tokenMap[campaignId]);
    if (!fmt) continue;

    const eventLog = log as EventLog;
    results.push({
      id: `${eventLog.transactionHash}-${eventLog.index}`,
      eventName: name,
      campaignId,
      actor: fmt.actor,
      summary: fmt.summary,
      amountEth: fmt.amountEth,
      txHash: eventLog.transactionHash,
      blockNumber: eventLog.blockNumber,
      timestamp,
      extra: fmt.extra,
    });
  }

  return results.reverse();
}

export async function fetchCampaignBundle(
  contract: Contract,
  provider: Provider,
  campaignId: number
): Promise<CampaignBundle> {
  const [rawCampaign, rawMetaTuple, rawMilestones, donations, donorsData, nameMap] =
    await Promise.all([
      contract.getCampaign(campaignId),
      contract.getCampaignMeta(campaignId).catch(() => null),
      contract.getCampaignMilestones(campaignId),
      fetchCampaignDonationsPaged(contract, campaignId),
      fetchCampaignDonorsPaged(contract, campaignId),
      resolveEntityNameMap(contract),
    ]);

  const campaign = mapCampaign(rawCampaign);
  const events = await fetchAuditEvents(contract, provider, campaignId, campaign.token);
  let campaignMeta: CampaignMetaData | undefined;
  if (rawMetaTuple) {
    const m = rawMetaTuple[0];
    campaignMeta = {
      goalReachedDonationId: Number(m.goalReachedDonationId),
      goalReachedRaised: BigInt(m.goalReachedRaised),
      goalReachedDonorCount: Number(m.goalReachedDonorCount),
      refundOpenedAt: Number(m.refundOpenedAt),
      claimedRefundCount: Number(m.claimedRefundCount),
      sweptAmount: BigInt(m.sweptAmount),
      dustSwept: Boolean(m.dustSwept),
      refundDeadline: Number(rawMetaTuple[1]),
    };
  }

  const milestones = rawMilestones.map((m: unknown) => mapMilestone(campaignId, m, nameMap));
  const dec = getAssetDecimals(campaign.token);
  const raisedNum = Number(ethers.formatUnits(campaign.raisedAmount, dec));

  const donors: DonorShare[] = donorsData.donors
    .map((addr, idx) => {
      const amt = donorsData.amounts[idx];
      const pct = raisedNum > 0 ? (Number(ethers.formatUnits(amt, dec)) / raisedNum) * 100 : 0;
      return { address: addr, amount: amt, percentage: Number(pct.toFixed(2)) };
    })
    .sort((a, b) => (b.amount > a.amount ? 1 : -1));

  return { campaign, campaignMeta, milestones, donations, donors, events };
}
