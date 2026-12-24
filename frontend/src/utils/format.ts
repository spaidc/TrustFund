import { ethers } from "ethers";
import { chainNow } from "./clock";

export function shortAddress(address?: string, chars = 4): string {
  if (!address) return "";
  return `${address.slice(0, chars + 2)}...${address.slice(-chars)}`;
}

export function isTokenCampaign(token?: string): boolean {
  return Boolean(token && token !== ethers.ZeroAddress);
}

export function getAssetSymbol(token?: string): string {
  return isTokenCampaign(token) ? "USDC" : "ETH";
}

export function getAssetDecimals(token?: string): number {
  return isTokenCampaign(token) ? 6 : 18;
}

export function formatAsset(amount: bigint, token?: string, decimals?: number): string {
  const dec = getAssetDecimals(token);
  const num = Number(ethers.formatUnits(amount, dec));
  if (num === 0) return "0";
  const shownDecimals = decimals ?? (isTokenCampaign(token) ? 2 : 4);
  if (num < Math.pow(10, -shownDecimals)) return `< ${Math.pow(10, -shownDecimals)}`;
  return Number(num.toFixed(shownDecimals)).toLocaleString("en-US", {
    maximumFractionDigits: shownDecimals,
  });
}

export function parseAssetAmount(valueStr: string, token?: string): bigint {
  return ethers.parseUnits(valueStr, getAssetDecimals(token));
}

export function formatEth(wei: bigint, decimals = 4): string {
  const num = Number(ethers.formatEther(wei));
  if (num === 0) return "0";
  if (num < 0.0001) return "< 0.0001";
  return Number(num.toFixed(decimals)).toString();
}

export function formatDateTime(unixSeconds: number): string {
  if (!unixSeconds) return "—";
  return new Date(unixSeconds * 1000).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTimeRemaining(deadlineSeconds: number): string {
  const diff = deadlineSeconds - chainNow();
  if (diff <= 0) return "Deadline passed";
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  if (days > 0) return `${days}d ${hours}h left`;
  const mins = Math.floor((diff % 3600) / 60);
  return `${hours}h ${mins}m left`;
}

export function getNetworkName(chainId: number): string {
  if (chainId === 31337) return "Hardhat Local";
  if (chainId === 11155111) return "Sepolia Testnet";
  if (chainId === 1) return "Ethereum Mainnet";
  return `Chain #${chainId}`;
}

export function getExplorerTxUrl(chainId: number, txHash: string): string | null {
  if (chainId === 11155111) return `https://sepolia.etherscan.io/tx/${txHash}`;
  if (chainId === 1) return `https://etherscan.io/tx/${txHash}`;
  return null;
}

export function getExplorerAddressUrl(chainId: number, address: string): string | null {
  if (chainId === 11155111) return `https://sepolia.etherscan.io/address/${address}`;
  if (chainId === 1) return `https://etherscan.io/address/${address}`;
  return null;
}

const CONTRACT_ERROR_MESSAGES: Record<string, string> = {
  PreviousMilestoneNotSettled:
    "The previous milestone is not settled yet. Its expense statement must be accepted first.",
  SpentAmountInvalid: "The reported total must be above zero and no more than the amount received.",
  SameAttestorNotAllowed:
    "Four-eyes rule: the wallet that KYC-verified this recipient cannot also approve it.",
  RecipientNotVerified: "This recipient is not active in the Verified Registry.",
  RecipientConsentPending: "Every recipient must accept its assignment before approval.",
  MilestoneUnderDispute: "This milestone is under dispute. Wait for the flag to be resolved.",
  ReviewWindowStillOpen: "The 7-day review window is still open.",
  StatementNotOverdue: "The statement deadline has not passed yet.",
  GracePeriodNotElapsed: "The 7-day grace period after the statement deadline is still running.",
  SelfDealingNotAllowed: "The organizer wallet cannot be a recipient of its own campaign.",
  InvalidPartySignature: "The signature does not match the recipient or the submitted data.",
  SignatureExpired: "The signature has expired. Please sign again.",
  Unauthorized: "This wallet is not allowed to perform this action.",
};

export function parseContractError(err: unknown): string {
  const revertName = (err as { revert?: { name?: string } | null })?.revert?.name;
  if (revertName && CONTRACT_ERROR_MESSAGES[revertName]) return CONTRACT_ERROR_MESSAGES[revertName];
  const anyErr = err as {
    reason?: string;
    shortMessage?: string;
    message?: string;
    errorName?: string;
    data?: string;
  };
  if (anyErr?.reason) return anyErr.reason;
  if (anyErr?.shortMessage) {
    const cleaned = anyErr.shortMessage.replace(/^execution reverted:\s*/i, "");
    if (cleaned.includes("user rejected")) return "Transaction cancelled in MetaMask.";
    return cleaned;
  }
  if (anyErr?.message) {
    if (anyErr.message.includes("user rejected") || anyErr.message.includes("ACTION_REJECTED")) {
      return "Transaction cancelled in MetaMask.";
    }
    const customMatch = anyErr.message.match(/reverted with custom error '([^']+)'/);
    if (customMatch) return `Smart contract rejected: ${customMatch[1]}`;
    return anyErr.message.slice(0, 180);
  }
  return "Transaction failed. Please check your wallet and inputs.";
}
