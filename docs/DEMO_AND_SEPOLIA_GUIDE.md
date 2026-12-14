# TrustFund — Local Demo, Sepolia Deployment & Report Evidence Guide

## 1. Local Hardhat Demo Setup (4-Role MetaMask Accounts)

After running `npm run contracts:node`, add the Localhost network in MetaMask:
- **Network Name:** `Hardhat Localhost`
- **RPC URL:** `http://127.0.0.1:8545`
- **Chain ID:** `31337`
- **Currency Symbol:** `ETH`

Import the following standard Hardhat development accounts into MetaMask (each starts with `10,000 ETH` locally — **NEVER use these keys on Mainnet!**):

| Role in Demo | Hardhat Account | Address | Private Key (Hardhat Default — Test Only) |
| :--- | :--- | :--- | :--- |
| **Admin / Verifier** | Account #0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| **Charity Organizer** | Account #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` |
| **Donor 1 (60% weight)** | Account #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` |
| **Donor 2 (40% weight)** | Account #3 | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6` |
| **Recipient 1 (Red Cross)** | Account #4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a` |
| **Recipient 2 (School Board)** | Account #5 | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | `0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba` |

---

## 2. Live Walkthrough Using Seeded Demo Data

After running `npm run contracts:deploy:local` and `npm run contracts:seed:local`, 4 realistic campaigns are created on-chain and sample invoices are generated in `docs/sample-proofs/`:

1. **Explore Dashboard (`/`):** View Global KPIs, Global Fund Lifecycle Donut Chart, and 4 campaigns.
2. **Campaign #1 — Live Voting, Direct Payout, Delivery & Tamper Checker (`/campaign/1`):**
   - Milestone #1 (`0.4 ETH`) is already **Confirmed Delivered** to Recipient 1 (`Local Red Cross Relief Unit`).
   - Click **Verify Integrity** on Milestone #1's Invoice Proof:
     - Upload `docs/sample-proofs/milestone1-invoice-original.txt` &rarr; **`INTEGRITY VERIFIED`** (Green).
     - Upload `docs/sample-proofs/milestone1-invoice-TAMPERED.txt` &rarr; **`TAMPERING DETECTED`** (Red).
   - Milestone #2 (`0.6 ETH`) is currently in **Donor Voting** at `40%` (Donor 2 already voted).
   - Switch MetaMask to **Donor 1 (`Account #2`)** &rarr; click **Vote Approve (0.6 ETH weight)** &rarr; Quorum hits `100% >= 50%` &rarr; Milestone #2 unlocks!
   - Switch MetaMask to **Organizer (`Account #1`)** &rarr; click **Release 0.6 ETH Directly to Recipient** &rarr; Observe **Recipient 2's** balance increase by `+0.6 ETH` while Organizer receives `0 ETH`.
   - Switch MetaMask to **Recipient 2 (`Account #5`)** &rarr; open `/recipient` &rarr; click **Confirm Receipt & Anchor Delivery Proof** &rarr; Campaign #1 transitions automatically to **`Completed`**!
3. **End-to-End Donation Tracker (`/tracker`):**
   - Search `1` (Donation ID) or click **Trace My Wallet**.
   - Inspect the **Verifiable Donation Passport**, **Interactive Fund Flow Visualizer**, and click **Export CSV / Export JSON** to download the verifiable on-chain audit statement.
4. **Donor Protection Refund Flow (`/campaign/3`):**
   - Switch MetaMask to **Donor 1 (`Account #2`)** &rarr; open Campaign #3 (*Cancelled*).
   - Click **Claim Refund Now** to withdraw `0.3 ETH` directly from Escrow via pull-over-push.
   - *(Optional Expired Refund Test)*: Run `npm run contracts:fastforward:local` to advance local blockchain time by 25 days, then open Campaign #2 (only 25% funded) to trigger automatic `Failed` status and claim a full refund!
5. **Admin Verification Queue (`/admin`):**
   - Switch MetaMask to **Admin (`Account #0`)** &rarr; approve Pending Campaign #4 (*Winter Warm Coats & Textbooks*) so it becomes `Active`.

---

## 3. Deploying & Verifying on Ethereum Sepolia Testnet (Phase 6 Finalization)

1. Copy `contracts/.env.example` to `contracts/.env` and fill in:
   - `SEPOLIA_RPC_URL` (free from Alchemy or Infura)
   - `DEPLOYER_PRIVATE_KEY` (a fresh MetaMask testnet wallet funded via Sepolia Faucet)
   - `ETHERSCAN_API_KEY` (free from etherscan.io)
2. *(Optional Pinata IPFS)* Copy `frontend/.env.example` to `frontend/.env` and add `VITE_PINATA_JWT` (free tier at pinata.cloud).
3. Deploy to Sepolia (automatically updates `frontend/src/abi/deployments.json` for `chainId: 11155111`):
   ```bash
   npm run contracts:deploy:sepolia
   ```
4. Verify contract source code on Sepolia Etherscan (gives the green checkmark for your report!):
   ```bash
   cd contracts
   npx hardhat verify --network sepolia <DEPLOYED_CONTRACT_ADDRESS>
   ```
5. Switch MetaMask to **Sepolia Testnet** and open `http://localhost:5173`. All transaction hash links in TrustFund will automatically link directly to `https://sepolia.etherscan.io/tx/...`!
