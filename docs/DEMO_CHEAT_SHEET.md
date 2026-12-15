# TrustFund v3 — Tổng Quan Hệ Thống & Demo Cheat Sheet

Tài liệu tra cứu nhanh gồm **giới thiệu tổng quan ứng dụng**, **các lệnh terminal khởi động**, và **cheat sheet thao tác theo từng vai trò người dùng** khi chạy thử hoặc trình bày demo dự án **TrustFund**.

---

## 1. Tổng Quan Về Ứng Dụng (TrustFund)

**TrustFund** là ứng dụng phi tập trung (Blockchain DApp) theo dõi minh bạch dòng tiền từ thiện từ **Nhà hảo tâm (Donor) → Hợp đồng ký quỹ (Smart Contract Escrow) → Nhà cung cấp (Verified Vendor) → Đơn vị thụ hưởng (Independent Beneficiary)**.

### Bài toán giải quyết
Trong từ thiện truyền thống, nhà hảo tâm thường không biết tiền có thực sự đến đúng nơi hay bị giải ngân sai mục đích. TrustFund giải quyết bằng 4 nguyên tắc cốt lõi:
1. **Tiền không nằm trong ví cá nhân của Organizer:** Toàn bộ tiền quyên góp (ETH hoặc USDC) bị khóa trong Smart Contract Escrow và chỉ được giải ngân theo từng giai đoạn (**Milestone**).
2. **Tách biệt người nhận tiền & người xác nhận nhận hàng (3-Party Separation):** Tiền được contract chuyển trực tiếp sang **Vendor** (nhà cung cấp vật tư/thi công đã qua KYC), còn **Beneficiary** độc lập (Hội Chữ thập đỏ, Ban giám hiệu...) là bên chấp thuận tham gia trước khi chiến dịch mở và ký xác nhận đã nhận đủ hàng (EIP-712).
3. **Donor nắm quyền kiểm soát (Snapshot Governance):** Nhà hảo tâm bỏ phiếu duyệt/từ chối giải ngân theo tỷ lệ đóng góp (khóa snapshot tại mốc 100% mục tiêu để chống pha loãng phiếu, áp trần chống cá voi 35% khi có ≥ 4 donor), có thể tố cáo gian lận (**Flag**) hoặc tự rút hoàn tiền (**Refund**) nếu chiến dịch bị hủy/hết hạn/còn dư.
4. **Bằng chứng không thể làm giả & phân quyền quản trị:** Mọi đề xuất, báo cáo thẩm định, hóa đơn chi tiết và biên bản bàn giao đều lưu hash **SHA-256** on-chain (kiểm chứng trực tiếp qua **Tamper Checker**). Quyền Admin được tách riêng thành **Entity Verifier**, **Invoice Verifier**, **Emergency Pauser** và **Multisig 2-of-3 + Timelock**.

### Kiến trúc & các thành phần chính
- **Smart Contracts (`contracts/contracts/`):**
  - `TrustFund.sol` + `TrustFundLib.sol`: Lõi escrow ETH/USDC, milestone voting, refund, dispute flag, EIP-712 invoice & delivery verification.
  - `RecipientRegistry.sol`: Sổ đăng ký KYC Vendor & Beneficiary (tách người xác thực Vendor và Beneficiary).
  - `GovernanceMultisigTimelock.sol`: Ví đa chữ ký 2-of-3 có khóa thời gian cho các thao tác quản trị nhạy cảm.
  - `MockUSDC.sol`: Stablecoin USDC giả lập (6 decimals, có faucet `+1,000 Test USDC`).
  - `AidVoucher1155.sol`: Phiếu hỗ trợ ERC-1155 không thể chuyển nhượng (soulbound), hỗ trợ đổi hàng gasless EIP-712 tại Vendor trong danh sách trắng.
