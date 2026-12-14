// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ITrustFund {
    function releaseMilestoneFunds(uint256 campaignId, uint256 milestoneId) external;
    function claimRefund(uint256 campaignId) external;
    function donate(uint256 campaignId, string calldata message) external payable returns (uint256);
}

/**
 * @title MaliciousRecipient
 * @notice Security test helper simulating a reentrancy attack on claimRefund / releaseMilestoneFunds.
 */
contract MaliciousRecipient {
    ITrustFund public immutable target;
    uint256 public attackCampaignId;
    uint256 public attackMilestoneId;
    bool public attackRefundMode;
    uint256 public reentrancyAttempts;

    constructor(address _target) {
        target = ITrustFund(_target);
    }

    function donateToTarget(uint256 campaignId) external payable {
        target.donate{value: msg.value}(campaignId, "Attacker donation");
    }

    function triggerRefundAttack(uint256 campaignId) external {
        attackCampaignId = campaignId;
        attackRefundMode = true;
        reentrancyAttempts = 0;
        target.claimRefund(campaignId);
    }

    function setReleaseAttackParams(uint256 campaignId, uint256 milestoneId) external {
        attackCampaignId = campaignId;
        attackMilestoneId = milestoneId;
        attackRefundMode = false;
        reentrancyAttempts = 0;
    }

    receive() external payable {
        if (reentrancyAttempts < 2) {
            reentrancyAttempts++;
            if (attackRefundMode) {
                try target.claimRefund(attackCampaignId) {} catch {}
            } else {
                try target.releaseMilestoneFunds(attackCampaignId, attackMilestoneId) {} catch {}
            }
        }
    }
}
