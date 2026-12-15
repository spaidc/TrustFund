// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockUSDC
 * @notice 6-decimal ERC-20 stablecoin for local Hardhat & testnet charity escrow demonstrations.
 *         On Ethereum Mainnet/Sepolia production deployments, configure the official Circle USDC
 *         contract address in RecipientRegistry.setAllowedToken().
 */
contract MockUSDC is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 1_000 * 10 ** 6; // 1,000 USDC

    constructor() ERC20("USD Coin (TrustFund Demo)", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
