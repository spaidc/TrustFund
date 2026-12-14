import { CampaignData, MilestoneData, MilestoneStatus } from "../types/charity";

/**
 * Computes actual or expected milestone payout matching TrustFund v3:
 * - Disbursed/Confirmed -> actual `disbursedAmount`
 * - Voting/Approved -> exact `requestedAmount` submitted on invoice
 * - Locked -> planned budget boosted pro-rata if overfunded
 */
export function computeExpectedMilestonePayout(
  campaign: CampaignData,
  milestones: MilestoneData[],
  milestone: MilestoneData
): bigint {
  if (
    milestone.status === MilestoneStatus.Disbursed ||
    milestone.status === MilestoneStatus.Confirmed
  ) {
    return milestone.disbursedAmount > 0n ? milestone.disbursedAmount : milestone.amount;
  }

  if (
    (milestone.status === MilestoneStatus.Voting ||
      milestone.status === MilestoneStatus.Approved) &&
    milestone.requestedAmount > 0n
  ) {
    return milestone.requestedAmount;
  }

  const availableEscrow =
    campaign.raisedAmount > campaign.disbursedAmount
      ? campaign.raisedAmount - campaign.disbursedAmount
      : 0n;

  const undisbursed = milestones.filter(
    (m) => m.status !== MilestoneStatus.Disbursed && m.status !== MilestoneStatus.Confirmed
  );
  const remainingPlanned = undisbursed.reduce((acc, m) => acc + m.amount, 0n);

  if (availableEscrow > remainingPlanned && remainingPlanned > 0n) {
    if (undisbursed.length === 1) return availableEscrow;
    return (availableEscrow * milestone.amount) / remainingPlanned;
  }

  return milestone.amount;
}

export function computeDonorAccountPosition(
  campaign: CampaignData,
  donorContribution: bigint,
  hasClaimedRefund: boolean
): {
  disbursed: bigint;
  refunded: bigint;
  escrow: bigint;
} {
  const raised = campaign.raisedAmount;
  if (raised === 0n || donorContribution === 0n) {
    return { disbursed: 0n, refunded: 0n, escrow: 0n };
  }

  const disbursed = (campaign.disbursedAmount * donorContribution) / raised;
  const refundablePool =
    raised > campaign.disbursedAmount ? raised - campaign.disbursedAmount : 0n;

  if (hasClaimedRefund) {
    const refunded = (refundablePool * donorContribution) / raised;
    return { disbursed, refunded, escrow: 0n };
  }

  const escrow = donorContribution > disbursed ? donorContribution - disbursed : 0n;
  return { disbursed, refunded: 0n, escrow };
}
