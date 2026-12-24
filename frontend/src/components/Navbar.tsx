import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ShieldCheck,
  Wallet,
  AlertTriangle,
  ChevronDown,
  UserCheck,
  LogOut,
  Repeat,
  Eye,
  User,
  Check,
} from "lucide-react";
import {
  LOCAL_DEMO_ACCOUNTS,
  UserRole,
  getHomeRouteForRole,
  useWeb3,
} from "../context/Web3Context";
import { getNetworkName, shortAddress } from "../utils/format";

const ROLE_DISPLAY: Record<UserRole, { label: string; badgeClass: string }> = {
  guest: { label: "Guest", badgeClass: "bg-slate-100 text-slate-600" },
  admin: { label: "Admin", badgeClass: "bg-purple-100 text-purple-700" },
  organizer: { label: "Organizer", badgeClass: "bg-indigo-100 text-indigo-700" },
  donor: { label: "Donor", badgeClass: "bg-emerald-100 text-emerald-700" },
  recipient: { label: "Recipient", badgeClass: "bg-sky-100 text-sky-700" },
};

const ROLE_NAV_ITEMS: Record<UserRole, Array<{ to: string; label: string }>> = {
  guest: [
    { to: "/", label: "Explore" },
    { to: "/tracker", label: "Verify Receipt" },
  ],
  donor: [
    { to: "/", label: "Explore" },
    { to: "/my-donations", label: "My Contributions" },
    { to: "/tracker", label: "Verify Receipt" },
  ],
  organizer: [
    { to: "/organizer", label: "My Campaigns" },
    { to: "/create", label: "Create Campaign" },
    { to: "/", label: "Explore" },
  ],
  recipient: [
    { to: "/recipient", label: "Payouts & Statements" },
    { to: "/", label: "Campaigns" },
  ],
  admin: [
    { to: "/admin", label: "Admin Dashboard" },
    { to: "/tracker", label: "Global Audit" },
    { to: "/", label: "All Campaigns" },
  ],
};

