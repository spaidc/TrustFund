import { Contract, EventLog, Log, Provider, Signer, ethers } from "ethers";
import TrustFundArtifact from "../abi/TrustFund.json";
import RecipientRegistryArtifact from "../abi/RecipientRegistry.json";
import deploymentsData from "../abi/deployments.json";
import {
  ApplicationStatus,
  AuditEvent,
  CampaignBundle,
  CampaignData,
  CampaignStatus,
  DonationData,
  DonorShare,
  EntityType,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
} from "../types/charity";
import { formatEth, shortAddress } from "../utils/format";

type DeploymentMap = Record<
  string,
  {
    address: string;
    registryAddress?: string;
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

export async function fetchAllEntities(
  registryContract: Contract
): Promise<RegisteredEntityData[]> {
  const raw = await registryContract.getAllEntities();
  return raw.map(mapEntity);
}

export async function fetchVerifiers(registryContract: Contract): Promise<string[]> {
  const raw = await registryContract.getVerifiers();
  return [...raw];
}

export async function fetchAllCampaigns(contract: Contract): Promise<CampaignData[]> {
  const rawList = await contract.getAllCampaigns();
  return rawList.map(mapCampaign).reverse();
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

export async function fetchAllDonations(
  contract: Contract,
  campaigns: CampaignData[]
): Promise<DonationData[]> {
  const nested = await Promise.all(
    campaigns.map(async (c) => {
      const raw = await contract.getCampaignDonations(c.id);
      return raw.map(mapDonation) as DonationData[];
    })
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

export async function fetchAuditEvents(
  contract: Contract,
  provider: Provider,
  filterCampaignId?: number
): Promise<AuditEvent[]> {
  const [address, network] = await Promise.all([
    contract.getAddress(),
    provider.getNetwork(),
  ]);
  const startBlock = getDeployBlock(Number(network.chainId));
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

    let actor = "";
    let summary = "";
    let amountEth: string | undefined;
    const extra: Record<string, string> = {};

    switch (name) {
      case "CampaignCreated":
        actor = args.organizer;
        amountEth = formatEth(BigInt(args.goalAmount));
        summary = `Created campaign "${args.title}" (Goal: ${amountEth} ETH, ${Number(args.milestoneCount)} milestones)`;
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
        summary = `Verifier approved campaign #${campaignId} with Due-Diligence Proof (${args.dueDiligenceCID})`;
        break;
      case "CampaignDeadlineExtended":
        actor = address;
        summary = `Fundraising deadline extended for campaign #${campaignId}`;
        break;
      case "CampaignCancelVoted":
        actor = args.donor;
        amountEth = formatEth(BigInt(args.weight));
        summary = `Donor voted to cancel campaign #${campaignId} (${amountEth} ETH weight)`;
        break;
      case "CampaignCancelled":
        actor = args.cancelledBy;
        summary = `Campaign #${campaignId} cancelled: ${args.reason}`;
        break;
      case "CampaignFailed":
        actor = address;
        summary = `Campaign #${campaignId} marked Failed — refunds unlocked`;
        break;
      case "CampaignCompleted":
        actor = address;
        amountEth = formatEth(BigInt(args.totalDisbursed));
        summary = `Campaign #${campaignId} completed (${amountEth} ETH confirmed delivered)`;
        break;
      case "DonationReceived":
        actor = args.donor;
        amountEth = formatEth(BigInt(args.amount));
        summary = `Donation #${Number(args.donationId)}: ${amountEth} ETH locked in escrow${
          args.message ? ` — "${args.message}"` : ""
        }`;
        extra.donationId = String(Number(args.donationId));
        break;
      case "MilestoneRequested":
        actor = args.organizer;
        amountEth = formatEth(BigInt(args.requestedAmount));
        summary = `Requested ${amountEth} ETH for Milestone #${Number(args.milestoneId) + 1} (Round ${Number(args.voteRound)})`;
        extra.proofCID = String(args.proofCID);
        extra.proofHash = String(args.proofHash);
        break;
      case "MilestoneEndorsedByVerifier":
        actor = args.verifier;
        summary = `Verifier endorsed Milestone #${Number(args.milestoneId) + 1} invoice (Round ${Number(args.voteRound)})`;
        break;
      case "MilestoneFlagged":
        actor = args.flaggedBy;
        summary = `Donor flagged Milestone #${Number(args.milestoneId) + 1}: ${args.reason}`;
        break;
      case "MilestoneFlagResolved":
        actor = args.verifier;
        summary = `Verifier ${args.dismissed ? "dismissed" : "upheld"} flag on Milestone #${Number(args.milestoneId) + 1}: ${args.resolutionNote}`;
        break;
      case "MilestoneVoted":
        actor = args.donor;
        amountEth = formatEth(BigInt(args.weight));
        summary = `Donor voted ${args.approve ? "APPROVE" : "REJECT"} on Milestone #${
          Number(args.milestoneId) + 1
        } (${amountEth} ETH snapshot weight)`;
        break;
      case "MilestoneApproved":
        actor = address;
        amountEth = formatEth(BigInt(args.approvalWeight));
        summary = args.optimisticPass
          ? `Milestone #${Number(args.milestoneId) + 1} passed optimistically after voting window`
          : `Milestone #${Number(args.milestoneId) + 1} approved by donor consensus (${amountEth} ETH)`;
        break;
      case "MilestoneRejected":
        actor = address;
        summary = `Milestone #${Number(args.milestoneId) + 1} rejected in Round ${Number(args.voteRound)}`;
        break;
      case "FundsDisbursed":
        actor = args.vendor;
        amountEth = formatEth(BigInt(args.amount));
        summary = `Paid ${amountEth} ETH directly to Vendor ${shortAddress(args.vendor)} (Milestone #${
          Number(args.milestoneId) + 1
        }; Beneficiary: ${shortAddress(args.beneficiary)})`;
        extra.milestoneId = String(Number(args.milestoneId));
        extra.vendor = String(args.vendor);
        extra.beneficiary = String(args.beneficiary);
        break;
      case "ReceiptConfirmed":
        actor = args.beneficiary;
        summary = `Independent Beneficiary confirmed physical delivery for Milestone #${
          Number(args.milestoneId) + 1
        }`;
        extra.deliveryProofCID = String(args.deliveryProofCID);
        extra.deliveryProofHash = String(args.deliveryProofHash);
        break;
      case "DeliveryOverdueFlagged":
        actor = args.flaggedBy;
        summary = `Overdue delivery flagged on Milestone #${Number(args.milestoneId) + 1} — vendor suspended`;
        break;
      case "RefundClaimed":
        actor = args.donor;
        amountEth = formatEth(BigInt(args.amount));
        summary = `Donor claimed ${amountEth} ETH refund from escrow`;
        break;
      default:
        continue;
    }

    const eventLog = log as EventLog;
    results.push({
      id: `${eventLog.transactionHash}-${eventLog.index}`,
      eventName: name,
      campaignId,
      actor,
      summary,
      amountEth,
      txHash: eventLog.transactionHash,
      blockNumber: eventLog.blockNumber,
      timestamp,
      extra,
    });
  }

  return results.reverse();
}

export async function fetchCampaignBundle(
  contract: Contract,
  provider: Provider,
  campaignId: number
): Promise<CampaignBundle> {
  const [rawCampaign, rawMilestones, rawDonations, rawDonorsTuple, events, nameMap] =
    await Promise.all([
      contract.getCampaign(campaignId),
      contract.getCampaignMilestones(campaignId),
      contract.getCampaignDonations(campaignId),
      contract.getCampaignDonors(campaignId),
      fetchAuditEvents(contract, provider, campaignId),
      resolveEntityNameMap(contract),
    ]);

  const campaign = mapCampaign(rawCampaign);
  const milestones = rawMilestones.map((m: unknown) => mapMilestone(campaignId, m, nameMap));
  const donations = rawDonations.map(mapDonation) as DonationData[];

  const donorAddrs: string[] = rawDonorsTuple[0];
  const donorAmounts: bigint[] = rawDonorsTuple[1].map((a: unknown) =>
    BigInt(a as string | bigint)
  );
  const raisedNum = Number(ethers.formatEther(campaign.raisedAmount));

  const donors: DonorShare[] = donorAddrs
    .map((addr, idx) => {
      const amt = donorAmounts[idx];
      const pct = raisedNum > 0 ? (Number(ethers.formatEther(amt)) / raisedNum) * 100 : 0;
      return { address: addr, amount: amt, percentage: Number(pct.toFixed(2)) };
    })
    .sort((a, b) => (b.amount > a.amount ? 1 : -1));

  return { campaign, milestones, donations, donors, events };
}