- **Backend hỗ trợ (`server/proof-server.mjs`):**
  - Lưu trữ & phục vụ tài liệu chứng từ có kiểm tra SHA-256 (`/api/proofs`).
  - Paymaster Relayer cho thao tác **Gasless 0 ETH** của Beneficiary (`/api/relay/*`).
  - Lưu biệt danh/username gắn với chữ ký ví EIP-191 (`/api/profiles`).
  - Chỉ mục tra cứu nhanh (`/api/indexer/*`).
- **Frontend (`frontend/`):** React + Vite + Tailwind + Ethers v6.

### Danh mục trang & chức năng chính trên App

| Đường dẫn | Tên trang | Chức năng chính |
| :--- | :--- | :--- |
| `/` | **Explore Causes** | Khám phá các chiến dịch đã xác minh, lọc theo danh mục, xem thanh tiến độ dòng tiền (`Delivered / Sent / In Escrow / Refunded`). |
| `/campaign/:id` | **Campaign Detail** | Xem đề xuất & checklist thẩm định, danh sách **Campaign Supporters** (hiện cả Username + địa chỉ ví), Donate ETH/USDC, bỏ phiếu Milestone, Flag gian lận, Claim Refund, **Verify Hash (Tamper Checker)**, sơ đồ **Funds & Flow**, và **Audit Log** của riêng chiến dịch. |
| `/tracker` | **Track Funds** | Tra cứu **Donation Passport** (biên lai truy vết từng đồng theo ID / Username / Ví), bản đồ dòng tiền **Fund Flow Map**, và **Global Audit Log** (xuất CSV/JSON). |
| `/my-donations` | **My Contributions** | Dashboard riêng cho Donor: đặt **Display Name / Nickname**, xem tổng đóng góp tách riêng ETH & USDC, danh sách vote/refund cần xử lý và toàn bộ biên lai cá nhân. |
| `/organizer` | **Organizer Console** | Quản lý các chiến dịch của tổ chức, xem hàng đợi Milestone sẵn sàng nộp hóa đơn hoặc giải ngân. |
| `/create` | **Create Campaign** | Tạo chiến dịch mới bằng **ETH** hoặc **USDC**, ghép cặp Vendor & Beneficiary đã KYC cho từng Milestone. |
| `/recipient` | **Beneficiary & Vendor Portal** | Chấp thuận lời mời tham gia chiến dịch (Consent — hỗ trợ Gasless 0 ETH), gửi báo cáo bàn giao EIP-712 (Gasless 0 ETH), đổi **Aid Voucher ERC-1155** (Gasless 0 ETH), hoặc nộp đơn xin xác minh KYC mới. |
| `/admin` | **Admin & Verifier Dashboard** | Duyệt chiến dịch chờ (yêu cầu đủ Consent), xử lý cờ tố cáo (**Alerts & Disputes**), duyệt đơn đăng ký KYC (**Registry & Apps**), quản lý **Roles & Multisig Timelock**, và nút **Emergency Pause**. |

---

## 2. Các Lệnh Terminal Khi Khởi Động

Mở terminal tại thư mục gốc dự án: `c:\Users\Admin\Documents\Codes\Blockchain Project`.

### Bước 0: Cài đặt thư viện (chỉ chạy lần đầu hoặc khi đổi dependencies)
```powershell
npm run install:all
```

### Khởi động hệ thống để chạy Demo (Mở 3 cửa sổ Terminal song song)

#### Terminal 1 — Khởi chạy Blockchain cục bộ (Hardhat Node)
```powershell
npm run contracts:node
```
> Giữ cửa sổ này chạy liên tục. RPC mặc định: `http://127.0.0.1:8545` — Chain ID: `31337`.

#### Terminal 2 — Deploy contracts, Seed dữ liệu demo & chạy Proof/Relayer/Profile Server
Chạy tuần tự 3 lệnh sau trong Terminal 2:
```powershell
npm run contracts:deploy:local
npm run contracts:seed:local
npm run proofs:server
```
> Giữ `npm run proofs:server` chạy liên tục (cổng mặc định `http://127.0.0.1:4000`, được Vite proxy tự động qua `/api`).

