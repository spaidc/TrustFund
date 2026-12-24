# TrustFund on the Sepolia testnet

One complete campaign, run on a public blockchain on 2026-12-24. Every link below opens a public page, so each step can be checked without installing the app.

**What is real and what is not.** The transactions are real and public. The money is test money: the donations use a test USDC token deployed for this project. The organisations, invoices and tax IDs are fictional samples. All wallets belong to the project team, which played every role.

## Follow one donation

Alice donates 600 test USDC to a campaign that raises 1,000.

| What happens | Amount | Proof |
| :--- | ---: | :--- |
| Alice donates to the escrow contract | 600 | [`0xef5202cc…bbf299`](https://sepolia.etherscan.io/tx/0xef5202cc30ecb19eeba9bbbd0bafdde0a147a7d13b39b29241f77d5006bbf299) |
| Donors vote, then the escrow pays the relief team | 380 | [`0xf09d5059…b56b1b`](https://sepolia.etherscan.io/tx/0xf09d5059145eb5f521dce929338edfea34cfccf6706c1c1884b057363cb56b1b) |
| The relief team accounts for it with 4 documents | 380 | [`0xe8d8a446…a1ffdb`](https://sepolia.etherscan.io/tx/0xe8d8a446079e926ab3a69f4bdfe9501925d40472ce63ccae422e6ca619a1ffdb) |
| The verifier accepts the statement | | [`0xc2edca80…71707e`](https://sepolia.etherscan.io/tx/0xc2edca8007f4e35362d19d23e0b36d5746a728d57fb4f419d7ea46284871707e) |
| Donors vote, then the escrow pays the school board | 600 | [`0xbd222a0b…652adb`](https://sepolia.etherscan.io/tx/0xbd222a0b0d792e444f14917bbff88f7a84be71716ce729695548b6f838652adb) |
| The school board accounts for it with 3 documents | 600 | [`0xe52a7c97…11456a`](https://sepolia.etherscan.io/tx/0xe52a7c97b03f717f299865053acdddc921f274600913394790bff7b2ad11456a) |
| Alice gets back 60% of the 20 USDC that was not needed | 12 | [`0x6589602e…fea262`](https://sepolia.etherscan.io/tx/0x6589602ea03b1fd32869507974b6adb47cf9d9feb69c8b70366e6735edfea262) |

**The books balance:** 600 + 400 donated = 380 + 600 paid to recipients + 12 + 8 refunded. The escrow holds 0 at the end.

## Two details worth opening

- **A statement was returned.** The first statement for milestone 1 had a receipt without a file. The verifier returned it with a reason ([`0xdc85e7a5…3e2127`](https://sepolia.etherscan.io/tx/0xdc85e7a5b0a28fdd269ae05af1929f44c27a28b39ef5e0a72c170be3733e2127)), and the recipient filed a corrected one ([`0xe8d8a446…a1ffdb`](https://sepolia.etherscan.io/tx/0xe8d8a446079e926ab3a69f4bdfe9501925d40472ce63ccae422e6ca619a1ffdb)). Milestone 2 stayed locked until the correction was accepted.
- **Recipients never needed ETH.** They signed their consent and statements, and a relayer paid the gas. Both recipient wallets hold 0 ETH: [`0x1dF7f3E8F1550b5a66b8230e7D281D67392427e0`](https://sepolia.etherscan.io/address/0x1dF7f3E8F1550b5a66b8230e7D281D67392427e0) and [`0xf31B7dC6D2A5d766d30d0261eCBc56AA1A131e91`](https://sepolia.etherscan.io/address/0xf31B7dC6D2A5d766d30d0261eCBc56AA1A131e91).

## Contracts

| Contract | Address |
| :--- | :--- |
| TrustFund | [`0x70E776d0C6EcC81108668cb74061b849303c8d55`](https://sepolia.etherscan.io/address/0x70E776d0C6EcC81108668cb74061b849303c8d55) |
| TrustFundLib | [`0x76D3256345c52B0ee74006A200DB21995CDE650e`](https://sepolia.etherscan.io/address/0x76D3256345c52B0ee74006A200DB21995CDE650e) |
| RecipientRegistry | [`0xeF75989B4E5Dc302E159DDdFE60F3969bf878DEF`](https://sepolia.etherscan.io/address/0xeF75989B4E5Dc302E159DDdFE60F3969bf878DEF) |
| GovernanceMultisigTimelock | [`0x001ec28e0273E6b77B88D6C0ce992cCB556E9DA4`](https://sepolia.etherscan.io/address/0x001ec28e0273E6b77B88D6C0ce992cCB556E9DA4) |
| MockUSDC (test token) | [`0xa244954087b9caE37602d0382124343CaBba1c87`](https://sepolia.etherscan.io/address/0xa244954087b9caE37602d0382124343CaBba1c87) |

## All campaign transactions

Campaign #1. Times are UTC.

| # | Time | Step | Gas | Transaction |
| :-: | :-: | :--- | ---: | :--- |
| 1 | 09:03:48 | Organizer creates the campaign | 5,264,880 | [`0x84634dc1…bed90d`](https://sepolia.etherscan.io/tx/0x84634dc1f66f60fef4a1f1ed8353ba5de4c9728cffa4ed67054c0936b0bed90d) |
| 2 | 09:04:00 | Recipient 1 accepts by signature; the relayer pays the gas | 54,321 | [`0x588d8253…189e99`](https://sepolia.etherscan.io/tx/0x588d8253a8f4796a5aa47db15f57b55f4b2c81c611e65153f79bf470e7189e99) |
| 3 | 09:04:12 | Recipient 2 accepts by signature; the relayer pays the gas | 54,359 | [`0xf864bdd8…efa029`](https://sepolia.etherscan.io/tx/0xf864bdd8d087d96732ae26a82bad20bafb087acfe13acfe303a61b629aefa029) |
| 4 | 09:04:24 | Verifier approves the campaign | 613,486 | [`0x50e30d9e…d61972`](https://sepolia.etherscan.io/tx/0x50e30d9ed195a35f6f98203a56749ed496458915ce92f2d219bd5cc608d61972) |
| 5 | 09:05:12 | Alice donates 600 USDC | 2,382,678 | [`0xef5202cc…bbf299`](https://sepolia.etherscan.io/tx/0xef5202cc30ecb19eeba9bbbd0bafdde0a147a7d13b39b29241f77d5006bbf299) |
| 6 | 09:06:00 | Bob donates 400 USDC | 2,344,279 | [`0xf4a01824…747706`](https://sepolia.etherscan.io/tx/0xf4a018243676810e4a369f8b4216bc0cef1eb60d8fc74fa9018bd46cc4747706) |
| 7 | 09:06:12 | Organizer submits the milestone 1 estimate (380 USDC) | 1,186,767 | [`0x07d665ce…b60d84`](https://sepolia.etherscan.io/tx/0x07d665ceea891785e663c6c5bc1119f751c76c25cae7b8aef267abb72eb60d84) |
| 8 | 09:06:24 | Verifier endorses the milestone 1 estimate | 168,912 | [`0x353eb312…05326f`](https://sepolia.etherscan.io/tx/0x353eb31222e9c8bad2cbeec3f43b1d720bf9c85b82bee1cea4947f718005326f) |
| 9 | 09:06:36 | Bob (40%) approves milestone 1 | 277,107 | [`0x23ad5698…98d6f4`](https://sepolia.etherscan.io/tx/0x23ad5698e2f8b10ae423e9aae45b2272dadcd2316ee5960fc22eba21d898d6f4) |
| 10 | 09:06:48 | Alice (60%) approves milestone 1; the vote passes | 191,760 | [`0xb4b35b3b…b2ab3e`](https://sepolia.etherscan.io/tx/0xb4b35b3b9c86a41c533775cd953d18b5ab106884ee7ca6eaa1c1a35b1eb2ab3e) |
| 11 | 09:07:00 | Escrow pays 380 USDC straight to recipient 1 | 645,653 | [`0xf09d5059…b56b1b`](https://sepolia.etherscan.io/tx/0xf09d5059145eb5f521dce929338edfea34cfccf6706c1c1884b057363cb56b1b) |
| 12 | 09:07:12 | Recipient 1 files its expense statement without gas | 840,400 | [`0x6cbe84a7…226059`](https://sepolia.etherscan.io/tx/0x6cbe84a767283fd0554bc61dcc74adcb3cd6b25aa86501b1f358165039226059) |
| 13 | 09:07:24 | Verifier returns it: one receipt has no file | 517,284 | [`0xdc85e7a5…3e2127`](https://sepolia.etherscan.io/tx/0xdc85e7a5b0a28fdd269ae05af1929f44c27a28b39ef5e0a72c170be3733e2127) |
| 14 | 09:07:48 | Recipient 1 files a corrected statement | 145,294 | [`0xe8d8a446…a1ffdb`](https://sepolia.etherscan.io/tx/0xe8d8a446079e926ab3a69f4bdfe9501925d40472ce63ccae422e6ca619a1ffdb) |
| 15 | 09:08:00 | Verifier accepts it; milestone 2 unlocks | 510,323 | [`0xc2edca80…71707e`](https://sepolia.etherscan.io/tx/0xc2edca8007f4e35362d19d23e0b36d5746a728d57fb4f419d7ea46284871707e) |
| 16 | 09:08:12 | Organizer submits the milestone 2 estimate (600 USDC) | 1,187,058 | [`0x2b57ae57…e99908`](https://sepolia.etherscan.io/tx/0x2b57ae5707966b0b4cd3f1d67b23a65d6e732dcc494c8167ef95e10826e99908) |
| 17 | 09:08:24 | Verifier endorses the milestone 2 estimate | 168,924 | [`0x85c9ad4c…09b266`](https://sepolia.etherscan.io/tx/0x85c9ad4c3c6e1c846143c9b75d45b643a615a72874b544e0784b3d890009b266) |
| 18 | 09:08:36 | Bob (40%) approves milestone 2 | 277,119 | [`0x9b785e0d…232450`](https://sepolia.etherscan.io/tx/0x9b785e0d5fadea90cc8c2cb538878b823cef4d161c00c1efe512cf47b0232450) |
| 19 | 09:08:48 | Alice (60%) approves milestone 2; the vote passes | 191,772 | [`0x07acea3a…543e1c`](https://sepolia.etherscan.io/tx/0x07acea3af9efdddd7aaf09b32c317f859bba6b36916229f91722a6f297543e1c) |
| 20 | 09:09:00 | Escrow pays 600 USDC straight to recipient 2 | 547,745 | [`0xbd222a0b…652adb`](https://sepolia.etherscan.io/tx/0xbd222a0b0d792e444f14917bbff88f7a84be71716ce729695548b6f838652adb) |
| 21 | 09:09:12 | Recipient 2 files its expense statement without gas | 840,426 | [`0xe52a7c97…11456a`](https://sepolia.etherscan.io/tx/0xe52a7c97b03f717f299865053acdddc921f274600913394790bff7b2ad11456a) |
| 22 | 09:09:24 | Verifier accepts it; the campaign is complete | 634,709 | [`0x51b92705…53c6a0`](https://sepolia.etherscan.io/tx/0x51b92705d46c802c19dd49154321f262e25acb49ec89232bdcdbb9cecb53c6a0) |
| 23 | 09:09:48 | Alice claims her share of the unspent 20 USDC | 501,624 | [`0x6589602e…fea262`](https://sepolia.etherscan.io/tx/0x6589602ea03b1fd32869507974b6adb47cf9d9feb69c8b70366e6735edfea262) |
| 24 | 09:10:12 | Bob claims his share of the unspent 20 USDC | 294,168 | [`0x38ef814d…229064`](https://sepolia.etherscan.io/tx/0x38ef814dc920f0966c140a3ca831a468afb8e355a594ba1a75b5623f2a229064) |

<details>
<summary>Setup: gas money, recipient KYC and test USDC</summary>

| # | Time | Step | Gas | Transaction |
| :-: | :-: | :--- | ---: | :--- |
| 1 | 09:02:24 | Send gas money to organizer | 204,600 | [`0x64df0bcc…ec6d4b`](https://sepolia.etherscan.io/tx/0x64df0bcc25e4b8bfc07f2ef22ab5c879a24052aaa141aa8c5823e0ea31ec6d4b) |
| 2 | 09:02:36 | Send gas money to alice | 204,600 | [`0x162d7e36…9b75cd`](https://sepolia.etherscan.io/tx/0x162d7e3652c4a02003365fd405dcfdd3fec49af768e91c089c40de6b4b9b75cd) |
| 3 | 09:02:48 | Send gas money to bob | 204,600 | [`0xe9842d47…e8834a`](https://sepolia.etherscan.io/tx/0xe9842d476c04655fc63e329b27dbd6ff965ef07f33d977a2785be8aafce8834a) |
| 4 | 09:03:00 | Send gas money to kycVerifier | 204,600 | [`0xd350ff37…28ddda`](https://sepolia.etherscan.io/tx/0xd350ff37c0aeedd150edc03e302c504aa96684fd046f1c453bd2c2e11028ddda) |
| 5 | 09:03:12 | Send gas money to relayer | 204,600 | [`0xcdfda005…ee0d2e`](https://sepolia.etherscan.io/tx/0xcdfda005e1a2cc4b5f8d3ba2560b22a839b165461e9c9420148eecf5a4ee0d2e) |
| 6 | 09:03:24 | KYC verifier registers recipient 1 | 1,354,634 | [`0x297bf773…9c2ba1`](https://sepolia.etherscan.io/tx/0x297bf77326aa324d74d177c1db6a72f09abeffcba3588472bff71e432a9c2ba1) |
| 7 | 09:03:36 | KYC verifier registers recipient 2 | 1,477,340 | [`0x67257d6b…43c2da`](https://sepolia.etherscan.io/tx/0x67257d6b3254b08a48e3dda90695a09e2570689ca35da2f9417706e42543c2da) |
| 8 | 09:04:48 | Alice gets test USDC | 238,155 | [`0x2e63ec20…8d5f56`](https://sepolia.etherscan.io/tx/0x2e63ec20efd292aa8dc3ab75dffddec6b1535db991dd854ba75b1b131e8d5f56) |
| 9 | 09:05:00 | Alice allows the escrow to take 600 USDC | 127,854 | [`0xc3c9b834…b9e735`](https://sepolia.etherscan.io/tx/0xc3c9b83414c12b8365309ba767ff3f69681e5ae3b0ee0719bc41f16603b9e735) |
| 10 | 09:05:24 | Bob gets test USDC | 140,235 | [`0xeb947fe1…91cd6e`](https://sepolia.etherscan.io/tx/0xeb947fe17937059a397cf337b6c0cc3e7a8d38e8767b60a70ad5570ba591cd6e) |
| 11 | 09:05:36 | Bob allows the escrow to take 400 USDC | 127,854 | [`0x73959ed4…7c4771`](https://sepolia.etherscan.io/tx/0x73959ed4a5ec59502a240ceb21acbfe00bfef5a4b73e46893b3ba7d1b27c4771) |

</details>

Total: 35 transactions, 24,330,120 gas.

## Documents

The contract stores the SHA-256 hash of each estimate and statement. A statement contains the hash of every invoice file, so changing any file breaks the chain of hashes.

| Document | SHA-256 |
| :--- | :--- |
| [kyc-recipient-1.json](documents/kyc-recipient-1.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmYaokpdzcPBirz52j1xXUGAxnyMSsPvgvDRs5ZuAEyQCh) | `0x7817be2b15ce8503a822f9ff1025e3ca56f2450c961d57a1b261e631fc37e97e` |
| [kyc-recipient-2.json](documents/kyc-recipient-2.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmfNZDgTJqZL2VkXE7XcLy8hiaRRNjaw8RUzWSoYDCNBr9) | `0x2f34ff935bcf254c7493abf80347ac60bdd36e7a317e5b3cf559fd2a4d32331f` |
| [campaign-proposal.json](documents/campaign-proposal.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmThGmwNurtFHqTnFLfySC8u2f8hsRSqgKToFW2LNPceDU) | `0x99b6f3963a6b95c6d5b4b6afc5b5b48cbb7b171ade4197fd1ab2a48d795cb205` |
| [campaign-due-diligence.json](documents/campaign-due-diligence.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmRiGnXbbH3jvG1zbLGmfn9sey88YQrnr97VephWLzGoiv) | `0x65afd050b8ce72b982514eb4fa28da3286629946c7bcb35641e85b94bc38b1f4` |
| [milestone-1-estimate.json](documents/milestone-1-estimate.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmchLtAHt9oQnLkBnNNZ6U1kvERox1sCq8ourAbPZDBAFx) | `0xea625d04e6826ed9af604c2dd8b95da0d720b61815f93f701e86717296ae852b` |
| [invoice-00000412.pdf](documents/invoice-00000412.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmTXKkx4PoVLhh2DzeDyfh3SF3eQsdPtAvekF76huafeyM) | `0xf058d3fdae36c3ed6ac6833d36ae4aa509d79b0f53bdb4b8e73886232d638c04` |
| [invoice-00001093.pdf](documents/invoice-00001093.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmfSqXLvuSSdFPjFqc3ndzwrPgU9trGTKWRCUb35dRN6md) | `0xcdea1a1ba3cc8e24bc454cd9a46f1887b436a07bdea16fcb09524a7200b4dcc8` |
| [invoice-00000077.pdf](documents/invoice-00000077.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmaoDx5qkW1ditffaV3W92zN3FHN5oa3Sdo85PZQjjhkCX) | `0x520f1e2e64f5b2ea8a842e7472a33cc50b1a20c1273fdce924db7f6214686685` |
| [milestone-1-statement-round-1.json](documents/milestone-1-statement-round-1.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmaJowTRfqNwf6nMz7d1PoFXv3aebqd8kb6K5a22iZJMXe) | `0xcc43d7b82d0aeb44373d9eed9919e555a1babf2ef8c4137967710ffd67811aea` |
| [receipt-R-01.pdf](documents/receipt-R-01.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmRrRtZ9NneJ9h9nBh9taFaQontymuQtqdJdz8cVngAccJ) | `0x6448a8cbea07a20e291c837aa59f5ee2a7262054700b93d183ceddf90f3e8f9b` |
| [milestone-1-statement-round-2.json](documents/milestone-1-statement-round-2.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmZbBnTEUs5v4XdbuyrdJNgcXJaPmnp5hZttfc1tHKV1FV) | `0x07f2c30c3f23493c415a61898a17774ba6818c0ca759c55a111dd3bc71aa6a48` |
| [milestone-2-estimate.json](documents/milestone-2-estimate.json) · [IPFS](https://ipfs.filebase.io/ipfs/Qme5b33FhyLy8WCoj7cEthywAMnimxHBDejP98RLiLRX4m) | `0x7c9fc459fb9ef10bcaa75463f2595dbdb82db9cf1fa53b0340e5cabe661df083` |
| [invoice-00000531.pdf](documents/invoice-00000531.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmSexaBGY9fhwcpcmMEhXteWr1Nyr4qJ1CEz4qV3zCzdwL) | `0xdffefcef31e313093393bd6a231a19e6f46b3dd0650cbb7bbab17d55188f01c9` |
| [invoice-00000218.pdf](documents/invoice-00000218.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmTWGBhf8hgUDnwajfujtdK51KJWYcKKJXTJAk7C2hYKsf) | `0xc18d3373314c675b5d49e2be355cf23c5dc5bc7bf2e6835882696f763ad15271` |
| [receipt-R-02.pdf](documents/receipt-R-02.pdf) · [IPFS](https://ipfs.filebase.io/ipfs/QmRThibcgA3f1Ro83Exzz2cPxuRzof8JcUPxdMhLN2Hkiv) | `0xbf736d58e7bdc8939bfa0699912b5a58dcf016569969320361b35a6f7958ac6f` |
| [milestone-2-statement-round-1.json](documents/milestone-2-statement-round-1.json) · [IPFS](https://ipfs.filebase.io/ipfs/QmX1WtWSfJc8MFt1j7FXFCadGioX5CiKBoHFhnGEApyrkY) | `0x01528498ff7fd966d8d1722baf3e61606e1c2028ad4758c0794c5647b84fec4f` |

**Check one yourself.** Download the milestone 1 statement and compute its hash (PowerShell):

```powershell
Get-FileHash milestone-1-statement-round-2.json -Algorithm SHA256
```

The result matches `statementHash` in the *StatementSubmitted* event of [`0xe8d8a446…a1ffdb`](https://sepolia.etherscan.io/tx/0xe8d8a446079e926ab3a69f4bdfe9501925d40472ce63ccae422e6ca619a1ffdb). To check every document at once, run `npm --prefix contracts run sepolia:check`.

## Wallets

| Role | Address |
| :--- | :--- |
| Campaign & Statement Verifier | [`0x2Ce54203aF341D6e3D85c433A438C5dAF56968BA`](https://sepolia.etherscan.io/address/0x2Ce54203aF341D6e3D85c433A438C5dAF56968BA) |
| Recipient KYC Verifier | [`0x2A5a7256F28919C59c1ED1cEB3991c560DA24C54`](https://sepolia.etherscan.io/address/0x2A5a7256F28919C59c1ED1cEB3991c560DA24C54) |
| Organizer | [`0xC3bC48d43D493375F82720DD9F4A68e6010Dac71`](https://sepolia.etherscan.io/address/0xC3bC48d43D493375F82720DD9F4A68e6010Dac71) |
| Donor Alice | [`0xC04D885d9ee956B35da8C038D7Bd7B143d4586a7`](https://sepolia.etherscan.io/address/0xC04D885d9ee956B35da8C038D7Bd7B143d4586a7) |
| Donor Bob | [`0xEb393f0a405931E3620B40EfBe87Ed8D86d1981F`](https://sepolia.etherscan.io/address/0xEb393f0a405931E3620B40EfBe87Ed8D86d1981F) |
| Recipient 1: Quang Tri Relief Team (Demo) | [`0x1dF7f3E8F1550b5a66b8230e7D281D67392427e0`](https://sepolia.etherscan.io/address/0x1dF7f3E8F1550b5a66b8230e7D281D67392427e0) |
| Recipient 2: Ban X Primary School Board (Demo) | [`0xf31B7dC6D2A5d766d30d0261eCBc56AA1A131e91`](https://sepolia.etherscan.io/address/0xf31B7dC6D2A5d766d30d0261eCBc56AA1A131e91) |
| Gas relayer | [`0x3Fe3c25cDC48fBD64EF5A1d08f53F63F35b3585b`](https://sepolia.etherscan.io/address/0x3Fe3c25cDC48fBD64EF5A1d08f53F63F35b3585b) |

The raw data behind this page is in [evidence.json](evidence.json).
