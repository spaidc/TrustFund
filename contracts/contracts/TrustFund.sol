// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

interface IRecipientRegistry {
    function isVerifier(address account) external view returns (bool);
    function isAdmin(address account) external view returns (bool);
    function isActiveVendor(address wallet) external view returns (bool);
    function isActiveBeneficiary(address wallet) external view returns (bool);
    function suspendByProtocol(address wallet, string calldata reason) external;
}

/**
 * @title TrustFund (Phase B Modular v3)
 * @notice End-to-end transparent charity tracking protocol with Vendor/Beneficiary cross-verification,
 *         beneficiary assignment consent, actual invoice amount requests (with unspent savings refunds),
 *         structured proof anchoring, and donor dispute flagging.
 */
contract TrustFund is ReentrancyGuard, Pausable {
    // =========================================================================
    // Constants & Registry Reference
    // =========================================================================

    IRecipientRegistry public immutable registry;

    uint256 internal constant BPS_DENOMINATOR = 10000;
    uint256 internal constant APPROVAL_THRESHOLD_BPS = 5000;
    uint256 internal constant REJECTION_THRESHOLD_BPS = 5000;
    uint256 internal constant VETO_THRESHOLD_BPS = 2500;
    uint256 internal constant MIN_OPTIMISTIC_QUORUM_BPS = 1000;
    uint256 internal constant CANCEL_QUORUM_BPS = 6600;

    uint256 internal constant MAX_MILESTONES = 10;
    uint256 internal constant MAX_VOTE_ROUNDS = 3;
    uint256 public constant VOTE_WINDOW = 7 days;
    uint256 public constant DELIVERY_WINDOW = 30 days;
    uint256 public constant CANCEL_HOLDING_PERIOD = 24 hours;
    uint256 internal constant MIN_EXECUTION_DURATION = 30 days;
    uint256 internal constant MAX_EXECUTION_DURATION = 365 days;
    uint256 internal constant MAX_EXTENSION_DURATION = 30 days;
    uint256 internal constant MAX_DURATION = 365 days;
    uint256 public constant MIN_DONATION = 0.001 ether;

    // =========================================================================
    // Enums & Structs
    // =========================================================================

    enum CampaignStatus {
        Pending,
        Active,
        Completed,
        Cancelled,
        Failed
    }

    enum MilestoneStatus {
        Locked,
        Voting,
        Approved,
        Disbursed,
        Confirmed
    }

    struct MilestoneInput {
        string title;
        string description;
        uint256 amount;
        address payable vendor;
        address beneficiary;
    }

    struct Milestone {
        uint256 id;
        string title;
        string description;
        uint256 amount;
        uint256 requestedAmount;
        uint256 disbursedAmount;
        address payable vendor;
        address beneficiary;
        bool beneficiaryAccepted;
        string requestProofCID;
        bytes32 requestProofHash;
        string deliveryProofCID;
        bytes32 deliveryProofHash;
        uint256 snapshotDonationId;
        uint256 snapshotRaised;
        uint256 approvalWeight;
        uint256 rejectionWeight;
        uint256 voteRound;
        uint256 voteDeadline;
        uint256 deliveryDeadline;
        bool verifierEndorsed;
        bool flagged;
        string flagReason;
        bool deliveryOverdueFlagged;
        MilestoneStatus status;
        uint256 requestedAt;
        uint256 disbursedAt;
        uint256 confirmedAt;
    }

    struct Campaign {
        uint256 id;
        address organizer;
        string organizerName;
        string title;
        string description;
        string category;
        string metadataCID;
        string dueDiligenceCID;
        bytes32 dueDiligenceHash;
        uint256 goalAmount;
        uint256 raisedAmount;
        uint256 disbursedAmount;
        uint256 refundedAmount;
        uint256 createdAt;
        uint256 deadline;
        uint256 executionDeadline;
        bool deadlineExtended;
        CampaignStatus status;
        uint256 milestoneCount;
        uint256 donorCount;
        uint256 cancelVoteWeight;
        string cancelReason;
    }

    struct Donation {
        uint256 donationId;
        uint256 campaignId;
        address donor;
        uint256 amount;
        uint256 timestamp;
        string message;
    }

    struct ContributionCheckpoint {
        uint256 donationId;
        uint256 timestamp;
        uint256 cumulativeAmount;
    }

    // =========================================================================
    // Custom Errors
    // =========================================================================

    error Unauthorized();
    error InvalidCampaignId();
    error InvalidMilestoneId();
    error InvalidDonationId();
    error EmptyInput();
    error InvalidAmount();
    error RequestedAmountExceedsCap(uint256 requested, uint256 maxAllowed);
    error InvalidDeadline();
    error InvalidExecutionDuration();
    error InvalidExtensionDuration();
    error DeadlineAlreadyExtended();
    error GoalAlreadyMet();
    error GoalNotYetMet();
    error InvalidMilestoneCount();
    error MilestoneSumMismatch(uint256 milestoneSum, uint256 goalAmount);
    error VendorNotVerified(address vendor);
    error BeneficiaryNotVerified(address beneficiary);
    error BeneficiaryConsentPending(uint256 milestoneId);
    error AlreadyAccepted();
    error SelfDealingNotAllowed();
    error InvalidCampaignStatus(CampaignStatus current, CampaignStatus expected);
    error InvalidMilestoneStatus(MilestoneStatus current, MilestoneStatus expected);
    error AnotherMilestoneVoting();
    error PreviousMilestoneNotDisbursed();
    error MilestoneUnderDispute();
    error MilestoneNotFlagged();
    error CampaignExpired();
    error CampaignNotExpired();
    error DonationBelowMinimum(uint256 minimum);
    error AllMilestonesAlreadyDisbursed();
    error InsufficientEscrowBalance(uint256 available, uint256 required);
    error NotACampaignDonor();
    error CancelHoldingPeriodNotMet(uint256 requiredSeconds);
    error NotEligibleAtSnapshot();
    error AlreadyVotedInRound();
    error AlreadyVotedToCancel();
    error VotingWindowEnded();
    error VotingWindowStillOpen();
    error DeliveryNotOverdue();
    error DeliveryAlreadyFlagged();
    error RefundNotAvailable();
    error RefundAlreadyClaimed();
    error NothingToRefund();
    error TransferFailed();

    // =========================================================================
    // State Variables
    // =========================================================================

    uint256 public campaignCount;
    uint256 public donationCount;

    mapping(uint256 => Campaign) private _campaigns;
    mapping(uint256 => mapping(uint256 => Milestone)) private _milestones;
    mapping(uint256 => Donation) private _donations;
    mapping(uint256 => uint256[]) private _campaignDonationIds;
    mapping(address => uint256[]) private _donorDonationIds;
    mapping(uint256 => address[]) private _campaignDonors;

    mapping(uint256 => mapping(address => uint256)) public donorContributions;
    mapping(uint256 => mapping(address => ContributionCheckpoint[])) private _donorCheckpoints;

    mapping(uint256 => mapping(uint256 => mapping(uint256 => mapping(address => bool))))
        public hasVoted;
    mapping(uint256 => mapping(address => bool)) public hasVotedToCancel;
    mapping(uint256 => mapping(address => bool)) public hasClaimedRefund;

    // =========================================================================
    // Events
    // =========================================================================

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed organizer,
        string title,
        uint256 goalAmount,
        uint256 deadline,
        uint256 executionDeadline,
        uint256 milestoneCount
    );

    event MilestoneAssignmentAccepted(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        uint256 timestamp
    );

    event MilestoneAssignmentDeclined(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        string reason,
        uint256 timestamp
    );

    event CampaignDeadlineExtended(
        uint256 indexed campaignId,
        uint256 newDeadline,
        uint256 newExecutionDeadline,
        uint256 timestamp
    );

    event CampaignApproved(
        uint256 indexed campaignId,
        address indexed verifier,
        string dueDiligenceCID,
        bytes32 dueDiligenceHash,
        uint256 timestamp
    );

    event CampaignCancelVoted(
        uint256 indexed campaignId,
        address indexed donor,
        uint256 weight,
        uint256 totalCancelWeight,
        uint256 timestamp
    );

    event CampaignCancelled(
        uint256 indexed campaignId,
        address indexed cancelledBy,
        string reason,
        uint256 timestamp
    );

    event CampaignFailed(
        uint256 indexed campaignId,
        uint256 raisedAmount,
        uint256 goalAmount,
        uint256 timestamp
    );

    event CampaignCompleted(
        uint256 indexed campaignId,
        uint256 totalDisbursed,
        uint256 timestamp
    );

    event DonationReceived(
        uint256 indexed donationId,
        uint256 indexed campaignId,
        address indexed donor,
        uint256 amount,
        string message,
        uint256 timestamp
    );

    event MilestoneRequested(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed organizer,
        uint256 requestedAmount,
        uint256 voteRound,
        uint256 voteDeadline,
        uint256 snapshotRaised,
        string proofCID,
        bytes32 proofHash,
        uint256 timestamp
    );

    event MilestoneEndorsedByVerifier(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed verifier,
        uint256 voteRound,
        uint256 timestamp
    );

    event MilestoneFlagged(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed flaggedBy,
        string reason,
        uint256 timestamp
    );

    event MilestoneFlagResolved(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed verifier,
        bool dismissed,
        string resolutionNote,
        uint256 timestamp
    );

    event MilestoneVoted(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed donor,
        bool approve,
        uint256 weight,
        uint256 approvalWeight,
        uint256 rejectionWeight
    );

    event MilestoneApproved(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        uint256 approvalWeight,
        bool optimisticPass,
        uint256 timestamp
    );

    event MilestoneRejected(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        uint256 voteRound,
        uint256 rejectionWeight,
        uint256 timestamp
    );

    event FundsDisbursed(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed vendor,
        address beneficiary,
        uint256 amount,
        uint256 deliveryDeadline,
        uint256 timestamp
    );

    event ReceiptConfirmed(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        string deliveryProofCID,
        bytes32 deliveryProofHash,
        uint256 timestamp
    );

    event DeliveryOverdueFlagged(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed beneficiary,
        address flaggedBy,
        uint256 timestamp
    );

    event RefundClaimed(
        uint256 indexed campaignId,
        address indexed donor,
        uint256 amount,
        uint256 timestamp
    );

    // =========================================================================
    // Modifiers & Constructor
    // =========================================================================

    modifier onlyAdmin() {
        _onlyAdmin();
        _;
    }

    modifier onlyVerifier() {
        _onlyVerifier();
        _;
    }

    function _onlyAdmin() internal view {
        if (!registry.isAdmin(msg.sender)) revert Unauthorized();
    }

    function _onlyVerifier() internal view {
        if (!registry.isVerifier(msg.sender)) revert Unauthorized();
    }

    constructor(address registryAddress) {
        if (registryAddress == address(0)) revert EmptyInput();
        registry = IRecipientRegistry(registryAddress);
    }

    // =========================================================================
    // Admin / Verifier Controls
    // =========================================================================

    function pause() external onlyAdmin {
        _pause();
    }

    function unpause() external onlyAdmin {
        _unpause();
    }

    function approveCampaign(
        uint256 campaignId,
        string calldata dueDiligenceCID,
        bytes32 dueDiligenceHash
    ) external onlyVerifier whenNotPaused {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Pending);
        }
        if (block.timestamp >= campaign.deadline) revert CampaignExpired();
        if (bytes(dueDiligenceCID).length == 0 || dueDiligenceHash == bytes32(0)) {
            revert EmptyInput();
        }

        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            Milestone storage m = _milestones[campaignId][i];
            if (!m.beneficiaryAccepted) revert BeneficiaryConsentPending(i);
            if (!registry.isActiveVendor(m.vendor)) revert VendorNotVerified(m.vendor);
            if (!registry.isActiveBeneficiary(m.beneficiary)) {
                revert BeneficiaryNotVerified(m.beneficiary);
            }
        }

        campaign.status = CampaignStatus.Active;
        campaign.dueDiligenceCID = dueDiligenceCID;
        campaign.dueDiligenceHash = dueDiligenceHash;

        emit CampaignApproved(
            campaignId,
            msg.sender,
            dueDiligenceCID,
            dueDiligenceHash,
            block.timestamp
        );
    }

    function cancelCampaign(uint256 campaignId, string calldata reason)
        external
        onlyVerifier
    {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        CampaignStatus eff = _effectiveStatus(campaignId);
        if (eff != CampaignStatus.Pending && eff != CampaignStatus.Active) {
            revert InvalidCampaignStatus(eff, CampaignStatus.Active);
        }
        if (bytes(reason).length == 0) revert EmptyInput();

        campaign.status = CampaignStatus.Cancelled;
        campaign.cancelReason = reason;
        emit CampaignCancelled(campaignId, msg.sender, reason, block.timestamp);
    }

    function verifierEndorseMilestone(uint256 campaignId, uint256 milestoneId)
        external
        onlyVerifier
        whenNotPaused
    {
        _requireActive(campaignId);
        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Voting);
        }
        if (!registry.isActiveVendor(milestone.vendor)) {
            revert VendorNotVerified(milestone.vendor);
        }

        milestone.verifierEndorsed = true;
        emit MilestoneEndorsedByVerifier(
            campaignId,
            milestoneId,
            msg.sender,
            milestone.voteRound,
            block.timestamp
        );
    }

    /**
     * @notice Verifier resolves a donor-flagged dispute on a milestone.
     *         If dismissFlag=false while Voting, rejects the milestone immediately.
     */
    function resolveFlag(
        uint256 campaignId,
        uint256 milestoneId,
        bool dismissFlag,
        string calldata resolutionNote
    ) external onlyVerifier {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (!milestone.flagged) revert MilestoneNotFlagged();
        if (bytes(resolutionNote).length == 0) revert EmptyInput();

        milestone.flagged = false;
        milestone.flagReason = "";

        emit MilestoneFlagResolved(
            campaignId,
            milestoneId,
            msg.sender,
            dismissFlag,
            resolutionNote,
            block.timestamp
        );

        if (!dismissFlag && milestone.status == MilestoneStatus.Voting) {
            _handleMilestoneRejection(campaign, milestone);
        }
    }

    // =========================================================================
    // Campaign Creation, Beneficiary Consent & Deadline Extension
    // =========================================================================

    function createCampaign(
        string calldata organizerName,
        string calldata title,
        string calldata description,
        string calldata category,
        string calldata metadataCID,
        uint256 goalAmount,
        uint256 durationSeconds,
        uint256 executionDurationSeconds,
        MilestoneInput[] calldata milestonesInput
    ) external whenNotPaused returns (uint256 campaignId) {
        if (
            bytes(organizerName).length == 0 ||
            bytes(title).length == 0 ||
            bytes(description).length == 0 ||
            bytes(category).length == 0
        ) revert EmptyInput();
        if (goalAmount == 0) revert InvalidAmount();
        if (durationSeconds < 60 || durationSeconds > MAX_DURATION) revert InvalidDeadline();
        if (
            executionDurationSeconds < MIN_EXECUTION_DURATION ||
            executionDurationSeconds > MAX_EXECUTION_DURATION
        ) revert InvalidExecutionDuration();
        if (milestonesInput.length == 0 || milestonesInput.length > MAX_MILESTONES) {
            revert InvalidMilestoneCount();
        }

        uint256 milestoneSum = 0;
        for (uint256 i = 0; i < milestonesInput.length; i++) {
            MilestoneInput calldata m = milestonesInput[i];
            if (bytes(m.title).length == 0) revert EmptyInput();
            if (m.amount == 0) revert InvalidAmount();
            if (m.vendor == msg.sender || m.beneficiary == msg.sender) {
                revert SelfDealingNotAllowed();
            }
            if (!registry.isActiveVendor(m.vendor)) revert VendorNotVerified(m.vendor);
            if (!registry.isActiveBeneficiary(m.beneficiary)) {
                revert BeneficiaryNotVerified(m.beneficiary);
            }
            milestoneSum += m.amount;
        }

        if (milestoneSum != goalAmount) {
            revert MilestoneSumMismatch(milestoneSum, goalAmount);
        }

        campaignId = ++campaignCount;
        uint256 deadline = block.timestamp + durationSeconds;
        uint256 executionDeadline = deadline + executionDurationSeconds;

        _campaigns[campaignId] = Campaign({
            id: campaignId,
            organizer: msg.sender,
            organizerName: organizerName,
            title: title,
            description: description,
            category: category,
            metadataCID: metadataCID,
            dueDiligenceCID: "",
            dueDiligenceHash: bytes32(0),
            goalAmount: goalAmount,
            raisedAmount: 0,
            disbursedAmount: 0,
            refundedAmount: 0,
            createdAt: block.timestamp,
            deadline: deadline,
            executionDeadline: executionDeadline,
            deadlineExtended: false,
            status: CampaignStatus.Pending,
            milestoneCount: milestonesInput.length,
            donorCount: 0,
            cancelVoteWeight: 0,
            cancelReason: ""
        });

        for (uint256 i = 0; i < milestonesInput.length; i++) {
            MilestoneInput calldata m = milestonesInput[i];
            _milestones[campaignId][i] = Milestone({
                id: i,
                title: m.title,
                description: m.description,
                amount: m.amount,
                requestedAmount: 0,
                disbursedAmount: 0,
                vendor: m.vendor,
                beneficiary: m.beneficiary,
                beneficiaryAccepted: false,
                requestProofCID: "",
                requestProofHash: bytes32(0),
                deliveryProofCID: "",
                deliveryProofHash: bytes32(0),
                snapshotDonationId: 0,
                snapshotRaised: 0,
                approvalWeight: 0,
                rejectionWeight: 0,
                voteRound: 1,
                voteDeadline: 0,
                deliveryDeadline: 0,
                verifierEndorsed: false,
                flagged: false,
                flagReason: "",
                deliveryOverdueFlagged: false,
                status: MilestoneStatus.Locked,
                requestedAt: 0,
                disbursedAt: 0,
                confirmedAt: 0
            });
        }

        emit CampaignCreated(
            campaignId,
            msg.sender,
            title,
            goalAmount,
            deadline,
            executionDeadline,
            milestonesInput.length
        );
    }

    /**
     * @notice Beneficiary explicitly consents to participating in a pending campaign milestone.
     *         Eliminates unauthorized impersonation of reputable organizations.
     */
    function acceptMilestoneAssignment(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Pending);
        }
        Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (msg.sender != m.beneficiary) revert Unauthorized();
        if (m.beneficiaryAccepted) revert AlreadyAccepted();

        m.beneficiaryAccepted = true;
        emit MilestoneAssignmentAccepted(campaignId, milestoneId, msg.sender, block.timestamp);
    }

    /**
     * @notice Beneficiary declines an unauthorized assignment, immediately cancelling the pending campaign.
     */
    function declineMilestoneAssignment(
        uint256 campaignId,
        uint256 milestoneId,
        string calldata reason
    ) external whenNotPaused {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Pending);
        }
        Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (msg.sender != m.beneficiary) revert Unauthorized();
        if (bytes(reason).length == 0) revert EmptyInput();

        campaign.status = CampaignStatus.Cancelled;
        campaign.cancelReason = reason;

        emit MilestoneAssignmentDeclined(
            campaignId,
            milestoneId,
            msg.sender,
            reason,
            block.timestamp
        );
        emit CampaignCancelled(campaignId, msg.sender, reason, block.timestamp);
    }

    function extendDeadline(uint256 campaignId, uint256 extraSeconds) external whenNotPaused {
        Campaign storage campaign = _requireActive(campaignId);
        if (msg.sender != campaign.organizer) revert Unauthorized();
        if (campaign.deadlineExtended) revert DeadlineAlreadyExtended();
        if (block.timestamp > campaign.deadline) revert CampaignExpired();
        if (campaign.raisedAmount >= campaign.goalAmount) revert GoalAlreadyMet();
        if (extraSeconds == 0 || extraSeconds > MAX_EXTENSION_DURATION) {
            revert InvalidExtensionDuration();
        }

        campaign.deadline += extraSeconds;
        campaign.executionDeadline += extraSeconds;
        campaign.deadlineExtended = true;

        emit CampaignDeadlineExtended(
            campaignId,
            campaign.deadline,
            campaign.executionDeadline,
            block.timestamp
        );
    }

    // =========================================================================
    // Donations & Collective Donor Governance
    // =========================================================================

    function donate(uint256 campaignId, string calldata message)
        external
        payable
        whenNotPaused
        returns (uint256 donationId)
    {
        Campaign storage campaign = _requireActive(campaignId);
        if (block.timestamp > campaign.deadline) revert CampaignExpired();
        if (msg.value < MIN_DONATION) revert DonationBelowMinimum(MIN_DONATION);
        if (_allMilestonesDisbursed(campaignId)) revert AllMilestonesAlreadyDisbursed();

        if (donorContributions[campaignId][msg.sender] == 0) {
            _campaignDonors[campaignId].push(msg.sender);
            campaign.donorCount++;
        }

        uint256 newContribution = donorContributions[campaignId][msg.sender] + msg.value;
        donorContributions[campaignId][msg.sender] = newContribution;
        campaign.raisedAmount += msg.value;

        donationId = ++donationCount;
        _donations[donationId] = Donation({
            donationId: donationId,
            campaignId: campaignId,
            donor: msg.sender,
            amount: msg.value,
            timestamp: block.timestamp,
            message: message
        });

        _donorCheckpoints[campaignId][msg.sender].push(
            ContributionCheckpoint({
                donationId: donationId,
                timestamp: block.timestamp,
                cumulativeAmount: newContribution
            })
        );

        _campaignDonationIds[campaignId].push(donationId);
        _donorDonationIds[msg.sender].push(donationId);

        emit DonationReceived(
            donationId,
            campaignId,
            msg.sender,
            msg.value,
            message,
            block.timestamp
        );
    }

    function voteToCancel(uint256 campaignId) external whenNotPaused {
        Campaign storage campaign = _requireActive(campaignId);
        if (donorContributions[campaignId][msg.sender] == 0) revert NotACampaignDonor();
        if (hasVotedToCancel[campaignId][msg.sender]) revert AlreadyVotedToCancel();

        uint256 cutoff = block.timestamp > CANCEL_HOLDING_PERIOD
            ? block.timestamp - CANCEL_HOLDING_PERIOD
            : 0;
        uint256 eligibleWeight = _getContributionAtTimestamp(campaignId, msg.sender, cutoff);
        if (eligibleWeight == 0) revert CancelHoldingPeriodNotMet(CANCEL_HOLDING_PERIOD);

        hasVotedToCancel[campaignId][msg.sender] = true;
        campaign.cancelVoteWeight += eligibleWeight;

        emit CampaignCancelVoted(
            campaignId,
            msg.sender,
            eligibleWeight,
            campaign.cancelVoteWeight,
            block.timestamp
        );

        if (
            campaign.cancelVoteWeight * BPS_DENOMINATOR >=
            campaign.raisedAmount * CANCEL_QUORUM_BPS
        ) {
            campaign.status = CampaignStatus.Cancelled;
            campaign.cancelReason = "Cancelled by Donor Supermajority (>= 66% matured weight)";
            emit CampaignCancelled(
                campaignId,
                msg.sender,
                campaign.cancelReason,
                block.timestamp
            );
        }
    }

    /**
     * @notice Allows any campaign donor to flag a suspicious milestone for Verifier review.
     *         Blocks Optimistic Pass until resolved.
     */
    function flagMilestone(
        uint256 campaignId,
        uint256 milestoneId,
        string calldata reason
    ) external whenNotPaused {
        _getCampaignStorage(campaignId);
        if (donorContributions[campaignId][msg.sender] == 0) revert NotACampaignDonor();
        if (bytes(reason).length == 0) revert EmptyInput();

        Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (
            m.status != MilestoneStatus.Voting &&
            m.status != MilestoneStatus.Approved &&
            m.status != MilestoneStatus.Disbursed
        ) {
            revert InvalidMilestoneStatus(m.status, MilestoneStatus.Voting);
        }

        m.flagged = true;
        m.flagReason = reason;
        emit MilestoneFlagged(campaignId, milestoneId, msg.sender, reason, block.timestamp);
    }

    // =========================================================================
    // Milestone Governance, Actual Invoice Payout & Beneficiary Cross-Verification
    // =========================================================================

    function requestMilestoneRelease(
        uint256 campaignId,
        uint256 milestoneId,
        uint256 requestedAmount,
        string calldata proofCID,
        bytes32 proofHash
    ) external whenNotPaused {
        Campaign storage campaign = _requireActive(campaignId);
        if (msg.sender != campaign.organizer) revert Unauthorized();
        if (campaign.raisedAmount < campaign.goalAmount) revert GoalNotYetMet();
        if (bytes(proofCID).length == 0 || proofHash == bytes32(0)) revert EmptyInput();
        if (requestedAmount == 0) revert InvalidAmount();

        if (_hasActiveVotingMilestone(campaignId)) revert AnotherMilestoneVoting();
        for (uint256 i = 0; i < milestoneId; i++) {
            MilestoneStatus prevStatus = _milestones[campaignId][i].status;
            if (
                prevStatus != MilestoneStatus.Disbursed &&
                prevStatus != MilestoneStatus.Confirmed
            ) {
                revert PreviousMilestoneNotDisbursed();
            }
        }

        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Locked) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Locked);
        }
        if (!registry.isActiveVendor(milestone.vendor)) {
            revert VendorNotVerified(milestone.vendor);
        }

        uint256 maxAllowed = _computeMilestoneMaxBudget(campaignId, milestoneId);
        if (requestedAmount > maxAllowed) {
            revert RequestedAmountExceedsCap(requestedAmount, maxAllowed);
        }

        milestone.requestedAmount = requestedAmount;
        milestone.requestProofCID = proofCID;
        milestone.requestProofHash = proofHash;
        milestone.snapshotDonationId = donationCount;
        milestone.snapshotRaised = campaign.raisedAmount;
        milestone.approvalWeight = 0;
        milestone.rejectionWeight = 0;
        milestone.verifierEndorsed = false;
        milestone.flagged = false;
        milestone.flagReason = "";
        milestone.voteDeadline = block.timestamp + VOTE_WINDOW;
        milestone.status = MilestoneStatus.Voting;
        milestone.requestedAt = block.timestamp;

        emit MilestoneRequested(
            campaignId,
            milestoneId,
            msg.sender,
            requestedAmount,
            milestone.voteRound,
            milestone.voteDeadline,
            milestone.snapshotRaised,
            proofCID,
            proofHash,
            block.timestamp
        );
    }

    function voteMilestone(
        uint256 campaignId,
        uint256 milestoneId,
        bool approve
    ) external whenNotPaused {
        Campaign storage campaign = _requireActive(campaignId);
        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Voting);
        }
        if (block.timestamp > milestone.voteDeadline) revert VotingWindowEnded();

        uint256 weight = _getSnapshotContribution(
            campaignId,
            msg.sender,
            milestone.snapshotDonationId
        );
        if (weight == 0) revert NotEligibleAtSnapshot();

        uint256 currentRound = milestone.voteRound;
        if (hasVoted[campaignId][milestoneId][currentRound][msg.sender]) {
            revert AlreadyVotedInRound();
        }
        hasVoted[campaignId][milestoneId][currentRound][msg.sender] = true;

        if (approve) {
            milestone.approvalWeight += weight;
        } else {
            milestone.rejectionWeight += weight;
        }

        emit MilestoneVoted(
            campaignId,
            milestoneId,
            msg.sender,
            approve,
            weight,
            milestone.approvalWeight,
            milestone.rejectionWeight
        );

        if (
            milestone.approvalWeight * BPS_DENOMINATOR >=
            milestone.snapshotRaised * APPROVAL_THRESHOLD_BPS
        ) {
            milestone.status = MilestoneStatus.Approved;
            emit MilestoneApproved(
                campaignId,
                milestoneId,
                milestone.approvalWeight,
                false,
                block.timestamp
            );
        } else if (
            milestone.rejectionWeight * BPS_DENOMINATOR >
            milestone.snapshotRaised * REJECTION_THRESHOLD_BPS
        ) {
            _handleMilestoneRejection(campaign, milestone);
        }
    }

    function finalizeMilestoneVote(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        Campaign storage campaign = _requireActive(campaignId);
        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Voting);
        }
        if (block.timestamp <= milestone.voteDeadline) revert VotingWindowStillOpen();
        if (milestone.flagged) revert MilestoneUnderDispute();

        uint256 totalTurnout = milestone.approvalWeight + milestone.rejectionWeight;
        bool hasQuorumOrEndorsement = milestone.verifierEndorsed ||
            (totalTurnout * BPS_DENOMINATOR >=
                milestone.snapshotRaised * MIN_OPTIMISTIC_QUORUM_BPS);

        bool vetoed = (milestone.rejectionWeight * BPS_DENOMINATOR >=
            milestone.snapshotRaised * VETO_THRESHOLD_BPS) ||
            (milestone.rejectionWeight > milestone.approvalWeight);

        if (vetoed || !hasQuorumOrEndorsement) {
            _handleMilestoneRejection(campaign, milestone);
        } else {
            milestone.status = MilestoneStatus.Approved;
            emit MilestoneApproved(
                campaignId,
                milestoneId,
                milestone.approvalWeight,
                true,
                block.timestamp
            );
        }
    }

    /**
     * @notice Releases the exact donor-approved `requestedAmount` directly to the verified Vendor.
     */
    function releaseMilestoneFunds(uint256 campaignId, uint256 milestoneId)
        external
        nonReentrant
        whenNotPaused
    {
        Campaign storage campaign = _requireActive(campaignId);
        if (msg.sender != campaign.organizer && !registry.isVerifier(msg.sender)) {
            revert Unauthorized();
        }

        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Approved) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Approved);
        }
        if (milestone.flagged) revert MilestoneUnderDispute();
        if (!registry.isActiveVendor(milestone.vendor)) {
            revert VendorNotVerified(milestone.vendor);
        }

        uint256 payout = milestone.requestedAmount;
        uint256 availableEscrow = campaign.raisedAmount - campaign.disbursedAmount;
        if (availableEscrow < payout) {
            revert InsufficientEscrowBalance(availableEscrow, payout);
        }

        uint256 deliveryDeadline = block.timestamp + DELIVERY_WINDOW;

        // Effects before Interactions (CEI)
        milestone.status = MilestoneStatus.Disbursed;
        milestone.disbursedAmount = payout;
        milestone.disbursedAt = block.timestamp;
        milestone.deliveryDeadline = deliveryDeadline;
        campaign.disbursedAmount += payout;

        (bool success, ) = milestone.vendor.call{value: payout}("");
        if (!success) revert TransferFailed();

        emit FundsDisbursed(
            campaignId,
            milestoneId,
            milestone.vendor,
            milestone.beneficiary,
            payout,
            deliveryDeadline,
            block.timestamp
        );
    }

    /**
     * @notice Independent Beneficiary confirms physical receipt of goods/works delivered by Vendor.
     */
    function confirmReceipt(
        uint256 campaignId,
        uint256 milestoneId,
        string calldata deliveryProofCID,
        bytes32 deliveryProofHash
    ) external whenNotPaused {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);

        if (msg.sender != milestone.beneficiary) revert Unauthorized();
        if (milestone.status != MilestoneStatus.Disbursed) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Disbursed);
        }
        if (bytes(deliveryProofCID).length == 0 || deliveryProofHash == bytes32(0)) {
            revert EmptyInput();
        }

        milestone.deliveryProofCID = deliveryProofCID;
        milestone.deliveryProofHash = deliveryProofHash;
        milestone.status = MilestoneStatus.Confirmed;
        milestone.confirmedAt = block.timestamp;

        emit ReceiptConfirmed(
            campaignId,
            milestoneId,
            msg.sender,
            deliveryProofCID,
            deliveryProofHash,
            block.timestamp
        );

        if (campaign.status == CampaignStatus.Active) {
            bool allConfirmed = true;
            for (uint256 i = 0; i < campaign.milestoneCount; i++) {
                if (_milestones[campaignId][i].status != MilestoneStatus.Confirmed) {
                    allConfirmed = false;
                    break;
                }
            }
            if (allConfirmed) {
                campaign.status = CampaignStatus.Completed;
                emit CampaignCompleted(
                    campaignId,
                    campaign.disbursedAmount,
                    block.timestamp
                );
            }
        }
    }

    function flagOverdueDelivery(uint256 campaignId, uint256 milestoneId) external whenNotPaused {
        _getCampaignStorage(campaignId);
        if (!registry.isVerifier(msg.sender) && donorContributions[campaignId][msg.sender] == 0) {
            revert Unauthorized();
        }

        Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != MilestoneStatus.Disbursed) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Disbursed);
        }
        if (milestone.deliveryOverdueFlagged) revert DeliveryAlreadyFlagged();
        if (
            milestone.deliveryDeadline == 0 ||
            block.timestamp <= milestone.deliveryDeadline
        ) {
            revert DeliveryNotOverdue();
        }

        milestone.deliveryOverdueFlagged = true;
        registry.suspendByProtocol(
            milestone.vendor,
            "Auto-suspended: overdue delivery confirmation"
        );

        emit DeliveryOverdueFlagged(
            campaignId,
            milestoneId,
            milestone.beneficiary,
            msg.sender,
            block.timestamp
        );
    }

    // =========================================================================
    // Refunds (Cancelled, Failed, OR Unspent Savings after Completed)
    // =========================================================================

    function finalizeExpiredCampaign(uint256 campaignId) public {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != CampaignStatus.Active) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Active);
        }
        if (_effectiveStatus(campaignId) != CampaignStatus.Failed) {
            revert CampaignNotExpired();
        }
        campaign.status = CampaignStatus.Failed;
        emit CampaignFailed(
            campaignId,
            campaign.raisedAmount,
            campaign.goalAmount,
            block.timestamp
        );
    }

    function claimRefund(uint256 campaignId) external nonReentrant {
        Campaign storage campaign = _getCampaignStorage(campaignId);

        if (
            campaign.status == CampaignStatus.Active &&
            _effectiveStatus(campaignId) == CampaignStatus.Failed
        ) {
            campaign.status = CampaignStatus.Failed;
            emit CampaignFailed(
                campaignId,
                campaign.raisedAmount,
                campaign.goalAmount,
                block.timestamp
            );
        }

        bool isCompletedWithSavings = (campaign.status == CampaignStatus.Completed &&
            campaign.raisedAmount > campaign.disbursedAmount);

        if (
            campaign.status != CampaignStatus.Cancelled &&
            campaign.status != CampaignStatus.Failed &&
            !isCompletedWithSavings
        ) {
            revert RefundNotAvailable();
        }

        if (hasClaimedRefund[campaignId][msg.sender]) revert RefundAlreadyClaimed();

        uint256 contributed = donorContributions[campaignId][msg.sender];
        if (contributed == 0) revert NotACampaignDonor();

        uint256 refundablePool = campaign.raisedAmount - campaign.disbursedAmount;
        if (refundablePool == 0) revert NothingToRefund();

        uint256 refundAmount = (refundablePool * contributed) / campaign.raisedAmount;
        if (refundAmount == 0) revert NothingToRefund();

        hasClaimedRefund[campaignId][msg.sender] = true;
        campaign.refundedAmount += refundAmount;

        (bool success, ) = payable(msg.sender).call{value: refundAmount}("");
        if (!success) revert TransferFailed();

        emit RefundClaimed(campaignId, msg.sender, refundAmount, block.timestamp);
    }

    // =========================================================================
    // View Functions
    // =========================================================================

    function getEffectiveStatus(uint256 campaignId) external view returns (CampaignStatus) {
        _getCampaignStorage(campaignId);
        return _effectiveStatus(campaignId);
    }

    function getCampaign(uint256 campaignId) external view returns (Campaign memory c) {
        c = _getCampaignStorage(campaignId);
        c.status = _effectiveStatus(campaignId);
    }

    function getAllCampaigns() external view returns (Campaign[] memory list) {
        (list, ) = _getCampaignsPaginated(0, campaignCount);
    }

    function getCampaignsPaginated(uint256 offset, uint256 limit)
        external
        view
        returns (Campaign[] memory list, uint256 total)
    {
        return _getCampaignsPaginated(offset, limit);
    }

    function getCampaignMilestones(uint256 campaignId)
        external
        view
        returns (Milestone[] memory list)
    {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        list = new Milestone[](campaign.milestoneCount);
        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            list[i] = _milestones[campaignId][i];
        }
    }

    function getSnapshotWeight(
        uint256 campaignId,
        uint256 milestoneId,
        address donor
    ) external view returns (uint256) {
        Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (m.snapshotDonationId == 0) return 0;
        return _getSnapshotContribution(campaignId, donor, m.snapshotDonationId);
    }

    function getEligibleCancelWeight(uint256 campaignId, address donor)
        external
        view
        returns (uint256)
    {
        _getCampaignStorage(campaignId);
        uint256 cutoff = block.timestamp > CANCEL_HOLDING_PERIOD
            ? block.timestamp - CANCEL_HOLDING_PERIOD
            : 0;
        return _getContributionAtTimestamp(campaignId, donor, cutoff);
    }

    function getCampaignDonations(uint256 campaignId)
        external
        view
        returns (Donation[] memory)
    {
        _getCampaignStorage(campaignId);
        return _readDonations(_campaignDonationIds[campaignId]);
    }

    function getDonorDonations(address donor) external view returns (Donation[] memory) {
        return _readDonations(_donorDonationIds[donor]);
    }

    function getCampaignDonors(uint256 campaignId)
        external
        view
        returns (address[] memory donors, uint256[] memory amounts)
    {
        _getCampaignStorage(campaignId);
        donors = _campaignDonors[campaignId];
        amounts = new uint256[](donors.length);
        for (uint256 i = 0; i < donors.length; i++) {
            amounts[i] = donorContributions[campaignId][donors[i]];
        }
    }

    function getRefundableAmount(uint256 campaignId, address donor)
        external
        view
        returns (uint256)
    {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        CampaignStatus eff = _effectiveStatus(campaignId);
        bool isCompletedWithSavings = (eff == CampaignStatus.Completed &&
            campaign.raisedAmount > campaign.disbursedAmount);
        if (
            eff != CampaignStatus.Cancelled &&
            eff != CampaignStatus.Failed &&
            !isCompletedWithSavings
        ) {
            return 0;
        }
        if (hasClaimedRefund[campaignId][donor]) return 0;
        uint256 contributed = donorContributions[campaignId][donor];
        if (contributed == 0 || campaign.raisedAmount == 0) return 0;
        uint256 refundablePool = campaign.raisedAmount - campaign.disbursedAmount;
        return (refundablePool * contributed) / campaign.raisedAmount;
    }

    function verifyMilestoneProofHash(
        uint256 campaignId,
        uint256 milestoneId,
        bytes32 candidateHash,
        bool isDeliveryProof
    ) external view returns (bool) {
        Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        bytes32 storedHash = isDeliveryProof ? m.deliveryProofHash : m.requestProofHash;
        return storedHash != bytes32(0) && storedHash == candidateHash;
    }

    // =========================================================================
    // Internal Helpers
    // =========================================================================

    function _getCampaignsPaginated(uint256 offset, uint256 limit)
        internal
        view
        returns (Campaign[] memory list, uint256 total)
    {
        total = campaignCount;
        if (offset >= total || limit == 0) return (new Campaign[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        list = new Campaign[](end - offset);
        for (uint256 i = 0; i < list.length; i++) {
            uint256 id = offset + i + 1;
            Campaign memory c = _campaigns[id];
            c.status = _effectiveStatus(id);
            list[i] = c;
        }
    }

    function _readDonations(uint256[] storage ids)
        internal
        view
        returns (Donation[] memory list)
    {
        list = new Donation[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) {
            list[i] = _donations[ids[i]];
        }
    }

    function _computeMilestoneMaxBudget(uint256 campaignId, uint256 milestoneId)
        internal
        view
        returns (uint256)
    {
        Campaign storage c = _campaigns[campaignId];
        Milestone storage m = _milestones[campaignId][milestoneId];
        uint256 availableEscrow = c.raisedAmount > c.disbursedAmount
            ? c.raisedAmount - c.disbursedAmount
            : 0;
        uint256 remainingPlanned = _remainingPlannedAmount(campaignId);
        if (availableEscrow > remainingPlanned && remainingPlanned > 0) {
            if (_isLastUndisbursedMilestone(campaignId, milestoneId)) {
                return availableEscrow;
            }
            return (availableEscrow * m.amount) / remainingPlanned;
        }
        return availableEscrow < m.amount ? availableEscrow : m.amount;
    }

    function _effectiveStatus(uint256 campaignId) internal view returns (CampaignStatus) {
        Campaign storage c = _campaigns[campaignId];
        if (c.status == CampaignStatus.Active) {
            if (block.timestamp > c.deadline && c.raisedAmount < c.goalAmount) {
                return CampaignStatus.Failed;
            }
            if (
                block.timestamp > c.executionDeadline &&
                !_allMilestonesDisbursed(campaignId)
            ) {
                return CampaignStatus.Failed;
            }
        }
        return c.status;
    }

    function _handleMilestoneRejection(
        Campaign storage campaign,
        Milestone storage milestone
    ) internal {
        uint256 rejectedRound = milestone.voteRound;
        uint256 finalRejectionWeight = milestone.rejectionWeight;

        milestone.approvalWeight = 0;
        milestone.rejectionWeight = 0;
        milestone.voteDeadline = 0;
        milestone.verifierEndorsed = false;
        milestone.flagged = false;
        milestone.flagReason = "";

        emit MilestoneRejected(
            campaign.id,
            milestone.id,
            rejectedRound,
            finalRejectionWeight,
            block.timestamp
        );

        if (rejectedRound >= MAX_VOTE_ROUNDS) {
            milestone.status = MilestoneStatus.Locked;
            campaign.status = CampaignStatus.Failed;
            emit CampaignFailed(
                campaign.id,
                campaign.raisedAmount,
                campaign.goalAmount,
                block.timestamp
            );
        } else {
            milestone.status = MilestoneStatus.Locked;
            milestone.voteRound = rejectedRound + 1;
        }
    }

    function _requireActive(uint256 campaignId) internal view returns (Campaign storage c) {
        c = _getCampaignStorage(campaignId);
        CampaignStatus eff = _effectiveStatus(campaignId);
        if (eff != CampaignStatus.Active) {
            revert InvalidCampaignStatus(eff, CampaignStatus.Active);
        }
    }

    function _getSnapshotContribution(
        uint256 campaignId,
        address donor,
        uint256 snapshotDonationId
    ) internal view returns (uint256) {
        ContributionCheckpoint[] storage cps = _donorCheckpoints[campaignId][donor];
        for (uint256 i = cps.length; i > 0; i--) {
            if (cps[i - 1].donationId <= snapshotDonationId) {
                return cps[i - 1].cumulativeAmount;
            }
        }
        return 0;
    }

    function _getContributionAtTimestamp(
        uint256 campaignId,
        address donor,
        uint256 maxTimestamp
    ) internal view returns (uint256) {
        ContributionCheckpoint[] storage cps = _donorCheckpoints[campaignId][donor];
        for (uint256 i = cps.length; i > 0; i--) {
            if (cps[i - 1].timestamp <= maxTimestamp) {
                return cps[i - 1].cumulativeAmount;
            }
        }
        return 0;
    }

    function _getCampaignStorage(uint256 campaignId) internal view returns (Campaign storage) {
        if (campaignId == 0 || campaignId > campaignCount) revert InvalidCampaignId();
        return _campaigns[campaignId];
    }

    function _getMilestoneStorage(uint256 campaignId, uint256 milestoneId)
        internal
        view
        returns (Milestone storage)
    {
        Campaign storage campaign = _getCampaignStorage(campaignId);
        if (milestoneId >= campaign.milestoneCount) revert InvalidMilestoneId();
        return _milestones[campaignId][milestoneId];
    }

    function _hasActiveVotingMilestone(uint256 campaignId) internal view returns (bool) {
        Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            if (_milestones[campaignId][i].status == MilestoneStatus.Voting) return true;
        }
        return false;
    }

    function _allMilestonesDisbursed(uint256 campaignId) internal view returns (bool) {
        Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            MilestoneStatus st = _milestones[campaignId][i].status;
            if (st != MilestoneStatus.Disbursed && st != MilestoneStatus.Confirmed) {
                return false;
            }
        }
        return true;
    }

    function _isLastUndisbursedMilestone(uint256 campaignId, uint256 milestoneId)
        internal
        view
        returns (bool)
    {
        Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            if (i == milestoneId) continue;
            MilestoneStatus st = _milestones[campaignId][i].status;
            if (st != MilestoneStatus.Disbursed && st != MilestoneStatus.Confirmed) {
                return false;
            }
        }
        return true;
    }

    function _remainingPlannedAmount(uint256 campaignId) internal view returns (uint256 sum) {
        Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            MilestoneStatus st = _milestones[campaignId][i].status;
            if (st != MilestoneStatus.Disbursed && st != MilestoneStatus.Confirmed) {
                sum += _milestones[campaignId][i].amount;
            }
        }
    }
}
