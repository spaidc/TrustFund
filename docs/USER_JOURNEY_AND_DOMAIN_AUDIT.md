# CharityTrace (v2) — Audit Nghiệp vụ & Trải nghiệm Thực tế Theo Từng Vai trò Người dùng

> **Phạm vi kiểm tra:** Phiên bản `CharityTrace (Audit-Hardened v2)` hiện tại trên cả Smart Contract ([CharityTrace.sol](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol)) và Frontend DApp đang chạy tại `http://localhost:5173`.
> **Phương pháp:**
> 1. Trải nghiệm trực tiếp toàn bộ hành trình của **5 vai trò** (Guest, Donor, Organizer, Recipient, Admin) trên DApp chạy thật ở `http://localhost:5173` (thực hiện giao dịch thật: donate, tạo chiến dịch, mở vote, bỏ phiếu, giải ngân, xác nhận giao nhận, hủy chiến dịch, pause/unpause, export audit).
> 2. Đối chiếu từng màn hình UI với logic Smart Contract v2.
> 3. Viết và chạy **6 bài test PoC mới (Q1–Q6)** trên Hardhat cho bản v2 (cả 6 đều pass — xác nhận lỗ hổng nghiệp vụ tồn tại thật; xem [Phụ lục](#phụ-lục--6-poc-tests-cho-bản-v2)).
>
> **Mục tiêu:** Đánh giá theo góc nhìn **người dùng thật sử dụng một hệ thống truy vết từ thiện từ nhà tài trợ đến người thụ hưởng**, chỉ ra các điểm đứt gãy nghiệp vụ, bug thực tế, và đề xuất lộ trình nâng cấp có chiều sâu nhưng **vừa tầm khuôn khổ một đồ án môn học**.

---

## 0. Đánh giá nhanh: Bản v2 đã tiến bộ gì và còn thiếu gì?

### Điểm đã làm tốt ở v2 (so với lần audit trước)
Bản v2 đã vá được hầu hết các lỗi phòng thủ cốt lõi của Smart Contract:
- Đã có `VerifiedRecipientRegistry` trên chain, lấy tên tổ chức chuẩn từ registry thay vì cho organizer tự gõ.
- Đã có **Snapshot voting** theo `donationId` (chặn whale nhảy vào giữa chừng lật kèo vote milestone).
- Đã có cơ chế **Hybrid Optimistic Voting** (cửa sổ 7 ngày, ngưỡng Veto 25%, tối đa 3 vòng) và `_effectiveStatus()` kèm `executionDeadline` để hạn chế kẹt tiền.
- Đã có `voteToCancel` (≥66% donor tự hủy), phân bổ overfunding theo tỷ lệ (pro-rata), cho phép `confirmReceipt` sau khi hủy, `MIN_DONATION` chống spam 1 wei, và `getCampaignsPaginated`.
- Giao diện đã phân tách dashboard theo từng vai trò khá rõ ràng (`My Contributions`, `My Campaigns`, `Recipient Portal`, `Admin Dashboard`).

### Kết luận cốt lõi của lần audit này
Nếu lần 1 hệ thống yếu ở **lớp phòng thủ hợp đồng**, thì sang bản v2 vấn đề lớn nhất chuyển sang **chiều sâu nghiệp vụ và trải nghiệm thực tế của người dùng**:

1. **Contract đã viết thêm nhiều quy tắc quan trọng, nhưng UI giấu mất hoặc hiển thị sai:** Người dùng không thấy hạn vote, không thấy tỷ lệ phản đối / ngưỡng veto 25%, không biết nếu im lặng 7 ngày thì tiền sẽ tự giải ngân, không thấy file đề xuất chiến dịch, không thấy báo cáo thẩm định, và bị **tính sai số tiền đã hoàn / còn trong escrow**.
2. **Đứt gãy trong quy trình vận hành một chiến dịch từ thiện thật:** Người nhận không có quyền đồng ý/từ chối khi bị gán vào chiến dịch; organizer không thể báo cáo tiến độ, không có bảng kê chi tiêu, không sửa hay tự hủy được chiến dịch; dự án kéo dài hơn 30 ngày bị hệ thống tự hủy; nhận tiền xong mà người nhận im lặng cũng không có cơ chế xử lý.
3. **Vòng lặp "từ donor đến người thụ hưởng" vẫn chưa thật sự khép kín:** Hệ thống đang gộp **Nhà cung cấp (Vendor)** và **Người thụ hưởng cuối (Beneficiary)** thành một ví duy nhất → vẫn thiếu bước kiểm chứng chéo ở khâu *last-mile* (tiền trả cho ai mua hàng, và ai xác nhận hàng đã tới tay người dân).
4. **Phát sinh 6 lỗ hổng nghiệp vụ mới ở v2** (đáng chú ý nhất: phá hủy bất kỳ chiến dịch nào với chi phí chỉ bằng tiền gas thông qua `voteToCancel`, và recipient bị thu hồi tư cách vì gian lận vẫn rút được tiền).

---

## 1. Audit chi tiết hành trình thực tế của 5 vai trò người dùng

### 1.1. Guest (Người xem / Nhà tài trợ tiềm năng — quyết định có nên tin tưởng & đóng góp không)

**Kỳ vọng ngoài đời:** Trước khi chuyển tiền, một người bình thường cần trả lời 4 câu hỏi: *(1) Tổ chức đứng ra kêu gọi là ai, lịch sử uy tín thế nào? (2) Ví nhận tiền có thật là đơn vị uy tín không, ai xác nhận? (3) Tiền sẽ mua cụ thể cái gì, đơn giá bao nhiêu? (4) Quy tắc bảo vệ tiền của tôi là gì (nếu thiếu mục tiêu, nếu gian lận, nếu tôi không kịp đi vote)?*

**Thực tế kiểm tra trên `http://localhost:5173`:**
- Trang Explore (`/`) hiển thị tốt danh sách chiến dịch, tiến độ, số người góp, số mốc đã giao.
- Tuy nhiên trên thẻ chiến dịch chỉ có dòng chữ *"Organized by Vietnam Hope Foundation"* — không có địa chỉ ví, không có huy hiệu xác minh, không bấm vào xem lịch sử các chiến dịch trước của tổ chức này được.
- Vào chi tiết chiến dịch (`/campaign/1`):
  - **Không xem được tài liệu đề xuất (Proposal):** Dù form tạo chiến dịch có mục `Proposal Attachment` lưu `metadataCID` lên chain, toàn bộ giao diện **không hiển thị `metadataCID` ở bất kỳ đâu**.
  - **Không thấy dấu vết thẩm định của Verifier:** Contract đã lưu `dueDiligenceHash` và `legalDocHash` của recipient, nhưng trên trang chiến dịch **không hề hiển thị** ai đã thẩm định, thẩm định lúc nào, hay nội dung hồ sơ pháp lý là gì.
  - **Không đọc được hóa đơn / biên bản bàn giao của chiến dịch mẫu:** Bấm `Verify Invoice` hoặc `Verify Delivery Receipt` trên Campaign #1 chỉ hiện chuỗi mã hash + ô kéo thả file để so sánh. Một khách vãng lai **không có file gốc trong máy** thì không thể mở xem hay tải hóa đơn để tự đọc!
  - **Thiếu minh bạch luật chơi:** Không có chỗ nào giải thích rõ luật giải ngân (ngưỡng duyệt 50%, im lặng 7 ngày sẽ tự động duyệt nếu phản đối < 25%, tiền vượt mục tiêu sẽ chia thêm cho các mốc chưa giải ngân, quá hạn mà thiếu mục tiêu thì hoàn tiền).

**Còn thiếu để phục vụ Guest:**
- Trang **Hồ sơ tổ chức (Organizer Profile)** & **Hồ sơ đơn vị nhận (Verified Recipient Profile)** hiển thị uy tín on-chain: số chiến dịch đã hoàn thành, tỷ lệ giao nhận đúng hạn, tổng ETH đã giải ngân, chứng từ KYC/thẩm định có thể mở xem.
- Khung **Xem trực tiếp tài liệu** (Proposal, Báo cáo thẩm định, Hóa đơn, Ảnh bàn giao) ngay trên trang chiến dịch — không bắt người dùng tự tìm file để so hash.
- Khối tóm tắt **"Quy tắc bảo vệ quỹ"** dễ hiểu cho người mới (không dùng thuật ngữ blockchain nặng).

---

### 1.2. Donor (Nhà tài trợ — đóng góp, giám sát, biểu quyết và nhận hoàn tiền)

**Kỳ vọng ngoài đời:** Sau khi đóng góp, donor muốn nhận biên lai rõ ràng, được báo khi có việc cần quyết định, có đủ thông tin (hóa đơn, hạn chót, số người phản đối) để bấm Approve/Reject có trách nhiệm, theo dõi chính xác tiền của mình đang ở đâu, và rút lại tiền gọn gàng nếu chiến dịch có vấn đề.

**Thực tế kiểm tra với Alice (`Donor 1`) và Bob (`Donor 2`):**
1. **Đóng góp (`0.01 ETH` vào Campaign #4):** Giao dịch mượt, số liệu cập nhật ngay. Nhưng thông báo xác nhận chỉ là 1 dòng banner xanh có `Tx: 0x3e886b...dab99c` dạng chữ thường — không bấm copy được, không có nút tải/in biên nhận đóng góp.
2. **Màn hình `My Contributions` (`/my-donations`) — Phát hiện lỗi tính toán tiền hoàn trả nghiêm trọng:**
   - Alice đã góp `0.3 ETH` vào Campaign #3 (tổng quỹ `0.5 ETH`, Bob góp `0.2 ETH`) và **đã rút đủ 100% (`0.3 ETH`) hoàn tiền**.
   - Tuy nhiên, trên `/my-donations` và thẻ `On-Chain Donation Receipt` (Donation #4), hệ thống lại hiển thị: **Refunded: `0.18 ETH`**, **In Escrow: `0.12 ETH`** — và cộng nhầm `0.12 ETH` này vào KPI *"Protected in Escrow"* của Alice!
   - **Nguyên nhân trong code:** [MyDonationsPage.tsx L142-L148](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/MyDonationsPage.tsx#L142-L148) và [DonationPassportCard.tsx L34-L39](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/components/DonationPassportCard.tsx#L34-L39) lấy tổng `campaign.refundedAmount` nhân với tỷ lệ đóng góp của từng người, trong khi việc rút hoàn tiền là **theo từng ví** (`hasClaimedRefund[campaignId][donor]`). Hệ quả là người đã rút 100% bị báo mới rút 60%, còn người chưa rút (Bob) lại bị báo là đã rút 60%!
3. **Trạng thái sau khi đã rút hoàn tiền (`/campaign/3`):**
   - Với Bob (chưa rút), trang hiển thị đúng khối `Refund Available: 0.2 ETH` + nút `Claim Refund`.
   - Với Alice (đã rút xong), nút `Claim Refund` biến mất nhưng **không có bất kỳ dòng nào báo "Bạn đã nhận hoàn tiền 0.3 ETH"** — thanh bên vẫn ghi `Your contribution: 0.3 ETH (60% vote)`, rất dễ khiến donor hoang mang tưởng mất tiền.
4. **Hành trình bỏ phiếu Milestone (`/campaign/4` M1) — Donor đang phải "vote mù":**
   - Rất tốt là `/my-donations` có banner `Needs Your Attention` dẫn tới trang vote.
   - Nhưng vào thẻ Milestone đang mở vote ([CampaignDetailPage.tsx L711-L730](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L711-L730)), donor **chỉ thấy đúng một thanh `0% approved (needs 50%)`**. Hoàn toàn thiếu 4 thông tin sống còn đã có sẵn trong contract:
     - **Hạn chót bỏ phiếu (`voteDeadline`)**: Còn bao nhiêu ngày/giờ nữa đóng cổng?
     - **Tỷ lệ phản đối (`rejectionWeight`) & ngưỡng Veto 25%**: Bao nhiêu người đang nghi ngờ hóa đơn này?
     - **Cảnh báo cơ chế Optimistic Pass**: Donor không hề được báo rằng *nếu không ai phản đối đủ 25% sau 7 ngày, tiền sẽ tự động được duyệt giải ngân*.
     - **Vòng bỏ phiếu (`voteRound`)**: Đây là lần nộp 1/3 hay lần cuối 3/3 (bị từ chối lần nữa là hủy chiến dịch)?
   - Nội dung hóa đơn không hiện trực tiếp trên thẻ vote; donor phải biết bấm `Verify Invoice` (và ở chế độ `localStorage` hiện tại, chỉ máy của người upload mới thấy được bản xem trước — donor dùng máy khác sẽ không thấy nội dung hóa đơn để kiểm tra).
5. **Mất dấu phần tiền vượt mục tiêu trên Donation Receipt:**
   - Trên Campaign #4 (góp `1.35 ETH` cho mục tiêu `0.8 ETH`), Donation #10 (`0.5 ETH`, chiếm 37.03%) ghi `In Escrow: 0.5 ETH` nhưng bảng phân bổ bên dưới chỉ ghi `M1: 0.2963 ETH` — **thiếu mất `0.2037 ETH` không giải thích đi đâu** (do [DonationPassportCard.tsx L128](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/components/DonationPassportCard.tsx#L128) dùng `ms.amount` khi chưa giải ngân thay vì tính pro-rata dự kiến).
6. **Không có quyền tương tác khác ngoài Approve / Reject / Vote to Cancel:**
   - Nếu hóa đơn có điểm nghi vấn, donor không có chỗ để **đặt câu hỏi / bình luận / báo cáo vi phạm (Flag)** cho Organizer giải trình hoặc cho Admin vào cuộc trước khi phải dùng biện pháp cực đoan là hủy cả chiến dịch.
   - Cũng không có cơ chế nhắc nhở ngoài ứng dụng (với cơ chế optimistic 7 ngày, nếu donor quên vào web thì quyền veto gần như vô dụng).

**Còn thiếu để phục vụ Donor:**
- Sửa chuẩn kế toán hoàn tiền cá nhân (dùng `hasClaimedRefund`) và phân bổ pro-rata cho chiến dịch vượt mục tiêu.
- Bảng điều khiển biểu quyết đầy đủ: đếm ngược `voteDeadline`, thanh song song **Ủng hộ (50%) vs Phản đối / Veto (25%)**, số vòng `Round X/3`, hiển thị trực tiếp tóm tắt hóa đơn + tệp đính kèm, và ghi chú rõ luật Optimistic Pass.
- Nút **Báo cáo bất thường (Flag / Dispute)** kèm lý do gửi thẳng sang hàng đợi của Admin.
- **Tóm tắt tác động (Impact Summary)** trên `My Contributions`: thay vì chỉ báo "đã chuyển 0.24 ETH", quy đổi từ báo cáo giao nhận thành tác động thật (ví dụ *"Đóng góp của bạn tương đương ~12 phần quà cứu trợ & 4 bộ bàn ghế"*), kèm nút in/tải biên nhận đóng góp.

---

### 1.3. Charity Organizer (Tổ chức gây quỹ — lập kế hoạch, vận hành và giải trình)

**Kỳ vọng ngoài đời:** Tổ chức từ thiện cần tạo chiến dịch chi tiết (lịch trình, dự toán từng món, chi phí vận hành minh bạch), cập nhật tình hình thực địa cho nhà tài trợ, xin giải ngân đúng với hóa đơn thực tế (có thể thấp hơn dự toán nếu mua được giá rẻ hơn), và xử lý các tình huống phát sinh (gia hạn, điều chỉnh mốc, tự hủy nếu không thể thực hiện).

**Thực tế kiểm tra trên `/organizer`, `/create` và `/campaign/:id`:**
- Bảng điều khiển `/organizer` có khu vực `Action Queue` (`Submit Invoice`, `Release Funds`) khá trực quan.
- **Lỗ hổng nghiệp vụ nặng khi vận hành dự án thật:**
  1. **Mọi dự án kéo dài hơn 30 ngày đều bị "khai tử" tự động (PoC Q4):** Contract gán cứng `executionDeadline = deadline + 30 days` ([CharityTrace.sol L43, L548](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/contracts/contracts/CharityTrace.sol#L43)). Một chiến dịch quyên góp 14 ngày để xây mái trường trong 3 tháng sẽ tự động chuyển thành `Failed` ở ngày thứ 44, không thể xin giải ngân Mốc 2! Hơn nữa **UI không hề hiển thị `executionDeadline`** cho organizer biết.
  2. **Không thể xử lý tình huống đạt 85–95% mục tiêu (PoC Q5):** Nếu đến hạn gây quỹ mới đạt 0.95 / 1.0 ETH, chiến dịch lập tức `Failed` — không có lựa chọn xin gia hạn thời gian gây quỹ, cũng không có lựa chọn chạy tiếp với quy mô thu gọn (dù Mốc 1 đã dư tiền thực hiện). Đáng chú ý, **trước khi hết hạn** hệ thống lại cho giải ngân Mốc 1 dù chưa đủ goal — tạo ra sự mâu thuẫn trong chính sách tài trợ (nửa All-or-Nothing, nửa Flexible).
  3. **Form `Request Release` quá sơ sài cho nghiệp vụ kế toán:** Chỉ có đúng **1 nút chọn file** ([CampaignDetailPage.tsx L851-L876](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L851-L876)). Organizer không thể:
     - Nhập giải trình chi tiêu (mua gì, số lượng, đơn giá, nhà cung cấp).
     - Xin giải ngân **số tiền thực tế nhỏ hơn ngân sách mốc** (ví dụ dự toán 0.6 ETH nhưng hóa đơn chỉ hết 0.52 ETH — hiện tại contract buộc giải ngân trọn `milestone.amount`, thậm chí cộng thêm toàn bộ surplus).
  4. **Nút giải ngân báo sai số tiền thực chuyển:** Trên chiến dịch vượt mục tiêu (Campaign #4: 1.36 ETH / mốc 0.8 ETH), nút vẫn ghi `Release 0.8 ETH to Recipient` ([CampaignDetailPage.tsx L810](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L810)), nhưng contract sẽ chuyển **1.36 ETH**.
  5. **Không có công cụ giao tiếp & quản lý vòng đời sau khi tạo:**
     - Không thể đăng **Cập nhật tiến độ (Campaign Updates)** (ảnh khảo sát, thông báo khởi công, giải trình chậm trễ).
     - Không thể **chỉnh sửa thông tin** khi chiến dịch còn đang ở trạng thái `Pending` (nếu gõ sai chính tả hoặc Admin yêu cầu bổ sung tài liệu, organizer buộc phải bỏ luôn và tạo chiến dịch mới).
     - Không thể **tự hủy chiến dịch** của chính mình (khi chưa có ai góp hoặc gặp sự cố bất khả kháng — phải chờ Admin hủy).
     - Không có phần tách bạch **phí vận hành/hậu cần** (ví dụ tối đa 5–10% ghi rõ từ đầu) — nếu cấm tuyệt đối organizer nhận tiền thì thực tế sẽ thúc đẩy hành vi lách luật.

**Còn thiếu để phục vụ Organizer:**
- Cho phép cấu hình **thời hạn thực hiện (`executionDeadline`) riêng cho từng Milestone** (hoặc chọn thời gian thực hiện dự án 30–365 ngày sau khi kết thúc gây quỹ) và hiển thị rõ trên UI.
- Cho phép **xin giải ngân theo số tiền thực tế trên hóa đơn (`requestedAmount ≤ milestone.amount`)** kèm form kê khai hạng mục chi tiêu (đóng gói thành JSON lưu IPFS); phần dư tự động giữ trong escrow cho mốc sau hoặc hoàn donor.
- Tính năng **Đăng cập nhật tiến độ (Field Updates)** (lưu IPFS + neo hash sự kiện `CampaignUpdatePosted`).
- Cho phép **sửa / rút lại chiến dịch khi còn `Pending`** và **tự hủy chiến dịch** (mở hoàn tiền cho donor).

---

### 1.4. Recipient / Beneficiary (Đơn vị nhận tài trợ — khâu xác nhận cuối cùng)

**Kỳ vọng ngoài đời:** Một tổ chức như Hội Chữ Thập Đỏ hay Ban giám hiệu trường học cần biết trước mình có tham gia chiến dịch không (tránh bị mạo danh kêu gọi), theo dõi dòng tiền sắp về và đã về **chính xác**, và báo cáo rõ mình đã dùng số tiền đó mua/phát những gì để chứng minh minh bạch với cộng đồng.

**Thực tế kiểm tra trên `/recipient` (với Red Cross & School Board):**
1. **Không có bước Đồng ý / Từ chối tham gia (Consent):**
   - Bất kỳ organizer nào cũng có thể chọn `Local Red Cross Relief Unit` từ dropdown lúc tạo chiến dịch mà **Red Cross không hề xác nhận** họ có phối hợp với organizer đó hay không. Ngoài đời đây là rủi ro pháp lý và uy tín rất lớn (mạo danh hợp tác).
2. **Lỗi số liệu KPI trên `/recipient` ([RecipientPortalPage.tsx L88-L96](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/RecipientPortalPage.tsx#L88-L96)):**
   - `Upcoming Pipeline` cộng luôn cả các chiến dịch đang `Pending Verification` (chưa được Admin duyệt — đã chứng minh khi tạo Campaign #5) và cả chiến dịch đã `Cancelled`/`Failed`!
   - `Received Directly` cộng `milestone.amount` (dự toán) thay vì `milestone.disbursedAmount` (thực nhận — bị lệch khi có stretch surplus).
   - Thanh trạng thái voting trên thẻ recipient chia theo `campaign.raisedAmount` thay vì `milestone.snapshotRaised` ([L221-L224](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/RecipientPortalPage.tsx#L221-L224)).
3. **Bước `Confirm Delivery` quá mỏng để chứng minh "tiền tới đúng người cần":**
   - Hiện tại recipient chỉ upload 1 tệp bất kỳ và bấm `Confirm Delivery On-Chain`. Không có trường nhập **số lượng hàng/người thụ hưởng thực tế**, **địa điểm bàn giao**, **bảng kê chi tiêu**, hay **ghi chú bàn giao**.
   - **Không có cơ chế hậu kiểm hoặc chế tài (PoC Q6):** Nếu recipient nhận ETH xong **không bao giờ bấm Confirm**, chiến dịch cứ treo ở trạng thái `Active` mãi mãi (ngay cả khi quá `executionDeadline`, vì `_allMilestonesDisbursed` đã bằng `true`). Không có hạn nộp báo cáo bàn giao (`deliveryDeadline`), không có cảnh báo `Overdue`, không có ảnh hưởng tới điểm uy tín trên Registry.
4. **Chưa tách bạch Vendor (nhà cung cấp) và Beneficiary (người thụ hưởng cuối):**
   - Trong thực tế từ thiện, tiền thường chuyển cho **Vendor** (đơn vị bán gạo, nhà thầu sửa mái trường), còn **Beneficiary** (trường học / UBND xã / Hội Chữ Thập Đỏ địa phương) mới là bên **xác nhận đã nhận đủ hàng/công trình**.
   - Khi gộp cả hai thành một ví `recipient` duy nhất, chính bên nhận tiền lại tự xác nhận mình đã làm xong — thiếu hoàn toàn sự kiểm chứng chéo giữa 2 bên độc lập.
5. **Chưa có luồng tự đăng ký trở thành Verified Recipient:**
   - Một trường học hay bệnh viện muốn tham gia nhận tài trợ trên nền tảng không có nút "Đăng ký xác minh tổ chức" — phải liên hệ ngoài luồng để Admin gõ tay địa chỉ ví.

**Còn thiếu để phục vụ Recipient:**
- Bước **Xác nhận tham gia (`acceptMilestoneAssignment`)** trước khi chiến dịch chuyển sang `Active` (hoặc nút `Decline` nếu không liên quan).
- **Tách tùy chọn Vendor (nhận tiền) & Beneficiary (xác nhận bàn giao)** ở mỗi milestone — đây là điểm nâng tầm lớn nhất cho đúng đề tài *"tracking from donor to recipient"*.
- Form **Báo cáo bàn giao & Tác động (Delivery & Impact Report)** có cấu trúc: địa điểm, số hộ/học sinh thụ hưởng, danh mục vật phẩm đã phát, ảnh/biên bản đính kèm.
- **`deliveryDeadline` (ví dụ 14–30 ngày sau giải ngân):** Quá hạn chưa nộp báo cáo → gắn trạng thái `Delivery Overdue` trên UI và tự động hiện cảnh báo trong hàng đợi của Admin.

---

### 1.5. Admin / Verifier (Đơn vị thẩm định, cấp phép và xử lý sự cố)

**Kỳ vọng ngoài đời:** Verifier là người gác cổng bảo vệ nhà tài trợ. Họ cần xem đầy đủ hồ sơ trước khi duyệt, lưu được bằng chứng thẩm định có thể kiểm tra lại, quản lý danh sách tổ chức/đơn vị xác minh, và can thiệp kịp thời khi phát hiện gian lận hoặc có tranh chấp từ donor.

**Thực tế kiểm tra trên `/admin` và `/campaign/:id`:**
1. **Duyệt chiến dịch mà không thấy hồ sơ để duyệt:**
   - Trong `Pending Verification Queue` ([AdminPanelPage.tsx L301-L387](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/AdminPanelPage.tsx#L301-L387)), Admin chỉ thấy tiêu đề, mô tả ngắn, tổng ETH và số lượng milestone. **Không hiện danh sách chi tiết từng milestone + ví recipient**, và **không hiện Proposal Attachment (`metadataCID`)** mà organizer đã tải lên!
   - Trên `/campaign/:id`, nút `Approve & Publish Campaign` ([CampaignDetailPage.tsx L451-L457](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L451-L457)) thậm chí **không có ô nhập biên bản thẩm định** mà tự hash câu `"Approved campaign #X by verifier"`.
2. **Dữ liệu thẩm định & KYC bị vứt bỏ sau khi hash:**
   - Khi Admin nhập `Due-diligence verification note` ([AdminPanelPage.tsx L349-L352](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/AdminPanelPage.tsx#L349-L352)) hoặc `Legal Registration ID / KYC Ref` ([L108-L110](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/AdminPanelPage.tsx#L108-L110)), frontend chỉ băm chuỗi text thành `bytes32` rồi gửi lên chain — **không lưu nội dung gốc ở đâu cả**. Về sau không một ai (kể cả chính Admin) có thể kiểm chứng hay đọc lại chuỗi hash đó đại diện cho tài liệu nào!
3. **Thu hồi tư cách Recipient gian lận nhưng không chặn được tiền đang chảy (PoC Q2):**
   - Admin bấm `Revoke` một recipient trong `Verified Recipient Registry` vì phát hiện gian lận, nhưng nếu có milestone đã được duyệt thì organizer vẫn gọi `releaseMilestoneFunds()` chuyển thẳng tiền cho ví vừa bị thu hồi!
4. **Thiếu các màn hình quản trị thiết yếu:**
   - Contract có `addVerifier()` và `removeVerifier()` nhưng **Admin UI không có chỗ nào để thêm/gỡ Verifier** hay xem danh sách các Verifier đang hoạt động.
   - Không có **hàng đợi đơn đăng ký** (từ Recipient/Organizer muốn xin xác minh).
   - Không có **Trung tâm xử lý tranh chấp / Cảnh báo (Disputes & Alerts)**: ví dụ chiến dịch có tỷ lệ phản đối cao, milestone quá hạn giao nhận, hoặc bị donor báo cáo.
   - Danh mục trong form đăng ký Recipient thiếu `Community Aid` (lệch với form tạo chiến dịch).

**Còn thiếu để phục vụ Admin:**
- Màn hình thẩm định đầy đủ: hiển thị Proposal, chi tiết từng milestone & recipient, trạng thái consent của recipient, và **upload biên bản thẩm định (PDF/JSON lên IPFS)** để lưu cả `dueDiligenceCID` + `dueDiligenceHash` (tương tự cho `legalDocCID` của Recipient).
- Tab **Quản lý Verifier** (thêm/gỡ địa chỉ Verifier) và Tab **Cảnh báo & Tranh chấp** (liệt kê milestone bị Flag, milestone quá hạn `deliveryDeadline`, đơn xin xác minh Recipient).
- Khóa giải ngân ngay lập tức nếu recipient bị `Revoke`, kèm cơ chế xử lý (hủy chiến dịch hoặc đổi sang recipient thay thế đã xác minh sau khi donor vote).

---

## 2. 6 Lỗ hổng nghiệp vụ mới ở phiên bản v2 (Đã xác minh bằng PoC)

Các lỗi dưới đây đều xuất phát từ **tính năng mới thêm vào v2** và đã được chạy kiểm chứng thành công trên Hardhat (tức là lỗ hổng xảy ra thật trong code hiện tại):

| Mã | Lỗ hổng nghiệp vụ | Kịch bản thực tế | Tác động | Cách sửa gọn |
|---|---|---|---|---|
| **Q1** | **Phá hủy chiến dịch miễn phí qua `voteToCancel`** | Chiến dịch uy tín gọi được 1 ETH. Kẻ phá hoại donate 2 ETH (chiếm 66.7%), gọi `voteToCancel()` hủy ngay chiến dịch, rồi gọi `claimRefund()` lấy lại đủ 2 ETH. Chi phí = vài nghìn đồng tiền gas. | 🔴 **Critical** — bất kỳ ai có vốn tạm thời (hoặc flash-like capital) đều phá được mọi chiến dịch đang chạy. | `voteToCancel` phải áp dụng **thời gian nắm giữ tối thiểu** (ví dụ chỉ tính các khoản donate trước thời điểm khởi tạo đề xuất hủy ≥ 24–48h) hoặc dùng snapshot + yêu cầu có thêm xác nhận của Verifier / đa số số lượng donor. |
| **Q2** | **Recipient bị `Revoke` vẫn nhận được tiền** | Verifier phát hiện recipient gian lận và gọi `revokeRecipient()`. Nhưng `releaseMilestoneFunds()` không kiểm tra `recipientRegistry[recipient].active` → tiền vẫn chuyển thẳng cho kẻ gian. | 🔴 **Critical** — vô hiệu hóa chức năng thu hồi của Registry. | Kiểm tra `if (!recipientRegistry[milestone.recipient].active) revert RecipientNotVerified(...)` trong cả `requestMilestoneRelease()` và `releaseMilestoneFunds()`. |
| **Q3** | **Mở vote đồng loạt + hút sạch quỹ sau 7 ngày im lặng** | Organizer mở `requestMilestoneRelease` cho **tất cả các milestone cùng 1 lúc** với file rác. Donor nhỏ lẻ không có thông báo nên quên vào web → sau 7 ngày `finalizeMilestoneVote` tự duyệt hết và rút sạch 100% quỹ. | 🟠 **High** — biến cơ chế chống bế tắc thành cửa hậu rút tiền nhanh. | (1) Bắt buộc **tuần tự**: chỉ mở vote Milestone `i+1` sau khi Milestone `i` đã `Confirmed` (hoặc ít nhất `Disbursed`), hoặc giới hạn chỉ 1 milestone mở vote tại một thời điểm. (2) Để Optimistic Pass có hiệu lực, yêu cầu thêm **Verifier/Auditor ký xác nhận hóa đơn hợp lệ** (hoặc ít nhất 1 tối thiểu quorum nhỏ). |
| **Q4** | **Dự án dài hạn bị tự hủy sau 30 ngày** | Chiến dịch gây quỹ 14 ngày để xây trường học mất 3 tháng. `EXECUTION_GRACE_PERIOD = 30 days` cứng trong contract → đến ngày thứ 45, chiến dịch tự chuyển thành `Failed` dù Mốc 1 đang làm tốt. | 🟠 **High** — không dùng được cho đa số dự án từ thiện thật (xây dựng, giáo dục, y tế). | Cho phép Organizer khai báo `executionDuration` (ví dụ 30–365 ngày) hoặc `targetDate` cho từng milestone khi tạo chiến dịch (được Verifier duyệt cùng kế hoạch). |
| **Q5** | **Chính sách tài trợ tự mâu thuẫn (95% goal vẫn Fail, nhưng trước hạn lại cho rút sớm)** | Trước hạn, quỹ mới đạt 50% nhưng vẫn giải ngân được Mốc 1. Sau hạn, quỹ đạt 95% lại auto-fail và buộc hoàn tiền phần còn lại — không có đường gia hạn hay thu gọn phạm vi. | 🟡 **Medium** — gây lãng phí dự án gần hoàn thành và khiến donor bối rối về luật hoàn tiền. | Chọn rõ 1 trong 2 mô hình và ghi rõ trên UI: **(a) All-or-Nothing chuẩn** (không mở vote trước khi đạt goal) hoặc **(b) Flexible theo mốc** (hết hạn gây quỹ, các mốc đã đủ tiền vẫn được thực hiện; chỉ hoàn phần dư không đủ chạy mốc kế tiếp). |
| **Q6** | **Nhận tiền xong im lặng vĩnh viễn** | Recipient nhận 100% tiền ở `releaseMilestoneFunds` nhưng không bao giờ gọi `confirmReceipt()`. Chiến dịch treo ở `Active` mãi mãi, không ai bị phạt, không có cờ cảnh báo. | 🟡 **Medium** — đứt gãy hoàn toàn khâu minh bạch cuối cùng. | Thêm `deliveryDeadline = disbursedAt + 30 days`. Quá hạn chưa confirm → trạng thái hiển thị `Overdue`, cho phép Donor/Verifier gọi `flagOverdueDelivery()`, tự động đình chỉ (`suspend`) ví recipient trên Registry cho đến khi giải trình xong. |

---

## 3. Các lỗi Bug & UX cụ thể phát hiện khi chạy thử `http://localhost:5173`

| # | Vị trí (File / Màn hình) | Hiện tượng quan sát được | Nguyên nhân trong code |
|---|---|---|---|
| **B1** | `/my-donations` & `DonationPassportCard` | Alice đã rút 100% hoàn tiền (0.3 ETH) ở Campaign #3 nhưng vẫn bị tính `In Escrow: 0.12 ETH` và `Refunded: 0.18 ETH`. | [MyDonationsPage.tsx L142-L148](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/MyDonationsPage.tsx#L142-L148), [DonationPassportCard.tsx L34-L39](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/components/DonationPassportCard.tsx#L34-L39) chia tỷ lệ trên `campaign.refundedAmount` thay vì kiểm `hasClaimedRefund(id, donor)`. |
| **B2** | `/campaign/3` (Campaign bị hủy) | Sau khi Alice đã claim refund, nút Claim biến mất nhưng không có thông báo "Đã hoàn tiền", vẫn ghi `0.3 ETH (60% vote)`. | Frontend chưa gọi `hasClaimedRefund(campaignId, account)` để hiển thị trạng thái đã hoàn tiền. |
| **B3** | `/tracker` & `DonationPassportCard` (Campaign #4 vượt goal) | Donation #10 (`0.5 ETH`) ghi `In Escrow: 0.5 ETH`, nhưng bảng phân bổ M1 chỉ ghi `0.2963 ETH` — thiếu `0.2037 ETH`. | [DonationPassportCard.tsx L128](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/components/DonationPassportCard.tsx#L128) dùng `ms.amount` (0.8 ETH) thay vì số tiền dự kiến sau khi chia pro-rata thặng dư (1.35 ETH). |
| **B4** | `/recipient` (Recipient Portal) | `Upcoming Pipeline` cộng luôn cả chiến dịch `Pending` chưa được duyệt (và cả `Cancelled`/`Failed`). `Received Directly` cộng `ms.amount` thay vì `ms.disbursedAmount`. | [RecipientPortalPage.tsx L88-L96](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/RecipientPortalPage.tsx#L88-L96) không lọc `campaign.status === Active` và bỏ qua `ms.disbursedAmount`. |
| **B5** | `/campaign/:id` (Nút Release) | Chiến dịch vượt goal: nút ghi `Release 0.8 ETH to Recipient` nhưng thực tế chuyển `1.36 ETH`. | [CampaignDetailPage.tsx L810](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L810) in `ms.amount` thay vì tính đúng công thức pro-rata như contract. |
| **B6** | `/campaign/:id` (Sidebar quyền hạn) | Nếu Admin, Recipient, hoặc Organizer muốn ủng hộ chiến dịch (hoặc đã ủng hộ rồi cần rút hoàn tiền) thì bị khóa khỏi form Donate / nút Claim Refund. | Chuỗi `if / else if` độc quyền theo vai trò tại [CampaignDetailPage.tsx L403-L495](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/CampaignDetailPage.tsx#L403-L495). |
| **B7** | `/create`, `/`, `/admin` | Tạo chiến dịch có danh mục `Community Aid`, nhưng bộ lọc ở Explore (`/`) và dropdown ở Admin Registry **không có** `Community Aid`. | Danh sách category bị hardcode rời rạc ở 3 file ([ExplorePage.tsx L19](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/ExplorePage.tsx#L19), [AdminPanelPage.tsx L498-L501](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/AdminPanelPage.tsx#L498-L501), `CreateCampaignPage.tsx`). |
| **B8** | Toàn bộ hệ thống | `Proposal Attachment` (`metadataCID`), `dueDiligenceHash`, `legalDocHash`, `voteDeadline`, `rejectionWeight`, `voteRound`, `executionDeadline` có trên chain nhưng **gần như vô hình trên UI**. | Chưa nối hiển thị ra các trang tương ứng; `ddNotes` và `newRecLegalRef` bị bỏ mất nội dung sau khi hash. |
| **B9** | `/campaign/:id` (Chứng từ mẫu) | Không thể xem/tải nội dung hóa đơn & biên bản bàn giao của chiến dịch mẫu; chế độ `localStorage` khiến donor ở trình duyệt khác không đọc được proof. | [ipfsService.ts](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/services/ipfsService.ts) rơi về `localStorage` của trình duyệt người upload khi thiếu IPFS thật. |
| **B10** | Chi tiết nhỏ | Banner `/my-donations` làm tròn `1% weight` trong khi thẻ bên dưới ghi `0.7% voting power`; Campaign #5 `0 ETH` bị hủy vẫn ghi `Cancelled (Refundable)`; thẻ Explore ghi `1 donors`; Tx hash trên banner không bấm copy được; nút đóng modal `X` thiếu `aria-label`; navbar bị xuống 2 dòng ở chiều rộng `~812px`. | [MyDonationsPage.tsx L267 vs L376](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/MyDonationsPage.tsx#L267), [ExplorePage.tsx L219](file:///c:/Users/Admin/Documents/Codes/Blockchain%20Project/frontend/src/pages/ExplorePage.tsx#L219), `Navbar.tsx`. |

---

## 4. Làm sao để đồ án thật sự "có chiều sâu" và phục vụ đúng nghiệp vụ?

> Trong khuôn khổ đồ án môn học, **không cần** làm các hệ thống nặng tầm doanh nghiệp như eKYC ngân hàng hay ZK-SNARK. Thứ tạo ra chiều sâu và thuyết phục giảng viên nhất là **mô hình nghiệp vụ chặt chẽ, giải quyết đúng những lỗ hổng đời thật của từ thiện, và mọi vai trò đều làm tròn việc của mình trên UI**.

Dưới đây là **3 trụ cột nâng cấp** khả thi để biến CharityTrace từ *"escrow bỏ phiếu theo mốc"* thành một *"hệ thống truy vết từ thiện đúng nghĩa"*:

### Trụ cột 1: Khép kín vòng lặp "Donor → Escrow → Vendor → Beneficiary" (Trọng tâm đề tài)

```mermaid
flowchart LR
    D["Donor (Đóng góp & Giám sát)"] --> E["Smart Contract Escrow"]
    O["Organizer / NGO (Lập kế hoạch & Báo cáo)"] -. "1. Xin giải ngân (Hóa đơn chi tiết)" .-> E
    E -- "2. Chi trả trực tiếp (Đạt đồng thuận)" --> V["Verified Vendor (Nhà cung cấp hàng / vật tư)"]
    V -- "3. Giao hàng / Thi công" --> B["Beneficiary (Trường học, Hội CTĐ địa phương)"]
    B -. "4. Ký Confirm Delivery & Báo cáo tác động" .-> E
    A["Verifier / Auditor (Thẩm định & Xử lý tranh chấp)"] -. "Kiểm chứng hồ sơ" .-> O
```

1. **Tách `Vendor` (bên nhận tiền) và `Beneficiary` (bên xác nhận nhận hàng) ở mỗi Milestone:**
   - Trong struct `Milestone`, bổ sung `address beneficiary` (nếu một số trường hợp hỗ trợ tiền mặt trực tiếp thì `beneficiary == recipient`, nhưng với mua nhu yếu phẩm / xây trường thì `recipient` là nhà cung cấp còn `beneficiary` là đại diện trường học/xã).
   - **Ý nghĩa nghiệp vụ:** Tiền đi thẳng vào ví nhà cung cấp, nhưng **chỉ bên thụ hưởng cuối (độc lập với nhà cung cấp và organizer)** mới có quyền ký `confirmDelivery()`. Đây là điểm nhấn trực tiếp trả lời câu hỏi *"làm sao biết nhà cung cấp nhận tiền rồi có giao hàng thật không?"*.
2. **Cơ chế Xác nhận tham gia (`acceptMilestoneAssignment`):**
   - Khi Organizer tạo chiến dịch, các `Beneficiary` được chỉ định sẽ thấy lời mời trong `Recipient Portal` và phải bấm **Đồng ý tham gia** (hoặc **Từ chối**) trước khi Verifier được phép `approveCampaign()`. Loại bỏ hoàn toàn kịch bản mạo danh tổ chức uy tín.
3. **Hạn chót bàn giao (`deliveryDeadline`) & Điểm uy tín on-chain:**
   - Quá hạn `deliveryDeadline` sau khi đã giải ngân mà chưa có `confirmDelivery` → chiến dịch/mốc hiện cờ `Overdue`, cho phép Donor/Admin gắn cờ tranh chấp và tạm khóa ví vi phạm khỏi Registry.
   - Hiển thị **Chỉ số uy tín minh bạch** cho từng Organizer & Recipient (tính trực tiếp từ dữ liệu on-chain: số mốc hoàn thành đúng hạn, số lần bị từ chối/quá hạn).

### Trụ cột 2: Chứng từ có cấu trúc & Minh bạch đọc được (Thay vì "hash mù")

Hiện tại mọi tài liệu chỉ là 1 file rời rạc + 1 chuỗi hash lưu vào `localStorage`. Để người dùng thật sự kiểm tra được mà vẫn gọn cho đồ án:

1. **Dùng kho lưu trữ tài liệu dùng chung thật sự (IPFS qua Pinata/local IPFS node, hoặc một micro-API lưu file cục bộ dùng chung cho demo nhiều trình duyệt):**
   - Quan trọng: **Không bao giờ để `localStorage` làm kho chính**, vì chỉ cần mở trình duyệt thứ 2 (hoặc máy giảng viên chấm bài) là toàn bộ chứng từ biến mất.
   - Nếu dùng Pinata: đặt `PINATA_JWT` ở một backend/proxy nhỏ (Node/Express hoặc serverless function ~40 dòng), không nhúng vào `VITE_*` của frontend.
   - Seed sẵn các file chứng từ mẫu vào cùng kho lưu trữ đó để Guest bấm vào Campaign #1 là **xem và tải được hóa đơn thật ngay lập tức**, và nút `Auto-Verify Integrity` tự tải file về băm SHA-256 đối chiếu với on-chain trong 1 giây.
2. **Đóng gói chứng từ dạng JSON có cấu trúc (Structured Proof Bundle) thay vì 1 file trần:**
   - **Proposal JSON (`metadataCID`):** mục tiêu, bảng dự toán chi tiết, file đính kèm → hiển thị trên cả trang Admin Screening và trang Campaign Detail.
   - **Due-Diligence JSON (`dueDiligenceCID` + `dueDiligenceHash`):** checklist Verifier đã kiểm tra (pháp nhân organizer, xác nhận địa phương, hợp lý ngân sách) + ghi chú → công khai trên trang chiến dịch để Donor xem.
   - **Invoice Request JSON (`requestProofCID` + `requestProofHash`):** danh mục mua sắm (tên hàng, số lượng, đơn giá, tổng tiền thực xin giải ngân) + ảnh/PDF hóa đơn → hiển thị thành bảng kê ngay trong thẻ Voting của Donor.
   - **Delivery & Impact JSON (`deliveryProofCID` + `deliveryProofHash`):** số người/hộ thụ hưởng, số lượng đã trao, địa điểm, ảnh bàn giao + biên bản → dùng để tính **Impact Summary** trên thẻ `My Contributions` của Donor!

### Trụ cột 3: Đóng vòng trải nghiệm & vá triệt để 6 lỗi nghiệp vụ v2

1. **Vá 6 lỗi contract v2 (Q1–Q6):**
   - `voteToCancel`: chỉ tính trọng số của các khoản đóng góp **trước thời điểm khởi tạo đề xuất hủy** (hoặc yêu cầu donor đã đóng góp ít nhất 24h) → chặn tấn công phá hủy miễn phí (Q1).
   - `releaseMilestoneFunds` & `requestMilestoneRelease`: kiểm tra lại `recipientRegistry[recipient].active` → chặn trả tiền cho ví đã bị thu hồi (Q2).
   - **Mở vote tuần tự** (mỗi lúc chỉ tối đa 1 milestone ở trạng thái `Voting`, hoặc cần Verifier ký xác thực hóa đơn trước khi bật đồng hồ Optimistic Pass) → chặn rút sạch quỹ sau 7 ngày im lặng (Q3).
   - Cho phép cấu hình `executionDuration` theo thực tế dự án (30–365 ngày) (Q4).
   - Thống nhất chính sách tài trợ: chọn rõ **Flexible theo mốc** (hoặc **All-or-Nothing** đúng nghĩa) và ghi rõ trong contract + UI (Q5).
   - Cho phép xin giải ngân **số tiền thực tế `requestedAmount ≤ milestone.amount`**; phần chênh lệch tiết kiệm được tự động giữ lại trong escrow (chuyển sang mốc sau hoặc hoàn lại donor khi kết thúc).
2. **Hoàn thiện các luồng còn thiếu trên giao diện 5 vai trò:**
   - **Donor:** Hộp thoại Voting đầy đủ (`voteDeadline`, thanh Veto 25%, `Round X/3`, cảnh báo Optimistic Pass, bảng kê hóa đơn xem trực tiếp); nút **Flag / Báo cáo nghi vấn**; trạng thái đã hoàn tiền rõ ràng; biên nhận đóng góp có thể in (Print/PDF).
   - **Organizer:** Đăng **Cập nhật tiến độ (Field Updates)**; sửa/rút chiến dịch khi còn `Pending`; tự hủy chiến dịch; xem rõ `executionDeadline`.
   - **Recipient:** Form **Tự đăng ký xin xác minh** gửi lên Admin (thay vì Admin gõ tay ví); nút **Accept / Decline** lời mời tham gia chiến dịch; form **Báo cáo bàn giao & Tác động**.
   - **Admin:** Màn hình **Duyệt đơn đăng ký Recipient**; màn hình **Quản lý Verifier** (`addVerifier`/`removeVerifier`); hàng đợi **Cảnh báo & Tranh chấp** (milestone bị donor Flag hoặc quá hạn `deliveryDeadline`); xem đủ Proposal & Milestone ngay khi duyệt chiến dịch.
3. **Điểm cộng thực tế (gây ấn tượng mạnh khi bảo vệ):**
   - **Hiển thị quy đổi tiền pháp định (ETH ↔ VND/USD)** cạnh mọi con số ETH (hoặc hỗ trợ thanh toán bằng **MockUSDC** — ERC-20 stablecoin trên testnet) để chứng minh nhóm hiểu rõ bài toán biến động tỷ giá trong từ thiện.

---

## 5. Lộ trình thực hiện đề xuất (Vừa tầm đồ án môn học)

| Giai đoạn | Hạng mục cụ thể | Thời lượng ước tính | Giá trị mang lại |
|---|---|---|---|
| **Giai đoạn A: Sửa lỗi đang hỏng (Bắt buộc)** | 1. Vá 6 lỗi v2 trong `CharityTrace.sol` (Q1–Q6) + thêm test hồi quy.<br>2. Sửa toàn bộ bug kế toán & UI: B1 (`hasClaimedRefund`), B2, B3 (stretch breakdown), B4 (recipient KPI), B5 (số tiền nút Release), B6 (sidebar đa vai trò), B7 (đồng bộ Category), B10.<br>3. Hiển thị đầy đủ các thông số đã có trên chain: `voteDeadline`, thanh Veto 25%, `Round X/3`, cảnh báo Optimistic Pass, `executionDeadline`. | **2 – 3 ngày** | Loại bỏ hoàn toàn các bug dễ bị giảng viên bắt bẻ ngay lúc demo trực tiếp. |
| **Giai đoạn B: Chiều sâu nghiệp vụ (Cốt lõi)** | 1. Thêm kho lưu trữ chứng từ dùng chung (proxy Pinata hoặc local file server nhỏ cho demo) + Structured JSON cho Proposal, Due-Diligence, Invoice, Delivery Impact → **đọc trực tiếp trên UI**.<br>2. Tách `Vendor` (nhận tiền) & `Beneficiary` (xác nhận giao nhận) + bước `acceptMilestoneAssignment()` (Recipient Consent).<br>3. Cho phép giải ngân theo số tiền hóa đơn thực tế (`≤ milestone.amount`) + `deliveryDeadline` + `Overdue` flag.<br>4. Bổ sung các màn hình Admin còn thiếu: duyệt đơn Recipient đăng ký, quản lý Verifier, hàng đợi Flag/Dispute. | **4 – 5 ngày** | Biến dự án thành một hệ thống truy vết từ thiện có chiều sâu thực sự, trả lời thuyết phục mọi câu hỏi về nghiệp vụ ngoài đời. |
| **Giai đoạn C: Điểm nhấn hoàn thiện (Tùy chọn)** | 1. Organizer Field Updates (nhật ký tiến độ có ảnh).<br>2. Trang hồ sơ uy tín Organizer / Recipient (tính từ dữ liệu on-chain).<br>3. Impact Summary & Biên nhận đóng góp in được cho Donor.<br>4. Hiển thị quy đổi ETH ↔ VND/USD (hoặc hỗ trợ MockUSDC stablecoin). | **2 – 3 ngày** | Tạo khác biệt rõ rệt về trải nghiệm người dùng và tính thực tiễn so với các đồ án thông thường. |

---

## Phụ lục — 6 PoC Tests cho bản v2

File PoC (lưu ngoài thư mục repo để không ảnh hưởng mã nguồn): [audit_v2_poc.test.ts](file:///C:/Users/Admin/.gemini/antigravity/brain/563c921b-c6ad-47aa-b27d-458efd762305/scratch/audit_v2_poc.test.ts).
Để chạy lại, copy vào `contracts/test/` rồi chạy `npx hardhat test test/audit_v2_poc.test.ts`. Kết quả trên bản v2 hiện tại:

```text
AUDIT v2 PoC
  √ Q1: costless griefing — a whale donates, cancels alone via voteToCancel, then gets 100% refunded
  √ Q2: a recipient REVOKED by the verifier still receives the payout
  √ Q3: zero donor engagement — organizer requests ALL milestones at once, 7 days of silence drains the campaign
  √ Q4: a real multi-month project cannot be executed — campaign auto-fails 30 days after fundraising deadline
  √ Q5: 95%-funded campaign fails at deadline with no option to proceed or extend
  √ Q6: recipient never confirms delivery — campaign stays Active forever with no consequence
6 passing
```

Mỗi bài test **pass** nghĩa là lỗ hổng nghiệp vụ đang xảy ra trên hợp đồng hiện tại. Sau khi vá ở Giai đoạn A, nên đảo các test này thành điều kiện kiểm tra phải bị chặn (`revertedWithCustomError`) và gộp vào bộ test chính thức `CharityTrace.test.ts`.
