import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { BrowserProvider, Contract, JsonRpcProvider, Provider, Signer, ethers } from "ethers";
import {
  fetchAllCampaigns,
  fetchAllMilestonesByCampaign,
  getTrustFundContract,
  getContractAddress,
  getRegistryAddress,
  getRegistryContract,
} from "../services/contractService";

interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

export type UserRole = "guest" | "donor" | "organizer" | "recipient" | "admin";

export interface LocalDemoAccount {
  index: number;
  roleLabel: string;
  role: Exclude<UserRole, "guest">;
  shortRole: "Admin" | "Organizer" | "Donor" | "Recipient";
  description: string;
  address: string;
}

export const LOCAL_DEMO_ACCOUNTS: LocalDemoAccount[] = [
  {
    index: 0,
    roleLabel: "Admin / Verifier",
    role: "admin",
    shortRole: "Admin",
    description: "Registry, disputes & campaign approval",
    address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  },
  {
    index: 1,
    roleLabel: "Charity Organizer",
    role: "organizer",
    shortRole: "Organizer",
    description: "Manage campaigns & itemized invoices",
    address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  },
  {
    index: 2,
    roleLabel: "Donor 1 (Alice)",
    role: "donor",
    shortRole: "Donor",
    description: "60% voting power on Campaign #1",
    address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  },
  {
    index: 3,
    roleLabel: "Donor 2 (Bob)",
    role: "donor",
    shortRole: "Donor",
    description: "40% voting power on Campaign #1",
    address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  },
  {
    index: 4,
    roleLabel: "Beneficiary 1 (Red Cross)",
    role: "recipient",
    shortRole: "Recipient",
    description: "Accepts consent & confirms M1 delivery",
    address: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
  },
  {
    index: 5,
    roleLabel: "Beneficiary 2 (School Board)",
    role: "recipient",
    shortRole: "Recipient",
    description: "Confirms M2 & Campaign #4 consent",
    address: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
  },
  {
    index: 6,
    roleLabel: "Vendor 1 (Relief Logistics)",
    role: "recipient",
    shortRole: "Recipient",
    description: "Verified supplier receiving M1 payouts",
    address: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
  },
  {
    index: 8,
    roleLabel: "Applicant (Mekong Clinic)",
    role: "recipient",
    shortRole: "Recipient",
    description: "Pending self-verification application",
    address: "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f",
  },
];

export function getHomeRouteForRole(role: UserRole): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "organizer":
      return "/organizer";
    case "recipient":
      return "/recipient";
    case "donor":
      return "/my-donations";
    default:
      return "/";
  }
}

type WalletMode = "metamask" | "local-demo";

interface Web3ContextValue {
  account: string | null;
  balanceEth: string;
  chainId: number;
  walletMode: WalletMode;
  activeRole: UserRole;
  activeDemoAccount: LocalDemoAccount | null;
  provider: Provider | null;
  signer: Signer | null;
  readContract: Contract | null;
  writeContract: Contract | null;
  readRegistry: Contract | null;
  writeRegistry: Contract | null;
  contractAddress: string | null;
  registryAddress: string | null;
  isConnected: boolean;
  isMetaMaskAvailable: boolean;
  isAdmin: boolean;
  isVerifier: boolean;
  isPaused: boolean;
  isConnecting: boolean;
  connectionError: string | null;
  refreshTick: number;
  connectWallet: () => Promise<void>;
  selectLocalDemoAccount: (accountIndex: number) => Promise<UserRole>;
  setMetaMaskWorkspaceRole: (role: "donor" | "organizer" | "recipient") => void;
  disconnectWallet: () => void;
  switchNetwork: (targetChainId: number) => Promise<void>;
  triggerRefresh: () => void;
}

const DEFAULT_RPC_URL =
  (import.meta.env.VITE_DEFAULT_RPC_URL as string) || "http://127.0.0.1:8545";
