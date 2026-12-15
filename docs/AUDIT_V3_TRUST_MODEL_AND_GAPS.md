# TrustFund v3 — Audit nghiệp vụ & các điểm cần cải thiện

> **Đối tượng audit:** `contracts/contracts/TrustFund.sol` + `RecipientRegistry.sol`, `contracts/test/TrustFund.test.ts`, `contracts/scripts/*`, `frontend/src/**`, `server/proof-server.mjs`
> **Chủ đề đề tài:** *"Blockchain for transparent tracking from donor to recipient in charity"* (Topic 5, INS3212)
> **Góc nhìn:** đánh giá *bản chất* hệ thống so với claim đề tài — không bám theo master implementation plan. Bỏ qua bản audit cũ trong `docs/` (viết cho contract v2 CharityTrace, vốn đã bị thay thế gần như toàn bộ).
> **Phương pháp:** đọc tĩnh toàn bộ code + mô phỏng logic nghiệp vụ. Lưu ý: sandbox chạy lệnh trong phiên này chặn mạng nên **không chạy lại được `hardhat test`**; mọi kết luận dưới đây dựa trên phân tích mã nguồn, các dòng tham chiếu đều có thể tra cứu trực tiếp.

---

## 0. Kết luận nhanh (TL;DR)

| Câu hỏi | Câu trả lời |
|---|---|
| **So với audit cũ (v2 CharityTrace), v3 đã sửa được gì?** | Sửa được **rất nhiều và nghiêm túc**: RecipientRegistry có KYC hash + hồ sơ pháp nhân; beneficiary phải consent on-chain trước khi campaign được duyệt; payout đi thẳng vào **vendor** thay vì ví organizer; donor flag/dispute; verifier endorsement; snapshot voting power theo donation ID; vote deadline + giới hạn 3 round; execution deadline + `_effectiveStatus()`; all-or-nothing fundraising; refund thặng dư theo tỷ lệ; proof server riêng phía backend (JWT Pinata không còn nằm ở client). Đây là một đợt làm lại đáng khen. |
| **Đúng claim "donor → recipient tracking" chưa?** | **Đúng hơn nhiều so với v2, nhưng vẫn dừng ở mức "tracking dòng tiền đến ví vendor + tự xác nhận của beneficiary".** Điểm chưa đi được là "last mile": tiền tới vendor rồi đi đâu, hàng có tới tay người thụ hưởng thật không — toàn bộ phụ thuộc vào *một* bên: verifier. |
| **Toy project?** | **Không còn là toy ở tầng contract** (cơ chế nhiều lớp, có test reentrancy, CEI đúng). Nhưng **vẫn toy ở tầng tin cậy**: chỉ cần verifier là người xấu (hoặc bị lừa) thì toàn bộ hệ thống "cross-verification" sụp đổ — vendor/beneficiary chỉ là 2 địa chỉ EOA do cùng một người kiểm soát, KYC chỉ là file JSON do chính họ upload. |
| **Lỗ hổng nghiệp vụ lớn nhất** | (1) **Single-verifier trust model** — toàn bộ "cross-verification" quy về một EOA, không có cam kết kinh tế (bond/slash), không có 2 bên độc lập. (2) **Optimistic pass với zero-quorum**: milestone được duyệt dù 0% donor vote, chỉ cần verifier endorse. (3) **Overfunding rót toàn bộ vào vendor milestone cuối**. (4) Campaign Active vĩnh viễn khi vendor quá hạn giao mà không confirm. |
| **Ưu tiên sửa trước khi bảo vệ** | Optimistic pass cần quorum donor tối thiểu; cap requestedAmount theo planned; trạng thái thoát cho delivery-overdue; và một trang **Threat Model trung thực** trong báo cáo. |

---

## 1. Mô hình hệ thống v3 (như code thực tế)

