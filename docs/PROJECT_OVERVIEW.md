# TrustFund — Project Overview

## Tên đề tài (Topic)
- **Môn học:** INS3212 — Blockchain & Applications
- **Chủ đề (Topic 5):** *Blockchain for Transparent Tracking from Donor to Recipient in Charity*
- **Tên hệ thống:** **TrustFund (v3)**

---

## Project này làm về gì?

**TrustFund** là một ứng dụng phi tập trung (Blockchain DApp) giúp **theo dõi minh bạch toàn bộ vòng đời dòng tiền từ thiện** từ lúc nhà hảo tâm quyên góp cho đến khi hàng hóa/dịch vụ cứu trợ được bàn giao tận tay đơn vị thụ hưởng.

Thay vì để tổ chức gây quỹ giữ tiền trong tài khoản cá nhân và tự báo cáo sao kê sau khi chi tiêu, TrustFund sử dụng **Smart Contract Escrow** kết hợp **xác thực chéo 3 bên** để đảm bảo tiền chỉ được giải ngân đúng mục đích và mọi bước đều có thể kiểm chứng công khai trên blockchain.

---

## Cơ chế hoạt động cốt lõi

1. **Ký quỹ không lưu ký (Smart Contract Escrow — ETH & USDC):**
   - Toàn bộ tiền quyên góp (ETH hoặc stablecoin USDC để tránh biến động tỷ giá) được khóa trong hợp đồng thông minh, chia theo từng giai đoạn giải ngân (**Milestone**) với hạn mức ngân sách cứng.
2. **Tách biệt 3 bên độc lập (3-Party Separation):**
   - **Organizer** lập chiến dịch và nộp hóa đơn chi tiết — **không bao giờ chạm trực tiếp vào tiền**.
   - **Verified Vendor** (nhà cung cấp đã qua KYC) ký xác nhận hóa đơn (EIP-712) và nhận tiền trực tiếp từ Escrow.
   - **Independent Beneficiary** (đơn vị thụ hưởng độc lập như Hội Chữ thập đỏ, Ban giám hiệu...) phải đồng ý tham gia trước khi chiến dịch mở (*Consent*) và ký xác nhận đã nhận đủ hàng ngoài thực tế (*Delivery & Impact Report* — hỗ trợ **Gasless 0 ETH**).
3. **Nhà hảo tâm kiểm soát giải ngân & hoàn tiền (Donor Governance):**
   - Donor bỏ phiếu duyệt/từ chối từng Milestone theo tỷ lệ đóng góp (khóa snapshot tại 100% mục tiêu, chống cá voi 35%), có quyền tố cáo gian lận (**Flag**) và tự rút hoàn tiền (**Refund**) nếu chiến dịch bị hủy, quá hạn hoặc chi tiêu tiết kiệm còn dư.
4. **Chống làm giả chứng từ & phân quyền quản trị 2 Admin:**
   - Mọi đề xuất, báo cáo thẩm định, hóa đơn và biên bản bàn giao đều lưu mã băm **SHA-256** on-chain, cho phép bất kỳ ai (kể cả **Guest** không cần ví) kiểm tra phát hiện chỉnh sửa bằng **Tamper Checker**.
   - Quản trị hệ thống chia thành **2 Admin độc lập** (*Platform Admin* & *Compliance Co-Admin*) kết hợp **Multisig 2-of-2 + Timelock** để chống thông đồng tạo ví ảo và tránh điểm lỗi đơn (Single Point of Failure).
5. **Hỗ trợ phân phát cứu trợ chặng cuối (Last-Mile Aid Vouchers):**
   - Tích hợp phiếu cứu trợ **ERC-1155** không thể chuyển nhượng (soulbound), cho phép người thụ hưởng đổi nhu yếu phẩm tại nhà cung cấp đã xác minh mà không cần phí gas (0 ETH).

---

## Các vai trò tham gia trong hệ thống

| Vai trò | Nhiệm vụ chính |
| :--- | :--- |
| **Guest** | Xem công khai chiến dịch, kiểm tra dòng tiền, biên lai truy vết (Donation Passport), Audit Log và đối chiếu hash chứng từ. |
| **Donor** | Quyên góp ETH/USDC, đặt biệt danh hiển thị kèm địa chỉ ví, bỏ phiếu giải ngân Milestone, tố cáo gian lận và rút hoàn tiền. |
| **Charity Organizer** | Khởi tạo chiến dịch ETH/USDC, ghép cặp Vendor & Beneficiary, nộp hóa đơn có chữ ký Vendor và kích hoạt giải ngân sau khi được duyệt. |
| **Vendor** | Tổ chức cung ứng vật tư/dịch vụ đã KYC; ký hóa đơn EIP-712 và nhận thanh toán trực tiếp từ Escrow hoặc từ đổi Voucher. |
| **Beneficiary** | Đơn vị thụ hưởng độc lập đã KYC; chấp thuận tham gia chiến dịch, xác nhận bàn giao thực tế và đổi Aid Voucher (hỗ trợ 0 ETH gas). |
| **Admin (2 vai trò)** | **Platform Admin** (vận hành: duyệt chiến dịch, xử lý tranh chấp, KYC Beneficiary, Pause khẩn cấp) và **Compliance Co-Admin** (kiểm soát chéo: KYC Vendor độc lập & đồng ký Multisig 2-of-2). |