#### Terminal 3 — Khởi chạy giao diện Frontend
```powershell
npm run frontend:dev
```
> Truy cập ứng dụng tại: **http://localhost:5173**

---

### Các lệnh tiện ích khác (khi test / reset trước buổi demo)

| Mục đích | Lệnh Terminal |
| :--- | :--- |
| **Reset dữ liệu sạch để demo lại từ đầu** | Tắt Terminal 1 (`Ctrl+C`), chạy lại `npm run contracts:node`, sau đó chạy lại `npm run contracts:deploy:local` rồi `npm run contracts:seed:local` (và restart `npm run proofs:server` nếu có sửa server). |
| **Tua nhanh thời gian on-chain** (để test hết hạn vote 7 ngày / hết hạn campaign / quá hạn giao hàng) | `npm run contracts:fastforward:local` |
| **Chạy toàn bộ Unit Test Smart Contracts** | `npm run contracts:test` |
| **Biên dịch lại Smart Contracts** | `npm run contracts:compile` |
| **Build kiểm tra lỗi TypeScript + Frontend** | `npm run frontend:build` |

> **Mẹo dùng MetaMask với Localhost:**
> - Có 2 cách chuyển ví trên UI: dùng **Local Demo Wallet** có sẵn trong menu góc trên bên phải (chuyển nhanh 1 click không cần popup MetaMask) **hoặc** kết nối **MetaMask** mạng `Localhost 8545` (Chain ID `31337`).
> - Nếu vừa restart `contracts:node` mà giao dịch MetaMask báo lỗi `Nonce too high`, vào MetaMask → **Settings → Advanced → Clear activity tab data**.

---

## 3. Dữ Liệu Demo Được Seed Sẵn (`seed:local`)

Sau khi chạy `npm run contracts:seed:local`, hệ thống có sẵn **5 chiến dịch**, **1 chương trình Voucher**, **1 đơn KYC chờ duyệt** và **2 file mẫu Tamper Checker**:

| Campaign | Loại tiền | Trạng thái sau Seed | Dùng để Demo kịch bản gì? |
| :--- | :--- | :--- | :--- |
| **#1: Central Vietnam Flood Relief 2026** | `ETH` | **Active** (1.0 / 1.0 ETH) | **M1** đã trả Vendor `0.38 ETH` (tiết kiệm `0.02 ETH`!) và Beneficiary `#4` đã xác nhận nhận hàng → Demo **Tamper Checker** + **Funds & Flow**. **M2** (`0.60 ETH`) đang **Voting** (Bob `#3` đã vote 40% + Verifier `#10` đã Endorse) → Demo Alice `#2` vote duyệt (60%) hoặc Flag tố cáo! |
| **#2: Clean Solar Water Purifiers** | `ETH` | **Active** (0.5 / 2.0 ETH) | Chiến dịch đang gây quỹ → Demo Donor quyên góp thêm ETH, đặt Username. |
| **#3: Mobile Medical Clinic Van** | `ETH` | **Cancelled** (0.5 ETH đã góp) | Chiến dịch bị hủy vì nhà cung cấp rút báo giá → Demo Alice `#2` (`0.3 ETH`) / Bob `#3` (`0.2 ETH`) bấm **Claim Refund** rút tiền 100% từ Escrow. |
| **#4: Winter Warm Coats & Textbooks** | `ETH` | **Pending** (0.8 ETH) | Chưa đủ Beneficiary Consent → Demo `#5` (School Board) bấm **Gasless Accept (0 ETH)** rồi `#10` (Invoice Verifier) bấm **Approve & Publish**. |
| **#5: Maternal Health Diagnostics** | `USDC` | **Active** (1,200 / 2,000 USDC) | Chiến dịch **Stablecoin USDC** (6 decimals, không biến động tỷ giá) → Demo faucet `+1,000 Test USDC`, **Approve & Donate USDC**, hoàn thiện đủ 2,000 USDC. |

