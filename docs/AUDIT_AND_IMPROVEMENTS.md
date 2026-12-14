# CharityTrace — Audit nghiệp vụ & bảo mật, các điểm cần cải thiện

> **Phạm vi:** `contracts/contracts/CharityTrace.sol`, `frontend/src/**` (services, context, components chính), test suite, cấu hình chạy hiện tại (localhost, không có `.env` → IPFS chạy ở chế độ *local-fallback*).
> **Cách làm:** đọc code + viết 7 test PoC trên Hardhat để chứng minh các lỗ hổng nghiệp vụ (cả 7 đều **pass**, tức là lỗ hổng tồn tại thật). File PoC nằm ngoài repo, có thể copy vào `contracts/test/` để chạy lại (xem [Phụ lục A](#phụ-lục-a--poc-tests)).
> **Góc nhìn:** đánh giá *bản chất* sản phẩm so với claim *"Blockchain for transparent tracking from donor to recipient in charity"*, không bám vào implementation plan.

---

## 0. Kết luận nhanh (TL;DR)

| Câu hỏi | Trả lời ngắn |
|---|---|
| Code Solidity có "sạch" không? | **Có, ở tầng kỹ thuật cơ bản**: CEI, `ReentrancyGuard`, custom errors, pull-refund, có test reentrancy. Không thấy lỗi kiểu mất tiền do reentrancy/overflow. |
| Dự án có đúng claim *"donor → recipient tracking"* không? | **Chỉ đúng một nửa.** Thứ được theo dõi là *ETH đi từ ví donor → contract → một địa chỉ ví do organizer tự khai*. Hệ thống **không biết ví đó là của ai**, **không biết tiền được tiêu vào đâu** sau khi tới ví, và **"bằng chứng" chỉ là hash của file do chính người xin tiền upload**. |
| Có phải toy project không? | **Về mặt nghiệp vụ: đúng là đang ở mức "crowdfunding escrow + milestone voting" (giống Kickstarter on-chain)**, chưa phải hệ thống truy vết từ thiện. Lỗ hổng lớn nhất không nằm ở Solidity mà ở **mô hình tin cậy (trust model)**: mọi "bảo đảm" đều có thể bị organizer vượt qua bằng 2 ví phụ (đã chứng minh bằng PoC P1). |
| Vấn đề nghiêm trọng nhất | (1) Anti-self-dealing chỉ chặn đúng 1 địa chỉ → organizer rút được toàn bộ tiền của donor khác. (2) Không có danh tính/đăng ký recipient. (3) Proof không được ai xác thực, và ở chế độ hiện tại **donor khác không thể xem được proof** (nằm trong `localStorage` của người upload). (4) Tiền có thể **kẹt vĩnh viễn** khi voting bế tắc hoặc organizer bỏ đi. |

---

## 1. So khớp claim với thực tế

| Claim (README / UI) | Thực tế trong code | Đánh giá |
|---|---|---|
| "Non-custodial escrow, organizer can never withdraw funds to personal wallets (Anti-Self-Dealing)" | Chỉ kiểm `m.recipient != msg.sender` ([CharityTrace.sol L384](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L384)). Organizer dùng ví thứ 2 là xong. | ❌ Claim sai về bản chất (PoC **P1**) |
| "Stake-weighted governance (Anti-Sybil)" | Weight = ETH đã góp. Đây là **plutocracy**, không phải anti-Sybil. Không có snapshot: whale vào sau khi request vẫn quyết định được. | ⚠️ Gây hiểu nhầm (PoC **P1**, **P5**) |
| "Direct-to-Recipient… verified beneficiary wallet" | Recipient là địa chỉ + `recipientName` **do organizer tự gõ**. Không có registry, không có chữ ký đồng ý của recipient, verifier không attest địa chỉ. "Verified" chỉ là chữ trên UI. | ❌ |
| "Cryptographic document integrity / Tamper checker" | Chỉ chứng minh *file không bị sửa sau khi anchor*, **không chứng minh nội dung là thật**. CID và hash không được ràng buộc với nhau. Ở mode hiện tại CID = `local-sha256:...` chỉ tồn tại trong trình duyệt người upload. | ⚠️ Đúng về kỹ thuật, sai về ý nghĩa nghiệp vụ |
| "Recipient closes the traceability loop by confirmReceipt()" | Recipient tự xác nhận mình nhận tiền — thông tin này **chain đã có sẵn** (event `FundsDisbursed`). Không ai kiểm chứng delivery proof; không có dispute sau khi confirm. | ⚠️ Vòng lặp "đóng" mang tính hình thức |
| "Verifiable Donation Passport" | Là phép chia tỷ lệ trên frontend ([DonationPassportCard.tsx](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/components/DonationPassportCard.tsx#L34-L44)), không có gì "verifiable" (không NFT/SBT, không chữ ký, không on-chain record riêng). | ⚠️ Marketing > thực chất |
| "Cancelled or expired campaigns automatically unlock refunds" | Đúng với Cancelled / Failed. Nhưng **goal đã đạt + quá hạn + organizer bỏ đi → không có đường refund** (PoC **P2**). | ⚠️ Thiếu case quan trọng |

---

## 2. Đào sâu nghiệp vụ: một hệ thống truy vết từ thiện thật cần gì?

Tham chiếu các hệ thống thực tế: **WFP Building Blocks** (UN, cứu trợ người tị nạn), **Alice.si** (social impact, trả tiền theo kết quả được kiểm chứng), **Binance Charity / Pink Care Token**, **GiveTrack (BitGive)**, **UNICEF CryptoFund**, **AidCoin/AIDChain**.

### 2.1. Chuỗi giá trị thật của một khoản từ thiện

```mermaid
flowchart LR
    D[Donor] --> P[Nền tảng / Escrow]
    P --> O["Tổ chức thực hiện - NGO / Organizer"]
    O --> V["Nhà cung cấp - Vendor / Supplier"]
    O --> B["Người thụ hưởng cuối - Beneficiary"]
    V --> B
    A["Kiểm toán / Field auditor - Oracle"] -. xác nhận .-> V
    A -. xác nhận .-> B
```

CharityTrace hiện chỉ phủ đoạn **Donor → Escrow → "một địa chỉ ví"**. Các đoạn quan trọng nhất về mặt minh bạch — *ví đó là ai*, *mua cái gì của ai*, *người thụ hưởng cuối có thật sự nhận không* — đều nằm **ngoài chain và không có cơ chế tin cậy**.

### 2.2. Bài toán "Oracle problem" — cốt lõi của mọi DApp từ thiện

Blockchain chỉ đảm bảo **tính toàn vẹn của dữ liệu đã ghi**, không đảm bảo **dữ liệu đó đúng với thế giới thực**. Một hệ thống nghiêm túc phải trả lời: *ai chịu trách nhiệm xác nhận sự kiện ngoài đời, và họ bị phạt thế nào nếu nói dối?*

| Cơ chế | Hệ thống thực tế dùng | CharityTrace |
|---|---|---|
| Recipient/vendor được định danh, whitelist | WFP (merchant whitelist), Alice (validator chỉ định) | ❌ Không có |
| Proof được **ký bởi bên phát hành** (vendor ký hóa đơn, validator ký attestation) | Alice (validator ký outcome), EAS attestations | ❌ Proof do organizer tự upload |
| Kiểm toán viên độc lập có stake/bond, bị slash nếu sai | Kleros, UMA optimistic oracle | ❌ Verifier là EOA admin, không chịu trách nhiệm on-chain |
| Thời gian khiếu nại (challenge window) | UMA, Optimistic governance | ❌ |
| Người thụ hưởng cuối nhận **voucher/token chỉ tiêu được ở vendor whitelist** | WFP Building Blocks, Sarafu (Grassroots Economics) | ❌ Recipient nhận ETH tự do |

### 2.3. Các yếu tố vận hành bị bỏ qua

- **Biến động giá:** ngân sách từ thiện tính bằng tiền pháp định (VND/USD). Goal "10 ETH" có thể mất 30–50% giá trị giữa lúc gây quỹ và giải ngân → milestone không đủ tiền mua hàng. Hệ thống thật dùng **stablecoin (USDC/USDT)** hoặc on/off-ramp.
- **Người thụ hưởng không có ví / không có ETH trả gas:** `confirmReceipt()` bắt recipient tự trả gas. Trường học vùng lũ không có MetaMask. Cần **meta-transaction / account abstraction (ERC-4337) / paymaster**, hoặc để field agent xác nhận thay.
- **Quyền riêng tư:** donor address, số tiền, lời nhắn, tên người thụ hưởng **public vĩnh viễn**. Với nạn nhân bạo lực gia đình, người tị nạn, bệnh nhân — đây là rủi ro an toàn thật và vi phạm nguyên tắc bảo vệ dữ liệu (GDPR/Nghị định 13/2023 VN). Chuỗi string on-chain không thể xóa.
- **Pháp lý/thuế:** donor cần biên nhận hợp lệ (tax receipt); tổ chức cần đăng ký pháp nhân; dòng tiền crypto cần AML/KYC. Không có mô hình nào cho phần này.
- **Kế hoạch thay đổi:** dự án thực tế luôn phải điều chỉnh ngân sách/recipient (nhà cung cấp phá sản, giá thay đổi, mất private key). Contract **không có cơ chế amendment** — recipient bị khóa cứng mãi mãi.
- **Phí vận hành:** NGO cần chi phí quản lý (thường 5–15%). Thiết kế "organizer không bao giờ được nhận tiền" nghe hay nhưng **không thực tế** — dẫn đến việc organizer *sẽ* lách bằng ví phụ (P1). Nên minh bạch hóa phí thay vì cấm.

---

## 3. Lỗ hổng & điểm yếu chi tiết

Thang mức độ: 🔴 Critical · 🟠 High · 🟡 Medium · 🔵 Low/Info

### 🔴 C1. Anti-self-dealing có thể vượt qua → organizer chiếm toàn bộ quỹ *(PoC P1)*

- **Code:** [L384](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L384) chỉ so `recipient == msg.sender`.
- **Kịch bản đã chứng minh:** organizer đặt recipient = ví phụ A, dùng ví phụ B donate 5.1 ETH (>50%), donor thật donate 4.9 ETH. B vote approve với proof `"junk"` → 10 ETH về ví A. **Organizer lãi ròng 4.9 ETH của donor thật**, chi phí bằng 0 (tiền của B quay về A).
- **Vì sao nghiêm trọng:** đây chính là kịch bản lừa đảo từ thiện phổ biến nhất ngoài đời, và là thứ dự án claim đã ngăn được.
- **Hướng sửa:**
  - Recipient phải nằm trong **Recipient Registry** được verifier attest (lưu `attestationHash` của giấy tờ pháp nhân), và recipient **phải ký on-chain chấp nhận** (`acceptRecipientRole(campaignId, milestoneId)`) trước khi campaign được approve.
  - Không dùng 100% stake-weighted voting: kết hợp **verifier/auditor sign-off + donor veto** (xem C3).
  - Giới hạn trọng số tối đa một ví (vote cap, ví dụ ≤ 20%) hoặc quadratic weighting; snapshot trọng số tại thời điểm request.

### 🔴 C2. Recipient không được định danh, "verified" chỉ là nhãn UI

- `recipientName` là string tự do; bất kỳ ai đều có thể tạo campaign ghi "Red Cross" kèm địa chỉ của mình. `approveCampaign()` không lưu **verifier đã kiểm tra cái gì** (không có hash hồ sơ, không có ghi chú).
- **Hướng sửa:** `RecipientRegistry` (address → orgName, legalId hash, verifiedBy, verifiedAt, revoked); campaign chỉ được dùng recipient đã đăng ký; `approveCampaign(id, dueDiligenceReportHash)`. Cân nhắc dùng **Ethereum Attestation Service (EAS)** hoặc Verifiable Credentials.

### 🔴 C3. "Proof" không được xác thực, và hiện tại donor **không xem được proof**

1. **Chế độ đang chạy (không có `VITE_PINATA_JWT`)**: [ipfsService.ts L103-L123](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/services/ipfsService.ts#L103-L123) tạo CID giả `local-sha256:<tên file>:<12 hex>` và lưu nội dung trong **`localStorage` của trình duyệt organizer**. Donor ở máy khác **không có cách nào đọc tài liệu** — tức là họ đang vote mù. Toàn bộ tính năng "minh bạch tài liệu" không hoạt động ngoài máy demo.
2. **CID và hash không ràng buộc:** contract nhận `proofCID` và `proofHash` độc lập ([L508-L536](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L508-L536)). Organizer có thể trỏ CID tới file A (hợp lệ) và anchor hash của file B. Tamper checker chỉ so file người dùng *tự chọn* với hash, không tự fetch từ CID để đối chiếu.
3. **Hash ≠ tính xác thực:** hóa đơn giả hoàn toàn vẫn "INTEGRITY VERIFIED 100%". UI dùng ngôn ngữ dễ khiến người dùng hiểu nhầm là tài liệu đã được kiểm chứng.
4. **Pinata JWT để trong biến `VITE_*`** → bị bundle vào JS phía client, ai mở DevTools cũng lấy được key (lộ secret, bị lạm dụng quota/xóa pin).
- **Hướng sửa:**
  - Bắt buộc IPFS thật (hoặc Arweave cho lưu trữ vĩnh viễn); upload qua **backend/serverless proxy** hoặc dùng *signed upload URL* — không để JWT ở client.
  - Frontend tự fetch file từ CID, hash lại và so với on-chain (verify tự động, không cần user upload).
  - Proof quan trọng phải có **chữ ký của bên phát hành** (vendor ký EIP-712 trên hash hóa đơn) hoặc attestation của auditor; contract kiểm `ecrecover` với địa chỉ vendor trong registry.
  - Sửa câu chữ UI: "Không bị sửa đổi kể từ khi anchor" thay vì ngụ ý "đã xác minh là thật".

### 🟠 H1. Tiền bị khóa vĩnh viễn khi organizer bỏ đi sau khi đạt goal *(PoC P2)*

- `finalizeExpiredCampaign` / auto-finalize chỉ áp dụng khi `raised < goal` ([L752](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L752), [L771-L774](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L771-L774)). Nếu goal đã đạt, quá hạn 1 năm, organizer không request milestone nào → donor **không có quyền rút**, chỉ còn trông vào verifier gọi `cancelCampaign`.
- **Hướng sửa:** thêm `executionDeadline` cho từng milestone (hoặc cho campaign); quá hạn mà milestone chưa Disbursed → ai cũng có thể chuyển campaign sang `Failed` và mở refund phần còn lại.

### 🟠 H2. Voting bế tắc — không quorum, không deadline vote *(PoC P3)*

- Ngưỡng duyệt là ≥50% **tổng tiền đã quyên góp**, không phải ≥50% số phiếu đã bỏ. Thực tế đa số donor nhỏ lẻ không bao giờ vote (tỷ lệ tham gia DAO thường < 10%). Milestone kẹt ở `Voting` mãi mãi; không có đường thoát ngoài verifier.
- Ngược lại, organizer có thể resubmit **vô hạn** sau mỗi lần bị reject (không giới hạn round, không phạt) → donor mệt mỏi.
- **Hướng sửa (khuyến nghị mô hình thực tế hơn):** **Optimistic disbursement** — milestone được duyệt tự động sau *N ngày* nếu không có ≥X% weight phản đối **và** auditor/verifier đã ký; nếu bị phản đối → chuyển sang verifier/arbitration (ví dụ Kleros). Thêm `voteDeadline`, quorum trên phiếu đã bỏ, giới hạn số round (quá K lần reject → campaign Failed, refund).

### 🟠 H3. Campaign đã quá hạn & thiếu goal vẫn request/vote/release được *(PoC P4)*

- `requestMilestoneRelease`, `voteMilestone`, `releaseMilestoneFunds` chỉ kiểm `status == Active`, không kiểm "đã quá hạn mà chưa đạt goal". Trạng thái Failed chỉ được ghi khi có người gọi `finalize`/`claimRefund` → **race condition**: organizer có thể giải ngân sau deadline trước khi donor kịp claim.
- **Hướng sửa:** helper `_effectiveStatus()` tính trạng thái thực (lazy-evaluated) và dùng trong mọi hàm; hoặc `modifier notExpiredFailed`.
- **Kèm theo – chính sách funding mơ hồ:** hiện tại là "keep-what-you-raise một phần": milestone 1 có thể giải ngân khi chưa đạt goal, sau đó campaign Failed và donor chỉ được hoàn phần còn lại. Cần **chọn rõ** All-or-Nothing (không giải ngân trước khi đạt goal) hay Flexible, và hiển thị cho donor trước khi donate.

### 🟠 H4. Không snapshot voting power — whale "mua" kết quả giữa chừng *(PoC P5)*

- Weight đọc tại thời điểm vote, ngưỡng so với `raisedAmount` tại thời điểm vote. Một ví donate 1.01 ETH *sau khi* milestone được request lập tức lật kết quả của donor ban đầu (100% muốn reject).
- Donor đã vote rồi donate thêm thì phần thêm không được tính; donor vote sớm bị "pha loãng" khi có tiền mới vào.
- **Hướng sửa:** snapshot `eligibleWeight[campaign][milestone][round]` = tổng contributions tại `requestedAt`; chỉ donor có contribution trước `requestedAt` được vote (dùng `ERC20Votes`-style checkpoint nếu token hóa).

### 🟠 H5. Tập trung quyền lực vào một EOA admin/verifier

- Deployer giữ cả `DEFAULT_ADMIN_ROLE` và `VERIFIER_ROLE`. Verifier có thể: cancel bất kỳ campaign nào với lý do bất kỳ, release funds thay organizer, pause toàn bộ hệ thống vô thời hạn (đóng băng cả `confirmReceipt`). Không timelock, không multisig, không có cơ chế donor kháng nghị.
- Ngược lại, **donor không có quyền tập thể nào** để hủy campaign khi phát hiện gian lận (chỉ vote từng milestone).
- **Hướng sửa:** admin = Gnosis Safe multisig + `TimelockController`; tách vai trò (Pauser, Verifier, Auditor); thêm `voteToCancel` cho donor (ví dụ ≥ 2/3 weight); giới hạn thời gian pause tối đa.

### 🟡 M1. Cancel sau khi đã giải ngân → recipient không thể nộp delivery proof *(PoC P6)*

- `confirmReceipt` yêu cầu `Active || Completed` ([L692-L697](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L692-L697)). Campaign bị cancel → tiền đã chuyển nhưng **vĩnh viễn không có bằng chứng sử dụng** — đúng ở khúc cần minh bạch nhất (khi có nghi vấn gian lận).
- **Hướng sửa:** cho phép confirm ở mọi trạng thái nếu milestone đã `Disbursed`; thêm trạng thái `Disputed`/`Unaccounted` cho milestone đã giải ngân mà quá hạn không có proof.

### 🟡 M2. Trace dừng ở ví recipient — không có "last mile"

- Sau `FundsDisbursed`, ETH ở ví recipient có thể đi bất cứ đâu. `confirmReceipt` là *tự khai*, không ai duyệt, không có dispute, và campaign tự `Completed` dù proof là rác. Nếu recipient không bao giờ confirm cũng không có hậu quả.
- **Hướng sửa (chọn 1–2 tùy phạm vi môn học):**
  - Thanh toán trực tiếp cho **vendor whitelist** thay vì cho tổ chức (mua gạo → trả thẳng cho nhà cung cấp gạo).
  - Phát hành **voucher token (ERC-20/1155)** cho người thụ hưởng, chỉ redeem được ở vendor whitelist; vendor đổi token lấy stablecoin → chain ghi lại *người thụ hưởng nào (pseudonymous ID) nhận gì từ vendor nào*. Đây là mô hình của WFP Building Blocks.
  - Delivery proof cần **co-sign của auditor/field agent** hoặc mẫu xác nhận của người thụ hưởng (ký bằng ví custodial/SMS-wallet), có challenge window.

### 🟡 M3. Thặng dư (overfunding) tự động đổ vào recipient milestone cuối

- [L656-L661](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L656-L661): mọi tiền thừa trả cho recipient cuối, dù milestone đó chỉ cần 0.6 ETH. Donor không đồng ý điều này. Có thể bị lạm dụng (organizer cố tình để milestone cuối là ví thân hữu và kêu gọi vượt goal).
- **Hướng sửa:** chặn donate khi đã đạt `hardCap`, hoặc thặng dư → refund theo tỷ lệ / chuyển sang quỹ dự phòng có vote riêng.

### 🟡 M4. Định danh bằng ETH thay vì stablecoin

- Đã phân tích ở 2.3. **Hướng sửa:** hỗ trợ ERC-20 (USDC) với `SafeERC20`; goal/milestone tính theo đơn vị ổn định; nếu giữ ETH thì hiển thị quy đổi qua Chainlink price feed và cảnh báo rủi ro.

### 🟡 M5. Khả năng mở rộng & khả dụng khi lên testnet/mainnet

- `getAllCampaigns()`, `getCampaignDonations()`, `getCampaignDonors()`, `getDonorDonations()` trả mảng không giới hạn → khi lớn sẽ vượt gas limit của `eth_call` (PoC **P7**: ai cũng có thể spam donate 1 wei để phình mảng).
- `fetchAuditEvents` gọi `getLogs` từ **block 0 tới latest** ([contractService.ts L142-L146](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/services/contractService.ts#L142-L146)); RPC công cộng (Infura/Alchemy) giới hạn range ~10k block → **audit log sẽ hỏng trên Sepolia**. Thêm `getBlock` cho từng log.
- Role detection ở [Web3Context.tsx L216-L230](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/context/Web3Context.tsx#L216-L230) tải **toàn bộ campaign + milestone** mỗi lần refresh để đoán role → O(N) RPC calls.
- Lưu `description`, `message`, `recipientName`, `cancelReason` dạng string trên storage → tốn gas, và không thể xóa nội dung xấu/nhạy cảm.
- **Hướng sửa:** pagination (`getCampaigns(offset, limit)`), minimum donation, lưu metadata off-chain (IPFS) chỉ giữ hash on-chain, dùng indexer (**The Graph / Ponder**) cho audit log & dashboard, ghi `deploymentBlock` để bắt đầu quét log.

### 🔵 L1. Các điểm nhỏ khác

- `MilestoneRequested` không có field `organizer` → audit log hiển thị actor là địa chỉ contract.
- Không có cơ chế đổi recipient khi mất/lộ private key; không có cơ chế sửa milestone (cần amendment có vote).
- Organizer không tự hủy được campaign của mình (phải nhờ verifier).
- Bụi làm tròn (rounding dust) từ refund theo tỷ lệ bị kẹt mãi trong contract, không có sweep.
- `durationSeconds` không có giới hạn trên; `metadataCID` có thể rỗng; frontend local mode gán `metadataCID = "local-sha256:proposal-<timestamp>"` — **không phải hash của gì cả** ([CreateCampaignPage.tsx L120](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CreateCampaignPage.tsx#L120)).
- Donation Passport: "Stake-Weighted Voting Power" tính theo *một donation* chứ không theo tổng đóng góp của ví; phần chia theo milestone dùng `ms.amount` (kế hoạch) thay vì `ms.disbursedAmount` (thực tế, có thặng dư). Nên ghi rõ đây là *phân bổ ước tính theo tỷ lệ* vì tiền trong pool là fungible.
- Chế độ "Local demo account" dùng `JsonRpcProvider.getSigner(index)` (tài khoản unlock của Hardhat) — tiện demo, nhưng toàn bộ flow này **không tồn tại** khi lên Sepolia; nên tách rõ demo mode khỏi luồng sản phẩm.
- Contract không upgradeable và không có migration plan — chấp nhận được cho đồ án nhưng nên nêu trong báo cáo.

### 🔵 L2. Test suite

- 22 test hiện có chủ yếu là *happy path + access control + reentrancy*. Không có test cho: Sybil/collusion, stalemate, expired-race, late-donation swing, cancel-after-disburse, spam donation, invariant kế toán.
- **Hướng sửa:** thêm **invariant/fuzz test** (Foundry hoặc Hardhat + fast-check): `address(this).balance == Σraised − Σdisbursed − Σrefunded (± dust)`, `disbursed ≤ raised`, `refund_i ≤ contribution_i`. Chạy **Slither** và đưa kết quả vào báo cáo.

---

## 4. Lộ trình cải thiện đề xuất (ưu tiên theo giá trị cho đề tài)

| Ưu tiên | Hạng mục | Giải quyết | Công sức |
|---|---|---|---|
| **P0** | Recipient Registry + recipient ký chấp nhận + verifier lưu hash hồ sơ thẩm định | C1, C2 | Trung bình |
| **P0** | IPFS thật qua backend proxy (bỏ JWT khỏi client), frontend tự fetch & verify CID↔hash | C3 | Thấp–TB |
| **P0** | `_effectiveStatus()` + execution deadline cho milestone + refund khi organizer bỏ đi | H1, H3 | Thấp |
| **P1** | Mô hình duyệt **optimistic**: auditor sign-off + donor veto window + vote deadline + giới hạn round; snapshot weight; vote cap | C1, H2, H4 | Trung bình |
| **P1** | Donor `voteToCancel`; admin = multisig + timelock | H5 | Thấp–TB |
| **P1** | Cho phép confirm/dispute sau cancel; trạng thái `Disputed` | M1 | Thấp |
| **P2** | Thanh toán thẳng vendor whitelist *hoặc* voucher token cho người thụ hưởng (last-mile tracking) | M2 — **đây là điểm biến dự án từ "crowdfunding escrow" thành "charity tracking" đúng nghĩa** | Cao |
| **P2** | Stablecoin ERC-20 | M4 | Trung bình |
| **P2** | Pagination, indexer (The Graph), metadata off-chain, min donation | M5 | Trung bình |
| **P3** | Privacy: donor ẩn danh tùy chọn (stealth address / commit), không ghi tên người thụ hưởng cá nhân on-chain | 2.3 | Cao |
| **P3** | Invariant/fuzz test + Slither report | L2 | Thấp |

> [!TIP]
> Nếu thời gian có hạn, chỉ cần làm **P0 + optimistic approval + vendor whitelist (bản tối giản)** là đủ để bảo vệ trước câu hỏi *"vậy organizer dùng ví khác thì sao?"* và *"tiền tới ví recipient rồi thì đi đâu?"* — hai câu hỏi gần như chắc chắn sẽ bị hỏi khi bảo vệ đồ án.

---

## 5. Gợi ý trình bày trung thực trong báo cáo

Thay vì claim tuyệt đối, nên nêu rõ **trust assumptions**:

1. Blockchain đảm bảo: dòng tiền on-chain không thể sửa, quy tắc giải ngân được thực thi tự động, tài liệu đã anchor không thể thay đổi lén.
2. Blockchain **không** đảm bảo: danh tính thật của các ví, tính trung thực của tài liệu, việc sử dụng tiền ngoài chain.
3. Phần (2) được giảm thiểu bằng: registry + attestation của verifier, chữ ký vendor, challenge window, voucher token… (những gì đã implement).

Một mục "Threat model & Limitations" như vậy thường được đánh giá cao hơn là liệt kê nhiều tính năng.

---

## Phụ lục A — PoC tests

File: [audit_poc.test.ts](file:///C:/Users/Admin/.gemini/antigravity/brain/563c921b-c6ad-47aa-b27d-458efd762305/scratch/audit_poc.test.ts). Copy vào `contracts/test/` rồi chạy `npx hardhat test test/audit_poc.test.ts`. Kết quả trên code hiện tại:

```text
AUDIT PoC
  √ P1: organizer drains via alt-wallet recipient + alt-wallet majority donor (anti-self-dealing bypass)
  √ P2: goal met + deadline passed + organizer inactive => funds locked, no donor refund path
  √ P3: voting stalemate — apathetic majority keeps milestone in Voting forever
  √ P4: expired + under-funded campaign can still request/vote/release before anyone finalizes
  √ P5: whale donates AFTER request and single-handedly approves (no snapshot)
  √ P6: cancel after disbursement => recipient can never anchor delivery proof
  √ P7: 1-wei spam donations bloat donor list (unbounded arrays in view functions)
7 passing
```

Mỗi test **pass** nghĩa là hành vi không mong muốn **đang xảy ra**. Sau khi sửa, các test này nên được đảo thành `revertedWith…` và giữ lại làm regression test.
