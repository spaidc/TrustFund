// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IVoucherRegistry {
    function isAllowedToken(address token) external view returns (bool);
    function isEntityVerifier(address account) external view returns (bool);
    function isInvoiceVerifier(address account) external view returns (bool);
    function getEntityRoleAndVerifier(address wallet)
        external
        view
        returns (bool active, uint8 entityType, address verifiedBy);
}

/**
 * @title AidVoucher1155
 * @notice Soulbound (non-transferable) ERC-1155 Closed-Loop Humanitarian Aid Vouchers
 *         inspired by UN WFP Building Blocks:
 *           - Sponsor funds a voucher program in whitelisted USDC (or Native ETH).
 *           - Vouchers are minted to end-beneficiary / household wallets (cannot be transferred
 *             to other EOAs or resold on secondary markets).
 *           - Vouchers can ONLY be redeemed at active, single-role Vendors verified in
 *             RecipientRegistry, atomically burning vouchers and paying the Vendor.
 *           - Supports gasless EIP-712 `redeemVoucherWithSignature` so beneficiaries with
 *             0 ETH can redeem food/aid vouchers at a local vendor terminal (vendor/relayer pays gas).
 */
contract AidVoucher1155 is ERC1155, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IVoucherRegistry public immutable registry;

    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256(
            "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
        );
    bytes32 private constant EIP712_NAME_HASH = keccak256("AidVoucher1155");
    bytes32 private constant EIP712_VERSION_HASH = keccak256("1");
    bytes32 public constant VOUCHER_REDEEM_TYPEHASH =
        keccak256(
            "VoucherRedemption(uint256 programId,address beneficiary,address vendor,uint256 quantity,bytes32 receiptHash,uint256 nonce,uint256 deadline)"
        );
    uint256 private constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    struct VoucherProgram {
        uint256 id;
        uint256 campaignId;
        address sponsor;
        address token; // address(0) = ETH, else whitelisted ERC-20 (USDC)
        uint256 unitValue;
        uint256 maxSupply;
        uint256 issuedCount;
        uint256 redeemedCount;
        uint256 expiry;
        string title;
        string category;
        string metadataCID;
        bool reclaimed;
    }

    uint256 public programCount;
    mapping(uint256 => VoucherProgram) private _programs;
    mapping(address => uint256) public nonces;

    error Unauthorized();
    error InvalidProgramId();
    error EmptyInput();
    error InvalidAmount();
    error InvalidExpiry();
    error TokenNotAllowed(address token);
    error ExceedsMaxSupply(uint256 requested, uint256 remaining);
    error ProgramExpired();
    error ProgramNotExpired();
    error AlreadyReclaimed();
    error NonTransferableVoucher();
    error VendorNotWhitelisted(address vendor);
    error SignatureExpired();
    error InvalidBeneficiarySignature(address expected, address recovered);
    error InsufficientVoucherBalance();
    error TransferFailed();

    event VoucherProgramCreated(
        uint256 indexed programId,
        uint256 indexed campaignId,
        address indexed sponsor,
        address token,
        uint256 unitValue,
        uint256 maxSupply,
        uint256 expiry,
        string title
    );

    event VouchersIssued(
        uint256 indexed programId,
        address indexed issuer,
        address indexed beneficiary,
        uint256 quantity,
        uint256 timestamp
    );

    event VoucherRedeemed(
        uint256 indexed programId,
        address indexed beneficiary,
        address indexed vendor,
        uint256 quantity,
        uint256 payoutAmount,
        string receiptCID,
        bytes32 receiptHash,
        bool gaslessRelay,
        uint256 timestamp
    );

    event ExpiredEscrowReclaimed(
        uint256 indexed programId,
        address indexed sponsor,
        uint256 amount,
        uint256 timestamp
    );

    constructor(address registryAddress) ERC1155("") {
        if (registryAddress == address(0)) revert EmptyInput();
        registry = IVoucherRegistry(registryAddress);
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

    /**
     * @notice Funds a closed-loop ERC-1155 voucher program backed 1:1 by escrowed USDC or ETH.
     */
    function createProgram(
        uint256 campaignId,
        address token,
        uint256 unitValue,
        uint256 maxSupply,
        uint256 durationSeconds,
        string calldata title,
        string calldata category,
        string calldata metadataCID
    ) external payable nonReentrant returns (uint256 programId) {
        if (bytes(title).length == 0 || bytes(category).length == 0) revert EmptyInput();
        if (unitValue == 0 || maxSupply == 0) revert InvalidAmount();
        if (durationSeconds < 60 || durationSeconds > 365 days) revert InvalidExpiry();
        if (!registry.isAllowedToken(token)) revert TokenNotAllowed(token);

        uint256 totalRequired = unitValue * maxSupply;
        if (token == address(0)) {
            if (msg.value != totalRequired) revert InvalidAmount();
        } else {
            if (msg.value != 0) revert InvalidAmount();
            uint256 beforeBal = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), totalRequired);
            if (IERC20(token).balanceOf(address(this)) - beforeBal != totalRequired) {
                revert InvalidAmount();
            }
        }

        programId = ++programCount;
        uint256 expiry = block.timestamp + durationSeconds;

        _programs[programId] = VoucherProgram({
            id: programId,
            campaignId: campaignId,
            sponsor: msg.sender,
            token: token,
            unitValue: unitValue,
            maxSupply: maxSupply,
            issuedCount: 0,
            redeemedCount: 0,
            expiry: expiry,
            title: title,
            category: category,
            metadataCID: metadataCID,
            reclaimed: false
        });

        emit VoucherProgramCreated(
            programId,
            campaignId,
            msg.sender,
            token,
            unitValue,
            maxSupply,
            expiry,
            title
        );
    }

    /**
     * @notice Issues soulbound ERC-1155 aid vouchers to household/beneficiary wallets.
     *         Callable by the program sponsor or a Registry verifier.
     */
    function issueVouchers(
        uint256 programId,
        address[] calldata beneficiaries,
        uint256[] calldata quantities
    ) external {
        VoucherProgram storage p = _getProgram(programId);
        if (
            msg.sender != p.sponsor &&
            !registry.isEntityVerifier(msg.sender) &&
            !registry.isInvoiceVerifier(msg.sender)
        ) {
            revert Unauthorized();
        }
        if (block.timestamp > p.expiry) revert ProgramExpired();
        if (beneficiaries.length == 0 || beneficiaries.length != quantities.length) {
            revert InvalidAmount();
        }

        uint256 batchTotal = 0;
        for (uint256 i = 0; i < beneficiaries.length; i++) {
            if (beneficiaries[i] == address(0) || quantities[i] == 0) revert InvalidAmount();
            batchTotal += quantities[i];
        }
        uint256 remaining = p.maxSupply - p.issuedCount;
        if (batchTotal > remaining) revert ExceedsMaxSupply(batchTotal, remaining);

        p.issuedCount += batchTotal;
        for (uint256 i = 0; i < beneficiaries.length; i++) {
            _mint(beneficiaries[i], programId, quantities[i], "");
            emit VouchersIssued(programId, msg.sender, beneficiaries[i], quantities[i], block.timestamp);
        }
    }

    /**
     * @notice Direct redemption by a beneficiary wallet at a whitelisted Vendor.
     */
    function redeemVoucher(
        uint256 programId,
        address payable vendor,
        uint256 quantity,
        string calldata receiptCID,
        bytes32 receiptHash
    ) external nonReentrant {
        _redeem(programId, msg.sender, vendor, quantity, receiptCID, receiptHash, false);
    }

    /**
     * @notice Gasless last-mile redemption: beneficiary (0 ETH) signs an EIP-712 VoucherRedemption
     *         at the vendor's point-of-sale, and the vendor or Paymaster relayer pays the gas.
     */
    function redeemVoucherWithSignature(
        uint256 programId,
        address beneficiary,
        address payable vendor,
        uint256 quantity,
        string calldata receiptCID,
        bytes32 receiptHash,
        uint256 sigDeadline,
        bytes calldata beneficiarySignature
    ) external nonReentrant {
        if (block.timestamp > sigDeadline) revert SignatureExpired();
        uint256 currentNonce = nonces[beneficiary]++;
        bytes32 structHash = keccak256(
            abi.encode(
                VOUCHER_REDEEM_TYPEHASH,
                programId,
                beneficiary,
                vendor,
                quantity,
                receiptHash,
                currentNonce,
                sigDeadline
            )
        );
        _verifyEIP712(structHash, beneficiarySignature, beneficiary);
        _redeem(programId, beneficiary, vendor, quantity, receiptCID, receiptHash, true);
    }

    /**
     * @notice Reclaims unredeemed escrow after program expiry back to sponsor.
     */
    function reclaimExpiredEscrow(uint256 programId) external nonReentrant {
        VoucherProgram storage p = _getProgram(programId);
        if (msg.sender != p.sponsor) revert Unauthorized();
        if (block.timestamp <= p.expiry) revert ProgramNotExpired();
        if (p.reclaimed) revert AlreadyReclaimed();

        uint256 unredeemed = p.maxSupply - p.redeemedCount;
        uint256 refundAmount = unredeemed * p.unitValue;
        p.reclaimed = true;

        if (refundAmount > 0) {
            _transferAsset(p.token, payable(p.sponsor), refundAmount);
        }
        emit ExpiredEscrowReclaimed(programId, p.sponsor, refundAmount, block.timestamp);
    }

    function getProgram(uint256 programId) external view returns (VoucherProgram memory) {
        return _getProgram(programId);
    }

    function getAllPrograms() external view returns (VoucherProgram[] memory list) {
        list = new VoucherProgram[](programCount);
        for (uint256 i = 0; i < programCount; i++) {
            list[i] = _programs[i + 1];
        }
    }

    // =========================================================================
    // Soulbound Guard & Internal Helpers
    // =========================================================================

    /**
     * @dev Enforces closed-loop non-transferability: vouchers can ONLY be minted (from == 0)
     *      or burned upon verified vendor redemption (to == 0). Peer-to-peer resale is blocked.
     */
    function _update(
        address from,
        address to,
        uint256[] memory ids,
        uint256[] memory values
    ) internal override {
        if (from != address(0) && to != address(0)) {
            revert NonTransferableVoucher();
        }
        super._update(from, to, ids, values);
    }

    function _redeem(
        uint256 programId,
        address beneficiary,
        address payable vendor,
        uint256 quantity,
        string calldata receiptCID,
        bytes32 receiptHash,
        bool gaslessRelay
    ) internal {
        VoucherProgram storage p = _getProgram(programId);
        if (block.timestamp > p.expiry) revert ProgramExpired();
        if (quantity == 0) revert InvalidAmount();
        if (bytes(receiptCID).length == 0 || receiptHash == bytes32(0)) revert EmptyInput();

        // Only active, single-role Vendors in RecipientRegistry can redeem aid vouchers
        (bool vActive, uint8 vType, ) = registry.getEntityRoleAndVerifier(vendor);
        if (!vActive || vType != 0) revert VendorNotWhitelisted(vendor);
        if (vendor == beneficiary || vendor == p.sponsor) revert VendorNotWhitelisted(vendor);
        if (balanceOf(beneficiary, programId) < quantity) revert InsufficientVoucherBalance();

        uint256 payout = quantity * p.unitValue;
        p.redeemedCount += quantity;
        _burn(beneficiary, programId, quantity);

        _transferAsset(p.token, vendor, payout);

        emit VoucherRedeemed(
            programId,
            beneficiary,
            vendor,
            quantity,
            payout,
            receiptCID,
            receiptHash,
            gaslessRelay,
            block.timestamp
        );
    }

    function _transferAsset(address token, address payable to, uint256 amount) internal {
        if (token == address(0)) {
            (bool ok, ) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    function _verifyEIP712(
        bytes32 structHash,
        bytes calldata sig,
        address expectedSigner
    ) internal view {
        if (sig.length != 65) revert InvalidBeneficiarySignature(expectedSigner, address(0));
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
            revert InvalidBeneficiarySignature(expectedSigner, address(0));
        }
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
        address recovered = ecrecover(digest, v, r, s);
        if (recovered == address(0) || recovered != expectedSigner) {
            revert InvalidBeneficiarySignature(expectedSigner, recovered);
        }
    }

    function _getProgram(uint256 programId) internal view returns (VoucherProgram storage) {
        if (programId == 0 || programId > programCount) revert InvalidProgramId();
        return _programs[programId];
    }
}
