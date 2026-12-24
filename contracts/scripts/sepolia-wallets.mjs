// Creates the testnet wallets once and shows which address needs test ETH.
// The recovery phrase goes to contracts/.env, which git ignores. It is never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ethers } = require("ethers");
const dotenv = require("dotenv");

const ENV_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env");
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const ROLES = {
  0: "Campaign & Statement Verifier (deployer) <- send test ETH here",
  1: "Organizer",
  2: "Donor Alice",
  3: "Donor Bob",
  4: "Recipient 1",
  5: "Recipient 2",
  9: "Recipient KYC Verifier",
  12: "Gas relayer",
};

const text = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf-8") : "";
const env = dotenv.parse(text);
let phrase = env.SEPOLIA_MNEMONIC;
if (!phrase) {
  phrase = ethers.Wallet.createRandom().mnemonic.phrase;
  const gap = text && !text.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(
    ENV_PATH,
    `${gap}# Testnet-only wallets. Never send real money to them.\nSEPOLIA_MNEMONIC="${phrase}"\n`
  );
  console.log(`Created new testnet wallets in ${ENV_PATH}\n`);
}

const provider = new ethers.JsonRpcProvider(env.SEPOLIA_RPC_URL || RPC, 11155111, {
  staticNetwork: true,
});
const root = ethers.HDNodeWallet.fromPhrase(phrase, "", "m/44'/60'/0'/0");
for (const [index, role] of Object.entries(ROLES)) {
  const { address } = root.deriveChild(Number(index));
  const balance = ethers.formatEther(await provider.getBalance(address));
  console.log(`#${index.padEnd(2)} ${address}  ${balance.padEnd(20)} ETH  ${role}`);
}
provider.destroy();
