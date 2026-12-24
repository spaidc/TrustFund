import { CampaignData, MilestoneData, MilestoneStatus } from "../types/charity";

/**
 * Computes actual or expected milestone payout matching TrustFund v4:
 * - Disbursed/Reported/Confirmed -> actual `disbursedAmount`
 * - Voting/Approved -> exact `requestedAmount` submitted with the estimate
 * - Locked -> strictly capped at planned `milestone.amount` (overfunding surplus always refunds)
 */
export function computeExpectedMilestonePayout(
  _campaign: CampaignData,
  _milestones: MilestoneData[],
  milestone: MilestoneData
): bigint {
  if (
    milestone.status === MilestoneStatus.Disbursed ||
    milestone.status === MilestoneStatus.Reported ||
    milestone.status === MilestoneStatus.Confirmed ||
    milestone.status === MilestoneStatus.Disputed ||
    milestone.status === MilestoneStatus.Unconfirmed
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