```
Donor ──ETH──> TrustFund (escrow)
                  │ goal đạt (all-or-nothing)
                  ▼
      Organizer requestMilestoneRelease(requestedAmount ≤ cap, proofCID, proofHash)
                  │ Voting 7 ngày (snapshot theo donationId)
                  │   ├─ donor ≥50% snapshot approve → Approved
                  │   ├─ reject >50% → reject round (tối đa 3)
                  │   └─ hết window: verifier endorsed HOẶC turnout ≥10% → Approved (optimistic)
                  ▼
      releaseMilestoneFunds ──ETH──> Vendor (địa chỉ đã verify trong Registry)
                  ▼
      Beneficiary (địa chỉ đã verify, đã consent) confirmReceipt(proofCID, hash)
                  │ tất cả milestone Confirmed
                  ▼
      Campaign Completed → donor claim phần thặng dư (raised − disbursed) theo tỷ lệ
```

So với v2, chuỗi này đã có **2 benh đề độc lập khác nhau giữ vai trò xác nhận** (vendor nhận tiền, beneficiary xác nhận hàng) và **organizer bị tách khỏi dòng tiền**. Đây là tiến bộ thật.

---

## 2. Đối chiếu claim ↔ thực tế

| Claim (README / UI) | Thực tế trong code | Đánh giá |
|---|---|---|
| "Organizers can never withdraw funds to personal wallets (Anti-Self-Dealing)" | `createCampaign` chặn `vendor == msg.sender \|\| beneficiary == msg.sender`; organizer không nhận tiền trực tiếp; organizer vẫn được phép **khai vendor/beneficiary là bất kỳ địa chỉ verified nào** (xem §3 T1) | ✅ đúng với organizer, ⚠️ còn đường lách |
| "Stake-weighted Milestone Governance (Anti-Sybil), ≥50% donor consensus" | Đúng: weight = contribution tại snapshot donationId, donor góp sau snapshot bị loại (`NotEligibleAtSnapshot`) | ✅ đã sửa đúng so với v2 (P5 cũ) |
| "Direct-to-Recipient Disbursement & Delivery Confirmation" | Tiền về **vendor** (verified), beneficiary **khác** người nhận tiền xác nhận delivery | ✅ đúng — đây là điểm mạnh nhất |
| "Non-Custodial Smart Contract Escrow" | Đúng: ETH nằm trong TrustFund, không có hàm rút chung | ✅ |
| "Pull-Over-Push Donor Refunds" | `claimRefund` nonReentrant + CEI + `hasClaimedRefund` trước transfer | ✅ |
| "Cryptographic SHA-256 Document Integrity Verification" | Hash được anchor on-chain, có `verifyMilestoneProofHash`; frontend fetch bytes từ proof server và hash lại tự động (`TamperCheckerModal`) | ✅ về kỹ thuật; ⚠️ vẫn chỉ chứng minh "file không đổi sau khi anchor", **không chứng minh nội dung thật** |
| "Verifiable On-Chain Donation Passports" | Là phép chia tỷ lệ frontend từ dữ liệu on-chain; không có gì "verifiable" thêm (không NFT/SBT/chữ ký) | ⚠️ marketing > thực chất |
| "12-Screenshot Report Evidence Checklist … Sepolia" | `deployments.json` chỉ có chainId 31337; chưa deploy testnet | 🔵 chưa xong |

---

## 3. Lỗ hổng nghiệp vụ (xếp theo mức độ)

Thang: 🔴 nghiêm trọng về nghiệp vụ · 🟠 cao · 🟡 trung bình · 🔵 thấp/ghi chú

### 🔴 N1. Toàn bộ "cross-verification" quy về MỘT verifier — không có cam kết kinh tế

Đây là lỗ hổng cốt lõi của trust model, không phải bug code.

