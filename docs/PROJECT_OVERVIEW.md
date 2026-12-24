# TrustFund — Tổng quan dự án

- **Môn học:** INS3212 — Blockchain & Cryptocurrency
- **Chủ đề (Topic 5):** *Blockchain for transparent tracking from donor to recipient in charity*
- **Phiên bản:** v4

---

## Dự án làm gì?

TrustFund giữ tiền quyên góp trong smart contract và chuyển **thẳng cho đơn vị nhận (Recipient)** theo từng milestone. Sau mỗi lần nhận tiền, Recipient phải nộp **sao kê chi tiêu** kèm từng hóa đơn. Sao kê chưa được duyệt thì milestone tiếp theo chưa mở.

```text
Donor ──▶ Escrow (smart contract) ──▶ Recipient ──▶ Sao kê + hóa đơn ──▶ mở milestone tiếp theo
```

Có hai câu hỏi mà donor luôn muốn biết, và hệ thống trả lời từng câu bằng một cách khác nhau:

| Câu hỏi | Ai trả lời |
| :--- | :--- |
| Tiền đã đi đâu, bao nhiêu, lúc nào? | **Blockchain.** Mỗi lần chuyển tiền là một giao dịch công khai |
| Recipient đã dùng tiền vào việc gì? | **Sao kê chi tiêu.** Hóa đơn được nộp lên, verifier và donor kiểm tra, mã băm được lưu on-chain |

---

## So sánh với tạm ứng và quyết toán ở công ty

| Bước | Ở công ty | Trong TrustFund |
| :-: | :--- | :--- |
| 1 | Nhân viên làm đề nghị tạm ứng, kèm báo giá | Organizer nộp **dự toán** (estimate) chi tiết cho milestone |
| 2 | Quản lý và kế toán duyệt | Verifier xác nhận dự toán, donor bỏ phiếu |
| 3 | Công ty chuyển tiền tạm ứng | Escrow chuyển tiền thẳng vào ví Recipient |
| 4 | Nhân viên nộp hóa đơn đỏ để quyết toán | Trong 30 ngày, Recipient nộp **sao kê**: người bán, mã số thuế, số hóa đơn, số tiền, file |
| 5 | Chưa quyết toán thì không được tạm ứng tiếp | Sao kê chưa được duyệt thì milestone sau vẫn khóa |

---

## Vì sao không có vai trò Vendor?

Bản trước có luồng Escrow → Vendor → Beneficiary. Vai trò Vendor đã được bỏ vì ba lý do:

1. **Trùng nghiệp vụ.** Dòng tiền on-chain đã công khai. Thêm một bên trung gian không làm nó minh bạch hơn.
2. **Xa thực tế.** Cửa hàng bán gạo hay thợ mộc ở địa phương khó có ví crypto, càng khó qua KYC trên hệ thống.
3. **Việc cần làm là giải trình chi tiêu.** Ngoài đời, người ta giải trình bằng hóa đơn chứ không cần đưa người bán vào hệ thống. Người bán giờ là một dòng trong sao kê, có mã số thuế và số hóa đơn để tra cứu.

---

## Các vai trò

| Vai trò | Nhiệm vụ |
| :--- | :--- |
| **Guest** | Xem chiến dịch, sao kê, dòng tiền, audit log và đối chiếu chứng từ mà không cần ví |
| **Donor** | Quyên góp ETH/USDC, bỏ phiếu cho dự toán, báo cáo vấn đề (flag), rút hoàn tiền |
| **Organizer** | Tạo chiến dịch, chọn Recipient, nộp dự toán. Không bao giờ nhận tiền |
| **Recipient** | Tổ chức đã KYC (Hội Chữ thập đỏ, ban giám hiệu…). Đồng ý tham gia, nhận tiền, nộp sao kê |
| **Campaign & Statement Verifier** (`#0`) | Duyệt chiến dịch, xác nhận dự toán, duyệt sao kê, xử lý flag |
| **Recipient KYC Verifier** (`#9`) | Xác minh Recipient. Contract không cho ví này duyệt chi tiêu của chính Recipient mà nó đã xác minh |

---

## Vòng đời một milestone

1. **Locked** — đang khóa, chờ milestone trước tất toán.
2. **Voting** — Organizer đã nộp dự toán, donor bỏ phiếu trong 7 ngày.
3. **Approved** — donor đã đồng ý.
4. **Disbursed** — escrow đã chuyển tiền cho Recipient. Hạn nộp sao kê là 30 ngày.
5. **Reported** — Recipient đã nộp sao kê. Trong 7 ngày, verifier duyệt hoặc trả lại kèm lý do, donor có thể flag.
6. **Confirmed** — sao kê được chấp nhận, milestone tiếp theo có thể mở.

Các nhánh khi có vấn đề:

- **Không ai duyệt sau 7 ngày** và không có flag: bất kỳ ai cũng có thể tất toán, để verifier vắng mặt không làm treo chiến dịch.
- **Quá 30 ngày chưa nộp sao kê:** donor báo quá hạn, milestone chuyển sang **Disputed** và Recipient bị tạm ngưng. Trong 7 ngày tiếp theo Recipient vẫn có thể nộp muộn.
- **Vẫn không nộp:** milestone thành **Unconfirmed**, chiến dịch dừng và donor nhận lại phần tiền còn trong escrow.

---

## Bằng chứng trên blockchain công khai

Một chiến dịch đầy đủ đã chạy trên Sepolia ngày 24/12/2026: 1.000 USDC thử nghiệm vào, 980 chi cho hai Recipient, 20 hoàn lại cho donor. Từng giao dịch có link Etherscan, từng chứng từ có link IPFS: [sepolia/README.md](sepolia/README.md).

---

## Giới hạn cần nói rõ trong báo cáo

- Mọi ví trong bản chạy Sepolia đều do nhóm điều khiển; token, tổ chức và hóa đơn là dữ liệu mẫu.
- Phí gas cao do contract lưu nhiều dữ liệu. Số đo nằm trong [README](../README.md#tests-and-measurements).

- Blockchain chứng minh file **không bị sửa sau khi nộp**, không chứng minh hóa đơn là thật. Vì vậy cần verifier, donor và tra cứu hóa đơn điện tử trên cổng của cơ quan thuế.
- Tiền đã chuyển cho Recipient thì contract không đòi lại được. Chia nhỏ theo milestone giúp giới hạn thiệt hại ở một milestone.
- Nếu Recipient chi ít hơn số đã nhận, app hiển thị phần chênh lệch nhưng contract chưa có hàm hoàn trả.
- Verifier có thể duyệt sao kê ngay, khi đó donor không còn đủ 7 ngày để flag.

Phân tích đầy đủ: [THREAT_MODEL_AND_LIMITATIONS.md](THREAT_MODEL_AND_LIMITATIONS.md).

## Hướng phát triển

- **Phiếu cứu trợ ERC-1155** (`future-work/AidVoucher1155.sol`): phiếu không chuyển nhượng để hộ dân đổi hàng tại cửa hàng địa phương. Đây là bản thử nghiệm, chưa được deploy và cần sửa để khớp với contract hiện tại.
- **Hoàn trả tiền chi không hết** về escrow.