- **Voucher Program #1 (`AidVoucher1155`):** `Quang Tri Household Food Vouchers (50 USDC)` — `#4` (Red Cross) đang giữ **2 voucher** còn lại (đã seed 1 lượt đổi gasless), `#5` (School Board) đang giữ **2 voucher**.
- **Đơn KYC chờ duyệt:** Tài khoản `#8` (**Mekong Rural Health Clinic**) đang ở tab `Registry & Apps` chờ duyệt.
- **File mẫu kiểm tra chống sửa chứng từ (Tamper Checker):**
  - Bản gốc hợp lệ (MATCH): `docs/sample-proofs/milestone1-invoice-original.json`
  - Bản bị sửa tiền `0.38` → `3.80` (MISMATCH): `docs/sample-proofs/milestone1-invoice-TAMPERED.json`

---

## 4. Bảng Tra Cứu Nhanh Các User Demo (Hardhat Accounts `#0` – `#11`)

Tất cả tài khoản đều có sẵn **10,000 ETH** test trên Hardhat Node và có thể chuyển trực tiếp qua menu góc trên bên phải trên Navbar (chế độ Local Demo).

| # | Tên hiển thị trên UI | Nhóm vai trò | Địa chỉ ví | Quyền / Dữ liệu nổi bật sau Seed |
| :-: | :--- | :--- | :--- | :--- |
| — | **Guest (Chưa đăng nhập)** | Khách | *(Không kết nối ví)* | Xem công khai toàn bộ chiến dịch, Supporters (Username + Ví), Flow, Audit Log, Tamper Checker. |
| **#2** | **Donor 1 (Alice)** | Donor | `0x3C44...93BC` | Góp 60% Campaign `#1`, góp `#2`, có `0.3 ETH` refund ở `#3`, góp `1,200 USDC` ở `#5` (còn `8,800 USDC`). |
| **#3** | **Donor 2 (Bob)** | Donor | `0x90F7...b906` | Góp 40% Campaign `#1` (đã vote Approve M2), có `0.2 ETH` refund ở `#3`, có sẵn `10,000 USDC`. |
| **#1** | **Charity Organizer** | Organizer | `0x7099...79C8` | Chủ sở hữu **Vietnam Hope Foundation** (tạo cả 5 chiến dịch & Voucher Program `#1`). |
| **#4** | **Beneficiary 1 (Red Cross)** | Recipient | `0x15d3...6A65` | Đã KYC Beneficiary; xác nhận giao hàng M1 của `#1`; đang giữ **2 Voucher 50 USDC**. |
| **#5** | **Beneficiary 2 (School Board)** | Recipient | `0x9965...A4dc` | Đã KYC Beneficiary; đang có **lời mời Consent** ở Campaign `#4`; đang giữ **2 Voucher 50 USDC**; nhận M2 của `#1`. |
| **#6** | **Vendor 1 (Relief Logistics)** | Recipient | `0x976E...0aa9` | Đã KYC Vendor; đã nhận `0.38 ETH` từ M1 của `#1`; ký hóa đơn EIP-712 & nhận đổi Voucher. |
| **#7** | **Vendor 2 (Highland Builders)** | Recipient | `0x14dC...9955` | Đã KYC Vendor; nhà cung cấp của M2 (`#1`) và Campaign `#4`. |
| **#8** | **Applicant (Mekong Clinic)** | Recipient | `0x2361...1E8f` | Chưa duyệt KYC — đang có **Application Under Review** chờ Entity Verifier xét duyệt. |
| **#0** | **Entity Verifier #1** | Admin / KYC | `0xf39F...2266` | `ENTITY_VERIFIER_ROLE` (đã duyệt Beneficiary `#4`, `#5`) + **Multisig Signer #1**. |
| **#9** | **Entity Verifier #2** | Admin / KYC | `0xa0Ee...9720` | `ENTITY_VERIFIER_ROLE` (đã duyệt Vendor `#6`, `#7`) + **Multisig Signer #2**. |
| **#10** | **Invoice Verifier** | Admin / Audit | `0xBcd4...4096` | `INVOICE_VERIFIER_ROLE`: duyệt/hủy Campaign, Endorse hóa đơn, xử lý Dispute Flag + **Multisig Signer #3**. |
| **#11** | **Emergency Pauser** | Admin / Security | `0x71bE...5788` | Chỉ có `PAUSER_ROLE` (khóa/mở khẩn cấp contract — không thể duyệt tiền hay sửa Registry). |