- `RecipientRegistry` attest entity: `applyForVerification` chỉ yêu cầu `orgName`, `category`, `legalDocCID`, `legalDocHash` — **tất cả do người apply tự khai, tự upload**. Verifier bấm `approveApplication`. Không có trường nào ràng buộc hồ sơ pháp lý với thế giới thực (không số đăng ký kinh doanh chuẩn hóa, không chữ ký của tổ chức ngoài).
- `approveCampaign` và mọi判定 chỉ được 1 verifier thực hiện. `verifierEndorseMilestone` một mình một người đủ để milestone **bypass hoàn toàn donor voting** (optimistic pass chỉ cần endorsement, xem N2).
- Verifier không bị slash, không cần stake, có thể đích thân `releaseMilestoneFunds` (TrustFund L1030: `msg.sender != organizer && !isVerifier`), có thể `cancelCampaign` bất kỳ, và **chính verifier là admin** — một EOA giữ `DEFAULT_ADMIN_ROLE`.
- Kịch bản chiếm đoạt thực tế (không cần lỗi code): người attack áp verification cho 2 EOA "Vendor" + "Beneficiary" (KYC JSON tự viết), tự làm organizer tạo campaign, tự accept consent (Beneficiary là ví mình), tự endorse bằng ví verifier **của mình** nếu verifier-role bị trao rộng rãi — hoặc, nếu chỉ có 1 verifier trung thực, attack thu hẹp lại thành: lừa verifier một cú bấm. **Điểm chết người: mọi lớp "verification" đều là attest của cùng một bên, nên security = security của một EOA.**

**Hướng sửa (tùy độ sâu môn học):**
1. Tối thiểu: tách vai trò (verifier duyệt entity ≠ verifier endorse invoice ≠ pauser), yêu cầu **2 verifier khác nhau** cho (duyệt entity) và (endorse milestone); admin → Gnosis Safe + Timelock.
2. Đúng nghĩa "cross-verification": invoice/delivery proof phải được **ký EIP-712 bởi vendor** (bên phát hành hóa đơn) và beneficiary (bên xác nhận hàng); contract `ecrecover` đối chiếu địa chỉ trong registry. Khi đó kể cả verifier thông đồng, vendor/beneficiary vẫn phải ký — và hai địa chỉ này có thể được yêu cầu do verifier **khác** attest.
3. Cam kết kinh tế: verifier phải stake bond; donor flag được upheld → slash bond. (Nêu trong "future work" cũng được, nhưng phải nêu.)

### 🔴 N2. Optimistic pass cho phép duyệt milestone với 0% donor participation

`finalizeMilestoneVote` (L986–1019): sau 7 ngày, milestone được **Approved** nếu `verifierEndorsed || turnout ≥ 10% snapshotRaised`.

- Nếu verifier endorse, **không cần bất kỳ donor nào vote** → organizer + verifier chạy hết vòng đời và rút tiền mà donor chưa từng nói một lời nào. Với campaign chỉ 1–2 donor nhỏ (bị phân tán, không biết theo dõi), đây là đường default chứ không phải exception.
- Ngưỡng 10% turnout quá thấp so với thực tế participation các DAO (thường <5%); nghĩa là chỉ cần 10% tiền "matured" ai đó vote approve là đủ.
- Veto được nếu `rejectionWeight > approvalWeight` — nhưng nếu **không ai vote** thì veto = 0, vẫn approved.

**Hướng sửa:** quorum tối thiểu tuyệt đối (vd. ≥20% snapshot) kể cả khi có endorsement; endorsement chỉ giúp **đẩy deadline/vòng**, không thay thế được quorum; hoặc endorsement của verifier cộng vào approvalWeight như một phiếu có cap (vd. tối đa 20% weight).

### 🔴 N3. Overfunding rót toàn bộ escrow thừa vào vendor của milestone cuối

`_computeMilestoneMaxBudget` (L1379–1397): nếu `availableEscrow > remainingPlanned` và milestone đang xét là milestone cuối còn lại → `maxAllowed = availableEscrow` (không giới hạn bởi `m.amount`).

- Ví dụ: goal 1.0 ETH (M1 = 0.4, M2 = 0.6); donor hào hứng góp 2.0. M1 thanh toán đúng 0.38. M2 **được phép request 1.62 ETH** cho một công việc định giá 0.6.
- Không cơ chế nào phía donor kiểm soát `requestedAmount` ngoài vote (mà N2 cho phép skip vote). "Savings refund" quảng bá trong UI chỉ xảy ra khi organizer *tự nguyện* request thấp hơn cap.
- Khác với v2 (thặng dư tự động đổ vào recipient), v3 "hợp pháp hóa" bằng cách cho phép vendor hóa đơn tới cap — nhưng donor không có công cụ nói "cap chỉ nên là planned amount".

