# Đánh giá độc lập SLP — 2026-12-19

Phạm vi: 13 feature thật (grasp: p2–p7, read-vi-images, long-content, book-part-chapters; huskit: scheduling 1b3–1b6), 24/11 → 19/12. Ba agent độc lập (outcome, cost, time) không được biết kết luận của nhau; số liệu chính đã được kiểm lại tay. Báo cáo chi tiết và script: `~/slp-spike/eval-2026-12-19/` (`outcome.md`, `cost.md`, `time.md`, `tables.md`).

Tiền là giá API niêm yết quy đổi. Giờ là UTC trong log, người dùng ở UTC+7.

## Kết luận

**SLP chạy được nhưng chưa chạy tốt.** Nó ship được code đúng spec, test kỹ, và bớt việc vi mô cho người. Nhưng phần lớn công sức (tiền và giờ) đổ vào điều phối và vòng review soi các ca hiếm, trong khi bug thật ở mức dùng bình thường vẫn lọt. Tính trên mỗi đơn vị code không phải test, SLP không rẻ hơn và không nhanh hơn cách làm trực tiếp trước đây.

| Trục | Điểm | Một câu |
|---|---|---|
| Chất lượng outcome | Trung bình | 10/13 ship, code chắc; nhưng làm quá to so với yêu cầu, review/QA bắt sai chỗ, một bug thật lọt ở 1b4 |
| Cost | Kém | ~$180 Claude mỗi feature, 77% là điều phối; $/task không giảm từ đầu tháng 12 |
| Time | Kém | Feature điển hình 32h lịch, 14h máy chạy; 69% thời gian của một task là review và sửa sau review |

## 1. Chất lượng outcome

Tốt:
- 10/13 feature ship. p5 bị cắt (bạn thấy quy trình chạy thật "phức tạp quá"); p7, 1b6 đang chốt. [đo]
- Code lõi chắc: hai lần đọc độc lập đều chấm "chấp nhận được, có vấn đề nhỏ". 1b5 khớp guard của database và test trên PostgreSQL thật. [đánh giá]
- Final review có bắt được lỗi thật: crash với PDF 1.000 trang, dialog Undo không cuộn được trên điện thoại. [đo]

Chưa tốt:
- **Bug thật lọt qua 1b4.** PR #1086 merge 14:19 ngày 13/12; từ 15:49 đến 16:20 Linh commit 4 bản sửa sau khi Astra audit (`50701e2c98`, `513d8a26e8`, `6a8b70937a`, `1ecdd316ab`, khoảng 550 dòng, 1 migration). Bug chính: lịch nghỉ đọc qua truy vấn giới hạn 1.000 dòng, block phòng chiếm hết giới hạn thì lịch nghỉ biến mất khỏi Settings mà vẫn chặn booking. 36 review của 1b4 đã thử năm 9999 và múi giờ +16:00 nhưng không thử giới hạn này. [đo, đã kiểm git]
- **Review soi sai chỗ.** 62% review fail, 648 finding chặn. Mẫu 16 finding: khoảng 6 là lỗi người dùng gặp thật, 7 là race hẹp (hai tab, phản hồi trễ), 3–4 là nhiễu. [đo + đánh giá]
- **QA gần như không bao giờ fail.** Khoảng 380 ví dụ pass, 1 fail, 21 "blocked" (không chạy được) mà vẫn ship. 1b4 pass 31/31 dù có bug trên. QA hiện không phải cổng chặn có thật. [đo, đã kiểm]
- **Làm quá to so với yêu cầu.** Test gấp 4–12 lần code sản phẩm. book-part-chapters từ một câu "thế chia chương ra thôi" thành 16 giờ, spec 32KB, khoảng 143 dòng code sản phẩm. p7 lên 22 task, spec 83KB cho một công cụ đọc trace cá nhân. `docs/decisions.md` của grasp đã 272KB. [đo]
- **Lệch mục tiêu ở grasp.** Bước dùng thật (học, gán nhãn trace) lần nào cũng bị bỏ hoặc chưa làm: phiên quiz thật đầu tiên của P4 lưu 5 câu trả lời rỗng; P5 cắt phần chạy thật; P6 bỏ phần lớn kiểm thử dùng thật; p7 chưa gán nhãn trace nào. Theo git local, server grasp có thể chưa deploy long-content và book-part-chapters (chưa kiểm server). [đo + chưa xác minh]

Đính chính: agent outcome kết luận "Lead không nghe lệnh dừng". Sai: sau tin dừng, chính bạn đã nhắn Supervisor p7 "ship cho xong cho tao" và Supervisor 1b6 "accept -> final review -> QA cho tao".

## 2. Cost