---

## 5. Cheat Sheet Demo Chi Tiết Theo Từng User

### A. Guest (Khách vãng lai — Minh bạch công khai)
- **Cách vào:** Nếu đang đăng nhập (kể cả trên trình duyệt có cài MetaMask), mở menu ví góc phải → bấm **Log Out & View as Guest** (góc phải hiện `Guest · Sign In`).
- **Điểm cần trình diễn:**
  1. Ở trang `/` (**Explore**): xem danh sách chiến dịch Active/Cancelled (chiến dịch `Pending` `#4` tự ẩn với khách để tránh quyên góp nhầm dự án chưa kiểm duyệt).
  2. Mở **Campaign #1** (`/campaign/1`):
     - Mở **Campaign Proposal & Screening** xem hồ sơ thẩm định.
     - Kéo xuống **M1** → bấm **Verify Invoice Hash**:
       - Kéo thả `docs/sample-proofs/milestone1-invoice-original.json` → **MATCH** (xác thực khớp SHA-256 on-chain).
       - Kéo thả `docs/sample-proofs/milestone1-invoice-TAMPERED.json` → **TAMPERED / MISMATCH** (phát hiện hóa đơn bị sửa số tiền!).
     - Chuyển tab **Funds & Flow** và **Audit Log** để chứng minh ai cũng có thể kiểm toán công khai mà không cần đăng nhập.
  3. Vào `/tracker`: xem **Donation Passports** và thử xuất báo cáo CSV/JSON.

---