**Hướng sửa:** cap tuyệt đối = `m.amount` (planned) trừ khi có vote riêng của donor thông qua "surplus allocation"; hoặc chuyển toàn bộ thặng dư vào chế độ refund bắt buộc (không bao giờ cho hóa đơn vượt planned); hiển thị cho donor trước khi donate rằng tiền vượt goal sẽ đi đâu.

### 🟠 N4. Vendor quá hạn giao → vendor bị suspend nhưng campaign treo vĩnh viễn, không đường thoát

`flagOverdueDelivery` (L1125–1156): chỉ set cờ + suspend vendor trên registry. Sau đó:

- Milestone kẹt ở `Disbursed` mãi (không ai được confirm thay beneficiary, kể cả verifier).
- Campaign: `_allMilestonesDisbursed` tính cả `Disbursed` nên `_effectiveStatus` **không** trả Failed khi quá executionDeadline (điều kiện chỉ chạy khi "not all disbursed") → campaign vẫn Active.
- Donor không claim được refund (Active không phải Failed/Cancelled/Completed-with-savings khi mọi milestone đã disbursed + số dư = 0).
- Tức là: **tiền đã hết, hàng không confirmed, campaign không bao giờ Completed, donor không được refund** — trạng thái zombie. Đồng thời vendor bị suspend vĩnh viễn chỉ vì beneficiary không chịu bấm nút confirm (có thể do quên, do mất key, hoặc do tống tiền).

**Hướng sửa:** thêm deadline-based fallback: quá `deliveryDeadline + grace`, (a)任何人 được phép chuyển milestone sang `Unconfirmed`/`Disputed`, (b) milestone đó tính "completed-by-default" sau X ngày nếu không có flag, hoặc (c) cho phép donor-vote quyết "delivery failure" → mở refund phần milestone đó từ chính vendor (bond của vendor). Ít nhất phải có trạng thái đầu ra thay vì treo.

### 🟠 N5. Beneficiary là "điểm kiểm tra" duy nhất cho hàng hóa, nhưng không có gì bảo đảm họ độc lập

- Mô hình "vendor nhận tiền, beneficiary xác nhận hàng" chỉ hoạt động nếu hai bên **không thông đồng**. Trong Registry, một ví có thể là `EntityType.Both` (Vendor + Beneficiary cùng lúc!). Seed script thậm chí đăng ký beneficiary1 là `Both` (seed-demo.ts L106: `2 // Both`).
- Tức là: cùng một tổ chức được ghi là **nhà cung cấp được trả tiền** và **bên độc lập xác nhận đã nhận hàng**. Campaign chỉ cần 1 ví của một tổ chức "thân hữu" là closed-loop giả mạo hoàn chỉnh — tất cả đều "verified".
- Verifier hiện tại không bị cấm attest vendor và beneficiary trong cùng campaign nếu hai bên đó do cùng một pháp nhân.

**Hướng sửa:** chặn `isActiveVendor(x) && isActiveBeneficiary(x)` trong cùng một milestone; chặn vendor và beneficiary của cùng milestone trùng nhau (đã có `SelfDealingNotAllowed` cho organizer — mở rộng sang cặp vendor↔beneficiary); cân nhắc yêu cầu vendor và beneficiary được attest bởi **verifier khác nhau**.

### 🟠 N6. Refund "Completed with savings" không khép kín — dust + không deadline cho donor

