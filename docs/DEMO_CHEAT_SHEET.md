# TrustFund v4 — Demo Cheat Sheet

Tài liệu tra cứu nhanh khi chạy thử hoặc trình bày. Giới thiệu chung nằm ở [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).

---

## 1. Khởi động

Mở terminal tại thư mục gốc của dự án. Lần đầu chạy `npm run install:all`.

| Terminal | Lệnh | Ghi chú |
| :--- | :--- | :--- |
| **1. Blockchain** | `npm run contracts:node` | Giữ chạy. RPC `http://127.0.0.1:8545`, chain ID `31337` |
| **2. Dữ liệu và server** | `npm run contracts:deploy:local`<br>`npm run contracts:seed:local`<br>`npm run proofs:server` | Chạy lần lượt. Giữ lệnh cuối chạy (cổng `4000`) |
| **3. Giao diện** | `npm run frontend:dev` | Mở **http://localhost:5173** |

### Lệnh khác

| Mục đích | Lệnh |
| :--- | :--- |
| Làm lại dữ liệu từ đầu | Tắt Terminal 1, chạy lại node, rồi deploy và seed |
| Chạy test contract (28 test) | `npm run contracts:test` |
| Build giao diện | `npm run frontend:build` |
| Tua thời gian 25 ngày | `npm run contracts:fastforward:local` |
| Tua số ngày tùy chọn (PowerShell) | `$env:DAYS=8; npm run contracts:fastforward:local; Remove-Item Env:DAYS` |

Số ngày hay dùng: `8` để qua hạn duyệt sao kê (7 ngày), `31` để qua hạn nộp sao kê (30 ngày).

> Tua thời gian ảnh hưởng tới **mọi** chiến dịch và không quay lại được. Hãy để phần này cuối buổi demo.

---

## 2. Dữ liệu có sẵn sau khi seed

| Chiến dịch | Tiền | Trạng thái | Dùng để demo |
| :--- | :-: | :--- | :--- |
| **#1 Central Vietnam Flood Relief 2026** | ETH | 1 / 1 ETH | **M1** đã chi 0.38 ETH cho `#4`, sao kê đã duyệt. **M2** 0.6 ETH đang bỏ phiếu, Bob đã vote 40% |
| **#2 Clean Solar Water Purifiers** | ETH | 0.5 / 2 ETH | Đang gây quỹ. Sau 25 ngày sẽ thất bại và hoàn tiền |
| **#3 Mobile Medical Clinic Van** | ETH | Đã hủy | Rút hoàn tiền: Alice 0.3 ETH, Bob 0.2 ETH |
| **#4 Winter Coats & Textbooks** | ETH | Chờ duyệt | `#5` đồng ý tham gia, sau đó `#0` duyệt |
| **#5 Maternal Health Diagnostics** | USDC | 1,200 / 2,000 | Quyên góp USDC |
| **#6 School Kitchen & Meals** | USDC | 1,500 / 1,500 | **M1** đã chi 880 USDC cho `#5`, sao kê 868.5 USDC **đang chờ `#0` duyệt** |

- **Đơn KYC chờ duyệt:** `#8` Mekong Rural Health Clinic.
- **File đối chiếu chứng từ** trong `docs/sample-proofs/`:
  - `milestone1-statement-original.json` — khớp.
  - `milestone1-statement-TAMPERED.json` — tiền gạo bị sửa từ `0.22` thành `2.20`, không khớp.
- Hóa đơn mẫu ghi rõ là tài liệu demo. Mã số thuế trong đó cố ý sai số kiểm tra nên không trùng doanh nghiệp thật; tra cứu trên cổng thuế sẽ không ra kết quả.

---

## 3. Tài khoản demo

Chuyển tài khoản bằng menu góc trên bên phải, không cần MetaMask.

