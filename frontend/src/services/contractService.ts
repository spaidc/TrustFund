import { Contract, EventLog, Log, Provider, Signer, ethers } from "ethers";
import TrustFundArtifact from "../abi/TrustFund.json";
import RecipientRegistryArtifact from "../abi/RecipientRegistry.json";
import GovernanceTimelockArtifact from "../abi/GovernanceMultisigTimelock.json";
import MockUSDCArtifact from "../abi/MockUSDC.json";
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
  GovernanceProposalData,
  MilestoneData,
  MilestoneStatus,
  RegisteredEntityData,
} from "../types/charity";
import { syncChainClock } from "../utils/clock";
import { formatAsset, formatEth, getAssetDecimals, getAssetSymbol, shortAddress } from "../utils/format";

export const STATEMENT_EIP712_TYPES = {
  ExpenseStatement: [
    { name: "campaignId", type: "uint256" },
    { name: "milestoneId", type: "uint256" },
    { name: "statementRound", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "disbursedAmount", type: "uint256" },
    { name: "spentAmount", type: "uint256" },
    { name: "statementHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
};

export const CONSENT_EIP712_TYPES = {
  MilestoneConsent: [
    { name: "campaignId", type: "uint256" },
    { name: "milestoneId", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
};

export function getEip712Domain(chainId: number, contractAddress: string) {
  return {
    name: "TrustFund",
    version: "4.0",
    chainId,
    verifyingContract: contractAddress,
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
    networkName: string;
    deployedAt: string;
    deployTxHash: string;
    deployBlock?: number;
  }
>;

const deployments = deploymentsData as DeploymentMap;
const LOG_CHUNK_SIZE = 40_000;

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapEntity(raw: any): RegisteredEntityData {
  return {
    wallet: raw.wallet,
    orgName: raw.orgName,
    category: raw.category,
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
  const recipient = String(raw.recipient);
  return {
    id: Number(raw.id),
    campaignId,
    title: raw.title,
    description: raw.description,
    amount: BigInt(raw.amount),
    requestedAmount: BigInt(raw.requestedAmount ?? 0),
    disbursedAmount: BigInt(raw.disbursedAmount ?? 0),
    spentAmount: BigInt(raw.spentAmount ?? 0),
    recipient,
    recipientName: nameMap?.[recipient.toLowerCase()] || shortAddress(recipient, 5),
    recipientAccepted: Boolean(raw.recipientAccepted),
    requestProofCID: raw.requestProofCID,
    requestProofHash: raw.requestProofHash,
    statementCID: raw.statementCID,
    statementHash: raw.statementHash,
    snapshotDonationId: Number(raw.snapshotDonationId ?? 0),
    snapshotRaised: BigInt(raw.snapshotRaised ?? 0),
    approvalWeight: BigInt(raw.approvalWeight),
    rejectionWeight: BigInt(raw.rejectionWeight),
    voteRound: Number(raw.voteRound),
    voteDeadline: Number(raw.voteDeadline ?? 0),
    statementDeadline: Number(raw.statementDeadline ?? 0),
    reviewDeadline: Number(raw.reviewDeadline ?? 0),
    statementRound: Number(raw.statementRound ?? 1),
    reviewNote: raw.reviewNote ?? "",
    verifierEndorsed: Boolean(raw.verifierEndorsed ?? false),
    flagged: Boolean(raw.flagged ?? false),
    flagReason: raw.flagReason ?? "",
    overdueFlagged: Boolean(raw.overdueFlagged ?? false),
    status: Number(raw.status) as MilestoneStatus,
    requestedAt: Number(raw.requestedAt),
    disbursedAt: Number(raw.disbursedAt),
    reportedAt: Number(raw.reportedAt ?? 0),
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
const INDEXER_PAGE_SIZE = 500;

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
  await syncChainClock(contract.runner?.provider);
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
): {
  actor: string;
  summary: string;
  amount?: string;
  rawAmount?: bigint;
  extra: Record<string, string>;
} | null {
  let actor = "";
  let summary = "";
  let amountEth: string | undefined;
  let rawAmount: bigint | undefined;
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
      actor = args.recipient;
      summary = `Recipient accepted the assignment for Milestone #${Number(args.milestoneId) + 1}`;
      break;
    case "MilestoneAssignmentDeclined":
      actor = args.recipient;
      summary = `Recipient declined Milestone #${Number(args.milestoneId) + 1}: ${args.reason}`;
      break;
    case "CampaignApproved":
      actor = args.verifier;
      summary = `Verifier approved campaign #${campaignId} with due-diligence record (${args.dueDiligenceCID})`;
      break;
    case "CampaignDeadlineExtended":
      actor = contractAddress;
      summary = `Fundraising deadline extended for campaign #${campaignId}`;
      break;
    case "CampaignCancelVoted":
      actor = args.donor;
      summary = `Donor voted to cancel campaign #${campaignId} (voting weight ${fmt(args.weight)})`;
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
      summary = `Campaign #${campaignId} completed (${amountEth} paid out and accounted for)`;
      break;
    case "DonationReceived":
      actor = args.donor;
      amountEth = fmt(args.amount);
      rawAmount = BigInt(args.amount);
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
      summary = `Verifier endorsed the estimate for Milestone #${Number(args.milestoneId) + 1} (Round ${Number(args.voteRound)})`;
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
      summary = `Donor voted ${args.approve ? "APPROVE" : "REJECT"} on Milestone #${
        Number(args.milestoneId) + 1
      } (voting weight ${fmt(args.weight)})`;
      break;
    case "MilestoneApproved":
      actor = contractAddress;
      summary = args.optimisticPass
        ? `Milestone #${Number(args.milestoneId) + 1} passed optimistically after voting window`
        : `Milestone #${Number(args.milestoneId) + 1} approved by donors (approving weight ${fmt(args.approvalWeight)})`;
      break;
    case "MilestoneRejected":
      actor = contractAddress;
      summary = `Milestone #${Number(args.milestoneId) + 1} rejected in Round ${Number(args.voteRound)}`;
      break;
    case "FundsDisbursed":
      actor = args.recipient;
      amountEth = fmt(args.amount);
      rawAmount = BigInt(args.amount);
      summary = `Escrow paid ${amountEth} directly to Recipient ${shortAddress(args.recipient)} for Milestone #${
        Number(args.milestoneId) + 1
      }`;
      extra.milestoneId = String(Number(args.milestoneId));
      extra.recipient = String(args.recipient);
      break;
    case "StatementSubmitted":
      actor = args.recipient;
      amountEth = fmt(args.spentAmount);
      summary = `Recipient filed an expense statement for Milestone #${
        Number(args.milestoneId) + 1
      }: ${amountEth} spent (Round ${Number(args.statementRound)})`;
      extra.statementCID = String(args.statementCID);
      extra.statementHash = String(args.statementHash);
      break;
    case "StatementAccepted":
      actor = args.acceptedBy;
      amountEth = fmt(args.spentAmount);
      summary = args.afterReviewWindow
        ? `Statement for Milestone #${Number(args.milestoneId) + 1} settled after the 7-day review window with no objection`
        : `Verifier accepted the statement for Milestone #${Number(args.milestoneId) + 1}: ${args.note}`;
      break;
    case "StatementReturned":
      actor = args.verifier;
      summary = `Verifier returned the statement for Milestone #${Number(args.milestoneId) + 1}: ${args.reason}`;
      break;
    case "StatementOverdueFlagged":
      actor = args.flaggedBy;
      summary = `Overdue statement on Milestone #${Number(args.milestoneId) + 1} — moved to Disputed and recipient suspended`;
      break;
    case "MilestoneUnconfirmed":
      actor = args.recipient;
      summary = `Milestone #${Number(args.milestoneId) + 1} was not accounted for — campaign failed, remaining escrow refundable`;
      break;
    case "UnclaimedFundsSwept":
      actor = args.treasury;
      amountEth = fmt(args.amount);
      rawAmount = BigInt(args.amount);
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
      rawAmount = BigInt(args.amount);
      summary = `Donor claimed ${amountEth} refund from escrow`;
      break;
    default:
      return null;
  }

  return { actor, summary, amount: amountEth, rawAmount, extra };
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
    const indexed = new Map<string, AuditEvent>();
    let offset = 0;
    let total = 1;
    let complete = false;
    while (offset < total) {
      const qs = new URLSearchParams({
        chainId: String(chainIdNum),
        limit: String(INDEXER_PAGE_SIZE),
        offset: String(offset),
      });
      if (filterCampaignId !== undefined) qs.set("campaignId", String(filterCampaignId));
      const idxRes = await fetch(`/api/indexer/events?${qs.toString()}`);
      if (!idxRes.ok) break;
      const data = await idxRes.json();
      if (!Array.isArray(data.events)) break;
      total = Number(data.total);
      for (const ev of data.events) {
        const fmt = formatParsedAuditEvent(
          ev.eventName,
          ev.args || {},
          address,
          ev.campaignId,
          tokenMap[ev.campaignId]
        );
        if (!fmt) continue;
        // Keyed by id: an event indexed between two page requests shifts the offsets
        indexed.set(ev.id, {
          id: ev.id,
          eventName: ev.eventName,
          campaignId: ev.campaignId,
          ...fmt,
          txHash: ev.txHash,
          blockNumber: ev.blockNumber,
          timestamp: ev.timestamp,
        });
      }
      offset += INDEXER_PAGE_SIZE;
      complete = offset >= total;
    }
    if (complete) return [...indexed.values()];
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
      ...fmt,
      txHash: eventLog.transactionHash,
      blockNumber: eventLog.blockNumber,
      timestamp,
    });
  }

  return results.reverse();
}

export async function fetchCampaignBundle(
  contract: Contract,
  provider: Provider,
  campaignId: number
): Promise<CampaignBundle> {
  await syncChainClock(provider);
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
