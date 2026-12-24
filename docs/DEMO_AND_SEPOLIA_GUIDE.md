# TrustFund — MetaMask Demo and Sepolia Deployment Guide

For the demo script itself, see [DEMO_CHEAT_SHEET.md](DEMO_CHEAT_SHEET.md).

## 1. Using MetaMask on the local chain

The app has a built-in account switcher, so MetaMask is optional. To use it, run `npm run contracts:node` and add this network:

- **Network name:** `Hardhat Localhost`
- **RPC URL:** `http://127.0.0.1:8545`
- **Chain ID:** `31337`
- **Currency symbol:** `ETH`

Import the accounts you need. These are Hardhat's public test keys. **Never send real money to them.**

| Role in the demo | Account | Address | Private key (public test key) |
| :--- | :-: | :--- | :--- |
| **Campaign & Statement Verifier** | #0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| **Organizer** | #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` |
| **Donor Alice (60%)** | #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` |
| **Donor Bob (40%)** | #3 | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6` |
| **Recipient (Red Cross)** | #4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a` |
| **Recipient (School Board)** | #5 | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | `0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba` |

The Recipient KYC Verifier is account #9. `npm run contracts:node` prints its key at startup.

---

## 2. Running on Sepolia

The scripts deploy the contracts, run one complete campaign and write the evidence to [sepolia/](sepolia/). Run the commands inside `contracts/`.

1. **Create the wallets.** This writes a new testnet-only recovery phrase to `contracts/.env`, which git ignores, and prints one address per role:
   ```bash
   npm run sepolia:wallets
   ```
2. **Get test ETH** for wallet `#0` from a faucet. 0.02 ETH is plenty at normal testnet prices: the run on 24 December 2026 used less than 0.01 ETH. Wallet `#0` pays for the deployment and sends gas money to the other wallets.
3. **Add the keys** to `contracts/.env` (see `contracts/.env.example`): `PINATA_JWT` for IPFS and `ETHERSCAN_API_KEY` for `sepolia:verify`.
4. **Deploy, verify and run:**
   ```bash
   npm run sepolia:deploy
   npm run sepolia:verify
   npm run sepolia:demo
   ```
   `sepolia:demo` saves its progress after every transaction. If it stops, run it again and it continues. To try the same steps without test ETH, start the local node, deploy locally and run `npm run sepolia:rehearse`.
5. **Check the result.** This compares every document in the repository, on IPFS and on-chain. It needs no key, so anyone can run it:
   ```bash
   npm run sepolia:check
   ```
6. **Open the app on Sepolia data** (from the project root). It is read-only without MetaMask, and it reads documents from IPFS, so no local blockchain or document server is needed:
   ```bash
   npm run frontend:sepolia
   ```

The recipients sign their consent and statements, and a relayer wallet (`#12`) pays their gas. To use **File without gas** in the app on Sepolia, start the document server with `RELAYER_PRIVATE_KEY` set to a funded testnet wallet.

Keep `PINATA_JWT` on the server side. Do not put it in `frontend/.env`: anything the web app reads from there is visible to every visitor.

---

## 3. Screenshots for the report

Ready-made captures of most of these are in [screenshots/](screenshots/).

| # | Screen | What it shows |
| :-: | :--- | :--- |
| 1 | `/campaign/1` → Statement (sao kê) | Totals, ledger and matching balance |
| 2 | Same tab, **Show invoices** open | Seller, tax ID, invoice number, file |
| 3 | Same tab, *How the money is accounted for* | Comparison with a company's advance and settlement |
| 4 | `/campaign/1` → Funds & Flow | Donors → Escrow → Recipient → Statement |
| 5 | Verify Statement Hash with the original file | Hash matches |
| 6 | Verify Statement Hash with the changed file | Change detected |
| 7 | `/campaign/1` → Milestone 2 | Estimate and donor vote |
| 8 | `/campaign/6` → Milestone 2 | Locked until milestone 1 is accepted |
| 9 | `/recipient` as #5, statement form open | One line per invoice, totals checked |
| 10 | `/admin` → Statements as #0 | Estimate next to the statement, accept or return |
| 11 | `/campaign/3` as #2 | Refund from a cancelled campaign |
| 12 | [sepolia/README.md](sepolia/README.md) and one transaction opened on Etherscan | The same cycle on a public blockchain |
| 13 | Terminal with `npm run contracts:test` | 28 passing tests |
