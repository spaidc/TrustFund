// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title RecipientRegistry
 * @notice On-chain identity registry for verified Vendors (suppliers/contractors) and
 *         Beneficiaries (schools, local Red Cross units, communes), plus Verifier governance
 *         and self-service verification applications.
 */
contract RecipientRegistry is AccessControl {
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");
    bytes32 public constant PROTOCOL_ROLE = keccak256("PROTOCOL_ROLE");

    enum EntityType {
        Vendor,
        Beneficiary,
        Both
    }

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
        EntityType entityType;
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
    address[] private _verifierList;
    mapping(address => bool) private _verifierTracked;

    error InvalidAddress();
    error EmptyField();
    error AlreadyRegisteredActive();
    error ApplicationNotPending();
    error EntityNotFound();

    event EntityApplied(
        address indexed wallet,
        string orgName,
        string category,
        EntityType entityType,
        string legalDocCID,
        bytes32 legalDocHash,
        uint256 timestamp
    );

    event EntityRegistered(
        address indexed wallet,
        string orgName,
        string category,
        EntityType entityType,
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

    event VerifierUpdated(address indexed account, bool added, address indexed admin);

    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(VERIFIER_ROLE, msg.sender);
        _verifierList.push(msg.sender);
        _verifierTracked[msg.sender] = true;
    }

    // =========================================================================
    // Verifier & Protocol Role Management
    // =========================================================================

    function setProtocolContract(address protocol) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (protocol == address(0)) revert InvalidAddress();
        _grantRole(PROTOCOL_ROLE, protocol);
    }

    function addVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _grantRole(VERIFIER_ROLE, account);
        if (!_verifierTracked[account]) {
            _verifierList.push(account);
            _verifierTracked[account] = true;
        }
        emit VerifierUpdated(account, true, msg.sender);
    }

    function removeVerifier(address account) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (account == address(0)) revert InvalidAddress();
        _revokeRole(VERIFIER_ROLE, account);
        emit VerifierUpdated(account, false, msg.sender);
    }

    function getVerifiers() external view returns (address[] memory activeVerifiers) {
        uint256 count = 0;
        for (uint256 i = 0; i < _verifierList.length; i++) {
            if (hasRole(VERIFIER_ROLE, _verifierList[i])) count++;
        }
        activeVerifiers = new address[](count);
        uint256 idx = 0;
        for (uint256 i = 0; i < _verifierList.length; i++) {
            if (hasRole(VERIFIER_ROLE, _verifierList[i])) {
                activeVerifiers[idx++] = _verifierList[i];
            }
        }
    }

    function isVerifier(address account) external view returns (bool) {
        return hasRole(VERIFIER_ROLE, account);
    }

    function isAdmin(address account) external view returns (bool) {
        return hasRole(DEFAULT_ADMIN_ROLE, account);
    }

    // =========================================================================
    // Self-Service Verification Application Queue
    // =========================================================================

    function applyForVerification(
        string calldata orgName,
        string calldata category,
        EntityType entityType,
        string calldata legalDocCID,
        bytes32 legalDocHash
    ) external {
        if (bytes(orgName).length == 0 || bytes(category).length == 0) revert EmptyField();
        if (bytes(legalDocCID).length == 0 || legalDocHash == bytes32(0)) revert EmptyField();
        if (_entities[msg.sender].active) revert AlreadyRegisteredActive();

        if (_entities[msg.sender].wallet == address(0)) {
            _entityList.push(msg.sender);
        }

        _entities[msg.sender] = RegisteredEntity({
            wallet: msg.sender,
            orgName: orgName,
            category: category,
            entityType: entityType,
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
            entityType,
            legalDocCID,
            legalDocHash,
            block.timestamp
        );
    }

    function approveApplication(address wallet) external onlyRole(VERIFIER_ROLE) {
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
            e.entityType,
            e.legalDocCID,
            e.legalDocHash,
            msg.sender,
            block.timestamp
        );
    }

    function rejectApplication(address wallet, string calldata reason)
        external
        onlyRole(VERIFIER_ROLE)
    {
        RegisteredEntity storage e = _entities[wallet];
        if (e.wallet == address(0)) revert EntityNotFound();
        if (e.applicationStatus != ApplicationStatus.Pending) revert ApplicationNotPending();
        if (bytes(reason).length == 0) revert EmptyField();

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
        EntityType entityType,
        string calldata legalDocCID,
        bytes32 legalDocHash
    ) external onlyRole(VERIFIER_ROLE) {
        if (wallet == address(0)) revert InvalidAddress();
        if (bytes(orgName).length == 0 || bytes(category).length == 0) revert EmptyField();
        if (bytes(legalDocCID).length == 0 || legalDocHash == bytes32(0)) revert EmptyField();

        if (_entities[wallet].wallet == address(0)) {
            _entityList.push(wallet);
        }

        _entities[wallet] = RegisteredEntity({
            wallet: wallet,
            orgName: orgName,
            category: category,
            entityType: entityType,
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
            entityType,
            legalDocCID,
            legalDocHash,
            msg.sender,
            block.timestamp
        );
    }

    function revokeEntity(address wallet, string calldata reason)
        external
        onlyRole(VERIFIER_ROLE)
    {
        if (_entities[wallet].wallet == address(0)) revert EntityNotFound();
        if (bytes(reason).length == 0) revert EmptyField();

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
    // Views
    // =========================================================================

    function isActiveVendor(address wallet) external view returns (bool) {
        RegisteredEntity storage e = _entities[wallet];
        return e.active && (e.entityType == EntityType.Vendor || e.entityType == EntityType.Both);
    }

    function isActiveBeneficiary(address wallet) external view returns (bool) {
        RegisteredEntity storage e = _entities[wallet];
        return
            e.active &&
            (e.entityType == EntityType.Beneficiary || e.entityType == EntityType.Both);
    }

    function getEntity(address wallet) external view returns (RegisteredEntity memory) {
        return _entities[wallet];
    }

    function getAllEntities() external view returns (RegisteredEntity[] memory list) {
        list = new RegisteredEntity[](_entityList.length);
        for (uint256 i = 0; i < _entityList.length; i++) {
            list[i] = _entities[_entityList[i]];
        }
    }
}
