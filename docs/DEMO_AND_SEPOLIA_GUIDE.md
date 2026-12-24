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

## 2. Deploying to Sepolia

1. Copy `contracts/.env.example` to `contracts/.env` and fill in:
   - `SEPOLIA_RPC_URL` (free from Alchemy or Infura)
   - `DEPLOYER_PRIVATE_KEY` (a new testnet-only wallet with Sepolia ETH)
   - `ENTITY_VERIFIER_ADDRESS` (**a second wallet**, which verifies recipients)
   - `ETHERSCAN_API_KEY` (free from etherscan.io)

   The two wallets must differ. The contract does not let the wallet that verified a recipient approve that recipient's estimates or statements. If `ENTITY_VERIFIER_ADDRESS` is missing, the deploy script prints a warning and the deployer holds every role, so statements for recipients it verifies cannot be reviewed.

2. Deploy. This also updates `frontend/src/abi/deployments.json` for chain ID `11155111`:
   ```bash
   npm run contracts:deploy:sepolia
   ```
3. Verify the source code on Etherscan:
   ```bash
   cd contracts
   npx hardhat verify --network sepolia <RECIPIENT_REGISTRY_ADDRESS>
   npx hardhat verify --network sepolia <TRUSTFUND_ADDRESS> <RECIPIENT_REGISTRY_ADDRESS>
   ```
   The deploy script prints both addresses.
4. To store documents on IPFS, give the document server a Pinata key before starting it (PowerShell):
   ```powershell
   $env:PINATA_JWT="your-key"; npm run proofs:server
   ```
   Keep this key on the server. Do not put it in `frontend/.env`: anything the web app reads from there is visible to every visitor.
5. Switch MetaMask to Sepolia and open `http://localhost:5173`. Transaction hashes now link to Sepolia Etherscan.

On Sepolia the admin role stays with the deployer; the 2-of-2 multisig takes over automatically only on the local chain.

The seed script is for the local chain only. On Sepolia, create a campaign through the app.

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
| 12 | Terminal with `npm run contracts:test` | 28 passing tests |