- `claimRefund` cho campaign Completed chỉ chạy khi `raised > disbursed`. Sau mỗi lần claim, `refundedAmount` tăng nhưng `refundablePool` tính từ `raised - disbursed` (không trừ refunded) — OK về per-donor cap nhờ `hasClaimedRefund`, nhưng:
- **Rounding dust** (chia nguyên) kẹt vĩnh viễn trong contract, không có sweep cho quỹ từ thiện.
- **Không deadline**: donor có thể giữ "quyền refund" vô hạn; contract phải giữ state cho mỗi donor; các campaign cũ vĩnh viễn treo in-flight.
- `getRefundableAmount` dùng `_effectiveStatus` nhưng `claimRefund` dùng raw `campaign.status` cho nhánh Completed-with-savings — nhất quán, nhưng cần test invariant tổng: `Σrefund + disbursed + dust = raised − savings-claimed`.

**Hướng sửa:** sweep dust vào quỹ khác sau N ngày; refund window (vd. 90 ngày) sau đó phần chưa claim chuyển cho organizer/quỹ dự phòng có vote; thêm invariant test.

### 🟠 N7. Snapshot voting power "resets" mỗi request — whale góp sau vẫn quyết các milestone sau

Snapshot fix đúng v2-P5 cho **từng request**, nhưng `requestMilestoneRelease` đặt `snapshotDonationId = donationCount` mới:

- Whale góp 2.0 ETH *sau khi* donor gốc 1.0 ETH đã từ chối M1: M1 bị reject đúng, nhưng ở **M2** (round mới, snapshot mới) whale có 2/3 weight và quyết định hoàn toàn.
- Donor "nguyên tắc" bị pha loãng dần theo tiến độ campaign — democracy biến thành plutocracy theo thời gian, đúng hướng ngược với tinh thần "donor governance".

**Hướng sửa:** snapshot theo **thời điểm campaign được approve** (donor base cố định), hoặc cap weight một ví (vd. ≤30%), hoặc quadratic. Ít nhất phải hiển thị "bạn sẽ bị pha loãng nếu góp sau" trong UI.

### 🟡 N8. resolveFlag trên milestone Approved/disbursed chỉ là cosmetic; flag là gas-grief

- `flagMilestone` cho phép donor flag ở cả `Approved` và `Disbursed` (L833–854). Verifier resolve với `dismissFlag = true` → cờ biến mất, không để lại dấu vết trạng thái nào ngoài event.
- Donor bất kỳ (chỉ cần `contributed > 0`) có thể flag **lặp lại vô hạn** với lý do bất kỳ — mỗi lần flag phải chờ verifier resolve; trong khi `finalizeMilestoneVote` bị chặn bởi `MilestoneUnderDispute`. **Griefing**: 1 donor nhỏ flag liên tục → milestone không bao giờ finalize được (verifier phải resolve liên tục). Không có cost, không có cooldown, không có limit flag/donor/milestone.
- Ngược lại, khi flag bị upheld ở `Disbursed` — tiền đã về vendor rồi, "rejection" không có tác dụng gì ngoài event.

**Hướng sửa:** flag cần bond nhỏ (refund nếu upheld), cooldown giữa 2 flag cùng milestone, và hành vi rõ ràng khi flag milestone đã Disbursed (chuyển sang `Disputed` + treo `confirmReceipt`/release tiếp theo, không chỉ cờ).

### 🟡 N9. Gas DoS — checkpoint scan O(n) và unbounded arrays (chưa hết so với v2)

- `voteMilestone` → `_getSnapshotContribution` quét ngược toàn bộ checkpoint array của donor (L1460–1472). Donor có 1.000 khoản donate → mỗi lần vote quét 1.000 phần tử, tốn gas tuyến tính; vote có thể trở nên **quá đắt để thực hiện**. Tương tự `voteToCancel` (24h cutoff scan).
- `getAllCampaigns`, `getAllEntities`, `getCampaignDonations`, `getCampaignDonors` vẫn trả mảng unbounded (đúng như audit v2-P7 chỉ ra — min donation 0.001 đã chặn spam 1-wei, nhưng 0.001-wei × 10.000 donor vẫn phình mảng).
- Strings (`message`, `description`, `flagReason`, `cancelReason`, `organizerName`…) lưu on-chain không giới hạn độ dài — spam storage vĩnh viễn (blockchain bất biến).