const DEFAULT_CHAIN_ID = Number(import.meta.env.VITE_DEFAULT_CHAIN_ID || 31337);
const LOCAL_DEMO_STORAGE_KEY = "trustfund_local_demo_idx";
const MM_ROLE_OVERRIDE_KEY = "trustfund_mm_role_pref";

const Web3Context = createContext<Web3ContextValue | null>(null);

export const Web3Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [walletMode, setWalletMode] = useState<WalletMode>(() => {
    const saved = localStorage.getItem(LOCAL_DEMO_STORAGE_KEY);
    return saved !== null ? "local-demo" : "metamask";
  });
  const [demoIndex, setDemoIndex] = useState<number | null>(() => {
    const saved = localStorage.getItem(LOCAL_DEMO_STORAGE_KEY);
    return saved !== null ? Number(saved) : null;
  });
  const [mmRolePref, setMmRolePref] = useState<"donor" | "organizer" | "recipient" | null>(() => {
    const saved = localStorage.getItem(MM_ROLE_OVERRIDE_KEY);
    return saved === "organizer" || saved === "donor" || saved === "recipient" ? saved : null;
  });

  const [account, setAccount] = useState<string | null>(null);
  const [balanceEth, setBalanceEth] = useState<string>("0");
  const [chainId, setChainId] = useState<number>(DEFAULT_CHAIN_ID);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [signer, setSigner] = useState<Signer | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [isVerifier, setIsVerifier] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [detectedOnChainRole, setDetectedOnChainRole] = useState<UserRole>("guest");
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const isMetaMaskAvailable = typeof window !== "undefined" && Boolean(window.ethereum);

  const triggerRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const syncAccountMetadata = useCallback(
    async (activeProvider: Provider, activeChainId: number, userAddress: string | null) => {
      try {
        if (userAddress) {
          const bal = await activeProvider.getBalance(userAddress);
          setBalanceEth(Number(ethers.formatEther(bal)).toFixed(4));
        } else {
          setBalanceEth("0");
        }

        const contract = getTrustFundContract(activeChainId, activeProvider);
        const registry = getRegistryContract(activeChainId, activeProvider);
        if (!contract || !registry) {
          setIsAdmin(false);
          setIsVerifier(false);
          setIsPaused(false);
          setDetectedOnChainRole(userAddress ? "donor" : "guest");
          return;
        }

        const pausedState = await contract.paused();
        setIsPaused(Boolean(pausedState));

        if (!userAddress) {
          setIsAdmin(false);
          setIsVerifier(false);
          setDetectedOnChainRole("guest");
          return;
        }

        const [hasAdmin, hasVerifier, entity] = await Promise.all([
          registry.isAdmin(userAddress),
          registry.isVerifier(userAddress),
          registry.getEntity(userAddress),
        ]);
        setIsAdmin(Boolean(hasAdmin));
        setIsVerifier(Boolean(hasVerifier));

        if (hasAdmin || hasVerifier) {
          setDetectedOnChainRole("admin");
          return;
        }

        if (entity && entity.wallet && entity.wallet !== ethers.ZeroAddress) {
          setDetectedOnChainRole("recipient");
          return;
        }

        try {
          const campaigns = await fetchAllCampaigns(contract);
          const lower = userAddress.toLowerCase();
          if (campaigns.some((c) => c.organizer.toLowerCase() === lower)) {
            setDetectedOnChainRole("organizer");
            return;
          }
          const msMap = await fetchAllMilestonesByCampaign(contract, campaigns);
          const isAssigned = Object.values(msMap).some((list) =>
            list.some(
              (m) =>
                m.vendor.toLowerCase() === lower || m.beneficiary.toLowerCase() === lower
            )
          );
          if (isAssigned) {
            setDetectedOnChainRole("recipient");
            return;
          }
        } catch {
          // ignore
        }

        setDetectedOnChainRole("donor");
      } catch (err) {
        console.warn("Could not sync account/contract metadata:", err);
      }
    },
    []
  );

  const initializeProvider = useCallback(async () => {
    if (walletMode === "local-demo" && demoIndex !== null) {
      try {
        const rpcProvider = new JsonRpcProvider(DEFAULT_RPC_URL);
        const localSigner = await rpcProvider.getSigner(demoIndex);
        const addr = await localSigner.getAddress();
        setProvider(rpcProvider);
        setSigner(localSigner);
        setAccount(addr);
        setChainId(DEFAULT_CHAIN_ID);
        await syncAccountMetadata(rpcProvider, DEFAULT_CHAIN_ID, addr);
        return;
      } catch (err) {
        console.warn("Local demo signer unavailable:", err);
      }
    }

    if (window.ethereum) {
      try {
        const browserProvider = new BrowserProvider(window.ethereum);
        const network = await browserProvider.getNetwork();
        const detectedChainId = Number(network.chainId);
        const accounts = (await window.ethereum.request({
          method: "eth_accounts",
        })) as string[];

        setChainId(detectedChainId);
        setProvider(browserProvider);

        if (accounts && accounts.length > 0) {
          const activeSigner = await browserProvider.getSigner();
          const addr = await activeSigner.getAddress();
          setAccount(addr);
          setSigner(activeSigner);
          await syncAccountMetadata(browserProvider, detectedChainId, addr);
        } else {
          setAccount(null);
          setSigner(null);
          await syncAccountMetadata(browserProvider, detectedChainId, null);
        }
        return;
      } catch (err) {
        console.warn("BrowserProvider init failed:", err);
      }
    }

    const fallbackProvider = new JsonRpcProvider(DEFAULT_RPC_URL);
    setProvider(fallbackProvider);
    setChainId(DEFAULT_CHAIN_ID);
    setAccount(null);
    setSigner(null);
    await syncAccountMetadata(fallbackProvider, DEFAULT_CHAIN_ID, null);
  }, [walletMode, demoIndex, syncAccountMetadata]);

  useEffect(() => {
    initializeProvider();
  }, [initializeProvider, refreshTick]);

  useEffect(() => {
    if (!window.ethereum || walletMode !== "metamask") return;

    const handleAccountsChanged = () => {
      localStorage.removeItem(MM_ROLE_OVERRIDE_KEY);
      setMmRolePref(null);
      initializeProvider();
      triggerRefresh();
    };
    const handleChainChanged = () => {
      initializeProvider();
      triggerRefresh();
    };

    window.ethereum.on("accountsChanged", handleAccountsChanged);
    window.ethereum.on("chainChanged", handleChainChanged);
    return () => {
      window.ethereum?.removeListener("accountsChanged", handleAccountsChanged);
      window.ethereum?.removeListener("chainChanged", handleChainChanged);
    };
  }, [walletMode, initializeProvider, triggerRefresh]);

  const connectWallet = useCallback(async () => {
    setConnectionError(null);
    if (!window.ethereum) {
      setConnectionError("MetaMask is not installed. Use Local Role Switcher or install MetaMask.");
      return;
    }
    setIsConnecting(true);
    try {
      localStorage.removeItem(LOCAL_DEMO_STORAGE_KEY);
      setDemoIndex(null);
      setWalletMode("metamask");
      await window.ethereum.request({ method: "eth_requestAccounts" });
      triggerRefresh();
    } catch (err) {
      setConnectionError((err as { message?: string })?.message || "Failed to connect MetaMask.");
    } finally {
      setIsConnecting(false);
    }
  }, [triggerRefresh]);

  const selectLocalDemoAccount = useCallback(
    async (accountIndex: number): Promise<UserRole> => {
      setConnectionError(null);
      localStorage.setItem(LOCAL_DEMO_STORAGE_KEY, String(accountIndex));
      localStorage.removeItem(MM_ROLE_OVERRIDE_KEY);
      setMmRolePref(null);
      setDemoIndex(accountIndex);
      setWalletMode("local-demo");
      triggerRefresh();
      return LOCAL_DEMO_ACCOUNTS.find((a) => a.index === accountIndex)?.role || "donor";
    },
    [triggerRefresh]
  );

  const setMetaMaskWorkspaceRole = useCallback(
    (role: "donor" | "organizer" | "recipient") => {
      localStorage.setItem(MM_ROLE_OVERRIDE_KEY, role);
      setMmRolePref(role);
    },
    []
  );

  const disconnectWallet = useCallback(() => {
    localStorage.removeItem(LOCAL_DEMO_STORAGE_KEY);
    localStorage.removeItem(MM_ROLE_OVERRIDE_KEY);
    setDemoIndex(null);
    setMmRolePref(null);
    setWalletMode("metamask");
    setAccount(null);
    setSigner(null);
    setDetectedOnChainRole("guest");
    triggerRefresh();
  }, [triggerRefresh]);

  const switchNetwork = useCallback(
    async (targetChainId: number) => {
      if (!window.ethereum) return;
      localStorage.removeItem(LOCAL_DEMO_STORAGE_KEY);
      setDemoIndex(null);
      setWalletMode("metamask");
      const hexChainId = `0x${targetChainId.toString(16)}`;
      try {
        await window.ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: hexChainId }],
        });
      } catch (err) {
        const code = (err as { code?: number })?.code;
        if (code === 4902 && targetChainId === 31337) {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: hexChainId,
                chainName: "Hardhat Localhost (8545)",
                rpcUrls: ["http://127.0.0.1:8545"],
                nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
              },
            ],
          });
        } else {
          throw err;
        }
      }
      triggerRefresh();
    },
    [triggerRefresh]
  );

  const activeDemoAccount = useMemo(() => {
    if (!account) return null;
    return (
      LOCAL_DEMO_ACCOUNTS.find((d) => d.address.toLowerCase() === account.toLowerCase()) ||
      null
    );
  }, [account]);

  const activeRole: UserRole = useMemo(() => {
    if (!account) return "guest";
    if (walletMode === "local-demo" && activeDemoAccount) return activeDemoAccount.role;
    if (detectedOnChainRole === "admin") return "admin";
    if (mmRolePref) return mmRolePref;
    return detectedOnChainRole;
  }, [account, walletMode, activeDemoAccount, detectedOnChainRole, mmRolePref]);

  const contractAddress = useMemo(() => getContractAddress(chainId), [chainId]);
  const registryAddress = useMemo(() => getRegistryAddress(chainId), [chainId]);

  const readContract = useMemo(
    () => (provider ? getTrustFundContract(chainId, provider) : null),
    [chainId, provider]
  );
  const writeContract = useMemo(
    () => (signer ? getTrustFundContract(chainId, signer) : null),
    [chainId, signer]
  );
  const readRegistry = useMemo(
    () => (provider ? getRegistryContract(chainId, provider) : null),
    [chainId, provider]
  );
  const writeRegistry = useMemo(
    () => (signer ? getRegistryContract(chainId, signer) : null),
    [chainId, signer]
  );

  const value: Web3ContextValue = {
    account,
    balanceEth,
    chainId,
    walletMode,
    activeRole,
    activeDemoAccount,
    provider,
    signer,
    readContract,
    writeContract,
    readRegistry,
    writeRegistry,
    contractAddress,
    registryAddress,
    isConnected: Boolean(account),
    isMetaMaskAvailable,
    isAdmin,
    isVerifier,
    isPaused,
    isConnecting,
    connectionError,
    refreshTick,
    connectWallet,
    selectLocalDemoAccount,
    setMetaMaskWorkspaceRole,
    disconnectWallet,
    switchNetwork,
    triggerRefresh,
  };

  return <Web3Context.Provider value={value}>{children}</Web3Context.Provider>;
};

export function useWeb3(): Web3ContextValue {
  const ctx = useContext(Web3Context);
  if (!ctx) throw new Error("useWeb3 must be used within a Web3Provider");
  return ctx;
}