export const Navbar: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [nameSavedMsg, setNameSavedMsg] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const {
    account,
    balanceEth,
    chainId,
    walletMode,
    activeRole,
    contractAddress,
    isConnected,
    isPaused,
    isConnecting,
    myUsername,
    updateMyUsername,
    connectWallet,
    selectLocalDemoAccount,
    setMetaMaskWorkspaceRole,
    disconnectWallet,
    switchNetwork,
  } = useWeb3();

  useEffect(() => {
    setNameInput(myUsername);
  }, [myUsername, account]);

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingName(true);
    setNameSavedMsg(null);
    try {
      await updateMyUsername(nameInput);
      setNameSavedMsg("Saved!");
      setTimeout(() => setNameSavedMsg(null), 2000);
    } catch {
      setNameSavedMsg("Failed");
    } finally {
      setSavingName(false);
    }
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const navItems = ROLE_NAV_ITEMS[activeRole];
  const roleMeta = ROLE_DISPLAY[activeRole];
  const logoTarget = getHomeRouteForRole(activeRole);

  const isActive = (path: string) =>
    path === "/" ? location.pathname === "/" : location.pathname.startsWith(path);

  const handleSelectLocalRole = async (idx: number) => {
    setMenuOpen(false);
    const nextRole = await selectLocalDemoAccount(idx);
    navigate(getHomeRouteForRole(nextRole));
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      {isPaused && (
        <div className="bg-rose-600 px-4 py-1.5 text-center text-xs font-medium text-white flex items-center justify-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          Protocol is currently paused by Admin.
        </div>
      )}

      {!contractAddress && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs text-amber-900 flex flex-wrap items-center justify-center gap-3">
          <span>
            Contract not deployed on <strong>{getNetworkName(chainId)}</strong>.
          </span>
          <button
            onClick={() => switchNetwork(31337)}
            className="rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 cursor-pointer"
          >
            Switch to Hardhat Local
          </button>
          <button
            onClick={() => switchNetwork(11155111)}
            className="rounded-md bg-slate-800 px-2.5 py-1 font-semibold text-white hover:bg-slate-900 cursor-pointer"
          >
            Switch to Sepolia
          </button>
        </div>
      )}

      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-8">
          <Link to={logoTarget} className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900">
              TrustFund
            </span>
          </Link>

          <nav className="hidden lg:flex items-center gap-1">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  isActive(item.to)
                    ? "bg-slate-100 text-slate-900 font-semibold"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Right: Network + Wallet / Role Switcher */}
        <div className="flex items-center gap-2.5" ref={menuRef}>
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                chainId === 11155111 ? "bg-indigo-500" : "bg-emerald-500"
              }`}
            />
            {getNetworkName(chainId)}
          </span>

          <div className="relative">
            {isConnected && account ? (
              <button
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs hover:bg-slate-50 transition cursor-pointer shadow-2xs"
              >
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${roleMeta.badgeClass}`}
                >
                  {roleMeta.label}
                </span>
                {myUsername && (
                  <span className="font-semibold text-slate-900 max-w-[110px] truncate">
                    {myUsername}
                  </span>
                )}
                <span className="font-mono font-semibold text-slate-600">
                  {shortAddress(account, 4)}
                </span>
                <span className="hidden sm:inline text-slate-400">&bull;</span>
                <span className="hidden sm:inline font-medium text-slate-600">
                  {Number(balanceEth).toFixed(2)} ETH
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>
            ) : (
              <button
                onClick={() => setMenuOpen((o) => !o)}
                disabled={isConnecting}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5 opacity-90" />
                <span>{isConnecting ? "Connecting..." : "Guest · Sign In"}</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            )}

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl z-50 space-y-3">
                {/* Display Name / Username Profile (for any connected wallet, esp. Donors) */}
                {isConnected && account && (
                  <form
                    onSubmit={handleSaveUsername}
                    className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                        <User className="h-3.5 w-3.5 text-emerald-600" />
                        Display Name / Nickname
                      </span>
                      {nameSavedMsg && (
                        <span className="inline-flex items-center gap-0.5 font-bold text-emerald-700">
                          <Check className="h-3 w-3" /> {nameSavedMsg}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        maxLength={40}
                        placeholder="e.g., Minh Anh, Alice..."
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs focus:border-emerald-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={savingName}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        {savingName ? "..." : "Save"}
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Shown alongside <span className="font-mono">{shortAddress(account, 4)}</span> on campaigns you support.
                    </div>
                  </form>
                )}

                {/* MetaMask Section */}
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Web3 Wallet
                  </div>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      connectWallet();
                    }}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                      walletMode === "metamask" && isConnected
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Wallet className="h-4 w-4" />
                      {walletMode === "metamask" && isConnected
                        ? "MetaMask Connected"
                        : "Connect MetaMask"}
                    </span>
                    <span className="text-[10px] opacity-80">Local &amp; Sepolia</span>
                  </button>

                  {/* Allow MetaMask users (e.g. on Sepolia) to toggle Donor <-> Organizer mode */}
                  {walletMode === "metamask" &&
                    isConnected &&
                    (activeRole === "donor" || activeRole === "organizer") && (
                      <button
                        onClick={() => {
                          const target = activeRole === "donor" ? "organizer" : "donor";
                          setMetaMaskWorkspaceRole(target);
                          setMenuOpen(false);
                          navigate(getHomeRouteForRole(target));
                        }}
                        className="mt-2 w-full flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <Repeat className="h-3.5 w-3.5" />
                        {activeRole === "donor"
                          ? "Switch to Charity Organizer Workspace"
                          : "Switch to Donor Workspace"}
                      </button>
                    )}
                </div>

                {/* Quick Role Switcher (Hardhat Local 31337 only) */}
                {chainId === 31337 && (
                  <div className="border-t border-slate-100 pt-2.5">
                    <div className="px-2 pb-1.5 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Quick Role Switcher (Local)
                      </span>
                      <span className="text-[10px] text-emerald-600 font-medium">1-Click Demo</span>
                    </div>
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {LOCAL_DEMO_ACCOUNTS.map((demo) => {
                        const selected =
                          walletMode === "local-demo" &&
                          account?.toLowerCase() === demo.address.toLowerCase();
                        return (
                          <button
                            key={demo.index}
                            onClick={() => handleSelectLocalRole(demo.index)}
                            className={`w-full flex items-center justify-between rounded-xl px-2.5 py-2 text-left transition cursor-pointer ${
                              selected
                                ? "bg-emerald-50 border border-emerald-200"
                                : "hover:bg-slate-50 border border-transparent"
                            }`}
                          >
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    ROLE_DISPLAY[demo.role].badgeClass
                                  }`}
                                >
                                  {demo.shortRole}
                                </span>
                                <span className="text-xs font-semibold text-slate-800">
                                  {demo.roleLabel}
                                </span>
                                {selected && (
                                  <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {demo.description}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-2">
                  {isConnected ? (
                    <button
                      onClick={() => {
                        setMenuOpen(false);
                        disconnectWallet();
                        navigate("/");
                      }}
                      className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Log Out &amp; View as Guest
                    </button>
                  ) : (
                    <div className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-50 border border-slate-200 py-1.5 text-[11px] font-medium text-slate-600">
                      <Eye className="h-3.5 w-3.5 text-slate-500" /> Currently viewing as Public Guest (Read-Only)
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile / Tablet Nav */}
      <div className="flex lg:hidden overflow-x-auto border-t border-slate-100 px-3 py-1.5 gap-1">
        {navItems.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ${
              isActive(item.to)
                ? "bg-slate-100 text-slate-900 font-semibold"
                : "text-slate-600"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </div>
    </header>
  );
};