**Hướng sửa:** lưu checkpoint theo "cây prefix + delta" hoặc đơn giản lưu `contribBeforeRound` mapping cập nhật tại request; pagination bắt buộc ở mọi view trả mảng; giới hạn độ dài string; message bỏ lên IPFS.

### 🟡 N10. Frontend/infra làm giảm độ tin cậy của chính tính năng "minh bạch"

- **Proof server là single point of failure**: mọi CID "thật" thực chất là file trong `storage/proofs/` của server demo (`proof-<hash16>`). Server chết → tamper checker chết (fallback gateway chỉ có với CID `Qm...`/`bafy...` thật). Nói cách khác, trừ khi có Pinata, "IPFS" là một HTTP server trung tâm — mô hình trust không khác gì web2.
- `UploadStructuredProof` chấp nhận fileName/json bất kỳ; CID chỉ là hash nội dung — không ai kiểm chứng invoice JSON *có đúng là hóa đơn* (schema check) trước khi anchor. Có thể anchor chuỗi rác.
- `access-control` của upload endpoint: **không có auth** — ai cũng POST được (không nghiêm trọng trong demo, nhưng "proof store" sẽ bị ngập rác nếu public).
- frontend tự fetch `/api/proofs/<cid>` rồi tự hash — đúng cơ chế; nhưng không hiển thị cho user thấy CID trên IPFS thật hay local (mode chỉ hiện trong console response).
- Web3Context: role detection quét **toàn bộ campaigns + milestones mỗi lần refresh** (O(N) RPC); local-demo mode dùng `getSigner(index)` — cẩn thận khi demo vì dễ nhầm role thật.

**Hướng sửa:** schema validation cho proof JSON trước khi trả CID; auth đơn giản (address signature) cho upload; gắn `mode` hiển thị trong UI để người xem biết proof nằm ở đâu; index events bằng The Graph/Ponder thay vì quét logs từ deployBlock (đã có `deployBlock` — tốt hơn v2 nhưng vẫn là full scan chunk 5.000 blocks).

### 🔵 N11. Chi tiết nhỏ nhưng đáng để sửa trước demo

- `resolveFlag` không có `whenNotPaused` — vẫn resolve được khi hệ thống paused (mâu thuẫn nhỏ với các hàm khác).
- `cancelCampaign` không `whenNotPaused` (chỉ `onlyVerifier`) — đúng chủ ý có thể, nên note trong doc.
- `approveCampaign` check `block.timestamp >= campaign.deadline` → campaign có thể được duyệt **trong 1 giây cuối** fundraising rồi lập tức Failed → donor refund; OK về logic nhưng dễ gây nhầm trong demo.
- `MIN_DONATION = 0.001 ether` ghi đè quan niệm "ai cũng được donate" — nên ghi rõ trong UI.
- `donate` cho phép donor vẫn donate khi milestone cuối đang `Approved` chờ release (chỉ chặn khi **all** milestones disbursed) → tiền vào sau có thể hoàn toàn không được dùng (chỉ thêm vào refund pool) — chấp nhận được, nhưng nên hiển thị rõ.
- `MIN_EXECUTION_DURATION = 30 days` nhưng `DELIVERY_WINDOW = 30 days` và tối đa 10 milestone × 7 ngày vote — execution deadline có thể quá ngắn cho campaign nhiều milestone; organizer sẽ phải cầu cứu extension (chỉ được 1 lần).
- `organizerName`, `title`… strings dài → chi phí gas tạo campaign có thể cao bất ngờ; không có validation độ dài.

---

## 4. Về câu hỏi "có còn toy project không?"

**Đánh giá trung thực theo 3 tầng:**