| # | Vai trò | Dùng để làm gì |
| :-: | :--- | :--- |
| — | **Guest** | Xem mọi thứ, không cần ví |
| **#0** | Campaign & Statement Verifier | Duyệt chiến dịch, xác nhận dự toán, duyệt sao kê, xử lý flag, tạm dừng khẩn cấp, ký multisig (1) |
| **#9** | Recipient KYC Verifier | Xác minh Recipient, ký multisig (2). Không duyệt được chi tiêu của Recipient mình đã xác minh |
| **#1** | Organizer (Vietnam Hope Foundation) | Tạo chiến dịch, nộp dự toán, bấm chi tiền |
| **#2** | Donor Alice | 60% phiếu ở `#1` và `#6`. Còn 7,900 USDC |
| **#3** | Donor Bob | 40% phiếu ở `#1` và `#6`. Còn 9,400 USDC |
| **#4** | Recipient: Local Red Cross Relief Unit | Đã nhận và tất toán M1 của `#1` |
| **#5** | Recipient: Ban X Primary School Board | Nhận tiền ở `#1` M2 và `#6`, được mời vào `#4` |
| **#6** | Recipient: Rural Health Outreach Unit | Chiến dịch `#3` và `#5` |
| **#7** | Recipient: Highland Village Water Committee | Chiến dịch `#2` |
| **#8** | Đang xin xác minh | Chờ `#9` duyệt |

---

## 4. Kịch bản chính (7–10 phút)

Kịch bản đi theo đúng một đồng tiền: quyên góp → chi → sao kê → duyệt.

### Bước 1 — Guest xem sao kê (`/campaign/1`)
1. Mở tab **Statement (sao kê)**. Bốn con số trên cùng: đã nhận, đã chi, đã có hóa đơn, còn trong escrow.
2. Bảng bên dưới giống sao kê ngân hàng: ngày, nội dung, thu, chi, số dư, mã giao dịch. Dòng cuối báo số dư khớp với contract.
3. Bấm **Show invoices** ở dòng chi 0.38 ETH: từng món hàng, người bán, mã số thuế, số hóa đơn, file.
4. Kéo xuống bảng **How the money is accounted for** và giải thích bằng ví dụ tạm ứng, quyết toán ở công ty.

### Bước 2 — Đối chiếu chứng từ (tab Milestones, M1)
1. Bấm **Verify Statement Hash**.
2. Tải lên file `original` → khớp. Tải lên file `TAMPERED` → báo đã bị sửa.
3. Nói rõ: việc này chứng minh file không bị sửa sau khi nộp, không chứng minh hóa đơn là thật.

### Bước 3 — Alice (`#2`) bỏ phiếu
1. Vào `/my-donations`: mục **Needs Your Attention** liệt kê phiếu cần bầu, sao kê đang xem xét và tiền có thể rút.
2. Mở chiến dịch `#1`, M2, bấm **Approve**. Tổng đồng ý đạt 100%, milestone được duyệt.

### Bước 4 — Organizer (`#1`) chi tiền
1. Ở M2, bấm **Pay 0.6 ETH**.
2. Mở tab **Funds & Flow**: tiền đi thẳng từ escrow sang ví `#5`, không qua ví Organizer.

### Bước 5 — Recipient (`#5`) nộp sao kê (`/recipient`)
1. Ở *Ban X Primary School Roof*, bấm **File expense statement**. Các dòng được điền sẵn từ dự toán.
2. Bấm **Fill sample data**, đính kèm một file bất kỳ nếu muốn.
3. Thử sửa một dòng cho tổng vượt 0.6 ETH để thấy form chặn lại, rồi sửa về đúng.
4. Bấm **File without gas**: Recipient chỉ ký, relayer trả phí.

### Bước 6 — Verifier (`#0`) duyệt sao kê (`/admin` → tab **Statements**)
1. So dự toán với sao kê, mở file hóa đơn.
2. Nhập ghi chú rồi bấm **Accept statement**. Chiến dịch `#1` hoàn tất, donor rút được 0.02 ETH chưa chi.
3. Muốn demo trả lại: bấm **Return for correction** với sao kê của chiến dịch `#6`. `#5` sẽ thấy lý do và nộp lại được.