- Tổng Claude $2.204; Codex ước $287–693. [đo / ước]
- Mỗi feature đã ship: trung vị $181 Claude, khoảng $195–220 tính cả Codex. Mỗi task accept: $12,2 Claude (huskit $19,5, grasp $10,2). [đo]
- Theo vai: Lead 49%, Peer-impl 23%, Supervisor 22%, QA 5%. **Điều phối chiếm 77%**: mỗi $1 viết code kéo theo $1–3 điều phối. Có giảm từ 90–96% ở các feature đầu. [đo]
- Xu hướng $/task Claude: 14,5 → 11,3 → 11,6. Cú giảm thật duy nhất là rev 5.22 (cache rewrite lúc idle). Tính cả Codex thì cuối kỳ tăng nhẹ, vì review và pre-review nhiều hơn. [đo]
- Lãng phí: cache rewrite $503 (đã sửa từ 5.22); vòng review ngày càng tốn (Peer sửa lại $195, Codex review lại $106–256, Lead xử lý kết quả review $138); viết lại plan và spec ≥ $107; Supervisor Codex làm Lead tốn thêm $46–57 mỗi feature. [đo / ước]
- So với Askii (bạn làm trực tiếp, không SLP): trên dòng không phải test, SLP ngang hoặc đắt hơn ($51–67 so với ~$52 mỗi 1.000 dòng). So sánh này không công bằng nhiều mặt, chỉ để tham khảo. [ước]
- Gói thuê bao: Claude Max chưa chạm giới hạn tuần từ 9/10, nên chi phí biên bằng tiền gần như 0. **Giới hạn thật là Codex**: Plus đã cạn nhiều lần, giờ đã lên `prolite`, tuần này dự kiến dùng 80–85%. [đo / ước]

## 3. Time

- 727 giờ lịch cho 13 feature: máy chạy 25%, chờ bạn 48% (138 giờ rơi vào ban đêm của bạn), 27% là dừng không do bạn (Paseo tắt 37 giờ với p7 và 1b6, p2 chạy trong lúc SLP còn đang xây). [đo]
- Feature điển hình: 32 giờ lịch, 14 giờ máy chạy, 1,37 task mỗi giờ máy. grasp 0,8–2,5 task/giờ, huskit 0,34–0,65. [đo]
- Trong giờ máy chạy: thực thi task 56%, **vòng final review 25%**, brainstorm 10%, QA 5%, plan 2%, ship 2%. [đo]
- **Trong một task, viết bản đầu chỉ chiếm 26%**; chờ và chạy review 44%, sửa sau review fail 25%. Final review lần đầu fail ở cả 10 feature có final review; 34 task được tạo sau final review đầu. [đo]
- huskit chậm dần: 1,5 → 2,5 → 2,5 → 3,0 giờ máy mỗi task (1b3 → 1b6), do verify chậm (5,5 phút mỗi lần, cả suite 49–66 phút) và nhiều vòng final review hơn. [đo]
- Peer song song (rev 5.27) không tăng số task xong mỗi giờ. [đo, mẫu nhỏ]
- Thời gian của bạn: 446 tin nhắn trong 162 lần ngồi, khoảng 34 tin và 12 lần ngồi mỗi feature; 43% là quyết định một chữ ("A", "duyệt"). Số quyết định mỗi feature giảm từ 7–16 xuống 1–2: đây là cải thiện rõ nhất của các rev. Nhưng có 89 giờ SLP kẹt chỉ mình bạn gỡ được ("cần tao làm gì?", "gọi lại lead tao xem", sửa hạ tầng). [đo]
- So với làm huskit trước SLP (tháng 11, đã dùng Claude Code + Codex): SLP tốn gấp 1,3–1,5 giờ máy mỗi 1.000 dòng, số tin nhắn của bạn gần như bằng. [ước, độ bất định cao]

## 4. Gốc chung của cả ba trục

1. **Thước đo co giãn.** Spec dài cộng ruling viết thêm khi chạy biến mọi chi tiết thành chuẩn chặn. Reviewer luôn tìm được dòng để viện dẫn, nên vòng review không hội tụ. Đây là nguồn của 69% thời gian task, 25% thời gian final review và phần lớn tiền điều phối.
2. **Cổng kiểm đo sự tuân thủ, không đo giá trị.** Review và QA kiểm "đúng spec" và các ca hiếm, nhưng không kiểm ở quy mô dữ liệu thật hay cách dùng thật. Hệ quả: bug giới hạn 1.000 dòng lọt, còn race hai tab thì bị chặn.
3. **Quy trình không co theo cỡ việc.** Yêu cầu một câu và feature 30 task đi cùng một đường: survey, spec, plan, review, final review, QA.