| Tầng | Mức độ | Nhận xét |
|---|---|---|
| Smart contract | **Trên mức toy** | CEI đúng, reentrancy guard có test, custom errors, snapshot governance, vòng đời 5 trạng thái + optimistic approval + refund math. Phần lớn đồ án cùng khóa dừng ở donate/withdraw đơn giản. |
| Nghiệp vụ truy vết | **Vẫn toy** | Tracking dừng ở `địa chỉ ví vendor` + `tự khai của beneficiary`. Không có gì bắt buộc bên ngoài chain chứng minh hàng hóa có thật. Toàn bộ "verification" là attest của một bên duy nhất. Nếu bảo vệ đồ án mà câu hỏi là *"vendor và beneficiary cùng một người thì sao?"* — code hiện tại không trả lời được (N5). |
| Infra/demo | **Trên mức toy** | Proof server riêng, tamper checker, audit export CSV/JSON, seed data phong phú, deploy script tự sync ABI. Điểm cộng lớn ở khả năng trình bày. |

Khoảng cách lớn nhất để "không còn toy" ở tầng nghiệp vụ không phải là viết thêm code on-chain, mà là **thiết kế trust model nhiều bên** (chữ ký vendor, chữ ký beneficiary độc lập, verifier phải stake, tranh chấp có trọng tài) — một phần trong số đó (EIP-712 signature) nằm hoàn toàn trong khả năng của đồ án này.

---

## 5. Lộ trình cải thiện — ưu tiên theo giá trị đề tài

| Ưu tiên | Hạng mục | Giải quyết | Công sức |
|---|---|---|---|
| **P0** | Quorum donor tối thiểu cho optimistic pass (kể cả khi endorsed); endorsement có cap weight | N2 | Thấp |
| **P0** | Cap `requestedAmount ≤ m.amount` (planned) tuyệt đối; thặng dư luôn refund | N3 | Thấp |
| **P0** | Chặn cùng ví là cả Vendor lẫn Beneficiary trong 1 milestone; chặn vendor↔beneficiary cùng attestor | N5 | Thấp |
| **P0** | Trang **Threat Model & Limitations** trong báo cáo (nói rõ: trust verifier, proof ≠ truth, last-mile chưa có) | Phần 4 | Thấp |
| **P1** | EIP-712 signature: vendor ký invoice, beneficiary ký delivery; contract `ecrecover` đối chiếu registry | N1 (phần lớn) | Trung bình |
| **P1** | Trạng thái thoát cho delivery-overdue (Disputed/Unconfirmed + refund/vote path) | N4 | Trung bình |
| **P1** | Flag bond + cooldown + hành vi rõ cho flag-on-disbursed | N8 | Thấp |
| **P1** | Admin = multisig + timelock; tách verifier entity/invoice; yêu cầu 2 verifier khác entity-approval và invoice-endorsement | N1 | Trung bình |
| **P2** | Snapshot weight cố định theo approve-time hoặc vote cap | N7 | Trung bình |
| **P2** | Refund window + sweep dust | N6 | Thấp |
| **P2** | Checkpoint O(1)/O(log n); pagination mọi view; string length caps; message off-chain | N9 | Trung bình |
| **P2** | Stablecoin (USDC) thay ETH — giá trị goal/milestone không dao động;**điều này quan trọng cho from thiện thật** | §2.3 (audit cũ, vẫn đúng) | Trung bình |
| **P3** | Voucher token (ERC-1155) chỉ redeem được ở vendor whitelist = last-mile thật (mô hình WFP Building Blocks) | Last-mile | Cao |
| **P3** | ERC-4337/paymaster cho beneficiary không có ETH gas; meta-tx cho confirmReceipt | §2.3 | Cao |
| **P3** | Schema validation + auth cho proof server; index events bằng The Graph/Ponder | N10 | Trung bình |

---

## 6. Gợi ý trình bày trung thực khi bảo vệ

Thay vì claim tuyệt đối ("eliminates black box", "verified delivery"), nên nêu rõ 3 lớp:

