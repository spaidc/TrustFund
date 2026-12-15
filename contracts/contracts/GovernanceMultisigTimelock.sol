// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title GovernanceMultisigTimelock
 * @notice M-of-N Multisig wallet combined with a mandatory execution Timelock delay.
 *         Designed to hold DEFAULT_ADMIN_ROLE on RecipientRegistry so no single EOA
 *         can unilaterally add/remove verifiers, pausers, or reconfigure protocol roles.
 */
contract GovernanceMultisigTimelock {
    struct Proposal {
        uint256 id;
        address target;
        uint256 value;
        bytes data;
        string description;
        uint256 confirmations;
        uint256 eta;
        bool executed;
        bool cancelled;
    }

    uint256 public constant MIN_ALLOWED_DELAY = 60; // 60s minimum (use >= 1 days in production)
    uint256 public constant MAX_ALLOWED_DELAY = 30 days;

    address[] private _owners;
    mapping(address => bool) public isOwner;
    uint256 public immutable threshold;
    uint256 public immutable minDelay;

    uint256 public proposalCount;
    mapping(uint256 => Proposal) private _proposals;
    mapping(uint256 => mapping(address => bool)) public hasConfirmed;

    error NotOwner();
    error InvalidOwners();
    error InvalidThreshold();
    error InvalidDelay();
    error InvalidProposal();
    error AlreadyConfirmed();
    error NotConfirmed();
    error AlreadyExecuted();
    error ProposalIsCancelled();
    error InsufficientConfirmations(uint256 current, uint256 required);
    error TimelockNotReady(uint256 eta, uint256 currentTime);
    error ExecutionFailed();

    event ProposalCreated(
        uint256 indexed proposalId,
        address indexed proposer,
        address indexed target,
        uint256 value,
        bytes data,
        string description
    );
    event ProposalConfirmed(
        uint256 indexed proposalId,
        address indexed owner,
        uint256 confirmations
    );
    event ProposalRevoked(
        uint256 indexed proposalId,
        address indexed owner,
        uint256 confirmations
    );
    event ProposalQueued(uint256 indexed proposalId, uint256 eta);
    event ProposalExecuted(uint256 indexed proposalId, address indexed executor);
    event ProposalCancelled(uint256 indexed proposalId, address indexed cancelledBy);

    modifier onlyOwner() {
        if (!isOwner[msg.sender]) revert NotOwner();
        _;
    }

    constructor(address[] memory owners_, uint256 threshold_, uint256 minDelay_) {
        if (owners_.length == 0) revert InvalidOwners();
        if (threshold_ == 0 || threshold_ > owners_.length) revert InvalidThreshold();
        if (minDelay_ < MIN_ALLOWED_DELAY || minDelay_ > MAX_ALLOWED_DELAY) {
            revert InvalidDelay();
        }

        for (uint256 i = 0; i < owners_.length; i++) {
            address owner = owners_[i];
            if (owner == address(0) || isOwner[owner]) revert InvalidOwners();
            isOwner[owner] = true;
            _owners.push(owner);
        }

        threshold = threshold_;
        minDelay = minDelay_;
    }

    receive() external payable {}

    function proposeTransaction(
        address target,
        uint256 value,
        bytes calldata data,
        string calldata description
    ) external onlyOwner returns (uint256 proposalId) {
        if (target == address(0)) revert InvalidProposal();

        proposalId = ++proposalCount;
        Proposal storage p = _proposals[proposalId];
        p.id = proposalId;
        p.target = target;
        p.value = value;
        p.data = data;
        p.description = description;
        p.confirmations = 1;

        hasConfirmed[proposalId][msg.sender] = true;

        emit ProposalCreated(proposalId, msg.sender, target, value, data, description);
        emit ProposalConfirmed(proposalId, msg.sender, 1);

        if (1 >= threshold) {
            p.eta = block.timestamp + minDelay;
            emit ProposalQueued(proposalId, p.eta);
        }
    }

    function confirmTransaction(uint256 proposalId) external onlyOwner {
        Proposal storage p = _getProposal(proposalId);
        if (p.executed) revert AlreadyExecuted();
        if (p.cancelled) revert ProposalIsCancelled();
        if (hasConfirmed[proposalId][msg.sender]) revert AlreadyConfirmed();

        hasConfirmed[proposalId][msg.sender] = true;
        p.confirmations += 1;

        emit ProposalConfirmed(proposalId, msg.sender, p.confirmations);

        if (p.confirmations >= threshold && p.eta == 0) {
            p.eta = block.timestamp + minDelay;
            emit ProposalQueued(proposalId, p.eta);
        }
    }

    function revokeConfirmation(uint256 proposalId) external onlyOwner {
        Proposal storage p = _getProposal(proposalId);
        if (p.executed) revert AlreadyExecuted();
        if (p.cancelled) revert ProposalIsCancelled();
        if (!hasConfirmed[proposalId][msg.sender]) revert NotConfirmed();

        hasConfirmed[proposalId][msg.sender] = false;
        p.confirmations -= 1;

        if (p.confirmations < threshold && p.eta != 0) {
            p.eta = 0;
        }

        emit ProposalRevoked(proposalId, msg.sender, p.confirmations);
    }

    function cancelTransaction(uint256 proposalId) external onlyOwner {
        Proposal storage p = _getProposal(proposalId);
        if (p.executed) revert AlreadyExecuted();
        if (p.cancelled) revert ProposalIsCancelled();

        p.cancelled = true;
        emit ProposalCancelled(proposalId, msg.sender);
    }

    function executeTransaction(uint256 proposalId) external onlyOwner returns (bytes memory) {
        Proposal storage p = _getProposal(proposalId);
        if (p.executed) revert AlreadyExecuted();
        if (p.cancelled) revert ProposalIsCancelled();
        if (p.confirmations < threshold) {
            revert InsufficientConfirmations(p.confirmations, threshold);
        }
        if (p.eta == 0 || block.timestamp < p.eta) {
            revert TimelockNotReady(p.eta, block.timestamp);
        }

        p.executed = true;
        (bool success, bytes memory ret) = p.target.call{value: p.value}(p.data);
        if (!success) revert ExecutionFailed();

        emit ProposalExecuted(proposalId, msg.sender);
        return ret;
    }

    function getOwners() external view returns (address[] memory) {
        return _owners;
    }

    function getProposal(uint256 proposalId) external view returns (Proposal memory) {
        return _getProposal(proposalId);
    }

    function getAllProposals() external view returns (Proposal[] memory list) {
        list = new Proposal[](proposalCount);
        for (uint256 i = 0; i < proposalCount; i++) {
            list[i] = _proposals[i + 1];
        }
    }

    function _getProposal(uint256 proposalId) internal view returns (Proposal storage) {
        if (proposalId == 0 || proposalId > proposalCount) revert InvalidProposal();
        return _proposals[proposalId];
    }
}