### Nếu còn thời gian

| Nội dung | Cách làm |
| :--- | :--- |
| **Milestone bị khóa** | Mở `/campaign/6`: M2 ghi *Opens after the expense statement for milestone 1 is accepted* |
| **Tách quyền** | Dùng `#9` mở tab Statements: xem được nhưng không có nút duyệt |
| **Duyệt chiến dịch mới** | `#5` bấm **Gasless Accept** cho chiến dịch `#4`, sau đó `#0` bấm **Approve & Publish** |
| **KYC** | `#9` → tab **Registry & Apps** → duyệt `#8` |
| **Flag** | Alice bấm **Flag Issue** (đặt cọc 0.01 ETH), `#0` xử lý ở tab **Alerts & Disputes** |
| **Hoàn tiền** | Alice mở `/campaign/3`, bấm **Claim Refund** |
| **USDC** | Alice mở `/campaign/5`, bấm **Approve & Donate** 800 USDC cho đủ mục tiêu |
| **Verifier vắng mặt** | Để sao kê `#6` chưa duyệt, tua 8 ngày, bất kỳ ai bấm **Settle after review window** |
| **Quá hạn sao kê** | Chi M2 của `#1` nhưng không nộp sao kê, tua 31 ngày, Bob báo quá hạn. `#5` bị tạm ngưng |

---

## 5. Câu hỏi có thể gặp

**Sao kê và blockchain liên quan thế nào?** Blockchain ghi phần tiền đi: bao nhiêu, cho ai, khi nào. Sao kê giải thích phần tiền dùng: mua gì, của ai, hóa đơn số mấy. Hai phần nối với nhau vì tổng chi phải không vượt số đã nhận, và mã băm của sao kê nằm trên chain.

**Sao không để Recipient tự chi rồi thôi?** Vì khi đó donor chỉ biết tiền đã đến nơi, không biết nó được dùng vào việc gì.

**Ai kiểm tra hóa đơn thật hay giả?** Verifier, donor và cổng tra cứu hóa đơn điện tử của cơ quan thuế. Contract không làm được việc này.

**Recipient chỉ có hóa đơn viết tay thì sao?** Form có loại **Receipt, no e-invoice**, dùng cho các khoản nhỏ như thuê thuyền hay thợ mộc địa phương. Verifier quyết định có chấp nhận không.

**Recipient chi không hết thì sao?** Sao kê ghi rõ phần chưa chi. Contract chưa có hàm hoàn trả; đây là hướng phát triển.

**Đã chạy trên blockchain công khai chưa?** Rồi, một vòng đầy đủ trên Sepolia, có link Etherscan cho từng giao dịch: [sepolia/README.md](sepolia/README.md). Tiền là token thử nghiệm và nhóm điều khiển mọi ví.

**Phí gas có đắt không?** Có. Lần góp USDC đầu tiên tốn khoảng 0,54 triệu gas trên chain local và 2,38 triệu trên Sepolia, vì Sepolia đã áp dụng EIP-8037, tăng phí lưu trữ mới. Dùng thật thì nên chạy trên layer-2.

---

## 6. Sự cố thường gặp

- **Không tải được chứng từ hoặc không lưu được tên:** kiểm tra `npm run proofs:server` có đang chạy ở cổng `4000`.
- **MetaMask báo `Nonce too high`:** vừa khởi động lại node. Vào Settings → Advanced → Clear activity tab data.
- **Ngày trên app khác ngày thật:** app dùng thời gian của blockchain, nên sẽ lệch sau khi tua.
- **Bấm Log Out mà ví vẫn hiện:** dùng **Log Out & View as Guest** trong menu ví.