1. **Blockchain đảm bảo:** dòng tiền on-chain không thể sửa; quy tắc giải ngân (goal, vote, deadline, cap) thực thi tự động; hash hồ sơ không thể đổi sau khi anchor; tổ chức nào được attest là công khai.
2. **Blockchain KHÔNG đảm bảo:** danh tính thật của ví; tính trung thực của nội dung hồ sơ; việc sử dụng tiền sau khi tới vendor; việc hàng hóa có tới tay người thụ hưởng thật.
3. **Và đây là cách hệ thống giảm thiểu phần (2):** registry KYC (chuyển trách nhiệm sang verifier), beneficiary consent (chặn mạo danh), payout thẳng vendor (chặn organizer tiêu tiền), optimistic dispute window (cho donor cơ hội can thiệp), tamper checker (chặn sửa hồ sơ sau факт). Những gì còn lại — single-verifier risk, last-mile — được nêu thẳng là giới hạn và là future work.

Một mục "Limitations" viết thẳng thắn như vậy gần như chắc chắn được chấm điểm cao hơn một claim to tấu có lỗ hổng.

---

## Phụ lục A — Bằng chứng phân tích (không chạy được test runtime)

Sandbox của phiên audit không cho phép tải compiler/EVM runtime (proxy chặn registry.npmjs.org và binaries.soliditylang.org; `@nomicfoundation/edr` chỉ có binary Windows trong node_modules — dự án được npm install trên máy Windows của bạn). Vì vậy:

- Không chạy lại được `npx hardhat test` trong sandbox. Test suite của dự án (5 test khối, ~10 case) đã được đọc kỹ; các case khớp hành vi code.
- Mọi kết luận N1–N11 là phân tích tĩnh, đều kèm tham chiếu dòng; các kịch bản số (N3: cap 1.62 ETH trên planned 0.6) đã được mô phỏng bằng script riêng.
- Khi bạn chạy lại được trên máy: `cd contracts && npx hardhat test` để xác nhận suite hiện tại pass; nếu muốn kiểm chứng N3/N4, một test nhỏ có thể viết theo kịch bản trong mục lỗ hổng tương ứng.

## Phụ lục B — So với audit cũ (`docs/AUDIT_AND_IMPROVEMENTS.md`, nhắm vào v2)

| Lỗ hổng v2 | Trạng thái trong v3 |
|---|---|
| C1 Anti-self-dealing bypass (ví phụ recipient) | ✅ Sửa lớn: RecipientRegistry + consent + payout thẳng vendor. Còn dư âm N1/N5 |
| C2 Recipient không định danh | ✅ Sửa: Registry KYC + consent. Còn phụ thuộc verifier (N1) |
| C3 Proof không ai xác thực + JWT client + donor vote mù | ✅ Sửa: proof server backend, tamper-checker auto-fetch, snapshot vote. Còn N10 |
| H1 Goal đạt + organizer biến mất → khóa tiền | ✅ Sửa: `_effectiveStatus` + execution deadline + refund path |
| H2 Voting bế tắc vô hạn | ✅ Sửa: vote window 7 ngày + optimistic pass + 3 rounds → Failed. Nhưng optimistic quá lỏng (N2) |
| H3 Expired + under-funded vẫn request/release | ✅ Sửa: `_requireActive` dùng `_effectiveStatus` mọi hàm ghi |
| H4 No snapshot — whale vào sau lật kết quả | ✅ Sửa: snapshot donationId per request. Còn N7 cho milestone sau |
| H5 Admin EOA tập trung quyền | ❌ Chưa sửa (vẫn 1 EOA) — N1 |
| M1 Cancel sau disburse → không confirm được | ⚠️ Một phần: `confirmReceipt` vẫn hoạt động nếu campaign Cancelled (chỉ cần milestone Disbursed). Nhưng vẫn không có trạng thái Disputed |
| M2 Last-mile (tiền tới recipient rồi đi đâu) | ❌ Chưa có — giới hạn cốt lõi còn lại |
| M5 Gas/scan scalability | ⚠️ Một phần: min donation + deployBlock scan + pagination view; checkpoint O(n) và unbounded arrays còn (N9) |

Audit cũ giữ nguyên giá trị về §2 (oracle problem, privacy, stablecoin, voucher token) — những phần đó không thuộc phạm vi code v3 đã viết lại và **vẫn đúng hoàn toàn với v3**.
