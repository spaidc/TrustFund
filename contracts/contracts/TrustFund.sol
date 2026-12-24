// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {TrustFundLib, IRecipientRegistryLib} from "./TrustFundLib.sol";

/**
 * @title TrustFund (v4 — direct donor-to-recipient flow)
 * @notice Transparent charity tracking modelled on "advance -> spend -> settle with invoices":
 *         1. Donors fund a per-campaign escrow (native ETH or whitelisted ERC-20 stablecoin).
 *         2. The organizer requests a tranche with an itemized budget estimate; donors vote.
 *         3. The escrow pays the KYC-verified Recipient directly. The organizer never holds funds.
 *         4. The Recipient files an EIP-712 signed expense statement (invoices, hashed on-chain).
 *         5. An independent verifier accepts or returns it; donors can flag it while under review.
 *         6. The next tranche stays locked until the previous statement has been accepted.
 *
 *         Suppliers are not on-chain actors: they appear as seller name, tax ID and invoice number
 *         on each line of the expense statement.
 */
contract TrustFund is ReentrancyGuard, Pausable {
    // =========================================================================
    // Constants & Registry Reference
    // =========================================================================

    IRecipientRegistryLib public immutable registry;

    uint256 internal constant BPS_DENOMINATOR = 10000;
    uint256 internal constant APPROVAL_THRESHOLD_BPS = 5000;
    uint256 internal constant REJECTION_THRESHOLD_BPS = 5000;
    uint256 internal constant VETO_THRESHOLD_BPS = 2500;
    uint256 internal constant MIN_OPTIMISTIC_QUORUM_BPS = 2000;
    uint256 internal constant OPTIMISTIC_APPROVAL_THRESHOLD_BPS = 4000;
    uint256 internal constant VERIFIER_ENDORSEMENT_WEIGHT_BPS = 2000;
    uint256 internal constant MAX_VOTER_WEIGHT_BPS = 3500; // 35% anti-whale cap when >= 4 donors
    uint256 internal constant MIN_DONORS_FOR_CAP = 4;
    uint256 internal constant CANCEL_QUORUM_BPS = 6600;

    uint256 public constant VOTE_WINDOW = 7 days;
    uint256 public constant STATEMENT_WINDOW = 30 days;
    uint256 public constant STATEMENT_GRACE_PERIOD = 7 days;
    uint256 public constant REVIEW_WINDOW = 7 days;
    uint256 public constant REFUND_WINDOW = 90 days;
    uint256 public constant CANCEL_HOLDING_PERIOD = 24 hours;
    uint256 public constant FLAG_BOND = 0.01 ether;
    uint256 public constant FLAG_COOLDOWN = 24 hours;
    uint256 internal constant MAX_EXTENSION_DURATION = 30 days;
    uint256 public constant MIN_DONATION = 0.001 ether;

    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256(
            "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
        );
    bytes32 private constant EIP712_NAME_HASH = keccak256("TrustFund");
    bytes32 private constant EIP712_VERSION_HASH = keccak256("4.0");

    // =========================================================================
    // Structs
    // =========================================================================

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
    error EmptyInput();
    error StringTooLong(uint256 length, uint256 maxLength);
    error InvalidAmount();
    error TokenNotAllowed(address token);
    error InvalidAssetPath();
    error RequestedAmountExceedsCap(uint256 requested, uint256 maxAllowed);
    error InvalidDeadline();
    error InvalidExecutionDuration();
    error InvalidExtensionDuration();
    error DeadlineAlreadyExtended();
    error GoalAlreadyMet();
    error GoalNotYetMet();
    error InvalidMilestoneCount();
    error MilestoneSumMismatch(uint256 milestoneSum, uint256 goalAmount);
    error RecipientNotVerified(address recipient);
    error RecipientConsentPending(uint256 milestoneId);
    error AlreadyAccepted();
    error SelfDealingNotAllowed();
    error SameAttestorNotAllowed(address attestor);
    error InvalidCampaignStatus(
        TrustFundLib.CampaignStatus current,
        TrustFundLib.CampaignStatus expected
    );
    error InvalidMilestoneStatus(
        TrustFundLib.MilestoneStatus current,
        TrustFundLib.MilestoneStatus expected
    );
    error AnotherMilestoneVoting();
    error PreviousMilestoneNotSettled(uint256 milestoneId);
    error MilestoneUnderDispute();
    error MilestoneAlreadyFlagged();
    error MilestoneNotFlagged();
    error InvalidFlagBond(uint256 requiredBond);
    error FlagCooldownActive(uint256 availableAt);
    error SignatureExpired();
    error InvalidPartySignature(address expected, address recovered);
    error GracePeriodNotElapsed(uint256 finalizeAt);
    error SpentAmountInvalid(uint256 spent, uint256 disbursed);
    error ReviewWindowStillOpen(uint256 closesAt);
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
    error StatementNotOverdue();
    error OverdueAlreadyFlagged();
    error RefundNotAvailable();
    error RefundWindowClosed(uint256 closedAt);
    error RefundWindowNotClosed(uint256 closesAt);
    error DustAlreadySwept();
    error RefundAlreadyClaimed();
    error NothingToRefund();
    error TransferFailed();

    // =========================================================================
    // State Variables
    // =========================================================================

    uint256 public campaignCount;
    uint256 public donationCount;

    mapping(uint256 => TrustFundLib.Campaign) private _campaigns;
    mapping(uint256 => TrustFundLib.CampaignMeta) private _campaignMeta;
    mapping(uint256 => mapping(uint256 => TrustFundLib.Milestone)) private _milestones;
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

    TrustFundLib.DisputeStore private _disputes;

    // =========================================================================
    // Events
    // =========================================================================

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed organizer,
        string title,
        address token,
        uint256 goalAmount,
        uint256 deadline,
        uint256 executionDeadline,
        uint256 milestoneCount
    );
    event MilestoneAssignmentAccepted(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
        uint256 timestamp
    );
    event MilestoneAssignmentDeclined(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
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
        address indexed recipient,
        uint256 amount,
        uint256 statementDeadline,
        uint256 timestamp
    );
    event StatementSubmitted(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
        uint256 statementRound,
        uint256 spentAmount,
        string statementCID,
        bytes32 statementHash,
        uint256 reviewDeadline,
        uint256 timestamp
    );
    event StatementAccepted(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed acceptedBy,
        uint256 spentAmount,
        bool afterReviewWindow,
        string note,
        uint256 timestamp
    );
    event StatementReturned(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed verifier,
        uint256 newDeadline,
        string reason,
        uint256 timestamp
    );
    event StatementOverdueFlagged(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
        address flaggedBy,
        uint256 timestamp
    );
    event MilestoneUnconfirmed(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
        uint256 timestamp
    );
    event RefundClaimed(
        uint256 indexed campaignId,
        address indexed donor,
        uint256 amount,
        uint256 timestamp
    );
    event UnclaimedFundsSwept(
        uint256 indexed campaignId,
        address indexed treasury,
        address token,
        uint256 amount,
        uint256 timestamp
    );
    event ForfeitedBondsWithdrawn(address indexed to, uint256 amount);

    // =========================================================================
    // Modifiers & Constructor
    // =========================================================================

    modifier onlyAdmin() {
        if (!registry.isAdmin(msg.sender)) revert Unauthorized();
        _;
    }

    modifier onlyPauser() {
        if (!registry.isPauser(msg.sender)) revert Unauthorized();
        _;
    }

    modifier onlyInvoiceVerifier() {
        if (!registry.isInvoiceVerifier(msg.sender)) revert Unauthorized();
        _;
    }

    constructor(address registryAddress) {
        if (registryAddress == address(0)) revert EmptyInput();
        registry = IRecipientRegistryLib(registryAddress);
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    EIP712_DOMAIN_TYPEHASH,
                    EIP712_NAME_HASH,
                    EIP712_VERSION_HASH,
                    block.chainid,
                    address(this)
                )
            );
    }

    // =========================================================================
    // Admin / Pauser / Invoice Verifier Controls
    // =========================================================================

    function pause() external onlyPauser {
        _pause();
    }

    function unpause() external onlyPauser {
        _unpause();
    }

    function withdrawForfeitedBonds(address payable to) external onlyAdmin nonReentrant {
        if (to == address(0)) revert EmptyInput();
        uint256 amount = _disputes.forfeitedBonds;
        if (amount == 0) revert NothingToRefund();
        _disputes.forfeitedBonds = 0;
        TrustFundLib.transferAsset(address(0), to, amount);
        emit ForfeitedBondsWithdrawn(to, amount);
    }

    function sweepUnclaimedAndDust(uint256 campaignId, address payable treasury)
        external
        onlyAdmin
        nonReentrant
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.sweepUnclaimedAndDust(
            campaign,
            _campaignMeta[campaignId],
            _effectiveStatus(campaignId),
            treasury
        );
    }

    function claimFlagBondRefund() external nonReentrant {
        uint256 amount = _disputes.claimableBonds[msg.sender];
        if (amount == 0) revert NothingToRefund();
        _disputes.claimableBonds[msg.sender] = 0;
        TrustFundLib.transferAsset(address(0), payable(msg.sender), amount);
    }

    function approveCampaign(
        uint256 campaignId,
        string calldata dueDiligenceCID,
        bytes32 dueDiligenceHash
    ) external onlyInvoiceVerifier whenNotPaused {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.approveCampaign(
            campaign,
            _milestones[campaignId],
            address(registry),
            dueDiligenceCID,
            dueDiligenceHash
        );
    }

    function cancelCampaign(uint256 campaignId, string calldata reason)
        external
        onlyInvoiceVerifier
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.CampaignStatus eff = _effectiveStatus(campaignId);
        if (
            eff != TrustFundLib.CampaignStatus.Pending &&
            eff != TrustFundLib.CampaignStatus.Active
        ) {
            revert InvalidCampaignStatus(eff, TrustFundLib.CampaignStatus.Active);
        }
        if (bytes(reason).length == 0) revert EmptyInput();
        TrustFundLib.checkLen(reason, 512);

        campaign.status = TrustFundLib.CampaignStatus.Cancelled;
        campaign.cancelReason = reason;
        if (_campaignMeta[campaignId].refundOpenedAt == 0) {
            _campaignMeta[campaignId].refundOpenedAt = block.timestamp;
        }
        emit CampaignCancelled(campaignId, msg.sender, reason, block.timestamp);
    }

    function verifierEndorseMilestone(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        _requireActive(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != TrustFundLib.MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, TrustFundLib.MilestoneStatus.Voting);
        }
        TrustFundLib.requireIndependentReviewer(
            address(registry),
            milestone.recipient,
            msg.sender
        );
        TrustFundLib.requireActiveRecipient(address(registry), milestone.recipient);

        milestone.verifierEndorsed = true;
        emit MilestoneEndorsedByVerifier(
            campaignId,
            milestoneId,
            msg.sender,
            milestone.voteRound,
            block.timestamp
        );
    }

    function resolveFlag(
        uint256 campaignId,
        uint256 milestoneId,
        bool dismissFlag,
        string calldata resolutionNote
    ) external onlyInvoiceVerifier whenNotPaused nonReentrant {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.resolveFlag(
            _disputes,
            campaign,
            _campaignMeta[campaignId],
            milestone,
            address(registry),
            dismissFlag,
            resolutionNote
        );
    }

    // =========================================================================
    // Campaign Creation, Recipient Consent & Deadline Extension
    // =========================================================================

    function createCampaign(
        string calldata organizerName,
        string calldata title,
        string calldata description,
        string calldata category,
        string calldata metadataCID,
        address token,
        uint256 goalAmount,
        uint256 durationSeconds,
        uint256 executionDurationSeconds,
        TrustFundLib.MilestoneInput[] calldata milestonesInput
    ) external whenNotPaused returns (uint256 campaignId) {
        campaignId = ++campaignCount;
        TrustFundLib.createCampaign(
            _campaigns,
            _milestones,
            address(registry),
            campaignId,
            organizerName,
            title,
            description,
            category,
            metadataCID,
            token,
            goalAmount,
            durationSeconds,
            executionDurationSeconds,
            milestonesInput
        );
    }

    function acceptMilestoneAssignment(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != TrustFundLib.CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, TrustFundLib.CampaignStatus.Pending);
        }
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (msg.sender != m.recipient) revert Unauthorized();
        if (m.recipientAccepted) revert AlreadyAccepted();

        m.recipientAccepted = true;
        emit MilestoneAssignmentAccepted(campaignId, milestoneId, msg.sender, block.timestamp);
    }

    /**
     * @notice Gasless consent: a Recipient with 0 ETH signs EIP-712 MilestoneConsent
     *         off-chain and any relayer/paymaster submits it on-chain.
     */
    function acceptMilestoneAssignmentBySig(
        uint256 campaignId,
        uint256 milestoneId,
        uint256 sigDeadline,
        bytes calldata recipientSignature
    ) external whenNotPaused {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.acceptMilestoneAssignmentBySig(
            campaign,
            m,
            DOMAIN_SEPARATOR(),
            sigDeadline,
            recipientSignature
        );
    }

    function declineMilestoneAssignment(
        uint256 campaignId,
        uint256 milestoneId,
        string calldata reason
    ) external whenNotPaused {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != TrustFundLib.CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, TrustFundLib.CampaignStatus.Pending);
        }
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (msg.sender != m.recipient) revert Unauthorized();
        if (bytes(reason).length == 0) revert EmptyInput();
        TrustFundLib.checkLen(reason, 512);

        campaign.status = TrustFundLib.CampaignStatus.Cancelled;
        campaign.cancelReason = reason;
        if (_campaignMeta[campaignId].refundOpenedAt == 0) {
            _campaignMeta[campaignId].refundOpenedAt = block.timestamp;
        }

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
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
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
    // Dual-Asset Donations (ETH & ERC-20 Stablecoin) + Governance
    // =========================================================================

    function donate(uint256 campaignId, string calldata message)
        external
        payable
        whenNotPaused
        returns (uint256 donationId)
    {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        if (campaign.token != address(0)) revert InvalidAssetPath();
        return _recordDonation(campaign, campaignId, msg.value, message);
    }

    function donateToken(uint256 campaignId, uint256 amount, string calldata message)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 donationId)
    {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        if (campaign.token == address(0)) revert InvalidAssetPath();
        if (amount == 0) revert InvalidAmount();
        uint256 received = TrustFundLib.pullERC20(campaign.token, msg.sender, amount);
        return _recordDonation(campaign, campaignId, received, message);
    }

    function _recordDonation(
        TrustFundLib.Campaign storage campaign,
        uint256 campaignId,
        uint256 amount,
        string calldata message
    ) internal returns (uint256 donationId) {
        if (block.timestamp > campaign.deadline) revert CampaignExpired();
        uint256 minAmt = registry.getTokenMinDonation(campaign.token);
        if (amount < minAmt) revert DonationBelowMinimum(minAmt);
        if (_allMilestonesDisbursed(campaignId)) revert AllMilestonesAlreadyDisbursed();
        TrustFundLib.checkLen(message, 160);

        if (donorContributions[campaignId][msg.sender] == 0) {
            _campaignDonors[campaignId].push(msg.sender);
            campaign.donorCount++;
        }

        uint256 newContribution = donorContributions[campaignId][msg.sender] + amount;
        donorContributions[campaignId][msg.sender] = newContribution;
        campaign.raisedAmount += amount;

        donationId = ++donationCount;
        _donations[donationId] = Donation({
            donationId: donationId,
            campaignId: campaignId,
            donor: msg.sender,
            amount: amount,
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

        // N7: Permanently pin governance snapshot at the exact donation that first reaches 100% goal
        TrustFundLib.CampaignMeta storage meta = _campaignMeta[campaignId];
        if (meta.goalReachedDonationId == 0 && campaign.raisedAmount >= campaign.goalAmount) {
            meta.goalReachedDonationId = donationId;
            meta.goalReachedRaised = campaign.raisedAmount;
            meta.goalReachedDonorCount = campaign.donorCount;
        }

        emit DonationReceived(
            donationId,
            campaignId,
            msg.sender,
            amount,
            message,
            block.timestamp
        );
    }

    function voteToCancel(uint256 campaignId) external whenNotPaused {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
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
            campaign.status = TrustFundLib.CampaignStatus.Cancelled;
            campaign.cancelReason = "Cancelled by Donor Supermajority";
            if (_campaignMeta[campaignId].refundOpenedAt == 0) {
                _campaignMeta[campaignId].refundOpenedAt = block.timestamp;
            }
            emit CampaignCancelled(
                campaignId,
                msg.sender,
                campaign.cancelReason,
                block.timestamp
            );
        }
    }

    function flagMilestone(
        uint256 campaignId,
        uint256 milestoneId,
        string calldata reason
    ) external payable whenNotPaused {
        _getCampaignStorage(campaignId);
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.flagMilestone(
            _disputes,
            m,
            campaignId,
            milestoneId,
            donorContributions[campaignId][msg.sender],
            reason
        );
    }

    // =========================================================================
    // Milestone Governance, Expense Statements & Overdue Exit
    // =========================================================================

    function requestMilestoneRelease(
        uint256 campaignId,
        uint256 milestoneId,
        uint256 requestedAmount,
        string calldata proofCID,
        bytes32 proofHash
    ) external whenNotPaused {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.requestMilestoneRelease(
            campaign,
            _campaignMeta[campaignId],
            _milestones[campaignId],
            address(registry),
            donationCount,
            milestoneId,
            requestedAmount,
            proofCID,
            proofHash
        );
    }

    function voteMilestone(
        uint256 campaignId,
        uint256 milestoneId,
        bool approve
    ) external whenNotPaused {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != TrustFundLib.MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, TrustFundLib.MilestoneStatus.Voting);
        }
        if (block.timestamp > milestone.voteDeadline) revert VotingWindowEnded();

        uint256 weight = _effectiveVoterWeight(campaignId, milestone, msg.sender);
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
            milestone.status = TrustFundLib.MilestoneStatus.Approved;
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
            TrustFundLib.handleMilestoneRejection(campaign, _campaignMeta[campaignId], milestone);
        }
    }

    function finalizeMilestoneVote(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != TrustFundLib.MilestoneStatus.Voting) {
            revert InvalidMilestoneStatus(milestone.status, TrustFundLib.MilestoneStatus.Voting);
        }
        if (block.timestamp <= milestone.voteDeadline) revert VotingWindowStillOpen();
        if (milestone.flagged) revert MilestoneUnderDispute();

        uint256 donorTurnout = milestone.approvalWeight + milestone.rejectionWeight;
        bool hasMinDonorQuorum = donorTurnout * BPS_DENOMINATOR >=
            milestone.snapshotRaised * MIN_OPTIMISTIC_QUORUM_BPS;

        uint256 endorsementBonus = milestone.verifierEndorsed
            ? (milestone.snapshotRaised * VERIFIER_ENDORSEMENT_WEIGHT_BPS) / BPS_DENOMINATOR
            : 0;
        uint256 effectiveApproval = milestone.approvalWeight + endorsementBonus;
        bool meetsOptimisticApproval = effectiveApproval * BPS_DENOMINATOR >=
            milestone.snapshotRaised * OPTIMISTIC_APPROVAL_THRESHOLD_BPS;

        bool vetoed = (milestone.rejectionWeight * BPS_DENOMINATOR >=
            milestone.snapshotRaised * VETO_THRESHOLD_BPS) ||
            (milestone.rejectionWeight > milestone.approvalWeight) ||
            milestone.approvalWeight == 0;

        if (vetoed || !hasMinDonorQuorum || !meetsOptimisticApproval) {
            TrustFundLib.handleMilestoneRejection(campaign, _campaignMeta[campaignId], milestone);
        } else {
            milestone.status = TrustFundLib.MilestoneStatus.Approved;
            emit MilestoneApproved(
                campaignId,
                milestoneId,
                milestone.approvalWeight,
                true,
                block.timestamp
            );
        }
    }

    function releaseMilestoneFunds(uint256 campaignId, uint256 milestoneId)
        external
        nonReentrant
        whenNotPaused
    {
        TrustFundLib.Campaign storage campaign = _requireActive(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.releaseMilestoneFunds(
            campaign,
            milestone,
            address(registry),
            STATEMENT_WINDOW
        );
    }

    function submitStatement(
        uint256 campaignId,
        uint256 milestoneId,
        uint256 spentAmount,
        string calldata statementCID,
        bytes32 statementHash,
        uint256 sigDeadline,
        bytes calldata recipientSignature
    ) external whenNotPaused {
        TrustFundLib.submitStatement(
            _getCampaignStorage(campaignId),
            _getMilestoneStorage(campaignId, milestoneId),
            DOMAIN_SEPARATOR(),
            spentAmount,
            statementCID,
            statementHash,
            sigDeadline,
            recipientSignature
        );
    }

    function reviewStatement(
        uint256 campaignId,
        uint256 milestoneId,
        bool accept,
        string calldata note
    ) external whenNotPaused {
        _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.reviewStatement(
            _campaigns[campaignId],
            _campaignMeta[campaignId],
            _milestones[campaignId],
            address(registry),
            milestoneId,
            accept,
            note
        );
    }

    function finalizeStatement(uint256 campaignId, uint256 milestoneId) external whenNotPaused {
        _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.finalizeStatement(
            _campaigns[campaignId],
            _campaignMeta[campaignId],
            _milestones[campaignId],
            milestoneId
        );
    }

    function flagOverdueStatement(uint256 campaignId, uint256 milestoneId) external whenNotPaused {
        _getCampaignStorage(campaignId);
        if (
            !registry.isInvoiceVerifier(msg.sender) &&
            donorContributions[campaignId][msg.sender] == 0
        ) {
            revert Unauthorized();
        }

        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        if (milestone.status != TrustFundLib.MilestoneStatus.Disbursed) {
            revert InvalidMilestoneStatus(milestone.status, TrustFundLib.MilestoneStatus.Disbursed);
        }
        if (milestone.overdueFlagged) revert OverdueAlreadyFlagged();
        if (
            milestone.statementDeadline == 0 ||
            block.timestamp <= milestone.statementDeadline
        ) {
            revert StatementNotOverdue();
        }

        milestone.overdueFlagged = true;
        milestone.status = TrustFundLib.MilestoneStatus.Disputed;
        registry.suspendByProtocol(milestone.recipient, "Overdue expense statement");

        emit StatementOverdueFlagged(
            campaignId,
            milestoneId,
            milestone.recipient,
            msg.sender,
            block.timestamp
        );
    }

    function finalizeOverdueMilestone(uint256 campaignId, uint256 milestoneId)
        external
        whenNotPaused
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.Milestone storage milestone = _getMilestoneStorage(campaignId, milestoneId);
        TrustFundLib.finalizeOverdueMilestone(
            campaign,
            _campaignMeta[campaignId],
            milestone,
            address(registry)
        );
    }

    // =========================================================================
    // Refunds (90-Day Window + Unspent Savings / Overfunding Surplus)
    // =========================================================================

    function finalizeExpiredCampaign(uint256 campaignId) public {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        if (campaign.status != TrustFundLib.CampaignStatus.Active) {
            revert InvalidCampaignStatus(campaign.status, TrustFundLib.CampaignStatus.Active);
        }
        if (_effectiveStatus(campaignId) != TrustFundLib.CampaignStatus.Failed) {
            revert CampaignNotExpired();
        }
        campaign.status = TrustFundLib.CampaignStatus.Failed;
        if (_campaignMeta[campaignId].refundOpenedAt == 0) {
            _campaignMeta[campaignId].refundOpenedAt = block.timestamp > campaign.deadline &&
                campaign.raisedAmount < campaign.goalAmount
                ? campaign.deadline
                : campaign.executionDeadline;
        }
        emit CampaignFailed(
            campaignId,
            campaign.raisedAmount,
            campaign.goalAmount,
            block.timestamp
        );
    }

    function claimRefund(uint256 campaignId) external nonReentrant {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.CampaignMeta storage meta = _campaignMeta[campaignId];

        if (
            campaign.status == TrustFundLib.CampaignStatus.Active &&
            _effectiveStatus(campaignId) == TrustFundLib.CampaignStatus.Failed
        ) {
            campaign.status = TrustFundLib.CampaignStatus.Failed;
            if (meta.refundOpenedAt == 0) {
                meta.refundOpenedAt = block.timestamp > campaign.deadline &&
                    campaign.raisedAmount < campaign.goalAmount
                    ? campaign.deadline
                    : campaign.executionDeadline;
            }
            emit CampaignFailed(
                campaignId,
                campaign.raisedAmount,
                campaign.goalAmount,
                block.timestamp
            );
        }

        bool isCompletedWithSavings = (campaign.status == TrustFundLib.CampaignStatus.Completed &&
            campaign.raisedAmount > campaign.disbursedAmount);

        if (
            campaign.status != TrustFundLib.CampaignStatus.Cancelled &&
            campaign.status != TrustFundLib.CampaignStatus.Failed &&
            !isCompletedWithSavings
        ) {
            revert RefundNotAvailable();
        }

        uint256 deadline = _refundDeadline(campaignId);
        if (meta.dustSwept || (deadline > 0 && block.timestamp > deadline)) {
            revert RefundWindowClosed(deadline);
        }

        if (hasClaimedRefund[campaignId][msg.sender]) revert RefundAlreadyClaimed();

        uint256 contributed = donorContributions[campaignId][msg.sender];
        if (contributed == 0) revert NotACampaignDonor();

        uint256 refundablePool = campaign.raisedAmount - campaign.disbursedAmount;
        if (refundablePool == 0) revert NothingToRefund();

        uint256 refundAmount = (refundablePool * contributed) / campaign.raisedAmount;
        if (refundAmount == 0) revert NothingToRefund();

        hasClaimedRefund[campaignId][msg.sender] = true;
        meta.claimedRefundCount++;
        campaign.refundedAmount += refundAmount;

        TrustFundLib.transferAsset(campaign.token, payable(msg.sender), refundAmount);

        emit RefundClaimed(campaignId, msg.sender, refundAmount, block.timestamp);
    }

    // =========================================================================
    // View Functions (All Array Views Have Paginated Endpoints)
    // =========================================================================

    function getCampaignMeta(uint256 campaignId)
        external
        view
        returns (TrustFundLib.CampaignMeta memory meta, uint256 refundDeadline)
    {
        _getCampaignStorage(campaignId);
        meta = _campaignMeta[campaignId];
        refundDeadline = _refundDeadline(campaignId);
    }

    function getMilestoneDisputeInfo(uint256 campaignId, uint256 milestoneId)
        external
        view
        returns (
            address flagger,
            uint256 bond,
            uint256 lastResolvedAt,
            uint256 nextFlagAvailableAt
        )
    {
        flagger = _disputes.flagger[campaignId][milestoneId];
        bond = _disputes.flagBond[campaignId][milestoneId];
        lastResolvedAt = _disputes.lastFlagResolvedAt[campaignId][milestoneId];
        nextFlagAvailableAt = lastResolvedAt == 0 ? 0 : lastResolvedAt + FLAG_COOLDOWN;
    }

    function forfeitedFlagBonds() external view returns (uint256) {
        return _disputes.forfeitedBonds;
    }

    function claimableFlagBonds(address donor) external view returns (uint256) {
        return _disputes.claimableBonds[donor];
    }

    function getEffectiveStatus(uint256 campaignId)
        external
        view
        returns (TrustFundLib.CampaignStatus)
    {
        _getCampaignStorage(campaignId);
        return _effectiveStatus(campaignId);
    }

    function getCampaign(uint256 campaignId)
        external
        view
        returns (TrustFundLib.Campaign memory c)
    {
        c = _getCampaignStorage(campaignId);
        c.status = _effectiveStatus(campaignId);
    }

    function getAllCampaigns() external view returns (TrustFundLib.Campaign[] memory list) {
        (list, ) = _getCampaignsPaginated(0, campaignCount);
    }

    function getCampaignsPaginated(uint256 offset, uint256 limit)
        external
        view
        returns (TrustFundLib.Campaign[] memory list, uint256 total)
    {
        return _getCampaignsPaginated(offset, limit);
    }

    function getCampaignMilestones(uint256 campaignId)
        external
        view
        returns (TrustFundLib.Milestone[] memory list)
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        list = new TrustFundLib.Milestone[](campaign.milestoneCount);
        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            list[i] = _milestones[campaignId][i];
        }
    }

    function getSnapshotWeight(
        uint256 campaignId,
        uint256 milestoneId,
        address donor
    ) external view returns (uint256) {
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        if (m.snapshotDonationId == 0) return 0;
        return _effectiveVoterWeight(campaignId, m, donor);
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
        returns (Donation[] memory list)
    {
        _getCampaignStorage(campaignId);
        (list, ) = _readDonationsPaginated(
            _campaignDonationIds[campaignId],
            0,
            _campaignDonationIds[campaignId].length
        );
    }

    function getCampaignDonationsPaginated(uint256 campaignId, uint256 offset, uint256 limit)
        external
        view
        returns (Donation[] memory list, uint256 total)
    {
        _getCampaignStorage(campaignId);
        return _readDonationsPaginated(_campaignDonationIds[campaignId], offset, limit);
    }

    function getDonorDonations(address donor) external view returns (Donation[] memory list) {
        (list, ) = _readDonationsPaginated(
            _donorDonationIds[donor],
            0,
            _donorDonationIds[donor].length
        );
    }

    function getDonorDonationsPaginated(address donor, uint256 offset, uint256 limit)
        external
        view
        returns (Donation[] memory list, uint256 total)
    {
        return _readDonationsPaginated(_donorDonationIds[donor], offset, limit);
    }

    function getCampaignDonors(uint256 campaignId)
        external
        view
        returns (address[] memory donors, uint256[] memory amounts)
    {
        _getCampaignStorage(campaignId);
        (donors, amounts, ) = _getDonorsPaginated(
            campaignId,
            0,
            _campaignDonors[campaignId].length
        );
    }

    function getCampaignDonorsPaginated(uint256 campaignId, uint256 offset, uint256 limit)
        external
        view
        returns (address[] memory donors, uint256[] memory amounts, uint256 total)
    {
        _getCampaignStorage(campaignId);
        return _getDonorsPaginated(campaignId, offset, limit);
    }

    function getRefundableAmount(uint256 campaignId, address donor)
        external
        view
        returns (uint256)
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        TrustFundLib.CampaignMeta storage meta = _campaignMeta[campaignId];
        if (meta.dustSwept) return 0;

        TrustFundLib.CampaignStatus eff = _effectiveStatus(campaignId);
        bool isCompletedWithSavings = (eff == TrustFundLib.CampaignStatus.Completed &&
            campaign.raisedAmount > campaign.disbursedAmount);
        if (
            eff != TrustFundLib.CampaignStatus.Cancelled &&
            eff != TrustFundLib.CampaignStatus.Failed &&
            !isCompletedWithSavings
        ) {
            return 0;
        }
        uint256 deadline = _refundDeadline(campaignId);
        if (deadline > 0 && block.timestamp > deadline) return 0;

        if (hasClaimedRefund[campaignId][donor]) return 0;
        uint256 contributed = donorContributions[campaignId][donor];
        if (contributed == 0 || campaign.raisedAmount == 0) return 0;
        uint256 refundablePool = campaign.raisedAmount - campaign.disbursedAmount;
        return (refundablePool * contributed) / campaign.raisedAmount;
    }

    function getMilestoneMaxBudget(uint256 campaignId, uint256 milestoneId)
        external
        view
        returns (uint256)
    {
        TrustFundLib.Campaign storage c = _getCampaignStorage(campaignId);
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        uint256 availableEscrow = c.raisedAmount > c.disbursedAmount
            ? c.raisedAmount - c.disbursedAmount
            : 0;
        return availableEscrow < m.amount ? availableEscrow : m.amount;
    }

    function verifyMilestoneProofHash(
        uint256 campaignId,
        uint256 milestoneId,
        bytes32 candidateHash,
        bool isStatement
    ) external view returns (bool) {
        TrustFundLib.Milestone storage m = _getMilestoneStorage(campaignId, milestoneId);
        bytes32 storedHash = isStatement ? m.statementHash : m.requestProofHash;
        return storedHash != bytes32(0) && storedHash == candidateHash;
    }

    // =========================================================================
    // Internal Helpers (O(log n) Binary Search & Pagination)
    // =========================================================================

    function _effectiveVoterWeight(
        uint256 campaignId,
        TrustFundLib.Milestone storage m,
        address donor
    ) internal view returns (uint256 weight) {
        weight = _getSnapshotContribution(campaignId, donor, m.snapshotDonationId);
        if (weight == 0) return 0;
        if (_campaignMeta[campaignId].goalReachedDonorCount >= MIN_DONORS_FOR_CAP) {
            uint256 maxWeight = (m.snapshotRaised * MAX_VOTER_WEIGHT_BPS) / BPS_DENOMINATOR;
            if (weight > maxWeight) weight = maxWeight;
        }
    }

    function _refundDeadline(uint256 campaignId) internal view returns (uint256) {
        TrustFundLib.Campaign storage c = _campaigns[campaignId];
        uint256 openedAt = _campaignMeta[campaignId].refundOpenedAt;
        if (openedAt > 0) return openedAt + REFUND_WINDOW;
        if (_effectiveStatus(campaignId) == TrustFundLib.CampaignStatus.Failed) {
            uint256 lazyOpened = block.timestamp > c.deadline && c.raisedAmount < c.goalAmount
                ? c.deadline
                : c.executionDeadline;
            return lazyOpened + REFUND_WINDOW;
        }
        return 0;
    }

    function _getCampaignsPaginated(uint256 offset, uint256 limit)
        internal
        view
        returns (TrustFundLib.Campaign[] memory list, uint256 total)
    {
        total = campaignCount;
        if (offset >= total || limit == 0) return (new TrustFundLib.Campaign[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        list = new TrustFundLib.Campaign[](end - offset);
        for (uint256 i = 0; i < list.length; i++) {
            uint256 id = offset + i + 1;
            TrustFundLib.Campaign memory c = _campaigns[id];
            c.status = _effectiveStatus(id);
            list[i] = c;
        }
    }

    function _readDonationsPaginated(uint256[] storage ids, uint256 offset, uint256 limit)
        internal
        view
        returns (Donation[] memory list, uint256 total)
    {
        total = ids.length;
        if (offset >= total || limit == 0) return (new Donation[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        list = new Donation[](end - offset);
        for (uint256 i = 0; i < list.length; i++) {
            list[i] = _donations[ids[offset + i]];
        }
    }

    function _getDonorsPaginated(uint256 campaignId, uint256 offset, uint256 limit)
        internal
        view
        returns (address[] memory donors, uint256[] memory amounts, uint256 total)
    {
        address[] storage all = _campaignDonors[campaignId];
        total = all.length;
        if (offset >= total || limit == 0) {
            return (new address[](0), new uint256[](0), total);
        }
        uint256 end = offset + limit;
        if (end > total) end = total;
        uint256 len = end - offset;
        donors = new address[](len);
        amounts = new uint256[](len);
        for (uint256 i = 0; i < len; i++) {
            address d = all[offset + i];
            donors[i] = d;
            amounts[i] = donorContributions[campaignId][d];
        }
    }

    function _effectiveStatus(uint256 campaignId)
        internal
        view
        returns (TrustFundLib.CampaignStatus)
    {
        TrustFundLib.Campaign storage c = _campaigns[campaignId];
        if (c.status == TrustFundLib.CampaignStatus.Active) {
            if (block.timestamp > c.deadline && c.raisedAmount < c.goalAmount) {
                return TrustFundLib.CampaignStatus.Failed;
            }
            if (
                block.timestamp > c.executionDeadline &&
                !_allMilestonesSettledOrInGrace(campaignId)
            ) {
                return TrustFundLib.CampaignStatus.Failed;
            }
        }
        return c.status;
    }

    function _requireActive(uint256 campaignId)
        internal
        view
        returns (TrustFundLib.Campaign storage c)
    {
        c = _getCampaignStorage(campaignId);
        TrustFundLib.CampaignStatus eff = _effectiveStatus(campaignId);
        if (eff != TrustFundLib.CampaignStatus.Active) {
            revert InvalidCampaignStatus(eff, TrustFundLib.CampaignStatus.Active);
        }
    }

    // N9: O(log n) binary search on sorted checkpoint donationId
    function _getSnapshotContribution(
        uint256 campaignId,
        address donor,
        uint256 snapshotDonationId
    ) internal view returns (uint256) {
        ContributionCheckpoint[] storage cps = _donorCheckpoints[campaignId][donor];
        uint256 len = cps.length;
        if (len == 0 || cps[0].donationId > snapshotDonationId) return 0;
        uint256 lo = 0;
        uint256 hi = len;
        while (lo < hi) {
            uint256 mid = (lo + hi) >> 1;
            if (cps[mid].donationId <= snapshotDonationId) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        return cps[lo - 1].cumulativeAmount;
    }

    // N9: O(log n) binary search on sorted checkpoint timestamp
    function _getContributionAtTimestamp(
        uint256 campaignId,
        address donor,
        uint256 maxTimestamp
    ) internal view returns (uint256) {
        ContributionCheckpoint[] storage cps = _donorCheckpoints[campaignId][donor];
        uint256 len = cps.length;
        if (len == 0 || cps[0].timestamp > maxTimestamp) return 0;
        uint256 lo = 0;
        uint256 hi = len;
        while (lo < hi) {
            uint256 mid = (lo + hi) >> 1;
            if (cps[mid].timestamp <= maxTimestamp) {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        return cps[lo - 1].cumulativeAmount;
    }

    function _getCampaignStorage(uint256 campaignId)
        internal
        view
        returns (TrustFundLib.Campaign storage)
    {
        if (campaignId == 0 || campaignId > campaignCount) revert InvalidCampaignId();
        return _campaigns[campaignId];
    }

    function _getMilestoneStorage(uint256 campaignId, uint256 milestoneId)
        internal
        view
        returns (TrustFundLib.Milestone storage)
    {
        TrustFundLib.Campaign storage campaign = _getCampaignStorage(campaignId);
        if (milestoneId >= campaign.milestoneCount) revert InvalidMilestoneId();
        return _milestones[campaignId][milestoneId];
    }

    function _allMilestonesDisbursed(uint256 campaignId) internal view returns (bool) {
        TrustFundLib.Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            TrustFundLib.MilestoneStatus st = _milestones[campaignId][i].status;
            if (
                st != TrustFundLib.MilestoneStatus.Disbursed &&
                st != TrustFundLib.MilestoneStatus.Reported &&
                st != TrustFundLib.MilestoneStatus.Confirmed &&
                st != TrustFundLib.MilestoneStatus.Disputed &&
                st != TrustFundLib.MilestoneStatus.Unconfirmed
            ) {
                return false;
            }
        }
        return true;
    }

    function _allMilestonesSettledOrInGrace(uint256 campaignId) internal view returns (bool) {
        TrustFundLib.Campaign storage c = _campaigns[campaignId];
        for (uint256 i = 0; i < c.milestoneCount; i++) {
            TrustFundLib.Milestone storage m = _milestones[campaignId][i];
            if (
                m.status == TrustFundLib.MilestoneStatus.Confirmed ||
                m.status == TrustFundLib.MilestoneStatus.Reported
            ) continue;
            if (
                m.status == TrustFundLib.MilestoneStatus.Disbursed &&
                block.timestamp <= m.statementDeadline + STATEMENT_GRACE_PERIOD
            ) {
                continue;
            }
            return false;
        }
        return true;
    }
}
