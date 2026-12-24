// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title RecipientRegistry
 * @notice On-chain identity registry of verified Recipients: the organisations (schools, local
 *         Red Cross units, commune committees, clinics) that receive escrow payouts and must
 *         account for how the money was spent. Separated least-privilege roles:
 *           - DEFAULT_ADMIN_ROLE: governance (intended for GovernanceMultisigTimelock)
 *           - ENTITY_VERIFIER_ROLE: KYC onboarding, approvals, revocations
 *           - INVOICE_VERIFIER_ROLE: campaign approval, budget endorsement, expense statement
 *             review, dispute resolution (never for a recipient the same account KYC-verified)
 *           - PAUSER_ROLE: emergency protocol pause/unpause
 *           - PROTOCOL_ROLE: TrustFund automatic suspension when a statement is overdue
 */
contract RecipientRegistry is AccessControl {
    bytes32 public constant ENTITY_VERIFIER_ROLE = keccak256("ENTITY_VERIFIER_ROLE");
    bytes32 public constant INVOICE_VERIFIER_ROLE = keccak256("INVOICE_VERIFIER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant PROTOCOL_ROLE = keccak256("PROTOCOL_ROLE");

    enum ApplicationStatus {
        None,
        Pending,
        Approved,
        Rejected
    }

    struct RegisteredEntity {
        address wallet;
        string orgName;
        string category;
        string legalDocCID;
        bytes32 legalDocHash;
        address verifiedBy;
        uint256 verifiedAt;
        bool active;
        ApplicationStatus applicationStatus;
        string statusReason;
    }

    mapping(address => RegisteredEntity) private _entities;
    address[] private _entityList;

    address[] private _entityVerifierList;
    mapping(address => bool) private _entityVerifierTracked;

    address[] private _invoiceVerifierList;
    mapping(address => bool) private _invoiceVerifierTracked;

    address[] private _pauserList;
    mapping(address => bool) private _pauserTracked;

    // P2: Whitelisted ERC-20 stablecoins & per-token minimum donations
    mapping(address => bool) private _allowedTokens;
    mapping(address => uint256) private _tokenMinDonation;
    uint256 public constant DEFAULT_ETH_MIN_DONATION = 0.001 ether;

    uint256 internal constant MAX_NAME_LEN = 128;
    uint256 internal constant MAX_CATEGORY_LEN = 64;
    uint256 internal constant MAX_CID_LEN = 128;
    uint256 internal constant MAX_REASON_LEN = 256;

    error InvalidAddress();
    error EmptyField();
    error StringTooLong(uint256 length, uint256 maxLength);
    error AlreadyRegisteredActive();
    error ApplicationNotPending();
    error EntityNotFound();

    event AllowedTokenUpdated(
        address indexed token,
        bool allowed,
        uint256 minDonation,
        address indexed admin
    );

    event EntityApplied(
        address indexed wallet,
        string orgName,
        string category,
        string legalDocCID,
        bytes32 legalDocHash,
        uint256 timestamp
    );

    event EntityRegistered(
        address indexed wallet,
        string orgName,
        string category,
        string legalDocCID,
        bytes32 legalDocHash,
        address indexed verifiedBy,
        uint256 timestamp
    );

    event EntityApplicationRejected(
        address indexed wallet,
        address indexed rejectedBy,
        string reason,
        uint256 timestamp
    );

    event EntityRevoked(
        address indexed wallet,
        address indexed revokedBy,
        string reason,
        uint256 timestamp
    );

    event VerifierUpdated(
        address indexed account,
        bytes32 indexed role,
        bool added,
        address indexed admin
    );

    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(ENTITY_VERIFIER_ROLE, msg.sender);
        _entityVerifierList.push(msg.sender);
        _entityVerifierTracked[msg.sender] = true;

        _grantRole(INVOICE_VERIFIER_ROLE, msg.sender);
        _invoiceVerifierList.push(msg.sender);
        _invoiceVerifierTracked[msg.sender] = true;

        _grantRole(PAUSER_ROLE, msg.sender);
        _pauserList.push(msg.sender);
        _pauserTracked[msg.sender] = true;
    }

    // =========================================================================
    // Separated Role & Governance Management
    // =========================================================================

    function setProtocolContract(address protocol) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (protocol == address(0)) revert InvalidAddress();
        _grantRole(PROTOCOL_ROLE, protocol);
    }

    function setAllowedToken(address token, bool allowed, uint256 minDonation)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (token == address(0)) revert InvalidAddress();
        _allowedTokens[token] = allowed;
        if (minDonation > 0) {
            _tokenMinDonation[token] = minDonation;
        }
        emit AllowedTokenUpdated(token, allowed, _tokenMinDonation[token], msg.sender);
    }

    function isAllowedToken(address token) external view returns (bool) {
        return token == address(0) || _allowedTokens[token];
    }

    function getTokenMinDonation(address token) external view returns (uint256) {
        if (token == address(0)) return DEFAULT_ETH_MIN_DONATION;
        uint256 minAmt = _tokenMinDonation[token];
        return minAmt > 0 ? minAmt : 1e6; // default 1.00 USDC (6 decimals)
    }

    /**
     * @notice Transfers DEFAULT_ADMIN_ROLE to a GovernanceMultisigTimelock contract
     *         and revokes admin rights from the calling EOA.
     */
    function transferAdmin(address newAdmin) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newAdmin == address(0) || newAdmin == msg.sender) revert InvalidAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, newAdmin);
        _revokeRole(DEFAULT_ADMIN_ROLE, msg.sender);
        emit AdminTransferred(msg.sender, newAdmin);
    }

    function addEntityVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _grantRole(ENTITY_VERIFIER_ROLE, account);
        if (!_entityVerifierTracked[account]) {
            _entityVerifierList.push(account);
            _entityVerifierTracked[account] = true;
        }
        emit VerifierUpdated(account, ENTITY_VERIFIER_ROLE, true, msg.sender);
    }

    function removeEntityVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _revokeRole(ENTITY_VERIFIER_ROLE, account);
        emit VerifierUpdated(account, ENTITY_VERIFIER_ROLE, false, msg.sender);
    }

    function addInvoiceVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _grantRole(INVOICE_VERIFIER_ROLE, account);
        if (!_invoiceVerifierTracked[account]) {
            _invoiceVerifierList.push(account);
            _invoiceVerifierTracked[account] = true;
        }
        emit VerifierUpdated(account, INVOICE_VERIFIER_ROLE, true, msg.sender);
    }

    function removeInvoiceVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _revokeRole(INVOICE_VERIFIER_ROLE, account);
        emit VerifierUpdated(account, INVOICE_VERIFIER_ROLE, false, msg.sender);
    }

    function addPauser(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _grantRole(PAUSER_ROLE, account);
        if (!_pauserTracked[account]) {
            _pauserList.push(account);
            _pauserTracked[account] = true;
        }
        emit VerifierUpdated(account, PAUSER_ROLE, true, msg.sender);
    }

    function removePauser(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _revokeRole(PAUSER_ROLE, account);
        emit VerifierUpdated(account, PAUSER_ROLE, false, msg.sender);
    }

    // Legacy compatibility wrappers mapping to Entity Verifier role
    function addVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _grantRole(ENTITY_VERIFIER_ROLE, account);
        if (!_entityVerifierTracked[account]) {
            _entityVerifierList.push(account);
            _entityVerifierTracked[account] = true;
        }
        emit VerifierUpdated(account, ENTITY_VERIFIER_ROLE, true, msg.sender);
    }

    function removeVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _revokeRole(ENTITY_VERIFIER_ROLE, account);
        emit VerifierUpdated(account, ENTITY_VERIFIER_ROLE, false, msg.sender);
    }

    function getEntityVerifiers() external view returns (address[] memory) {
        return _filterRole(_entityVerifierList, ENTITY_VERIFIER_ROLE);
    }

    function getInvoiceVerifiers() external view returns (address[] memory) {
        return _filterRole(_invoiceVerifierList, INVOICE_VERIFIER_ROLE);
    }

    function getPausers() external view returns (address[] memory) {
        return _filterRole(_pauserList, PAUSER_ROLE);
    }

    function getVerifiers() external view returns (address[] memory) {
        return _filterRole(_entityVerifierList, ENTITY_VERIFIER_ROLE);
    }

    function isEntityVerifier(address account) external view returns (bool) {
        return hasRole(ENTITY_VERIFIER_ROLE, account);
    }

    function isInvoiceVerifier(address account) external view returns (bool) {
        return hasRole(INVOICE_VERIFIER_ROLE, account);
    }

    function isPauser(address account) external view returns (bool) {
        return hasRole(PAUSER_ROLE, account);
    }

    function isVerifier(address account) external view returns (bool) {
        return hasRole(ENTITY_VERIFIER_ROLE, account) || hasRole(INVOICE_VERIFIER_ROLE, account);
    }

    function isAdmin(address account) external view returns (bool) {
        return hasRole(DEFAULT_ADMIN_ROLE, account);
    }

    // =========================================================================
    // Self-Service Verification Application Queue (ENTITY_VERIFIER_ROLE only)
    // =========================================================================

    function applyForVerification(
        string calldata orgName,
        string calldata category,
        string calldata legalDocCID,
        bytes32 legalDocHash
    ) external {
        if (bytes(orgName).length == 0 || bytes(category).length == 0) revert EmptyField();
        if (bytes(legalDocCID).length == 0 || legalDocHash == bytes32(0)) revert EmptyField();
        _checkLen(orgName, MAX_NAME_LEN);
        _checkLen(category, MAX_CATEGORY_LEN);
        _checkLen(legalDocCID, MAX_CID_LEN);
        if (_entities[msg.sender].active) revert AlreadyRegisteredActive();

        if (_entities[msg.sender].wallet == address(0)) {
            _entityList.push(msg.sender);
        }

        _entities[msg.sender] = RegisteredEntity({
            wallet: msg.sender,
            orgName: orgName,
            category: category,
            legalDocCID: legalDocCID,
            legalDocHash: legalDocHash,
            verifiedBy: address(0),
            verifiedAt: 0,
            active: false,
            applicationStatus: ApplicationStatus.Pending,
            statusReason: ""
        });

        emit EntityApplied(
            msg.sender,
            orgName,
            category,
            legalDocCID,
            legalDocHash,
            block.timestamp
        );
    }

    function approveApplication(address wallet) external onlyRole(ENTITY_VERIFIER_ROLE) {
        RegisteredEntity storage e = _entities[wallet];
        if (e.wallet == address(0)) revert EntityNotFound();
        if (e.applicationStatus != ApplicationStatus.Pending) revert ApplicationNotPending();

        e.active = true;
        e.verifiedBy = msg.sender;
        e.verifiedAt = block.timestamp;
        e.applicationStatus = ApplicationStatus.Approved;
        e.statusReason = "";

        emit EntityRegistered(
            wallet,
            e.orgName,
            e.category,
            e.legalDocCID,
            e.legalDocHash,
            msg.sender,
            block.timestamp
        );
    }

    function rejectApplication(address wallet, string calldata reason)
        external
        onlyRole(ENTITY_VERIFIER_ROLE)
    {
        RegisteredEntity storage e = _entities[wallet];
        if (e.wallet == address(0)) revert EntityNotFound();
        if (e.applicationStatus != ApplicationStatus.Pending) revert ApplicationNotPending();
        if (bytes(reason).length == 0) revert EmptyField();
        _checkLen(reason, MAX_REASON_LEN);

        e.active = false;
        e.applicationStatus = ApplicationStatus.Rejected;
        e.statusReason = reason;

        emit EntityApplicationRejected(wallet, msg.sender, reason, block.timestamp);
    }

    // =========================================================================
    // Direct Registration, Revocation & Protocol Suspension
    // =========================================================================

    function registerEntity(
        address wallet,
        string calldata orgName,
        string calldata category,
        string calldata legalDocCID,
        bytes32 legalDocHash
    ) external onlyRole(ENTITY_VERIFIER_ROLE) {
        if (wallet == address(0)) revert InvalidAddress();
        if (bytes(orgName).length == 0 || bytes(category).length == 0) revert EmptyField();
        if (bytes(legalDocCID).length == 0 || legalDocHash == bytes32(0)) revert EmptyField();
        _checkLen(orgName, MAX_NAME_LEN);
        _checkLen(category, MAX_CATEGORY_LEN);
        _checkLen(legalDocCID, MAX_CID_LEN);

        if (_entities[wallet].wallet == address(0)) {
            _entityList.push(wallet);
        }

        _entities[wallet] = RegisteredEntity({
            wallet: wallet,
            orgName: orgName,
            category: category,
            legalDocCID: legalDocCID,
            legalDocHash: legalDocHash,
            verifiedBy: msg.sender,
            verifiedAt: block.timestamp,
            active: true,
            applicationStatus: ApplicationStatus.Approved,
            statusReason: ""
        });

        emit EntityRegistered(
            wallet,
            orgName,
            category,
            legalDocCID,
            legalDocHash,
            msg.sender,
            block.timestamp
        );
    }

    function revokeEntity(address wallet, string calldata reason)
        external
        onlyRole(ENTITY_VERIFIER_ROLE)
    {
        if (_entities[wallet].wallet == address(0)) revert EntityNotFound();
        if (bytes(reason).length == 0) revert EmptyField();
        _checkLen(reason, MAX_REASON_LEN);

        _entities[wallet].active = false;
        _entities[wallet].statusReason = reason;
        emit EntityRevoked(wallet, msg.sender, reason, block.timestamp);
    }

    function suspendByProtocol(address wallet, string calldata reason)
        external
        onlyRole(PROTOCOL_ROLE)
    {
        if (_entities[wallet].wallet == address(0)) return;
        if (_entities[wallet].active) {
            _entities[wallet].active = false;
            _entities[wallet].statusReason = reason;
            emit EntityRevoked(wallet, msg.sender, reason, block.timestamp);
        }
    }

    // =========================================================================
    // Protocol Views
    // =========================================================================

    function isActiveRecipient(address wallet) external view returns (bool) {
        return _entities[wallet].active;
    }

    /// @return active Whether the wallet is a KYC-verified, non-suspended recipient
    /// @return verifiedBy Entity verifier who attested it (used for the four-eyes rule)
    function getRecipientStatus(address wallet)
        external
        view
        returns (bool active, address verifiedBy)
    {
        RegisteredEntity storage e = _entities[wallet];
        return (e.active, e.verifiedBy);
    }

    function getEntityVerifier(address wallet) external view returns (address) {
        return _entities[wallet].verifiedBy;
    }

    function getEntity(address wallet) external view returns (RegisteredEntity memory) {
        return _entities[wallet];
    }

    function getAllEntities() external view returns (RegisteredEntity[] memory list) {
        (list, ) = _getEntitiesPaginated(0, _entityList.length);
    }

    function getEntitiesPaginated(uint256 offset, uint256 limit)
        external
        view
        returns (RegisteredEntity[] memory list, uint256 total)
    {
        return _getEntitiesPaginated(offset, limit);
    }

    function _getEntitiesPaginated(uint256 offset, uint256 limit)
        internal
        view
        returns (RegisteredEntity[] memory list, uint256 total)
    {
        total = _entityList.length;
        if (offset >= total || limit == 0) return (new RegisteredEntity[](0), total);
        uint256 end = offset + limit;
        if (end > total) end = total;
        list = new RegisteredEntity[](end - offset);
        for (uint256 i = 0; i < list.length; i++) {
            list[i] = _entities[_entityList[offset + i]];
        }
    }

    function _checkLen(string calldata s, uint256 maxLen) internal pure {
        uint256 len = bytes(s).length;
        if (len > maxLen) revert StringTooLong(len, maxLen);
    }

    function _filterRole(address[] storage list, bytes32 role)
        internal
        view
        returns (address[] memory activeList)
    {
        uint256 count = 0;
        for (uint256 i = 0; i < list.length; i++) {
            if (hasRole(role, list[i])) count++;
        }
        activeList = new address[](count);
        uint256 idx = 0;
        for (uint256 i = 0; i < list.length; i++) {
            if (hasRole(role, list[i])) {
                activeList[idx++] = list[i];
            }
        }
    }
}
