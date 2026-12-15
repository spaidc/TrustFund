export enum CampaignStatus {
  Pending = 0,
  Active = 1,
  Completed = 2,
  Cancelled = 3,
  Failed = 4,
}

export enum MilestoneStatus {
  Locked = 0,
  Voting = 1,
  Approved = 2,
  Disbursed = 3,
  Confirmed = 4,
  Disputed = 5,
  Unconfirmed = 6,
}

export enum EntityType {
  Vendor = 0,
  Beneficiary = 1,
  Both = 2,
}

export enum ApplicationStatus {
  None = 0,
  Pending = 1,
  Approved = 2,
  Rejected = 3,
}

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  [EntityType.Vendor]: "Vendor (Supplier)",
  [EntityType.Beneficiary]: "Beneficiary (Receiver)",
  [EntityType.Both]: "Vendor & Beneficiary",
};

export const CAMPAIGN_CATEGORIES = [
  "Disaster Relief",
  "Clean Water",
  "Education",
  "Healthcare",
  "Community Aid",
] as const;

export interface RegisteredEntityData {
  wallet: string;
  orgName: string;
  category: string;
  entityType: EntityType;
  legalDocCID: string;
  legalDocHash: string;
  verifiedBy: string;
  verifiedAt: number;
  active: boolean;
  applicationStatus: ApplicationStatus;
  statusReason: string;
}

export interface CampaignData {
  id: number;
  organizer: string;
  organizerName: string;
  title: string;
  description: string;
  category: string;
  metadataCID: string;
  dueDiligenceCID: string;
  dueDiligenceHash: string;
  token: string;
  goalAmount: bigint;
  raisedAmount: bigint;
  disbursedAmount: bigint;
  refundedAmount: bigint;
  createdAt: number;
  deadline: number;
  executionDeadline: number;
  deadlineExtended: boolean;
  status: CampaignStatus;
  milestoneCount: number;
  donorCount: number;
  cancelVoteWeight: bigint;
  cancelReason: string;
}

export interface MilestoneData {
  id: number;
  campaignId: number;
  title: string;
  description: string;
  amount: bigint;
  requestedAmount: bigint;
  disbursedAmount: bigint;
  vendor: string;
  vendorName: string;
  beneficiary: string;
  beneficiaryName: string;
  beneficiaryAccepted: boolean;
  /** Aliases kept for chart/utility clarity */
  recipient: string;
  recipientName: string;
  requestProofCID: string;
  requestProofHash: string;
  deliveryProofCID: string;
  deliveryProofHash: string;
  snapshotDonationId: number;
  snapshotRaised: bigint;
  approvalWeight: bigint;
  rejectionWeight: bigint;
  voteRound: number;
  voteDeadline: number;
  deliveryDeadline: number;
  verifierEndorsed: boolean;
  flagged: boolean;
  flagReason: string;
  deliveryOverdueFlagged: boolean;
  status: MilestoneStatus;
  requestedAt: number;
  disbursedAt: number;
  confirmedAt: number;
}

export interface DonationData {
  donationId: number;
  campaignId: number;
  donor: string;
  amount: bigint;
  timestamp: number;
  message: string;
}

export interface DonorShare {
  address: string;
  amount: bigint;
  percentage: number;
}

export interface AuditEvent {
  id: string;
  eventName: string;
  campaignId: number;
  actor: string;
  summary: string;
  amountEth?: string;
  txHash: string;
  blockNumber: number;
  timestamp: number;
  extra?: Record<string, string>;
}

export interface GovernanceProposalData {
  id: number;
  target: string;
  value: bigint;
  data: string;
  description: string;
  confirmations: number;
  eta: number;
  executed: boolean;
  cancelled: boolean;
}

export interface VoucherProgramData {
  id: number;
  campaignId: number;
  sponsor: string;
  token: string;
  unitValue: bigint;
  maxSupply: number;
  issuedCount: number;
  redeemedCount: number;
  expiry: number;
  title: string;
  category: string;
  metadataCID: string;
  reclaimed: boolean;
  myBalance?: number;
}

