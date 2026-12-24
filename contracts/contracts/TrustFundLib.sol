// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IRecipientRegistryLib {
    function isInvoiceVerifier(address account) external view returns (bool);
    function isPauser(address account) external view returns (bool);
    function isAdmin(address account) external view returns (bool);
    function isAllowedToken(address token) external view returns (bool);
    function getTokenMinDonation(address token) external view returns (uint256);
    function getRecipientStatus(address wallet)
        external
        view
        returns (bool active, address verifiedBy);
    function suspendByProtocol(address wallet, string calldata reason) external;
}

library TrustFundLib {
    using SafeERC20 for IERC20;

    uint256 internal constant MIN_EXECUTION_DURATION = 30 days;
    uint256 internal constant MAX_EXECUTION_DURATION = 365 days;
    uint256 internal constant MAX_DURATION = 365 days;
    uint256 internal constant MAX_MILESTONES = 10;
    uint256 internal constant MAX_VOTE_ROUNDS = 3;
    uint256 internal constant VOTE_WINDOW = 7 days;
    uint256 internal constant STATEMENT_GRACE_PERIOD = 7 days;
    uint256 internal constant REVIEW_WINDOW = 7 days;
    uint256 internal constant REFUND_WINDOW = 90 days;
    uint256 internal constant FLAG_BOND = 0.01 ether;
    uint256 internal constant FLAG_COOLDOWN = 24 hours;

    uint256 internal constant MAX_SHORT_STR = 128;
    uint256 internal constant MAX_LONG_STR = 512;
    uint256 internal constant MAX_MESSAGE_LEN = 160;

    bytes32 internal constant STATEMENT_TYPEHASH =
        keccak256(
            "ExpenseStatement(uint256 campaignId,uint256 milestoneId,uint256 statementRound,address recipient,uint256 disbursedAmount,uint256 spentAmount,bytes32 statementHash,uint256 deadline)"
        );
    bytes32 internal constant CONSENT_TYPEHASH =
        keccak256(
            "MilestoneConsent(uint256 campaignId,uint256 milestoneId,address recipient,uint256 deadline)"
        );
    uint256 private constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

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
        Confirmed,
        Disputed,
        Unconfirmed,
        Reported // Expense statement filed by the recipient, awaiting verifier review
    }

    struct MilestoneInput {
        string title;
        string description;
        uint256 amount;
        address payable recipient;
    }

    struct Milestone {
        uint256 id;
        string title;
        string description;
        uint256 amount;
        uint256 requestedAmount;
        uint256 disbursedAmount;
        uint256 spentAmount; // Total backed by invoices in the recipient's expense statement
        address payable recipient; // Verified organisation that receives AND accounts for the funds
        bool recipientAccepted;
        string requestProofCID;
        bytes32 requestProofHash;
        string statementCID;
        bytes32 statementHash;
        uint256 snapshotDonationId;
        uint256 snapshotRaised;
        uint256 approvalWeight;
        uint256 rejectionWeight;
        uint256 voteRound;
        uint256 voteDeadline;
        uint256 statementDeadline;
        uint256 reviewDeadline;
        uint256 statementRound;
        string reviewNote;
        bool verifierEndorsed;
        bool flagged;
        string flagReason;
        bool overdueFlagged;
        MilestoneStatus status;
        uint256 requestedAt;
        uint256 disbursedAt;
        uint256 reportedAt;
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
        address token; // address(0) = Native ETH, else whitelisted ERC-20 Stablecoin (e.g., USDC)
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

    struct CampaignMeta {
        uint256 goalReachedDonationId;
        uint256 goalReachedRaised;
        uint256 goalReachedDonorCount;
        uint256 refundOpenedAt;
        uint256 claimedRefundCount;
        uint256 sweptAmount;
        bool dustSwept;
    }

    struct DisputeStore {
        mapping(uint256 => mapping(uint256 => address)) flagger;
        mapping(uint256 => mapping(uint256 => uint256)) flagBond;
        mapping(uint256 => mapping(uint256 => uint256)) lastFlagResolvedAt;
        mapping(uint256 => mapping(uint256 => MilestoneStatus)) preDisputeStatus;
        mapping(address => uint256) claimableBonds;
        uint256 forfeitedBonds;
    }

    error Unauthorized();
    error EmptyInput();
    error StringTooLong(uint256 length, uint256 maxLength);
    error InvalidAmount();
    error TokenNotAllowed(address token);
    error InvalidAssetPath();
    error RequestedAmountExceedsCap(uint256 requested, uint256 maxAllowed);
    error InvalidDeadline();
    error InvalidExecutionDuration();
    error GoalNotYetMet();
    error RecipientConsentPending(uint256 milestoneId);
    error AlreadyAccepted();
    error CampaignExpired();
    error InsufficientEscrowBalance(uint256 available, uint256 required);
    error InvalidCampaignStatus(CampaignStatus current, CampaignStatus expected);
    error InvalidMilestoneCount();
    error MilestoneSumMismatch(uint256 milestoneSum, uint256 goalAmount);
    error RecipientNotVerified(address recipient);
    error SelfDealingNotAllowed();
    error SameAttestorNotAllowed(address attestor);
    error InvalidMilestoneStatus(MilestoneStatus current, MilestoneStatus expected);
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
    error RefundNotAvailable();
    error RefundWindowNotClosed(uint256 closesAt);
    error DustAlreadySwept();
    error NothingToRefund();
    error NotACampaignDonor();
    error TransferFailed();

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
    event CampaignApproved(
        uint256 indexed campaignId,
        address indexed verifier,
        string dueDiligenceCID,
        bytes32 dueDiligenceHash,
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
    event MilestoneRejected(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        uint256 voteRound,
        uint256 rejectionWeight,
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
    event MilestoneUnconfirmed(
        uint256 indexed campaignId,
        uint256 indexed milestoneId,
        address indexed recipient,
        uint256 timestamp
    );
    event UnclaimedFundsSwept(
        uint256 indexed campaignId,
        address indexed treasury,
        address token,
        uint256 amount,
        uint256 timestamp
    );

    function checkLen(string calldata s, uint256 maxLen) public pure {
        uint256 len = bytes(s).length;
        if (len > maxLen) revert StringTooLong(len, maxLen);
    }

    function transferAsset(address token, address payable to, uint256 amount) public {
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    function pullERC20(address token, address from, uint256 amount)
        external
        returns (uint256 received)
    {
        uint256 beforeBal = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(from, address(this), amount);
        uint256 afterBal = IERC20(token).balanceOf(address(this));
        received = afterBal - beforeBal;
    }

    /// @notice Recipient must be a KYC-verified organisation and can never be the organizer.
    function validateRecipient(address registryAddr, address organizer, address recipient)
        public
        view
    {
        if (recipient == organizer) revert SelfDealingNotAllowed();
        requireActiveRecipient(registryAddr, recipient);
    }

    function requireActiveRecipient(address registryAddr, address recipient) public view {
        (bool active, ) = IRecipientRegistryLib(registryAddr).getRecipientStatus(recipient);
        if (!active) revert RecipientNotVerified(recipient);
    }

    /// @notice Four-eyes rule: whoever KYC-verified a recipient cannot endorse that recipient's
    ///         budget request nor sign off on that recipient's expense statement.
    function requireIndependentReviewer(
        address registryAddr,
        address recipient,
        address reviewer
    ) public view {
        if (!IRecipientRegistryLib(registryAddr).isInvoiceVerifier(reviewer)) revert Unauthorized();
        (, address verifiedBy) = IRecipientRegistryLib(registryAddr).getRecipientStatus(recipient);
        if (verifiedBy == reviewer) revert SameAttestorNotAllowed(reviewer);
    }

    function verifyEIP712(
        bytes32 domainSeparator,
        bytes32 structHash,
        bytes calldata sig,
        address expectedSigner
    ) public pure {
        if (sig.length != 65) revert InvalidPartySignature(expectedSigner, address(0));
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if ((v != 27 && v != 28) || uint256(s) > SECP256K1_HALF_N) {
            revert InvalidPartySignature(expectedSigner, address(0));
        }
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        address recovered = ecrecover(digest, v, r, s);
        if (recovered == address(0) || recovered != expectedSigner) {
            revert InvalidPartySignature(expectedSigner, recovered);
        }
    }

    function createCampaign(
        mapping(uint256 => Campaign) storage campaigns,
        mapping(uint256 => mapping(uint256 => Milestone)) storage milestones,
        address registryAddr,
        uint256 campaignId,
        string calldata organizerName,
        string calldata title,
        string calldata description,
        string calldata category,
        string calldata metadataCID,
        address token,
        uint256 goalAmount,
        uint256 durationSeconds,
        uint256 executionDurationSeconds,
        MilestoneInput[] calldata milestonesInput
    ) external {
        if (
            bytes(organizerName).length == 0 ||
            bytes(title).length == 0 ||
            bytes(description).length == 0 ||
            bytes(category).length == 0
        ) revert EmptyInput();
        checkLen(organizerName, MAX_SHORT_STR);
        checkLen(title, MAX_SHORT_STR);
        checkLen(description, MAX_LONG_STR);
        checkLen(category, MAX_SHORT_STR);
        checkLen(metadataCID, MAX_SHORT_STR);

        if (!IRecipientRegistryLib(registryAddr).isAllowedToken(token)) {
            revert TokenNotAllowed(token);
        }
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
            checkLen(m.title, MAX_SHORT_STR);
            checkLen(m.description, MAX_LONG_STR);
            if (m.amount == 0) revert InvalidAmount();
            validateRecipient(registryAddr, msg.sender, m.recipient);
            milestoneSum += m.amount;
        }
        if (milestoneSum != goalAmount) {
            revert MilestoneSumMismatch(milestoneSum, goalAmount);
        }

        uint256 deadline = block.timestamp + durationSeconds;
        uint256 executionDeadline = deadline + executionDurationSeconds;

        campaigns[campaignId] = Campaign({
            id: campaignId,
            organizer: msg.sender,
            organizerName: organizerName,
            title: title,
            description: description,
            category: category,
            metadataCID: metadataCID,
            dueDiligenceCID: "",
            dueDiligenceHash: bytes32(0),
            token: token,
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
            milestones[campaignId][i] = Milestone({
                id: i,
                title: m.title,
                description: m.description,
                amount: m.amount,
                requestedAmount: 0,
                disbursedAmount: 0,
                spentAmount: 0,
                recipient: m.recipient,
                recipientAccepted: false,
                requestProofCID: "",
                requestProofHash: bytes32(0),
                statementCID: "",
                statementHash: bytes32(0),
                snapshotDonationId: 0,
                snapshotRaised: 0,
                approvalWeight: 0,
                rejectionWeight: 0,
                voteRound: 1,
                voteDeadline: 0,
                statementDeadline: 0,
                reviewDeadline: 0,
                statementRound: 1,
                reviewNote: "",
                verifierEndorsed: false,
                flagged: false,
                flagReason: "",
                overdueFlagged: false,
                status: MilestoneStatus.Locked,
                requestedAt: 0,
                disbursedAt: 0,
                reportedAt: 0,
                confirmedAt: 0
            });
        }

        emit CampaignCreated(
            campaignId,
            msg.sender,
            title,
            token,
            goalAmount,
            deadline,
            executionDeadline,
            milestonesInput.length
        );
    }

    function acceptMilestoneAssignmentBySig(
        Campaign storage campaign,
        Milestone storage m,
        bytes32 domainSeparator,
        uint256 sigDeadline,
        bytes calldata recipientSignature
    ) external {
        if (campaign.status != CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Pending);
        }
        if (m.recipientAccepted) revert AlreadyAccepted();
        if (block.timestamp > sigDeadline) revert SignatureExpired();

        bytes32 structHash = keccak256(
            abi.encode(CONSENT_TYPEHASH, campaign.id, m.id, m.recipient, sigDeadline)
        );
        verifyEIP712(domainSeparator, structHash, recipientSignature, m.recipient);

        m.recipientAccepted = true;
        emit MilestoneAssignmentAccepted(campaign.id, m.id, m.recipient, block.timestamp);
    }

    function approveCampaign(
        Campaign storage campaign,
        mapping(uint256 => Milestone) storage campaignMilestones,
        address registryAddr,
        string calldata dueDiligenceCID,
        bytes32 dueDiligenceHash
    ) external {
        if (campaign.status != CampaignStatus.Pending) {
            revert InvalidCampaignStatus(campaign.status, CampaignStatus.Pending);
        }
        if (block.timestamp >= campaign.deadline) revert CampaignExpired();
        if (bytes(dueDiligenceCID).length == 0 || dueDiligenceHash == bytes32(0)) {
            revert EmptyInput();
        }
        checkLen(dueDiligenceCID, MAX_SHORT_STR);

        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            Milestone storage m = campaignMilestones[i];
            if (!m.recipientAccepted) revert RecipientConsentPending(i);
            validateRecipient(registryAddr, campaign.organizer, m.recipient);
        }

        campaign.status = CampaignStatus.Active;
        campaign.dueDiligenceCID = dueDiligenceCID;
        campaign.dueDiligenceHash = dueDiligenceHash;

        emit CampaignApproved(
            campaign.id,
            msg.sender,
            dueDiligenceCID,
            dueDiligenceHash,
            block.timestamp
        );
    }

    function releaseMilestoneFunds(
        Campaign storage campaign,
        Milestone storage milestone,
        address registryAddr,
        uint256 statementWindow
    ) external {
        if (
            msg.sender != campaign.organizer &&
            !IRecipientRegistryLib(registryAddr).isInvoiceVerifier(msg.sender)
        ) {
            revert Unauthorized();
        }
        if (milestone.status != MilestoneStatus.Approved) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Approved);
        }
        if (milestone.flagged) revert MilestoneUnderDispute();
        requireActiveRecipient(registryAddr, milestone.recipient);

        uint256 payout = milestone.requestedAmount;
        uint256 availableEscrow = campaign.raisedAmount - campaign.disbursedAmount;
        if (availableEscrow < payout) {
            revert InsufficientEscrowBalance(availableEscrow, payout);
        }

        uint256 statementDeadline = block.timestamp + statementWindow;

        milestone.status = MilestoneStatus.Disbursed;
        milestone.disbursedAmount = payout;
        milestone.disbursedAt = block.timestamp;
        milestone.statementDeadline = statementDeadline;
        campaign.disbursedAmount += payout;

        transferAsset(campaign.token, milestone.recipient, payout);

        emit FundsDisbursed(
            campaign.id,
            milestone.id,
            milestone.recipient,
            payout,
            statementDeadline,
            block.timestamp
        );
    }

    function requestMilestoneRelease(
        Campaign storage campaign,
        CampaignMeta storage meta,
        mapping(uint256 => Milestone) storage campaignMilestones,
        address registryAddr,
        uint256 donationCount,
        uint256 milestoneId,
        uint256 requestedAmount,
        string calldata proofCID,
        bytes32 proofHash
    ) external {
        if (msg.sender != campaign.organizer) revert Unauthorized();
        if (campaign.raisedAmount < campaign.goalAmount) revert GoalNotYetMet();
        if (bytes(proofCID).length == 0 || proofHash == bytes32(0)) revert EmptyInput();
        checkLen(proofCID, MAX_SHORT_STR);
        if (requestedAmount == 0) revert InvalidAmount();

        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            if (campaignMilestones[i].status == MilestoneStatus.Voting) {
                revert AnotherMilestoneVoting();
            }
        }
        // Advance -> settle -> next advance: a new tranche opens only after the previous tranche's
        // expense statement has been accepted.
        for (uint256 i = 0; i < milestoneId; i++) {
            if (campaignMilestones[i].status != MilestoneStatus.Confirmed) {
                revert PreviousMilestoneNotSettled(i);
            }
        }

        Milestone storage milestone = campaignMilestones[milestoneId];
        if (milestone.status != MilestoneStatus.Locked) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Locked);
        }
        requireActiveRecipient(registryAddr, milestone.recipient);

        uint256 availableEscrow = campaign.raisedAmount > campaign.disbursedAmount
            ? campaign.raisedAmount - campaign.disbursedAmount
            : 0;
        uint256 maxAllowed = availableEscrow < milestone.amount
            ? availableEscrow
            : milestone.amount;
        if (requestedAmount > maxAllowed) {
            revert RequestedAmountExceedsCap(requestedAmount, maxAllowed);
        }

        // N7: Pin governance snapshot to the exact donation when campaign goal was first reached,
        // so late post-goal whale donations can never dilute early donors across rounds or milestones.
        uint256 snapDonationId = meta.goalReachedDonationId > 0
            ? meta.goalReachedDonationId
            : donationCount;
        uint256 snapRaised = meta.goalReachedRaised > 0
            ? meta.goalReachedRaised
            : campaign.raisedAmount;

        milestone.requestedAmount = requestedAmount;
        milestone.requestProofCID = proofCID;
        milestone.requestProofHash = proofHash;
        milestone.snapshotDonationId = snapDonationId;
        milestone.snapshotRaised = snapRaised;
        milestone.approvalWeight = 0;
        milestone.rejectionWeight = 0;
        milestone.verifierEndorsed = false;
        milestone.flagged = false;
        milestone.flagReason = "";
        milestone.voteDeadline = block.timestamp + VOTE_WINDOW;
        milestone.status = MilestoneStatus.Voting;
        milestone.requestedAt = block.timestamp;

        emit MilestoneRequested(
            campaign.id,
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

    function flagMilestone(
        DisputeStore storage disputes,
        Milestone storage m,
        uint256 campaignId,
        uint256 milestoneId,
        uint256 donorContribution,
        string calldata reason
    ) external {
        if (donorContribution == 0) revert NotACampaignDonor();
        if (bytes(reason).length == 0) revert EmptyInput();
        checkLen(reason, MAX_LONG_STR);
        if (msg.value != FLAG_BOND) revert InvalidFlagBond(FLAG_BOND);
        if (m.flagged) revert MilestoneAlreadyFlagged();

        uint256 lastResolved = disputes.lastFlagResolvedAt[campaignId][milestoneId];
        if (lastResolved != 0 && block.timestamp < lastResolved + FLAG_COOLDOWN) {
            revert FlagCooldownActive(lastResolved + FLAG_COOLDOWN);
        }
        if (
            m.status != MilestoneStatus.Voting &&
            m.status != MilestoneStatus.Approved &&
            m.status != MilestoneStatus.Disbursed &&
            m.status != MilestoneStatus.Reported
        ) {
            revert InvalidMilestoneStatus(m.status, MilestoneStatus.Voting);
        }

        if (m.status == MilestoneStatus.Disbursed || m.status == MilestoneStatus.Reported) {
            disputes.preDisputeStatus[campaignId][milestoneId] = m.status;
            m.status = MilestoneStatus.Disputed;
        }

        m.flagged = true;
        m.flagReason = reason;
        disputes.flagger[campaignId][milestoneId] = msg.sender;
        disputes.flagBond[campaignId][milestoneId] = msg.value;

        emit MilestoneFlagged(campaignId, milestoneId, msg.sender, reason, block.timestamp);
    }

    function resolveFlag(
        DisputeStore storage disputes,
        Campaign storage campaign,
        CampaignMeta storage meta,
        Milestone storage milestone,
        address registryAddr,
        bool dismissFlag,
        string calldata resolutionNote
    ) external {
        if (!milestone.flagged) revert MilestoneNotFlagged();
        if (bytes(resolutionNote).length == 0) revert EmptyInput();
        checkLen(resolutionNote, MAX_LONG_STR);

        uint256 campaignId = campaign.id;
        uint256 milestoneId = milestone.id;
        address flagger = disputes.flagger[campaignId][milestoneId];
        uint256 bond = disputes.flagBond[campaignId][milestoneId];

        milestone.flagged = false;
        milestone.flagReason = "";
        disputes.flagger[campaignId][milestoneId] = address(0);
        disputes.flagBond[campaignId][milestoneId] = 0;
        disputes.lastFlagResolvedAt[campaignId][milestoneId] = block.timestamp;

        emit MilestoneFlagResolved(
            campaignId,
            milestoneId,
            msg.sender,
            dismissFlag,
            resolutionNote,
            block.timestamp
        );

        if (dismissFlag) {
            if (milestone.status == MilestoneStatus.Disputed) {
                milestone.status = disputes.preDisputeStatus[campaignId][milestoneId];
                // A dismissed flag must not cost the recipient its time to file the statement.
                if (milestone.status == MilestoneStatus.Disbursed) extendStatementDeadline(milestone);
            }
            disputes.forfeitedBonds += bond;
        } else {
            if (
                milestone.status == MilestoneStatus.Voting ||
                milestone.status == MilestoneStatus.Approved
            ) {
                handleMilestoneRejection(campaign, meta, milestone);
            } else if (milestone.status == MilestoneStatus.Disputed) {
                markMilestoneUnconfirmed(campaign, meta, milestone, registryAddr, "Flag upheld");
            }
            if (bond > 0 && flagger != address(0)) {
                (bool ok, ) = payable(flagger).call{value: bond}("");
                if (!ok) {
                    disputes.claimableBonds[flagger] += bond;
                }
            }
        }
    }

    function extendStatementDeadline(Milestone storage milestone) internal {
        uint256 extended = block.timestamp + REVIEW_WINDOW;
        if (milestone.statementDeadline < extended) milestone.statementDeadline = extended;
    }

    /**
     * @notice Recipient accounts for the money it received: total spent plus the hash of an
     *         itemized expense statement (one line per invoice). EIP-712 signed by the recipient,
     *         so a relayer can submit it for wallets holding no gas.
     */
    function submitStatement(
        Campaign storage campaign,
        Milestone storage milestone,
        bytes32 domainSeparator,
        uint256 spentAmount,
        string calldata statementCID,
        bytes32 statementHash,
        uint256 sigDeadline,
        bytes calldata recipientSignature
    ) external {
        if (
            milestone.status != MilestoneStatus.Disbursed &&
            milestone.status != MilestoneStatus.Disputed
        ) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Disbursed);
        }
        if (milestone.flagged) revert MilestoneUnderDispute();
        if (bytes(statementCID).length == 0 || statementHash == bytes32(0)) revert EmptyInput();
        checkLen(statementCID, MAX_SHORT_STR);
        if (spentAmount == 0 || spentAmount > milestone.disbursedAmount) {
            revert SpentAmountInvalid(spentAmount, milestone.disbursedAmount);
        }
        if (block.timestamp > sigDeadline) revert SignatureExpired();

        bytes32 structHash = keccak256(
            abi.encode(
                STATEMENT_TYPEHASH,
                campaign.id,
                milestone.id,
                milestone.statementRound,
                milestone.recipient,
                milestone.disbursedAmount,
                spentAmount,
                statementHash,
                sigDeadline
            )
        );
        verifyEIP712(domainSeparator, structHash, recipientSignature, milestone.recipient);

        milestone.spentAmount = spentAmount;
        milestone.statementCID = statementCID;
        milestone.statementHash = statementHash;
        milestone.reviewDeadline = block.timestamp + REVIEW_WINDOW;
        milestone.reviewNote = "";
        milestone.overdueFlagged = false;
        milestone.reportedAt = block.timestamp;
        milestone.status = MilestoneStatus.Reported;

        emit StatementSubmitted(
            campaign.id,
            milestone.id,
            milestone.recipient,
            milestone.statementRound,
            spentAmount,
            statementCID,
            statementHash,
            milestone.reviewDeadline,
            block.timestamp
        );
    }

    /// @notice An independent verifier accepts the statement or returns it with a reason.
    function reviewStatement(
        Campaign storage campaign,
        CampaignMeta storage meta,
        mapping(uint256 => Milestone) storage campaignMilestones,
        address registryAddr,
        uint256 milestoneId,
        bool accept,
        string calldata note
    ) external {
        Milestone storage milestone = campaignMilestones[milestoneId];
        if (milestone.status != MilestoneStatus.Reported) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Reported);
        }
        requireIndependentReviewer(registryAddr, milestone.recipient, msg.sender);
        if (bytes(note).length == 0) revert EmptyInput();
        checkLen(note, MAX_LONG_STR);
        milestone.reviewNote = note;

        if (accept) {
            settleMilestone(campaign, meta, campaignMilestones, milestoneId, false);
        } else {
            milestone.status = MilestoneStatus.Disbursed;
            milestone.statementRound += 1; // Old signature can no longer be replayed
            extendStatementDeadline(milestone);
            emit StatementReturned(
                campaign.id,
                milestoneId,
                msg.sender,
                milestone.statementDeadline,
                note,
                block.timestamp
            );
        }
    }

    /// @notice Liveness: if no verifier acts within REVIEW_WINDOW and no donor flagged the
    ///         statement, anyone can settle it so an idle verifier cannot freeze a campaign.
    function finalizeStatement(
        Campaign storage campaign,
        CampaignMeta storage meta,
        mapping(uint256 => Milestone) storage campaignMilestones,
        uint256 milestoneId
    ) external {
        Milestone storage milestone = campaignMilestones[milestoneId];
        if (milestone.status != MilestoneStatus.Reported) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Reported);
        }
        if (block.timestamp <= milestone.reviewDeadline) {
            revert ReviewWindowStillOpen(milestone.reviewDeadline);
        }
        settleMilestone(campaign, meta, campaignMilestones, milestoneId, true);
    }

    function settleMilestone(
        Campaign storage campaign,
        CampaignMeta storage meta,
        mapping(uint256 => Milestone) storage campaignMilestones,
        uint256 milestoneId,
        bool afterReviewWindow
    ) internal {
        Milestone storage milestone = campaignMilestones[milestoneId];
        milestone.status = MilestoneStatus.Confirmed;
        milestone.confirmedAt = block.timestamp;

        emit StatementAccepted(
            campaign.id,
            milestoneId,
            msg.sender,
            milestone.spentAmount,
            afterReviewWindow,
            milestone.reviewNote,
            block.timestamp
        );

        if (campaign.status != CampaignStatus.Active) return;
        for (uint256 i = 0; i < campaign.milestoneCount; i++) {
            if (campaignMilestones[i].status != MilestoneStatus.Confirmed) return;
        }
        campaign.status = CampaignStatus.Completed;
        if (meta.refundOpenedAt == 0) {
            meta.refundOpenedAt = block.timestamp;
        }
        emit CampaignCompleted(campaign.id, campaign.disbursedAmount, block.timestamp);
    }

    function finalizeOverdueMilestone(
        Campaign storage campaign,
        CampaignMeta storage meta,
        Milestone storage milestone,
        address registryAddr
    ) external {
        if (
            milestone.status != MilestoneStatus.Disbursed &&
            milestone.status != MilestoneStatus.Disputed
        ) {
            revert InvalidMilestoneStatus(milestone.status, MilestoneStatus.Disbursed);
        }
        // While a donor flag is open the recipient is not allowed to file, so it cannot be overdue.
        if (milestone.flagged) revert MilestoneUnderDispute();
        uint256 finalizeAt = milestone.statementDeadline + STATEMENT_GRACE_PERIOD;
        if (milestone.statementDeadline == 0 || block.timestamp <= finalizeAt) {
            revert GracePeriodNotElapsed(finalizeAt);
        }
        markMilestoneUnconfirmed(campaign, meta, milestone, registryAddr, "No expense statement");
    }

    function sweepUnclaimedAndDust(
        Campaign storage campaign,
        CampaignMeta storage meta,
        CampaignStatus effectiveStatus,
        address payable treasury
    ) external {
        if (treasury == address(0)) revert EmptyInput();
        if (meta.dustSwept) revert DustAlreadySwept();

        if (campaign.status == CampaignStatus.Active && effectiveStatus == CampaignStatus.Failed) {
            campaign.status = CampaignStatus.Failed;
            if (meta.refundOpenedAt == 0) {
                meta.refundOpenedAt = block.timestamp > campaign.deadline &&
                    campaign.raisedAmount < campaign.goalAmount
                    ? campaign.deadline
                    : campaign.executionDeadline;
            }
            emit CampaignFailed(
                campaign.id,
                campaign.raisedAmount,
                campaign.goalAmount,
                block.timestamp
            );
        }

        bool isTerminal = campaign.status == CampaignStatus.Cancelled ||
            campaign.status == CampaignStatus.Failed ||
            campaign.status == CampaignStatus.Completed;
        if (!isTerminal) revert RefundNotAvailable();

        uint256 openedAt = meta.refundOpenedAt > 0 ? meta.refundOpenedAt : block.timestamp;
        uint256 closesAt = openedAt + REFUND_WINDOW;
        bool allDonorsClaimed = campaign.donorCount > 0 &&
            meta.claimedRefundCount >= campaign.donorCount;

        if (!allDonorsClaimed && block.timestamp <= closesAt) {
            revert RefundWindowNotClosed(closesAt);
        }

        uint256 accounted = campaign.disbursedAmount + campaign.refundedAmount;
        uint256 remaining = campaign.raisedAmount > accounted
            ? campaign.raisedAmount - accounted
            : 0;
        if (remaining == 0) revert NothingToRefund();

        meta.dustSwept = true;
        meta.sweptAmount = remaining;

        transferAsset(campaign.token, treasury, remaining);
        emit UnclaimedFundsSwept(campaign.id, treasury, campaign.token, remaining, block.timestamp);
    }

    function handleMilestoneRejection(
        Campaign storage campaign,
        CampaignMeta storage meta,
        Milestone storage milestone
    ) public {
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
            if (meta.refundOpenedAt == 0) {
                meta.refundOpenedAt = block.timestamp;
            }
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

    function markMilestoneUnconfirmed(
        Campaign storage campaign,
        CampaignMeta storage meta,
        Milestone storage milestone,
        address registryAddr,
        string memory suspendReason
    ) public {
        milestone.status = MilestoneStatus.Unconfirmed;
        milestone.overdueFlagged = true;
        IRecipientRegistryLib(registryAddr).suspendByProtocol(milestone.recipient, suspendReason);

        emit MilestoneUnconfirmed(
            campaign.id,
            milestone.id,
            milestone.recipient,
            block.timestamp
        );

        if (campaign.status == CampaignStatus.Active) {
            campaign.status = CampaignStatus.Failed;
            if (meta.refundOpenedAt == 0) {
                meta.refundOpenedAt = block.timestamp;
            }
            emit CampaignFailed(
                campaign.id,
                campaign.raisedAmount,
                campaign.goalAmount,
                block.timestamp
            );
        }
    }
}