## 5. Đề xuất, theo thứ tự

1. **Ngừng thêm rev mới trong 2–3 run tới. Commit và reload 5.35, 5.36 rồi đo.** Hai rev này nhắm đúng hai nguồn lớn nhất (Lead churn; review không hội tụ) nhưng chưa có số liệu thật.
2. **Đặt trần cho final review** (ví dụ tối đa 2 lần, sau đó Supervisor và bạn quyết ship). Hiện final review là 25% thời gian và chưa có trần.
3. **Co quy trình theo cỡ việc.** Yêu cầu nhỏ đi đường ngắn: không survey, spec 1 trang, 1 review. Đặt ngân sách cỡ spec theo cỡ yêu cầu.
4. **Đổi trọng tâm review và QA sang dùng thật.** Thêm vào checklist: giới hạn và phân trang ở quy mô dữ liệu thật (ca 1b4). QA phải fail được: ví dụ "blocked" không được ship mà không có quyết định của bạn, và chạy với dữ liệu thật khi có thể.
5. **Với grasp, lấy việc bạn dùng thật làm tiêu chí xong**, thay cho thêm tầng kiểm tự động.

## 6. Chưa đo được

- Số bug lọt ngoài git (production huskit, phản hồi người dùng), và trạng thái deploy thật của server grasp.
- Giá niêm yết của model Codex (con số Codex là khoảng ước), tier Claude Max và khoảng dư thật.
- Thời gian đọc và suy nghĩ thật của bạn ngoài chat; thời gian bạn bỏ ra xây SLP (khoảng $935 tiền Claude cho riêng repo slp-paseo).
- Rev 5.35 mới có vài giờ dữ liệu; 5.36 chưa chạy.

## 7. Nguyên nhân gốc (bổ sung 2026-12-20)

Bốn nguyên nhân, xếp theo mức ảnh hưởng. Số liệu lấy từ 13 feature thật.

1. **Không ai giữ ngân sách.** Không agent nào thấy hay chịu trách nhiệm về tổng tiền, giờ hay số task. Quyết định nào xét riêng cũng hợp lý ("sửa luôn vì rẻ"), nhưng cộng lại thì phình:
   - Số task tăng 64% trong lúc chạy: plan v1 có 115 task, cuối cùng 189 task (p7 10 → 22, read-vi-images 11 → 20, long-content 17 → 28).
   - Spec phình trong lúc chạy: long-content 48 → 90KB, 1b4 33 → 66KB, p7 36 → 83KB.
   - Có 180 ruling. Supervisor p7 tự nhận đã "đánh giá từng lỗi là đáng sửa vì chi phí nhỏ, mà không nhìn tổng chi phí tích lũy".
2. **Review tạo ra việc nhiều hơn tạo ra giá trị.** Reviewer được dặn tìm hết lỗi và đo theo spec. 57% số review fail. Review và sửa sau review chiếm 69% thời gian của một task. Lead phải bác reviewer hoặc dời việc trong 75 ruling. Vậy mà bug giới hạn 1000 dòng ở 1b4 vẫn lọt.
3. **Chia việc cho nhiều agent nên phải trả phí chuyển giao ngữ cảnh.** Agent nào cũng đọc lại spec, plan và code; Lead làm trung gian.
   - Điều phối chiếm 77% tiền Claude, riêng Lead 49%. Viết code chỉ chiếm 26% thời gian một task.
   - Lợi ích chính của nhiều agent là chạy song song, nhưng không thành: Peer song song không tăng số task xong mỗi giờ, vì task dính nhau và review phải xếp hàng.
4. **Cách làm cũ đã mạnh, còn lợi ích SLP hứa thì chưa thành.**
   - Công người: số tin nhắn mỗi 1.000 dòng 5,4 (SLP) so với 4,6 (trước SLP).
   - Chạy không cần người: có 89 giờ SLP kẹt chỉ người gỡ được.
   - Chất lượng: có bug lọt, QA gần như không bao giờ fail.

   Không có lợi ích nào bù cho chi phí điều phối.

Gốc của gốc: SLP lớn lên bằng cách **thêm** một luật hay một cổng cho mỗi lỗi gặp phải, gần như không bỏ gì (36 rev, 389 commit trong 2 tháng). Prompt hiện tại: Lead 34KB, Supervisor 31KB, reviewer 24KB. Mỗi luật thêm vào là thêm bước, thêm thứ để kiểm, thêm cớ để chặn. Rev 5.36 xử lý một phần nguyên nhân 2. Nguyên nhân 1 và 3 nằm ở kiến trúc, nên sửa prompt không chạm tới.
