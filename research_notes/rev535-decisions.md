# Rev 5.35 — quyết định của anh (brainstorm 2026-12-17)

Bối cảnh: Claude dùng 90% hạn mức tuần (17/12). Lead chiếm khoảng 1/3 chi phí Claude trong ngày. Lead p7: 65$, Lead 1b6: 92$ khi chưa ship (giá API). Anh dừng 1b6 + p7 lúc 15:37Z để sửa.

Số đo (`~/slp-spike/token-measure/lead_drill.py`):
- p7: Lead bị đánh thức 42 lần vì "Tx committed" (sau đó gần như chỉ `slp_spawn` reviewer), 30 lần vì kết quả review, 25 lần vì duyệt plan, 44 tin từ Supervisor.
- Review fail chiếm khoảng 60% (p7 19/32, 1b6 10/18). Pass: khoảng nửa sạch, nửa có non-blocking.
- Plan 1b6 có 20 bản, phình từ 40KB lên 139KB (khoảng 1,9MB viết ra; `slp_plan` tốn 16,35$). Nhiều bản chỉ để thêm file vào touchSet (R4, R7, R16, R17, R20).
- Khi review fail, Lead tự báo Supervisor từng lần, dù prompt không yêu cầu.

Quyết định:
1. Mức tự động: **B**. Commit xanh thì plugin tự mở reviewer. Review pass sạch thì plugin tự accept. Lead thức khi có phán đoán cần làm.
2. Pass có non-blocking: **a**. Vẫn tự accept; non-blocking vào danh sách việc mở, Lead quyết theo lô.
3. Review fail: **a**. Plugin chuyển finding thẳng cho Peer ở lần 1–2; lần 3 đánh thức Lead; Lead không báo Supervisor từng lần fail. Thêm sau nghiên cứu: lớp lọc (Peer đối chiếu finding với spec, D#, ruling; trái thì `slp_challenge`).
4. Đổi plan: **a**. Nới touchSet bằng `slp_rule` (không cần plan mới, không cần Supervisor duyệt). Thay đổi thật thì gửi plan dạng vá, vẫn qua Supervisor duyệt. Plan chỉ ghi trạng thái hiện tại.
5. Mở task kế tiếp: **b**. Plugin đánh thức Lead một lần cho mỗi đợt task sẵn sàng; Lead viết brief như cũ.
6. Phần 3 (tin nhắn Lead–Supervisor): `note` trong `slp_approve_plan`, Lead không báo việc thường lệ.
7. Giới hạn context Lead: **a**. Chưa làm; đo lại sau khi chạy 5.35.

Nghiên cứu độc lập (agent Sonnet, 17/12), các điểm dùng:
- Bước máy móc giao cho hook hoặc script, phán đoán để orchestrator (Claude Code agent teams: hook `TaskCompleted`, plan tự duyệt).
- Reviewer nói thẳng với người code: Devin + Devin Review; SWE-Review tăng 27,5% → 56,9% với model nhỏ, 72,2% → 75,4% với model mạnh. Cần giới hạn vòng 2–3 lần (Bugbot 3, Adversarial Review K=2, SAFEdit 3), và lớp lọc theo yêu cầu gốc (Devin).
- Delta spec (OpenSpec ADDED/MODIFIED/REMOVED) thay cho viết lại toàn bộ.
- Cache read chiếm phần lớn hóa đơn; giới hạn độ lớn context giảm cache read 80% (CliffCompaction). Compact nhiều lần làm giảm độ chính xác. Đây là lý do quyết định 7 chọn đo trước.
- Chưa ai đo: tự merge so với orchestrator duyệt merge; finding gửi thẳng so với orchestrator chuyển lời.
