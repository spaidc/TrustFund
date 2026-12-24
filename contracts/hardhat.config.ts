import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const SEPOLIA_RPC_URL =
  process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
// Testnet-only wallets, created by `npm run sepolia:wallets`.
const SEPOLIA_MNEMONIC = process.env.SEPOLIA_MNEMONIC || "";
const ETHERSCAN_API_KEY = process.env.ETHERSCAN_API_KEY || "";
const REPORT_GAS = process.env.REPORT_GAS === "true";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      evmVersion: "cancun",
      optimizer: {
        enabled: true,
        runs: 1,
      },
      viaIR: true,
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    ...(SEPOLIA_MNEMONIC
      ? {
          sepolia: {
            url: SEPOLIA_RPC_URL,
            accounts: { mnemonic: SEPOLIA_MNEMONIC, count: 20 },
            chainId: 11155111,
          },
        }
      : {}),
  },
  gasReporter: {
    enabled: REPORT_GAS,
    currency: "USD",
    showMethodSig: true,
  },
  etherscan: {
    enabled: Boolean(ETHERSCAN_API_KEY),
    apiKey: ETHERSCAN_API_KEY,
  },
  // The Sourcify API that this plugin version calls has been shut down
  sourcify: {
    enabled: false,
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