### B. Donor (`#2` Alice hoặc `#3` Bob)
- **Trang mặc định:** `/my-donations`
- **Các bước demo ấn tượng:**
  1. **Đặt Username & kiểm tra hiển thị cùng ví:**
     - Tại `/my-donations` (hoặc dropdown trên Navbar), nhập tên ví dụ `Alice Nguyen` → bấm **Save Name** (ký xác thực EIP-191).
     - Mở **Campaign #1** hoặc **Campaign #5** → mục **Campaign Supporters** và tab **Funds & Flow / Audit Log** lập tức hiện rõ cả **`Alice Nguyen`** lẫn địa chỉ ví `0x3C44...93BC`.
  2. **Donate Stablecoin USDC (Campaign #5 — `/campaign/5`):**
     - Kiểm tra số dư USDC (có thể bấm **`+1,000 Test USDC`** để mint thêm).
     - Nhập `800` USDC (hoặc chọn preset) + lời nhắn → bấm **Approve & Donate 800 USDC**.
     - Xác nhận giao diện hiển thị đúng **`USDC`** ở *Your contribution*, thanh tiến độ đạt 100% (`2,000 / 2,000 USDC`) và biểu ngữ **Governance Snapshot Locked at Goal** bật sáng.
  3. **Bỏ phiếu giải ngân Milestone (Campaign #1 — M2):**
     - Dùng **Alice (`#2`)** (đang nắm 60% quyền biểu quyết) vào `/campaign/1` → ở **STEP 2** (đang Voting với 40% từ Bob), bấm **Approve**.
     - Tổng đồng thuận đạt 100% (≥ 50%) → M2 lập tức chuyển sang **Approved** (sẵn sàng cho Organizer giải ngân).
     - *(Tùy chọn demo chống gian lận)* Thay vì Approve, bấm **Flag Issue** (đặt cọc `0.01 ETH` chống spam) → M2 bị đóng băng và đẩy vào hàng đợi tranh chấp của Invoice Verifier `#10`.
  4. **Tự rút hoàn tiền (Campaign #3 — `/campaign/3`):**
     - Mở Campaign `#3` (trạng thái Cancelled) → thấy hộp **Escrow Refund Available** (`0.3 ETH` cho Alice hoặc `0.2 ETH` cho Bob) → bấm **Claim Refund** → tiền về ví ngay và trạng thái đổi thành **Refund Claimed**.

---

### C. Charity Organizer (`#1` Vietnam Hope Foundation)
- **Trang mặc định:** `/organizer`
- **Các bước demo:**
  1. **Xem Action Queue tại `/organizer`:** Các Milestone đã được Donor duyệt (`Approved`) hoặc đủ điều kiện nộp hóa đơn sẽ tự hiện lên đầu hàng đợi.
  2. **Giải ngân trực tiếp cho Vendor (Campaign #1 — M2):**
     - Sau khi Alice `#2` duyệt M2 ở bước trên, vào `/campaign/1` → tại STEP 2 bấm **Pay 0.60 ETH to Vendor**.
     - Nhấn mạnh: tiền đi **thẳng từ Contract Escrow sang ví Vendor #7**, không đi qua ví Organizer `#1`.
  3. **Nộp hóa đơn kèm chữ ký EIP-712 của Vendor (trên Campaign #5 sau khi đủ 2,000 USDC):**
     - Vào `/campaign/5` → STEP 1 bấm **Submit Itemized Invoice**.
     - Nhập số tiền thực tế ≤ `1,200 USDC` (ví dụ `1,150 USDC` để demo tiết kiệm ngân sách trả lại Donor!).
     - Bấm **Sign with Central Relief Logistics Supplier (Local Demo)** để sinh chữ ký EIP-712 của Vendor → bấm **Request 1150 USDC Release**.
  4. **Tạo chiến dịch mới (`/create`):**
     - Thử chọn currency **ETH** hoặc **USDC**, chọn cặp **Verified Vendor** + **Verified Beneficiary** (hệ thống tự chặn nếu chọn trùng ví hoặc chọn bên chưa KYC).

---

### D. Beneficiary (`#4` Red Cross & `#5` School Board)
- **Trang mặc định:** `/recipient`
- **Các bước demo:**
  1. **Chấp thuận tham gia không tốn gas — Gasless Consent (dùng `#5` School Board):**
     - Vào `/recipient` → mục **Campaign Assignment Invitations** hiện **Campaign #4 (Winter Warm Coats)**.
     - Bấm **Gasless Accept (0 ETH)** → ký EIP-712, Relayer trả gas thay → Consent được ghi on-chain ngay lập tức!
  2. **Đổi Voucher cứu trợ ERC-1155 không tốn gas — Gasless Redeem (dùng `#4` hoặc `#5`):**
     - Kéo tới mục **Aid Vouchers (ERC-1155)** → chọn Vendor (ví dụ `Central Relief Logistics Supplier`) → bấm **Gasless Redeem (0 ETH)**.
     - Voucher bị đốt (burn) và `50 USDC` tự động thanh toán cho Vendor mà Beneficiary không cần 1 đồng ETH làm gas.
  3. **Xác nhận bàn giao hàng EIP-712 (dùng `#5` School Board sau khi M2 của Campaign #1 được giải ngân):**
     - Ở `/recipient`, M2 chuyển sang trạng thái **Disbursed** → điền số người thụ hưởng, địa điểm, danh sách hàng đã nhận → bấm **Gasless Confirm (0 ETH)** → M2 chuyển thành **Confirmed (Delivered)** và Campaign `#1` hoàn tất (`Completed`) — lúc này `0.02 ETH` tiết kiệm từ M1 tự mở cho Donor rút Refund!

---

### E. Vendor (`#6` Relief Logistics & `#7` Highland Builders)
- **Trang mặc định:** `/recipient`
- **Điểm cần trình diễn:**
  - Xem thẻ **Vendor Payouts Received** (tách rõ ETH & USDC đã nhận trực tiếp từ Escrow).
  - Xem danh sách các Milestone mình được chỉ định làm nhà cung cấp và kiểm tra lịch sử nhận thanh toán từ Voucher.

---

### F. Applicant (`#8` Mekong Rural Health Clinic)
- **Trang mặc định:** `/recipient`
- **Điểm cần trình diễn:**
  - Thấy biểu ngữ **Application Under Review** đang chờ Entity Verifier duyệt KYC.
  - Có thể giải thích cơ chế tự nộp hồ sơ (self-registration) kèm file KYC JSON băm SHA-256 thay vì Admin tự thêm mù.

---

### G. Admin & Governance (Phân quyền 4 vai trò tách biệt — `/admin`)

| Tài khoản | Thao tác Demo tại `/admin` |
| :--- | :--- |
| **Entity Verifier `#0` hoặc `#9`** | Vào tab **Registry & Apps** → xem đơn chờ của **Mekong Rural Health Clinic (`#8`)** → bấm **Approve** để cấp tích xanh KYC on-chain. *(Lưu ý: hệ thống ghi rõ `verifiedBy`, tránh 1 người tự duyệt cả Vendor lẫn Beneficiary).* |
| **Invoice Verifier `#10`** | 1. Vào tab **Campaigns** → sau khi `#5` đã Consent cho **Campaign #4**, nút **Approve & Publish** mở khóa → nhập ghi chú thẩm định và bấm duyệt để công khai Campaign `#4`.<br>2. Nếu Donor đã **Flag** một Milestone → vào tab **Alerts & Disputes** để chọn **Uphold Flag** (trả lại 0.01 ETH bond & hoàn về trạng thái tranh chấp/hủy) hoặc **Dismiss Flag** (tịch thu bond chống spam). |
| **Emergency Pauser `#11`** | Ở góc phải trên cùng của `/admin`, bấm **Emergency Pause (PAUSER)** để đóng băng toàn bộ contract khi phát hiện sự cố, sau đó bấm **Resume Protocol** để mở lại. Chứng minh tài khoản `#11` **không có nút duyệt chiến dịch hay sửa Registry** (nguyên tắc đặc quyền tối thiểu). |
| **Multisig 2-of-3 (`#0` + `#9` + `#10`)** | Vào tab **Roles & Multisig** → dùng `#0` tạo đề xuất quản trị (ví dụ cấp/gỡ role) → chuyển sang `#9` bấm **Confirm** (đạt 2/3 chữ ký) → sau thời gian Timelock thực thi an toàn. |

---

## 6. Xử Lý Nhanh Sự Cố Thường Gặp Khi Demo

- **Không tải được hồ sơ / không lưu được Username:** Kiểm tra Terminal 2 xem `npm run proofs:server` có đang chạy ở cổng `4000` không.
- **Bấm Log Out nhưng vẫn hiện ví cũ:** Bấm nút **Log Out & View as Guest** trong menu ví trên Navbar (hệ thống lưu cờ `trustfund_guest_mode` để chặn MetaMask tự kết nối lại).
- **MetaMask báo lỗi `Nonce too high` / `Internal JSON-RPC error`:** Do vừa khởi động lại `contracts:node`. Vào MetaMask → **Settings → Advanced → Clear activity tab data** rồi thử lại.
- **Khuyến nghị khi thuyết trình ngắn (5–7 phút):** Dùng trình chuyển ví **Local Demo Wallet** ngay trên Navbar để chuyển vai trò (`Guest` → `Donor #2` → `Organizer #1` → `Beneficiary #5` → `Invoice Verifier #10`) mượt mà chỉ trong 1 click, không bị gián đoạn bởi cửa sổ popup MetaMask.