export interface CampaignMetaData {
  goalReachedDonationId: number;
  goalReachedRaised: bigint;
  goalReachedDonorCount: number;
  refundOpenedAt: number;
  claimedRefundCount: number;
  sweptAmount: bigint;
  dustSwept: boolean;
  refundDeadline: number;
}

export interface CampaignBundle {
  campaign: CampaignData;
  campaignMeta?: CampaignMetaData;
  milestones: MilestoneData[];
  donations: DonationData[];
  donors: DonorShare[];
  events: AuditEvent[];
}

// ============================================================================
// Structured JSON Proof Schemas (Phase B)
// ============================================================================

export interface ProposalProof {
  type: "proposal";
  title: string;
  summary: string;
  location: string;
  targetBeneficiaries: string;
  budgetBreakdown?: Array<{ item: string; estimatedEth: string }>;
}

export interface DueDiligenceProof {
  type: "due_diligence";
  reviewedBy: string;
  checks: Array<{ label: string; passed: boolean }>;
  notes: string;
}

export interface InvoiceLineItem {
  description: string;
  qty: number;
  unitEth: string;
  subtotalEth: string;
}

export interface InvoiceProof {
  type: "invoice";
  invoiceNumber: string;
  vendor: string;
  beneficiary: string;
  requestedEth: string;
  plannedEth: string;
  savingsNote?: string;
  lineItems: InvoiceLineItem[];
  attachmentCid?: string;
  attachmentName?: string;
}

export interface DeliveryImpactProof {
  type: "delivery_impact";
  confirmedBy: string;
  location: string;
  deliveryDate: string;
  beneficiariesReached: number;
  unitLabel: string;
  itemsConfirmed: string[];
  notes: string;
  attachmentCid?: string;
  attachmentName?: string;
}

export const CAMPAIGN_STATUS_META: Record<
  CampaignStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  [CampaignStatus.Pending]: {
    label: "Pending Verification",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    dotClass: "bg-amber-500",
  },
  [CampaignStatus.Active]: {
    label: "Active",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
  [CampaignStatus.Completed]: {
    label: "Completed",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    dotClass: "bg-blue-600",
  },
  [CampaignStatus.Cancelled]: {
    label: "Cancelled (Refundable)",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    dotClass: "bg-rose-500",
  },
  [CampaignStatus.Failed]: {
    label: "Expired / Failed",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-300",
    dotClass: "bg-slate-500",
  },
};

export function getCampaignStatusLabel(
  campaign: Pick<CampaignData, "status" | "raisedAmount" | "disbursedAmount">
): string {
  if (campaign.status === CampaignStatus.Cancelled) {
    return campaign.raisedAmount > campaign.disbursedAmount
      ? "Cancelled (Refundable)"
      : "Cancelled";
  }
  return CAMPAIGN_STATUS_META[campaign.status].label;
}

export const MILESTONE_STATUS_META: Record<
  MilestoneStatus,
  { label: string; badgeClass: string; colorHex: string }
> = {
  [MilestoneStatus.Locked]: {
    label: "Locked in Escrow",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
    colorHex: "#64748b",
  },
  [MilestoneStatus.Voting]: {
    label: "Donor Voting Open",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    colorHex: "#f59e0b",
  },
  [MilestoneStatus.Approved]: {
    label: "Approved — Ready to Pay Vendor",
    badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
    colorHex: "#6366f1",
  },
  [MilestoneStatus.Disbursed]: {
    label: "Paid to Vendor — Awaiting Delivery",
    badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
    colorHex: "#0284c7",
  },
  [MilestoneStatus.Confirmed]: {
    label: "Delivery Confirmed by Beneficiary",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    colorHex: "#10b981",
  },
  [MilestoneStatus.Disputed]: {
    label: "Disputed — Delivery / Flag Review",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    colorHex: "#f43f5e",
  },
  [MilestoneStatus.Unconfirmed]: {
    label: "Unconfirmed — Delivery Failed",
    badgeClass: "bg-slate-200 text-slate-800 border-slate-300",
    colorHex: "#334155",
  },
};
