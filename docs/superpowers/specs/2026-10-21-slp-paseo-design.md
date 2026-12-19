# SLP trên Paseo — Design spec

- Ngày: 2026-10-21 (rev 2: 2026-10-22, gộp kết quả spike; rev 3: 2026-10-22, sửa theo review độc lập; rev 4: 2026-10-22, mỗi feature một Supervisor + nhịp kiểm)
- Trạng thái: rev 5.35, anh duyệt spec 2026-12-17 ("Duyệt, lập plan"); đã code, chưa reload (Lead chỉ thức khi cần phán đoán); rev 5.34, anh chọn 2026-12-16 ("Sửa prompt": Supervisor chờ Lead bằng cách hết lượt, không poll); rev 5.33 anh chọn 2026-12-16 ("Sửa phía SLP": noti không còn `open`); rev 5.32 anh chọn 2026-12-16 ("Làm rev 5.32")
- Paseo đã kiểm: 0.12.0 đang chạy (source v0.10.3 + v0.12.0, CLI, và probe live — xem [`docs/research/spikes-2026-10-21.md`](../../research/spikes-2026-10-21.md))
- Superpowers đang cài: 6.4.1
- Nền: báo cáo "Tinh túy Superpowers và SLP" (2026-10-09), spec SLP cũ `~/.agents/skills/slp/docs/spec.md` (không có Supervisor), mining transcript + git 2026-09-21 → 10-20, ghi chú [`docs/research/paseo-capabilities-verified.md`](../../research/paseo-capabilities-verified.md).
- Rev 3 sửa theo review độc lập ngày 2026-10-22 (bản đầy đủ nằm ở thư mục ghi chú chung của các session, `review-spec-plan-fable-2026-10-22.md`):
  - worktree do Paseo tạo;
  - git dir tin cậy và file hook được bảo vệ;
  - tin của anh được ghi ngay trong turn;
  - token chỉ lưu dạng hash;
  - `toolPolicy` thay cho tự duyệt;
  - bỏ `slp_permit`;
  - task resolve conflict qua `merge_base`.
- Rev 4 (anh chốt 2026-10-22):
  - mỗi feature một Supervisor thay cho một Supervisor mỗi project;
  - plugin giữ chủ contract giữa các feature;
  - nhịp kiểm 15 phút: Supervisor xem Lead và Peer của feature mình (§7.7);
  - lỗi nhỏ từ review: m1, m7, m9, m11, m12, m13, m17.
- Rev 5 (2026-10-22, sửa theo review Codex `gpt-6-astra` và report human attention):
  - (thay ở 5.2) worktree của SLP do plugin tạo, hook tắt, dưới `~/.slp-worktrees`, mỗi cái một workspace `directory`: Paseo không chạy `worktree.setup`, `teardown` hay hook `post-checkout` của repo cho agent SLP (§4, §7);
  - kiểm quote: tin mới nhất quyết định, cổng duyệt cần một câu "đồng ý" thuần, mỗi tin chỉ đứng sau một quyết định (§7.6);
  - nghiệm thu: review chỉ tính sau khi turn reviewer kết thúc sạch và `verdict = pass`; merge đúng commit đã verify; không accept khi worktree còn thay đổi chưa commit; evidence không xanh nếu verify làm đổi file tracked (§7.1);
  - spawn: tuần tự theo project, kiểm phụ thuộc, Peer mới tiếp quản task của Peer đã chết trong workspace cũ (§7.4);
  - challenge vào D#/H#/contract luôn ở mức spec; contract chờ nhau thành vòng bị từ chối; đổi goal dừng hẳn feature (§6.4, §6.5);
  - Lead thấy status và nội dung báo cáo của Peer (§5.2);
  - (5.3) repo có git filter `clean`/`smudge`/`process`, merge driver hay `textconv` trong config (trừ `git-lfs`) thì SLP không chạy agent và không commit report, vì `git add`/`git status` sẽ chạy chúng ngoài sandbox; tạo agent hỏng thì gỡ đúng worktree và branch vừa tạo; plugin chỉ gỡ worktree qua git; (5.4) `git-lfs` chỉ được miễn khi khớp nguyên văn, và config được kiểm trong chính worktree mới trước khi checkout (config có thể phụ thuộc branch qua `includeIf onbranch:`); (5.5) `fetch`/`push`/`gh` chạy ở checkout chính; cổng ship cần brief, spec, plan hiện tại đều đã duyệt và `slp_ship` kiểm lại blocker ngay trước khi push; resume không bao giờ cắt ngang turn đang chạy;
  - round 2–3 của review: evidence gắn với định nghĩa task (A→B→A vẫn đúng) và stale lan sang task phụ thuộc; Peer tiếp quản giữ commit đã có; ở cổng duyệt mọi mệnh đề của tin phải là câu đồng ý thuần; resume gửi một lượt mỗi tick, hỏng thì lùi, không chặn job khác; evidence chỉ xanh khi chạy đúng commit nó ghi.
- Rev 5.6 (2026-10-23): chốt model mặc định từng vai (Supervisor và Lead Opus 5.5, Peer-impl Sonnet 5.5, Peer-review `gpt-6-astra`) và `models.allowed` (§2, §8).
- Rev 5.7 (2026-10-23, học từ `codex-room-setup` của hoangnb24 rồi probe trên máy, S11): vai SLP không nạp setting của anh hay của repo nữa, vì hook trong `.claude/settings.json` của checkout chạy ngoài sandbox và `.mcp.json` tự khởi động server; `.claude/`, `.codex/`, `.mcp.json` thành file được bảo vệ như hook git; vai Codex có `CODEX_HOME` riêng (§4, §7.1, §8, §12). Sonnet 5.5 cần Claude Code ≥ 2.1.284 (§8).
- Rev 5.8 (2026-10-23, luật giao tiếp học từ `codex-room-setup` và `paseo-supervision`): mỗi report của Peer phải được Lead đóng bằng một quyết định, gói kiểm hiện report đang chờ; report có mẫu 4 nhóm và `blocked` nói rõ loại; task có `outcome`; Supervisor can thiệp bằng một quan sát và một câu hỏi mở, giữ item mở tới khi đóng có lý do, coi dữ liệu thiếu là khe quan sát; quyết định xong thì đi tiếp; không subagent có sẵn, không Ultra Code (§4, §6.3, §6.5, §6.6, §7.7).
- Rev 5.9 (2026-10-23, sau lượt chạy live T21, bằng chứng ở [`docs/research/smoke-2026-10-23.md`](../../research/smoke-2026-10-23.md)):
  - Luồng đầu (anh chốt):
    - brainstorm với anh là bước kỹ nhất;
    - câu khó thì Supervisor gọi Lead vào tham vấn từ trước mọi cổng;
    - Supervisor, Lead và anh tranh luận tới spec;
    - **bỏ cổng brief**, chỉ còn 2 cổng của anh là spec và ship (§2, §4, §6).
  - Bảo mật:
    - mọi vai SLP tắt hẳn Paseo tools, vì tool `paseo` không qua permission nên terminal, schedule và `set_agent_mode` là đường thoát sandbox (B-3);
    - tin phát lại sau `agent reload` không được ghi là tin của anh (B-4);
    - sandbox của reviewer Codex và của runner verify chặn đọc `~/.slp`, `~/.paseo`;
    - rủi ro còn lại của reviewer Codex được anh chấp nhận cho pilot (§4, §7.1, §13).
  - Công chú ý của anh:
    - plugin tự cho shell trong sandbox của vai Claude, và cho đọc trong repo cùng worktree SLP (B-8);
    - workspace của SLP nằm dưới project của repo, workspace Peer và reviewer chạy nền (B-9) (§7.1, §7.4).
  - Sửa vận hành:
    - đọc lại agent profile mỗi lần tạo agent (B-1);
    - Lead không nhận `model` (B-2);
    - báo commit đúng một lần (B-5);
    - nhãn reviewer (B-6);
    - không nhắc báo cáo ở turn do anh mở (B-7);
    - timer chạy sau khi reload plugin (§7.1, §7.7, §9).
  - Sửa theo review Codex của spec + plan (2026-10-23):
    - premise nào cũng chỉ ràng buộc sau khi anh duyệt spec liệt kê nó, kể cả premise của Supervisor (§5.2);
    - reviewer Codex không mang `modeId`/`sandbox_mode` để profile chặn đọc có hiệu lực (§4);
    - mọi tin anh nhắn Lead đều báo Supervisor (§6.1, §7.1);
    - báo một lần theo (report, kết quả xử lý), cả cho report `blocked` và report bị từ chối; wake không tự chạy tick (§7.1);
    - gỡ các đoạn cũ còn ghi `-P :workspace` và cấm worktree cho repo có setup (§2, §7).
- Rev 5.10 (2026-10-24, sau lượt smoke lại, bằng chứng ở [`docs/research/smoke-2026-10-23-rerun.md`](../../research/smoke-2026-10-23-rerun.md)):
  - Mỗi `slp_brief` là ảnh chụp đầy đủ các premise của bản ghi: premise giữ id qua các version, premise do brief cũ tạo mà vắng ở brief mới thì bị gạch (F1: 10 brief thành 47 premise cho 11 quyết định, duyệt spec bật nhầm D1, D36) (§5.2, §5.3, §6.1).
  - Plugin gắn lại env của vai mỗi lần Paseo mở phiên, vì Paseo không lưu env override (F6: reload làm mất reviewer Codex, vai Claude mất cờ CLAUDE.md) (§7.1).
  - Ngôn ngữ (anh chốt): agent viết cho anh bằng ngôn ngữ của tin mới nhất của anh; brief, spec, plan, report và tin giữa các vai bằng tiếng Anh. Supervisor trình spec bằng ngôn ngữ của anh (F2) (§6, §6.2).
  - Digest và gói kiểm dễ đọc: bỏ dòng rỗng, việc chờ anh lên đầu, premise chờ duyệt chỉ hiện tới khi spec được duyệt, mỗi cái một dòng (§5.4, §7.7).
  - Câu nhắc báo cáo nêu đúng tool của vai (F4); `ship.openPr: false` thì Supervisor không hứa mở PR (F7) (§6.7, §7.1).
  - Vai Claude không có tool `AskUserQuestion` (thẻ câu hỏi của Paseo): câu trả lời trên thẻ không thành tin nhắn nên plugin không ghi được lời anh (G1, smoke rev 5.10) (§4).
  - Premise Lead thêm qua `slp_spec` luôn ghi nguồn `lead`; chỉ Supervisor gắn được `human` (H2, smoke G1) (§5.2).
- Rev 5.11 (2026-10-24, anh chốt: "sao phải đăng kí theo từng project", "lúc làm 1 feature là phải có cách test, verify chứ"):
  - Không còn khai project: plugin tự nhận repo lúc anh tạo Supervisor trong đó, và nhớ ở `~/.slp/projects.json` (§7.4, §8).
  - Base branch thuộc về feature: plugin `fetch` rồi tự tìm nhánh mặc định của remote lúc tạo Lead, và ghi vào event `assign` của Lead. Không có cách khai nhánh khác (anh chốt) (§7.4).
  - Lệnh kiểm trước ship thuộc về feature: Lead đọc repo để tìm lệnh chạy **toàn bộ** test, ghi vào spec (mục `## Verify` và trường `verify` của `slp_spec`), anh duyệt cùng spec; ship chạy lệnh của spec đã duyệt mới nhất (§5.3, §6.2, §6.7).
  - `~/.slp/config.json` không còn bắt buộc và bỏ mục `projects`; trần writer thành `limits.maxWriters` (§8).
- Rev 5.12 (2026-10-25, sau smoke rev 5.11, bằng chứng ở [`docs/research/smoke-2026-10-25-rev511.md`](../../research/smoke-2026-10-25-rev511.md), K2):
  - Lệnh kiểm của feature phải fail khi không có test nào chạy: runner pass với 0 test (`node --test`, `go test ./...`, `cargo test`) thì Lead ghi lệnh có bọc thêm phần kiểm số test pass > 0, giữ exit code của runner; mục `## Verify` nói cái gì làm lệnh fail khi 0 test; Supervisor nêu nó lúc trình spec. Plugin không đếm test (§5.3, §6.2, §9).
  - Lỗi nhỏ từ final review rev 5.11 (M1–M10); hai chỗ đổi hành vi spec tả:
    - Tên project: tên có hash 4 ký tự cũng đã có chủ thì lấy thêm từng ký tự hash tới khi trống, không ghi đè mục của repo khác. Tên trùng thư mục riêng của SLP trong `~/.slp` (`codex-home`, `codex-runner`) cũng coi là đã có chủ (§7.4).
    - Gói ship trình trước khi anh duyệt một spec mới đổi `verify` thì không ship được: `slp_ship` từ chối vì evidence trên HEAD không chạy `verify` của spec đã duyệt mới nhất (§5.3 vốn đòi vậy, giờ plugin kiểm); Supervisor dựng gói ship mới (§6.7).
- Rev 5.13 (2026-10-25, smoke trên clone của grasp, repo thật đầu tiên có dependency: pnpm + vitest; bằng chứng ở [`docs/research/smoke-2026-10-25-grasp-clone.md`](../../research/smoke-2026-10-25-grasp-clone.md)):
  - Lỗi: worktree của SLP không có dependency (hook tắt, không có setup của Paseo, rev 5.2), và runner verify không có mạng. Cổng ship chạy verify trong worktree Lead, nơi không ai cài gì, nên fail (`TS2688: Cannot find type definition file for 'node'`, `vitest: command not found`). Câu cũ "cài dependency do Peer làm trong sandbox hoặc nằm trong lệnh verify" không thành: Peer chỉ cài được trong worktree của nó, còn `pnpm install --offline` trong sandbox tự chọn store nằm trong worktree nên báo thiếu gói. Lead, Peer và reviewer phải tự chế `node_modules` bằng symlink sang checkout chính.
  - Anh chọn (A): spec có thêm lệnh `setup`, cài dependency **offline từ cache gói của máy** (pnpm với `--store-dir <store>`, `npm ci --offline`…). Plugin chạy nó qua `sandbox.runner` (không mạng, chặn đọc `denyRead`) ở ba chỗ: worktree Peer-impl và worktree reviewer mới tạo, trước khi tạo agent; và worktree Lead, trước verify của `slp_ship_package`. Setup chỉ đạt khi exit 0, không đổi file tracked và không sinh file untracked chưa ignore. Không có code repo nào chạy ngoài sandbox, không mở mạng (§5.3, §6.2, §6.7, §7, §9).
  - Giới hạn: feature thêm gói chưa có trong cache thì setup fail; anh cài gói đó ở checkout chính trước. Hỗ trợ dependency mới để lượt sau (§13).
  - Hướng bị loại: plugin tự chạy `pnpm install --ignore-scripts` ngoài sandbox (`.pnpmfile.cjs`, `.npmrc` nằm trong worktree, Peer sửa được, và hook pnpmfile vẫn chạy dù có `--ignore-scripts`); mở mạng tới registry cho runner (chưa kiểm Codex lọc được theo domain; sandbox đọc được `~/.npmrc` có token); plugin clone `node_modules` của checkout chính (cũ khi lockfile đổi, hỏng với venv vì đường dẫn tuyệt đối).
- Rev 5.17 (2026-12-01, anh chốt sau spike blacklist [`docs/research/spike-2026-12-rev517-blacklist.md`](../../research/spike-2026-12-rev517-blacklist.md) và so sánh với plugin `duongvm57/paseo-slp-plugin`; danh sách quyết định ở `research_notes/rev517-decisions.md`). SLP bỏ mô hình giam agent, chuyển sang mô hình tin agent như `duongvm57/paseo-slp-plugin`: không sandbox hệ điều hành, không luật `permissions.deny`.
  - Vì sao:
    - Anh: "theo tao chỉ giữ vài lớp chặn cốt lõi, còn lại open hết, blacklist chứ ko phải whitelist".
    - Spike: sandbox của Claude Code không làm blacklist được (mở local binding thì kết nối loopback thẳng vòng qua `deniedDomains`); một profile Seatbelt viết tay quanh cả tiến trình agent thì chặn được cổng Paseo và vài path, nhưng chưa kiểm với Codex và chạy dài.
    - Sau khi nghe từng lớp chặn bảo vệ gì, anh: "tao chấp nhận rủi ro giống bản của duongvm57." Bản đó không có sandbox nào; luật của vai chỉ là prompt.
  - **Giữ** (rẻ, bắt nhầm lẫn):
    - 2 cổng spec và ship theo đúng lời anh, plugin kiểm quote (§7.6), code không đổi;
    - "push nhánh feature và PR chỉ qua `slp_ship`" là luật prompt của mọi vai; plugin không còn từ chối `git push` hay `gh pr` (không đọc lệnh push nhánh nào). Plugin vẫn từ chối shell gọi `paseo` và `mcp__paseo__*`. Nên bật branch protection cho nhánh base trên remote (README);
    - mỗi Lead, Peer-impl, reviewer một worktree do plugin tạo (để agent không giẫm nhau);
    - bộ lọc commit thay Peer (loại file secret, file được bảo vệ, cờ file ngoài touch set);
    - verify sau mỗi report, review khác vendor, gói kiểm, gói ship, `host_commit` và lời báo, tin `[SLP …]` gập, luật ngôn ngữ, luật quote;
    - cờ cô lập vai Claude (`--setting-sources=` rỗng, `--strict-mcp-config`, Superpowers qua `--plugin-dir`, CLAUDE.md qua `--add-dir`) và `CODEX_HOME` riêng: chúng giữ vai chạy đúng như thiết kế, không phải để giam;
    - `mcp.allow`.
  - **Bỏ:**
    - mọi sandbox của vai: vai Claude tạo với `sandbox.enabled: false` (SLP không gắn `providerOptions.sandbox`); reviewer Codex chạy full access (không `sandbox_workspace_write`, approval `never`);
    - mọi luật `permissions.deny` SLP thêm (thư mục state, secret, phần của `.git`, file được bảo vệ, file trong HOME chạy code, thư mục plugin và binary, `WebFetch` tới loopback);
    - xoá biến `*_KEY`/`*_TOKEN`/`*_SECRET`/`*_PASSWORD` khỏi env;
    - danh sách mạng: suy registry từ manifest (`registries.ts`), `sandbox.registryDomains`, `sandbox.claudeAllowedDomains`, `strictAllowlist`, chặn loopback. Mọi agent có mạng, kể cả localhost;
    - đường dependency offline: Lead không làm đầy cache trong `$TMPDIR` nữa; Peer thêm gói online trên nhánh feature (`pnpm add …`). `setup` của spec vẫn tuỳ chọn và chạy online (§6.2);
    - sandbox của runner verify: `sandbox.runner` mặc định là shell thường (`sh -c <lệnh>`) trong worktree, có mạng và localhost (dev server, Playwright chạy được), nhận đủ env của plugin (key thấy được; test có thể cần); timeout và kiểm "verify đổi file tracked" giữ nguyên;
    - `slp_host_run`, runner rộng của nó (`sandbox.hostRunner`, profile `slp-host`) và event `host_run`. Supervisor làm việc host thẳng trong shell của mình, theo mode anh chọn;
    - danh sách lệnh chỉ đọc, nhóm luôn hỏi và các quyết định quyền theo vai chỉ có để tránh popup cho lệnh an toàn trong sandbox: Lead, Peer-impl, reviewer chạy Bypass (`bypassPermissions` / Codex full access) nên không bao giờ gửi request; Supervisor giữ mode anh chọn (popup là của Claude). Hook quyền của plugin chỉ còn: từ chối shell gọi `paseo` và `mcp__paseo__*` khi request tới nó; vai chạy nền không bao giờ để request chờ (từ chối, kèm "ask the Lead"). `mcp.allow` vẫn được tự cho như rev 5.16;
    - `sandbox.denyRead` và danh sách file credential mặc định.
  - **Đổi cách nói:** commit của Supervisor trên base vẫn được ghi (`host_commit`), kể cả khi nó push trong cùng turn, và in trong gói ship. Ở remote mode, Supervisor tự push nhánh base sau khi anh đồng ý một dòng (luật prompt); remote từ chối (branch protection) thì Supervisor báo anh một dòng kèm lệnh hay link PR để anh làm nốt. Nhánh feature vẫn ship qua `slp_ship`.
  - **Peer tự commit** (không còn gì chặn): plugin lấy diff `tip..HEAD` làm việc của task (tip = commit đã ghi cuối của task, chưa có thì BASE) và ghi lại như commit phục hồi; bộ lọc commit và `limits.maxCommitFiles` kiểm mọi file các commit đó tự đổi (lịch sử first-parent `tip..HEAD`; merge chỉ tính phần nó tự đổi, `--cc`, không tính file mang về từ nhánh base), trúng thì báo Lead (`ops report_failed` kèm tên file) thay vì lặng lẽ nhận. HEAD lùi về sau tip (`git reset`) cũng là `report_failed`, nêu cả hai commit. Lead xử lý bằng `slp_release` rồi `slp_spawn` Peer mới; Peer không tự chạy git để sửa. Prompt Peer vẫn cấm `git commit`.
  - **Config:** key đã bỏ (`sandbox.hostRunner`, `sandbox.claudeAllowedDomains`, `sandbox.registryDomains`, `sandbox.denyRead`) có trong `~/.slp/config.json` thì bị bỏ qua, kèm một dòng cảnh báo trong log của plugin, không lỗi. `sandbox.runner` giữ, đổi mặc định (§8).
  - **QA nghiệm thu feature (§6.8; anh: "ok thêm QA vào spec 5.17 đi"):** trước rev này không ai chạy feature như người dùng trước khi anh duyệt ship. Verify chạy test do Peer viết (Peer hiểu sai thì test sai theo mà vẫn xanh), reviewer đối chiếu với brief, Lead tự nghiệm thu việc của mình, Supervisor chỉ đọc output test; người kiểm thật là anh, sau ship. Localhost mở ở rev này nên dựng app được.
    - Spec có mục bắt buộc `## Examples`: bảng ví dụ, mỗi dòng một mã `E#` (ca thường, ca biên, ca lỗi). Đây chính là bảng Supervisor trình anh lúc duyệt spec (rev 5.10), nên anh duyệt đúng cái QA sẽ chạy. Mục tuỳ chọn `## Run` nói cách dựng app (§6.2).
    - Vai mới **QA** (provider `slp-qa`, Claude `claude-opus-5-5` `high`, Bypass, chạy nền). Lead nghiệm thu xong thì Supervisor gọi `slp_qa`; plugin tạo worktree dùng-một-lần tại HEAD của `feat/<slug>`, chạy `setup`, tạo QA. QA dựng app, chạy hết bảng `## Examples` rồi mọi điều khác spec nói, end-to-end như người dùng của feature (UI bằng trình duyệt headless, API gọi thật, CLI chạy lệnh, thư viện bằng script), test hết rồi nộp `slp_qa_result` một lần, kèm ảnh và log. Bằng chứng chỉ là điều QA tự làm và tự thấy, không phải test hay report của Peer.
    - Luật chấm: spec nói mà app không làm, hay lỗi rõ do code feature (crash, 500) → `fail`; spec nói chung chung thì làm kiểu hợp lý nào cũng `pass`; lỗi có từ trước (QA thử lại trên base) hay điều chưa hay mà spec không đòi → `note`; mơ hồ lớn → `unclear`.
    - `fail` → Supervisor kiểm bằng chứng, Lead sửa bằng task mới rồi QA lại; quá `limits.qaRounds` (2) lần còn `fail` → anh chọn sửa tiếp hay ship kèm. `unclear` → Supervisor hỏi anh. `note` → chỉ vào gói ship.
    - `slp_ship_package` đòi `qa_result` trên đúng HEAD; mục QA của gói ship in điểm không `pass` trước. `flags.qa: false` tắt bước này.
  - **Hệ quả:** 2 cổng của anh giờ chỉ bắt nhầm lẫn, không còn là ranh giới bảo mật. Agent nào cũng đọc được `~/.slp`, tới được daemon Paseo (`127.0.0.1:6767` nhận client local không xác thực; đã kiểm 2026-12-01 với HOME rỗng, `paseo ls` liệt kê được agent) và duyệt thay anh được. Anh chấp nhận rủi ro này (§13).
  - Lịch sử rev 5.9–5.16 ở trên và dưới tả các lớp chặn đã bỏ; phần thiết kế hiện hành (§2, §4, §5.2, §5.3, §6.2, §6.7, §6.8, §7, §8, §9, §12, §13) tả đúng rev 5.17. Kiểm thử ở §11.6.
- Rev 5.18 (2026-12-02, anh chốt qua brainstorm sau báo cáo `reports/Nâng chất lượng agent lập trình.md`; danh sách quyết định ở `research_notes/rev518-decisions.md`). Lead khảo sát repo như một staff engineer nắm codebase, trước khi hướng của feature được chọn.
  - Vì sao:
    - AC-641 (repo Askii) làm tool đọc file chỉ cho OneDrive, trong khi Google Drive, Slack, Google Chat cần đúng năng lực đó ngay sau. Anh: "B, nhìn code là thấy có nhiều connector". Bản làm lại tổng quát thì xây thừa: 19 task, store mới theo chat, job retention mỗi giờ, tất cả trong một PR chưa merge.
    - Anh: "nếu 1 staff engineer nắm codebase thì họ sẽ nhìn ra vấn đề ngay. mình chỉ đang làm như 1 staff engineer code, nghĩa là những best practices khi làm phần mềm thôi".
    - Báo cáo: lời dặn bằng văn xuôi yếu (METR: dặn "chỉ dùng cách được phép" thì tỉ lệ hack lên 95%; rule do retrospective đề xuất không cải thiện đo được); đầu ra có trường cố định mà có người kiểm thì có tác dụng. Anchoring đo được (Codex chép lỗi của hàm neo ở 26–46% lời giải); scope creep chiếm 50–65% nhãn của patch phình. Chưa nghiên cứu nào đo việc agent tự tìm consumer kế tiếp; ngưỡng 1,5× cỡ plan là suy luận của báo cáo.
  - 13 thói quen staff engineer (anh: "đủ rồi, tách track sự cố ra sau"):
    1. nhìn ngang trước: thứ cùng hình dạng trong repo, ai khác sẽ cần cái này;
    2. dùng lại trước khi xây;
    3. đặt seam đúng chỗ, chỉ xây cái cần bây giờ;
    4. cẩn thận với cửa một chiều (contract công khai, dữ liệu lưu, job nền, quyền), thoải mái với cửa hai chiều;
    5. có cảm giác về cỡ; plan phình là mùi;
    6. lát mỏng, PR nhỏ (giữ ở luật plan có sẵn, §6.3; không nằm trong khảo sát);
    7. review hướng, không chỉ từng dòng (để sau: phương án C);
    8. đọc tài liệu kiến trúc của repo trước (AGENTS.md, CLAUDE.md, design doc cũ, ADR); Claude chỉ tự nạp CLAUDE.md, không nạp AGENTS.md;
    9. ảnh hưởng lên code đang chạy: ai gọi cái mình đổi;
    10. dọn khi tổng quát hoá: migrate, gỡ đường cũ hoặc giữ alias, một việc một cách;
    11. bề mặt bảo mật và riêng tư;
    12. chi phí vận hành: job, lưu trữ, nghĩa vụ xoá, cảnh báo;
    13. rollout và rollback: tắt hay hoàn tác thế nào.
  - Ai khảo sát và lúc nào: Lead, ngay đầu brainstorm, trước bảng so sánh (anh: "B"; loại Supervisor tự grep, và Lead chỉ đọc repo lúc viết spec). Bảy thói quen đầu được anh xác nhận ("đúng, nhưng m kiểm tra còn thiếu gì ko?"), sáu thói quen sau thêm từ lần rà đó.
  - Cách đưa vào: anh chọn **B** ("B"), một bước khảo sát có cấu trúc. Loại A (chỉ sửa prompt: yếu, theo báo cáo). C (B cộng một reviewer hướng độc lập) để sau, chỉ làm khi B vẫn lọt.
  - Anh duyệt từng phần: luồng ("ok, phần 2 đi", sau câu trả lời cho lo ngại dưới); trường của `slp_survey` ("ok, phần 3 đi"); bảng, kiểm spec và cảnh báo cỡ ("ok, viết spec đi").
  - Anh lo "nghĩa là phải hỏi tao 13 ý trên". Đã chốt: không. Lead trả lời 13 ý từ code; anh vẫn chỉ nhận một bảng và một câu "chọn phương án nào". Chỉ `unknowns` làm đổi phương án đúng (ví dụ ai khác sẽ cần) được thành câu hỏi, và chúng được chốt bằng chính câu chọn phương án.
  - Thay đổi và chỗ nằm:
    - Luồng: Supervisor ghi brief v1 (goal, vì sao, lời anh nguyên văn) rồi gọi Lead khảo sát ngay; Lead chỉ nhận yêu cầu và goal, không nhận hướng Supervisor đang nghiêng (chống neo); thay đổi mà Supervisor chỉ được tính cục bộ từ repo thì bỏ qua (`survey_skipped`); đổi hướng lớn thì khảo sát version mới (§6, §6.1).
    - Tool `slp_survey` của Lead, trường cố định, 3 ca từ chối; `slp_brief` có `chosen` tuỳ chọn (§7.2).
    - Event `survey`, doc `survey` có version (§5, §5.2); khảo sát mới nhất và phương án đã chọn (§5.3).
    - Bảng so sánh dựng từ khảo sát, luôn có cột phương án nhỏ nhất (§6.1).
    - Spec theo phương án đã chọn, phủ `affected` của phương án đó, cửa một chiều không có D# của anh vào `## Decisions added by the Lead`; Supervisor kiểm trước khi xin duyệt (§6.2).
    - Cảnh báo `size_over_estimate` của `checkPlan`, chỉ cảnh báo (§6.3).
    - `flags.survey` (§8); các ca lỗi (§9); vai (§2, §4); kiểm thử (§11.7); rủi ro (§13).
  - Không đổi: cổng spec và ship, QA, review từng commit.
  - Từ chối mới: chỉ 3 ca kiểm đầu vào của `slp_survey` và kiểm đầu vào của `chosen` (Lead hay Supervisor sửa trong cùng turn); không chặn anh, không thêm cổng. Plan vượt cỡ chỉ cảnh báo (luật rev 5.14).
  - Để sau: học từ sự cố (postmortem, eval hồi quy, nhận rule bằng replay) là một track riêng; phương án C.
  - Sửa sau review Codex (`gpt-6.2-astra`, cùng ngày, kết luận REVISE; controller chốt từng điểm). Review: một lượt đúng luật vẫn có thể sót connector khác, kéo việc của phương án bị loại vào spec, và hỏi anh riêng từng store, job. Đã sửa:
    1. bằng chứng sibling: `searched` có ít nhất một lần tìm theo năng lực, interface chung, registry hay nơi gọi; Supervisor kiểm, khảo sát yếu về Lead; bỏ qua chỉ khi Supervisor trích được đường dẫn chứng tính cục bộ; sibling là bằng chứng cho seam, không phải cam kết làm connector đó (§6.1, §7.2);
    2. `affected` và `reuses` nằm trong từng phương án; Supervisor chỉ kiểm `affected` của phương án đã chọn (§6.2, §7.2);
    3. `unknowns` chỉ gồm câu làm đổi phương án đúng; cửa một chiều không có D# về Lead trước, phần còn lại nằm trong bản trình spec có sẵn; lựa chọn của anh thành một D# nguồn `human` cùng `chosen` (§6.1, §6.2);
    4. lời mở đầu khảo sát có điều kiện tất định, chỉ mang `request` và `goal`; `survey_skipped` là trường của `slp_brief`; câu kết của `slp_brief` đổi theo (§6.1, §7.2);
    5. phương án đánh số `O#`; `slp_state {doc: "survey", version}` và một dòng digest để phục hồi (§5.4, §7.2);
    6. cảnh báo cỡ tới Supervisor cả khi plan tự duyệt; `size` là số nguyên; lúc duyệt plan so store, job, contract với phương án đã chọn (§6.3);
    7. tìm có giới hạn, có `gaps`; một phương án kèm `onlyOption` khi chỉ có một cách; smoke đo thời gian và số quyết định (§7.2, §11.7);
    8. trích kết quả ngắn, đường dẫn tương đối, không chép secret, bản dựng ghi là dữ liệu trích và không chạy lệnh (§7.2, §13);
    9. kiểm live chặt hơn (§11.7).
  - Review Codex vòng 2 (trên `90fe1d1`, REVISE): lời mở đầu khảo sát chỉ khi brief mới nhất có `request` và `goal`, brief cũ chạy lời mở đầu thường, bỏ lỗi nhập của `slp_spawn`; câu kết của `slp_brief` xét cả Lead đang sống, không bảo gọi Lead thứ hai; kiểm live chạy local mode trên fixture ghim ở commit base của AC-641 và kiểm HEAD ban đầu của worktree Lead (§6.1, §7.2, §9, §11.7).
  - Review Codex vòng 3 (trên `e21fba2`): `assign` của Lead ghi `kickoff` (`survey` / `consult`); câu kết của `slp_brief` chỉ nói khảo sát đang chạy khi Lead sống nhận lời mở đầu khảo sát và chưa nộp (§5.2, §6.1, §7.2, §9, §11.7).
- Rev 5.19 (2026-12-04, anh báo reviewer dùng `gpt-6.2-astra` review từng task: tốn quota và chậm; anh chọn "nhẹ từng task + gate review cuối", model task `gpt-6.2-sol` `high`). Review từng task chạy model nhẹ; model mạnh chỉ review một lần cả feature, trước QA và ship.
  - Bằng chứng (2026-12-04): feature `scheduling-1b3-calendar` (huskit) review 2–4 vòng mỗi task, mỗi vòng ~4 phút với `gpt-6.2-astra` `high`, 9 fail / 3 pass; `p4-learner-quiz` (grasp) 2–3 vòng mỗi task. Phần lớn finding blocking là ca biên sâu (DST, năm 10000, trang 1.000 dòng).
  - `review.task: {model, thinkingOptionId}` (§8, mặc định `null` = profile `slp-peer-review` như cũ): model và thinking của reviewer từng task. Anh đặt `gpt-6.2-sol` `high`.
  - Review cuối (`flags.finalReview`, mặc định `true`): khi mọi task accepted hay dropped, không challenge mở, spec và plan đã duyệt, Lead gọi `slp_spawn {role: "peer-review", final: true, prompt}`. Plugin tạo worktree dùng-một-lần tại HEAD của `feat/<slug>`, chạy `setup`, tạo reviewer theo profile `slp-peer-review` (không áp `review.task`). Reviewer mang task `final` (plan task là `T#`, không trùng). Brief: dải `git diff <merge-base>..<HEAD>`, dải đổi từ lần review cuối trước, đường dẫn spec và plan, danh sách task, lệnh verify của spec, finding blocking của các lần review cuối trước. Prompt vai: tìm trước điều review từng task bỏ sót (task ghép với nhau, contract và ví dụ của spec chạy xuyên code, bất biến nhiều file, code trùng hay chết giữa các task, test thiếu ở mức feature).
  - Đếm như review task (§5.3): review mới nhất của mỗi reviewer trên đúng HEAD, chỉ tính sau khi turn reviewer kết thúc sạch; ruling `dismiss_review: ["final"]` gạt các review cuối fail đã kiểm trước nó; reviewer đổi file tracked → hết sạch tới khi có review khác. Một reviewer cuối trên HEAD chưa có review được tính → `slp_spawn` final từ chối ("already running"); reviewer cuối của HEAD cũ bị retire khi spawn mới.
  - Gate: `slp_qa` và `slp_ship_package` đòi review cuối sạch trên đúng HEAD (trước QA, trước khi chạy suite). Commit sau đó (sửa sau QA, merge base) cần review cuối mới. Gói ship có mục `## Final review` (mỗi review được tính, số blocking/non-blocking, tối đa 5 finding non-blocking, "overruled by a ruling" nếu bị gạt), đứng trước mục QA.
  - Lead: review cuối sạch → báo Supervisor sẵn sàng QA; fail → task sửa (plan mới) rồi review cuối lại, hoặc `slp_rule dismiss_review: ["final"]`. Sửa theo QA xong cũng review cuối lại. Supervisor gọi `slp_qa` khi Lead báo review cuối sạch.
  - Feature đang chạy: gate có hiệu lực sau lần reload plugin; Lead cũ chưa có prompt mới, nên lời từ chối của `slp_qa` nói rõ Lead phải gọi gì. `flags.finalReview: false` tắt hẳn.
- Rev 5.20 (2026-12-04, anh chốt sau khi đọc số liệu chạy thật: "chỉ chặt ở những bug critical + high, bug nào low thì tùy lead quyết. ca nào quá hiếm thì cũng để lead quyết"). Review chỉ chặn finding critical và high; Lead quyết phần còn lại; từ review thứ 4 của một task, reviewer chỉ xét cái còn mở.
  - Bằng chứng (`~/.slp/*/features/*/events.jsonl` của 4 feature thật): review fail ngay lần đầu ở p2 6/12 task, p3 8/15, p4 6/7, calendar 5/5; calendar 17 review cho 5 task (T3 5 lần, T5 4 lần); Lead phải overrule 2 lần (calendar R4, p4 R2). 22 finding blocking của calendar T3 và T5: ~12 bug thật, ~5 do Peer sửa chưa hết ca ("remains partially open"), ~5 ca quá hiếm (năm 10000, 40 block 10 giây, block 23:59:30–23:59:59, viền 1px ở viewport 1118px). 36/39 task xong trong tối đa 3 review; review thứ 4 của calendar T3 vẫn bắt một bug thật trong code vừa sửa, nên không chặn cứng ở 3.
  - Mức finding (prompt reviewer từng task và review cuối): mỗi finding mở đầu bằng mức. `critical`: mất hay hỏng dữ liệu, lỗ bảo mật, crash, luồng chính hỏng. `high`: người dùng nhận kết quả sai trên đường mà spec hay Examples mô tả, hoặc verify, test, contract của spec fail. `medium`/`low`: phần còn lại, kể cả ca người dùng thật gần như không gặp (input ở mép xa của UI hay API) mà spec không nêu; ca hiếm tối đa `medium`, trừ khi mất dữ liệu hay mở lỗ bảo mật. Plugin giữ hai mức `blocking`/`non_blocking`: `blocking` là critical và high. Cổng `slp_accept` không đổi.
  - Lead quyết finding `non_blocking`: Peer sửa ngay, ghi follow-up, hoặc bỏ. Review thứ 3 của task còn blocking thì Lead quyết từng cái trước vòng sau: sửa thêm, follow-up bằng `slp_rule` với `dismiss_review`, hoặc `slp_challenge` nếu spec sai.
  - Review thứ 4 trở đi của một task (`SCOPED_AFTER_FAILS` = 3 review fail có finding blocking trên commit cũ): plugin thêm mục `## Scope` vào brief của reviewer: chỉ xét finding blocking cũ còn mở và `git diff <commit của review fail cuối>..<commit>`; ngoài phạm vi đó chỉ báo finding critical. Review cuối không có phạm vi này (chưa feature nào tới lần review cuối thứ 3). Rev 5.28 thay bằng phạm vi từ review thứ 2 (§6.11).
  - Peer-impl sửa finding thì sửa luật đằng sau nó, test các ca liền kề (ngay trước và sau mốc nửa đêm, DST, cuối ngày, danh sách rỗng hay đầy) và ghi trong report.
  - Reviewer: runner từ chối lệnh có `rm -f`/`rm -rf` (6 lần ở p3, p4, calendar; lần nào reviewer cũng phải `slp_ask` Lead). File tạm để trong `mktemp -d`, không dọn bằng `rm`. Nguyên nhân có lẽ là guard của Codex khi `approval_policy = "never"`; chưa kiểm.
  - Supervisor: trước khi nhờ anh chạy lệnh hay làm tay (phiên thật, gán nhãn, đăng nhập), nói vài dòng: việc đó làm gì, anh sẽ thấy gì, trả lời hay làm thế nào là đúng, mất khoảng bao lâu. Bằng chứng: p4 T8, phiên thật 1 phải bỏ (5 câu trống trong 6 giây) và khôi phục DB.
  - Không đổi: schema `slp_review`, cổng accept, review cuối, QA. Sau khi reload plugin, mục `## Scope` và prompt reviewer, Peer mới có hiệu lực ngay ở lần spawn sau; Lead và Supervisor đang chạy giữ prompt cũ tới khi có agent mới.
- Rev 5.21 (2026-12-05, anh: "askii desktop tao cần làm việc với 2 project"; rồi "phải làm 2 repo 1 lần, phải đọc 2 repo để nắm context"). Một feature sửa nhiều repo cùng lúc: một Supervisor, một Lead, một spec, một lần duyệt ship. Chi tiết ở §6.9, kiểm thử ở §11.8.
  - Bằng chứng: Askii Desktop (`Pressingly/askii-desktop`, Electron) chạy Askii Engine, tức wheel build từ `Pressingly/Askii`, và hiện trang Askii trong `<webview>`. CLAUDE.md của desktop ghi: đổi protocol shell↔page cần cả hai repo, và mỗi bên phải chịu được bên kia là bản cũ hơn. Trước rev này mọi bước của feature gắn với một repo (`repoOf(project)`): worktree, verify, review, QA, ship.
  - Anh chốt qua brainstorm (2026-12-04/05): QA chạy e2e thật trên cả hai repo; repo khai theo từng feature, duyệt cùng spec, không cần config; hướng H1 "một feature nhiều repo". Hướng bị loại ở cuối §6.9.
  - Tóm tắt:
    - repo vào feature qua `slp_brief.repos` hay `slp_spec.repos`;
    - Lead có worktree `feat/<slug>` trong mỗi repo;
    - task có `repo`;
    - `verify`/`setup` tính theo repo;
    - final review, QA và ship gắn với tập head của mọi repo;
    - ship push và mở PR từng repo, gọi lại thì chỉ làm phần còn thiếu của từng repo;
    - canh touch set và trần writer tính theo repo.
  - Ba từ chối mới, lý do ở cuối §6.9. Không đổi: feature một repo, contract và `Waits on`, cổng accept, kiểm câu duyệt.
  - Plan chốt: lúc ghép repo, `slp_brief` bỏ qua repo nhà không báo gì; `slp_spec.repos` có repo nhà hay lặp tên repo thì báo lỗi đầu vào (không phải cổng mới), vì `verify`/`setup` của repo nhà đã có field riêng.
  - Plan chốt: thứ tự ship là repo nhà, rồi các repo trong spec đã duyệt mới nhất theo thứ tự `## Repos`, rồi các repo khác đã vào theo tên.
  - Plan chốt: `verify`/`setup` của một repo lấy từ spec đã duyệt mới nhất có nêu repo đó; repo có thay đổi mà chưa có `verify` nào thì `slp_ship_package` từ chối và nêu tên repo (thực tế không xảy ra, vì repo không có trong spec đã duyệt thì không có task).
  - Plan chốt: `## Repos` thiếu chỉ là cảnh báo trong tin trình spec, không phải từ chối; `heads`, `final_review_start` và ops `agent_worktree` chỉ ghi khi feature có repo kèm.
  - Plan chốt: "không có diff" nghĩa là `git diff --quiet <base>...<head>` trả 0 trong repo đó; body PR là nội dung gói cộng mục "Same feature", không có comment chéo giữa các PR sau đó.
  - Plan chốt: kiểm `## Run` và mục con `### <tên repo>` chỉ đếm các repo nêu trong `repos` của lần gọi `slp_spec` đó; repo chỉ vào qua `slp_brief` không có task nên không cần mục con.
  - Plan chốt: `without_pr` áp theo từng repo: chỉ repo có `pr_failed` ghi trên head hiện tại bị bỏ PR, các repo khác vẫn mở PR.
  - Plan chốt: sau ship, Lead của feature khác được báo `slp_merge_main {repo}` khi repo nhà của feature đó đã ship hoặc repo ấy đã vào feature đó.
  - Plan chốt: kiểm `dismiss_review` của `slp_rule` vẫn chỉ xét head của repo nhà, không xét tập head.
- Rev 5.22 (2026-12-05, anh hỏi SLP có tốn token hơn bình thường không; sau khi xem số đo: "chỉ báo 1 lần thôi, tao thấy đang báo nhiều lần", rồi "để tầm 400k token đi"). Giảm token của Supervisor và Lead, không đổi luồng làm việc.
  - Bằng chứng (đo từ transcript Claude của 4 feature: grasp p2, p3, p4, huskit `scheduling-1b3-calendar`; quy giá API): Supervisor và Lead chiếm 71–96% tiền Claude của mỗi feature ($474 trên 4 feature), Peer-impl chỉ 5–15%. Phần lớn là ghi lại cache: Claude Code giữ cache 1 giờ, agent thức sau hơn 1 giờ phải nạp lại cả context với giá gấp đôi input.
  - Thứ đánh thức agent lúc cache đã hết: thông báo "The runtime of … closed" của plugin (§7.4) gây $190 trên $474, qua 126 thông báo. 79 thông báo là lặp: agent con không chạy turn nào giữa hai lần đóng (đêm 04/12, runtime của p4 T8 bị mở lại rồi đóng mỗi giờ; mỗi lần Lead thức, nạp lại khoảng 570K token, nói "vẫn chờ Khoi chọn A, B hay C" rồi ngủ).
  - Context lớn làm mọi turn đắt: turn của Lead trên 400K là 29% số turn nhưng 64% tiền Lead. Mô phỏng thô: xoay vòng ở 400K thay vì 600K giảm khoảng 28% tiền Supervisor và Lead.
  - Báo một lần (§7.4): agent đóng mà mở lại được thì vai cha được báo lần đầu. Đóng tiếp mà agent chưa chạy turn nào từ lần báo đó thì plugin chỉ ghi `ops agent_closed` (`notified: false`), không nhắn. Agent chạy một turn thật rồi đóng thì được báo lại một lần. Agent đã mất, giao tin lỗi, tắt Paseo: như cũ.
  - Xoay vòng sớm hơn (§7.5, §8): `rotation.contextRatio` mặc định 0.6 → 0.4, tức 400K trên cửa sổ 1M của mọi vai Claude hiện nay.
  - Không đổi: watch, cổng, nội dung checkpoint. Chưa xử lý: vì sao runtime của T8 bị mở lại mỗi giờ mà không có turn (có thể do watch đọc timeline; chưa kiểm). Sau rev này việc đó không còn tốn token.
- **Rev 5.23 (2026-12-12): finding dính spec hay ngoài spec.** Nguồn: `research_notes/rev523-decisions.md`, Phần 1 (anh duyệt 2026-12-12). Reviewer chỉ chặn task khi ghi được dòng spec bị code vi phạm (trường `spec` của finding). Finding nặng mà không ghi được dòng spec thì là `outside_spec`: không làm review fail. Lead chốt từng finding loại này trong một ruling (`slp_rule {settle}`: sửa ngay, để sau, bỏ), Supervisor trả lời một lần bằng `slp_settle`. `slp_accept`, `slp_qa` và `slp_ship_package` chờ tới khi ruling được đồng ý. Ba loại ca lên tới anh: hai vai không thống nhất; cách sửa đổi điều anh đã chốt hoặc thêm task, vượt ước lượng; hai vai muốn để lại lỗi mất dữ liệu hoặc hở bảo mật. Gói ship có mục "Found outside the spec".
  - Bằng chứng (`~/.slp/*/features/*/events.jsonl` và transcript của 5 feature thật: huskit `scheduling-1b3-calendar`, `scheduling-1b4-staff-hours`; grasp `p3-article-agent`, `p4-learner-quiz`, `p6-web-ui`): 216 finding chặn task, 114 trong số đó không nêu mục nào của spec (đếm bằng regex, là cận trên); 1b-4 T3 fail sáu review liên tiếp, mất 7 giờ 17 phút. Mức `critical` của rev 5.20 ("mất hay hỏng dữ liệu, lỗ bảo mật, crash") không gắn với spec, nên mọi thứ có thể mất dữ liệu đều chặn, dù hiếm đến đâu.
  - Anh chốt: "nếu dính spec mà sai thì fix. ngoài spec thì supervisor + lead chốt với nhau trước -> ca tao cần tao quyết định thì hỏi tao". Ba loại ca lên anh ở trên là đề xuất của Claude, anh trả lời "Đúng".
  - Ba mức finding (§6.5, §7.2): `blocking` (chỉ khi có `spec`), `outside_spec`, `non_blocking`. Verdict `fail` chỉ khi có finding `blocking`. Finding `non_blocking` (medium, low) vẫn là của riêng Lead như rev 5.20.
  - Đúng hai lần từ chối mới (§9): `slp_review` từ chối finding `blocking` không có `spec`; `slp_accept` (và cổng review cuối của `slp_qa`, `slp_ship_package`) từ chối khi finding ngoài spec chưa được chốt và đồng ý. Kiểm quote của `slp_settle` (một tin của anh đã duyệt spec hay ship thì không dùng làm quote chốt) là kiểm trên quote, không phải cổng thứ ba.
  - Luồng chốt (§5.3, §7.2): Lead ghi một `ruling` mang `settle: {review, findings}` (`review` là id task hoặc `final`; mỗi finding đúng một mục `{finding, do, why}`, `do` là `fix` / `later` / `drop`); plugin gửi ruling cho Supervisor; Supervisor ghi event `settle` bằng `slp_settle`, một lần cho mỗi ruling. `object` thì Lead sửa ruling một lần (ruling mới); vẫn không đồng ý thì Lead nói với Supervisor, và Supervisor hỏi anh, báo Lead điều anh quyết; Lead ghi ruling theo câu trả lời đó, và Supervisor trả lời ruling ấy bằng `slp_settle` kèm `quote`. Mục `fix` đồng ý rồi thì Peer sửa, commit mới, review lại.
  - Review kế tiếp của task nhận mục `## Settled outside the spec`: những mục `later` và `drop` đã đồng ý; chỉ báo lại khi diff mới làm đổi chúng (§6.5). Ngay sau đó là mục `## Agreed to fix`: những mục `fix` đã đồng ý, reviewer kiểm từng mục, mục chưa sửa là một finding.
  - Gói ship có mục `## Found outside the spec` (§6.7). Điểm QA ngoài bảng `E#` được Supervisor chốt với Lead theo cùng cách trước khi hỏi anh (luật prompt, plugin không kiểm).
  - Không đổi: finding `non_blocking`, `dismiss_review`, mục `## Scope` của rev 5.20, QA. Review ghi trước rev 5.23 không có finding `outside_spec` (và finding `blocking` cũ không có `spec`), nên mọi kiểm mới trả "không có gì để chốt". Sau khi reload plugin, prompt reviewer và Peer mới có hiệu lực ở lần spawn sau; Lead và Supervisor đang chạy giữ prompt cũ tới khi có agent mới.
- **Rev 5.24 (2026-12-12): Supervisor tự quyết việc nhỏ.** Nguồn: `research_notes/rev523-decisions.md`, Phần 2 và điểm mở A (anh duyệt 2026-12-12). Năm run thật: sau lần duyệt spec đầu, anh phải trả lời 48 lần; 15 trong 21 câu trả lời challenge là việc nhỏ (bác challenge, sửa câu chữ, chi tiết kỹ thuật). Từ rev này chỉ những việc sau lên tới anh: mục tiêu; phạm vi hoặc chi phí (việc ngoài spec cần task mới hoặc vượt ước lượng; cửa một chiều mới); đổi hành vi anh đã chốt (D# có source "human"); hành động không hoàn tác được hoặc ra khỏi máy; lần duyệt spec đầu tiên; ship. Phần còn lại Supervisor tự quyết, ghi lý do, và gói ship liệt kê ở mục "Decided without you". Cụ thể: Supervisor đóng challenge mức spec của Lead hoặc Peer bằng `slp_resolve` (bác, hoặc nhận như một sửa đổi), nhưng không bao giờ đóng challenge do chính nó nêu, vì đó là câu hỏi nó gửi anh; bản spec chỉ mang sửa đổi của Supervisor thì Supervisor duyệt bằng `slp_approve_spec`, nên plan, spawn và accept không bị giữ, và premise nào có hiệu lực nhờ lần duyệt đó được in vào gói ship; một tin của anh đỡ được nhiều quyết định `supersede`, `keep`, `settle`; Supervisor chỉ hỏi một lần, tick kiểm không có gì mới cho anh thì không nhắn anh; lúc brainstorm chỉ hỏi điều làm đổi phương án, phạm vi, chi phí hoặc hành vi anh nhìn thấy.
- **Rev 5.25 (2026-12-12): bước chốt design cho feature có UI.** Nguồn: `research_notes/rev523-decisions.md`, Phần 3 (anh duyệt 2026-12-12; lời anh: "tao đồng ý là task có UI thì nên có thêm bước chốt design chẳng hạn"). Lý do từ lần chạy thật: grasp `p6-web-ui`, spec không có chữ nào về giao diện, anh thấy màn hình sau 17 task và một lần deploy, rồi phải thêm 5 task cho một vòng design. Survey ghi `ui` (`none`, `existing`, `new`) kèm `uiBasis`; thiếu thì survey vẫn được ghi và không bị trả về (Lead có thể khởi động trước rev 5.25); nếu yêu cầu cho người dùng thấy màn hình mới, Supervisor nhờ Lead làm vòng design trước spec bằng `slp_send`, không cần bản survey mới. Với `new`, trước spec có một vòng design: Lead dựng 2–3 hướng ngoài repo, chụp ảnh, nộp bằng `slp_design`; plugin chép ảnh vào `~/.slp/<project>/features/<slug>/design/<vòng>/`; Supervisor cho anh xem ảnh và hỏi đúng một câu: chọn hướng nào; lựa chọn ghi bằng `slp_brief {design: {round, direction}}` cùng một D# nguồn `human`. Spec có mục `## Design`. Anh đưa sẵn design thì không có vòng (`slp_design {handed: true}`); anh bỏ bước design thì ghi `slp_brief {design_skipped}`. Với `existing` không có vòng: Peer của task đầu tiên có thứ người nhìn thấy chụp màn hình, plugin gửi Supervisor để chuyển anh xem, không cần trả lời. Task trong plan có cờ `visible`; task `visible` xếp sớm nhất mà phụ thuộc cho phép, sai thì plan chỉ nhận cảnh báo `visible_late`. QA so Examples với ảnh của hướng đã chọn. Bản spec sau lần duyệt đầu mà đổi `## Design` thì gói ship in dòng `design section changed`. Không thêm lần từ chối nào chặn survey, spec, plan, spawn, accept, report, QA hay ship.
- **Rev 5.26 (2026-12-12): Lead đóng chỗ chưa biết trước khi lập plan.** Nguồn: `research_notes/rev523-decisions.md`, Phần 4 và điểm mở B (anh duyệt 2026-12-12). Bốn thay đổi. (1) `gaps` của khảo sát được đánh số `G1`…`Gn`; `slp_plan` nhận `gaps` và ghi trạng thái cho từng cái: `closed` (đã đọc hay chạy gì, kết quả), `carried` (một H# mà một task kiểm), `accepted` (vì sao không đổi được cỡ hay thiết kế). Gap không có trạng thái thì plan bị từ chối (`gap_without_status`). Đây là lần từ chối mới duy nhất của rev này; lý do từ lượt chạy thật: huskit `scheduling-1b4-staff-hours`, khảo sát ghi "Did not read HoursDaySheet internals", rồi T3 fail sáu review ở đúng vùng đó, mất 7 giờ 17 phút. (2) Điều spec nói về tool, dịch vụ hay môi trường ngoài repo thì Lead chạy thử một lần trước khi nộp spec, hoặc viết thành H#. Không có bước "chạy trước" nào khác cho code. (3) Khảo sát có thêm `concerns`, mỗi mảng một dòng: bảo mật; tải và hiệu năng; vận hành; dữ liệu. (4) Task có cơ chế dễ sai tinh vi ghi `mechanism`: pattern có sẵn trong repo kèm file, hoặc thiết kế trong vài dòng; plugin đưa nó vào brief của Peer và reviewer. Khảo sát ghi trước rev 5.26, và khảo sát gửi không kèm `concerns` (Lead chạy từ trước khi nạp lại plugin, còn schema cũ), không có mã gap: plan của feature đó không bị hỏi trạng thái.
- **Rev 5.28 (2026-12-14): review theo bằng chứng.** Nguồn: `research_notes/rev528-decisions.md` (anh duyệt 2026-12-13; reviewer trước dùng vai `peer-review`, anh chọn 2026-12-14). Bảy run thật (huskit `scheduling-1b3`, `scheduling-1b4`; grasp `p3`, `p4`, `p6`, `read-vi-images`): 116 trong 198 review task fail (59%), 26 trong 89 task qua review ngay lần đầu, vòng sửa chiếm 32–62% thời gian làm task; rev 5.23 vẫn fail 67–72%. Trong 269 finding blocking: 45% là ca dựng ra (contrived), 35% ít gặp, 20% thường gặp; lệnh verify bắt được 0%; 56% finding của vòng sau là Peer sửa chưa hết ca cùng luật. Bốn phần (§6.11): (1) finding `blocking` phải có `trigger` (`normal`/`uncommon`; `contrived` chỉ chặn khi có `exploit`), `repro` và `rule`; plugin chép file repro cho Peer; (2) mỗi finding mang `rule` và `instances`, Peer sửa theo thứ tự cố định (chạy repro, biến thành test, test cho cả luật, sửa, báo từng finding); Lead dựng helper chung khi một luật lặp ở hai task; (3) từ review thứ 2 của một task, reviewer chỉ xét finding cũ, diff của lần sửa, và lỗi nặng thật ngoài đó; sau 3 lần fail, thông báo cho Lead thêm một dòng xem lại cách làm, không trần, không từ chối; (4) review trước (pre-review) bằng ngữ cảnh mới, do plugin tạo khi task có report xanh đầu tiên, finding chỉ tới Peer. Lần từ chối mới: chỉ ở `slp_review` (thiếu `trigger`, `repro`, `rule`; `contrived` không `exploit`) và hai tool bị gọi sai vai.
- **Rev 5.29 (2026-12-14): năm chỗ hở từ bài anti-pattern.** Nguồn: `research_notes/rev529-decisions.md` (bài vhlam.com "10 Anti Pattern kinh điển khi làm việc với Coding Agent", bài SLP 2026-09-27, 12 nguồn ngoài; anh chọn 2026-12-14). Chỉ đổi prompt, không thêm trường hay lần từ chối (§6.12): (1) Peer không nới, xoá hay skip test có sẵn, không sửa code ngoài task chỉ để test xanh; reviewer liệt kê test cũ bị đổi; (2) Lead chỉ tách task vì dependency thật, H# hay giới hạn rollout; code nối cũ và mới phải có task xoá; review cuối báo code nối không task nào xoá; (3) giải pháp anh nêu tên được ghi là "current choice", trừ khi anh nói lý do bắt buộc; (4) Lead được plan từng phần ("planned after H#"), review cuối chỉ khi mọi Example có task; (5) survey ghi phần do bên ngoài repo quyết thành gap có người trả lời.
- **Rev 5.31 (2026-12-16): bỏ xoay vòng theo cỡ context.** Anh hỏi vì sao xoay vòng mà không để compact: Supervisor bị thay thì tab của anh bị archive, mất chat cũ. Số đo grasp long-content (2026-12-15): Claude Code đã tự compact Lead ở khoảng 300–366K (4 lần), context còn 50–80K, cùng agent cùng tab; tiền nạp lại sau compact của Lead $8.9 ngang tiền khởi động Lead mới (takeover + skill load $9.5); mô phỏng read-vi-images: xoay ở 250K chỉ bớt ~7%. Run này còn lộ lỗi: sau khi Supervisor xoay, `slp_checkpoint` của Lead lỗi "Caller agent … not found" vì parent là Supervisor cũ đã archive, và lời xin chỉ gửi một lần nên Lead không được xin lại. Thay đổi: plugin thôi xin checkpoint theo context (bỏ khoá `rotation`); `slp_checkpoint` chỉ dùng khi anh bảo giao vai (ví dụ sau reload, §7.4); Lead xoay thì parent là Supervisor hiện tại của feature.
- **Rev 5.32 (2026-12-16): đổi vendor từng vai qua lại.** Anh muốn hôm nay đưa vai sang Codex, sau này đưa lại Claude. Trước đây mỗi vai chỉ có một provider (`slp-<role>`); đổi `extends` khi agent cũ còn sống thì Paseo có lẽ mở lại agent cũ bằng vendor mới (source Paseo tháng 10 dựng client theo `extends` hiện tại, chưa kiểm trên bản đang chạy), và plugin cũng gắn env theo vendor hiện tại của vai. Supervisor sống lâu nên lúc nào đổi cũng có agent đang chạy. Thay đổi: (1) mỗi vai có thể thêm `slp-<role>-claude` và `slp-<role>-codex` bên cạnh `slp-<role>` (đuôi tên phải khớp `extends`), mỗi provider một agent profile; (2) `vendor.<role>` trong `~/.slp/config.json` chọn vendor cho agent **mới** (`null` = `slp-<role>` như cũ); (3) vendor của một agent lấy theo provider của chính nó, lúc tạo, lúc mở session và lúc chờ hết limit, nên agent cũ giữ vendor của nó; (4) review khác vendor kiểm theo vendor đã chọn; (5) Codex đọc `CLAUDE.md` khi thư mục không có `AGENTS.md` (`project_doc_fallback_filenames` trong `CODEX_HOME` của SLP); (6) prompt QA và Lead không còn giả định Claude (ảnh: `view_image` trên Codex). Supervisor do anh tạo trong Paseo: anh chọn profile của provider nào thì chạy vendor đó; `vendor.supervisor` chỉ áp cho Supervisor mà `slp_checkpoint` tạo. `review.task.model` là model của một vendor: đổi vendor reviewer thì đổi cả nó.
- **Rev 5.35 (2026-12-17): Lead chỉ thức khi cần phán đoán.** Nguồn: `research_notes/rev535-decisions.md`. Claude ở 90% hạn mức tuần, Lead chiếm khoảng 1/3 chi phí trong ngày. Phần lớn lần Lead thức là việc máy móc: "Tx committed" chỉ để mở reviewer (p7: 42 lần), kết quả review (fail khoảng 60%, Lead chủ yếu diễn đạt lại finding), plan viết lại toàn bộ 16–20 lần (1b6: 40KB → 139KB) để thêm vài file vào touchSet. Xem §6.13.
- **Rev 5.36 (2026-12-19): lỗi `uncommon` chỉ chặn khi mất dữ liệu.** Anh chọn 2026-12-19. Ở grasp p7 và huskit 1b6, `uncommon` (mạng chậm, retry, tab thứ hai) là 57% và 75% finding chặn; khoảng một nửa là race, và sửa race này đẻ race khác ở vòng sau (p7 T10: 9 vòng). Finding `blocking` có trigger `uncommon` phải kèm `loss`; không có thì xếp `outside_spec` (critical/high) hay `non_blocking`. Áp cho review task và review cuối (cùng `slp_review`). **Trần 3 review mỗi task** (anh: "tối đa 3 lần review là xong", 2026-12-19; p7 T10 fail 9 review, T7 8, 13/15 finding chặn của T10 là mới, phần lớn nằm trong code lần sửa trước thêm vào): từ review thứ 3 chỉ `still open` hoặc `[critical]` được chặn, còn lại thành open item; sau 3 review fail không có review thứ 4, Lead accept bằng `dismiss_review` hoặc đưa Supervisor. Xem bảng Fix round 3. **Pre-review thêm hai khía cạnh** (anh chọn 2026-12-19 sau khi so với `/pr-review-toolkit:review-pr`): lỗi bị nuốt hay giấu, và ca quan trọng chưa có test. Đặt ở pre-review vì nó không chặn: thêm khía cạnh vào review chặn thì tăng số vòng. **Trần final review và đường ngắn** (anh chọn 2026-12-20 sau bản đánh giá `reports/2026-12-19-slp-evaluation.md`: final review là 25% giờ máy, spec 25–83KB kể cả feature 3 task): (1) mỗi feature tối đa 2 final review fail; lần 2 chỉ chặn `still open` hay `[critical]`; sau lần 2 fail plugin từ chối lần 3, Supervisor hỏi anh ship kèm finding còn mở (Lead ghi `dismiss_review ["final"]` trích lời anh) hay dừng; chỉ đếm lần fail nên final review sau sửa QA vẫn chạy được. (2) `slp_brief track: "small"|"normal"` (mặc định normal, giữ tới khi brief khác đổi): small bỏ survey (`surveySkipped` = "small track"), không cần final review (QA và ship không đòi), plan tối đa 3 task (`small_track_size`). (3) `limits.specBytes` (small 12000, normal 50000): `slp_spec` từ chối spec lớn hơn, nhắc spec chỉ giữ hợp đồng hiện hành.
- Rev 5.16 (2026-12-01, sau lần chạy thật đầu tiên trên repo grasp: feature `p2-fetch-article`, 12/12 task accept, ship local tại `82190ec`; anh chốt qua brainstorm cùng ngày). Thước đo của rev này: giảm việc của anh tới mức thấp nhất, vì đó là mục tiêu của SLP (§1). Bằng chứng từ run P2:
  - Supervisor chỉ chạy được lệnh đọc. Cài gói, merge, chạy thật đều chờ anh, mà trong Paseo anh không mở được terminal.
  - Lead không có mạng: `pnpm add better-sqlite3@12.5.0 --offline` lỗi `ERR_PNPM_NO_OFFLINE_META`. Spec chỉ ghi được "chưa có trong store của máy" và đẩy việc cài gói sang anh; gói sau đó được commit thẳng lên `main`, không qua review.
  - Tab Supervisor có 93 khối tiếng Anh xen giữa lời Supervisor: 28 tin `[SLP from lead]` (khoảng 1.100 ký tự mỗi tin), 37 gói kiểm (khoảng 3.000, dài nhất 7.600), 28 tin `[SLP plugin]`.
  - Ba câu trả lời của anh bị kiểm quote từ chối và anh phải gõ lại, một câu sau 4 ngày; ba lần anh phải hỏi "cần tao làm gì".
  - Supervisor của P2 chạy ở `bypassPermissions` (anh đổi mode trong tab). Bash vẫn bị sandbox chặn, nên Bypass không bớt được việc; còn `Read` và `WebFetch` thì mất lớp chặn của plugin (§12, §13).

  Thay đổi:
  - **Supervisor làm việc host (§4 Supervisor làm việc host, §7.1, §8):**
    - Một sandbox cố định, gọi là sandbox host: ghi được checkout chính (trừ file được bảo vệ), cache gói của máy và thư mục tạm; mạng tới registry suy từ manifest của repo; không đọc được secret, `~/.slp`, `~/.paseo`; không localhost; không có lối ra khỏi sandbox.
    - Mode Paseo của Supervisor quyết định mức hỏi. Plugin thôi ép `modeId: "default"` cho Supervisor và đọc mode hiện tại ở mỗi permission request, nên anh đổi mode giữa chừng là có hiệu lực ngay.
    - Lệnh cần ra ngoài sandbox host (chạy thật cần API key, gọi domain lạ, cài global) đi qua tool mới `slp_host_run`: Paseo hiện popup ghi rõ lệnh (Bypass thì không hỏi), rồi chính plugin chạy lệnh trong một sandbox rộng vẫn chặn `~/.slp`, `~/.paseo` và localhost. Mỗi lần chạy ghi event `host_run`. Push và mở PR vẫn chỉ qua `slp_ship`: `slp_host_run` từ chối `git push` và `gh pr`, và sandbox rộng chặn đọc `~/.ssh`, `~/.config/gh`.
    - Giới hạn cứng ở mọi mode, kể cả Bypass, nằm ở hai lớp không phụ thuộc mode: sandbox của hệ điều hành cho Bash, và luật `permissions.deny` của Claude Code cho tool file và web. Lớp thứ hai cần vì ở Bypass Claude không gửi permission request, nên plugin không thấy gì, mà `Read`/`Write`/`Edit`/`WebFetch` không chạy trong sandbox hệ điều hành (H8, §11.5).
    - Supervisor chỉ làm việc host: dependency, file mẫu cấu hình, git local, chạy thật và chạy script. Code của feature luôn đi Lead → Peer → verify → review. Luật này nằm ở prompt; plugin ghi lại mọi lần Supervisor đổi nhánh base (`host_commit`), báo anh một dòng, báo Lead merge base, và in vào gói ship.
  - **Lead có mạng để tìm hiểu, ở mọi mode (§4):** `WebFetch` và `WebSearch` được plugin tự cho (tới localhost vẫn bị chặn); shell của Lead tới được registry; Lead ghi được `$TMPDIR` và cache gói. Lead vẫn không ghi được worktree và không đọc được các secret đã liệt kê ở §13 (file secret trong worktree và checkout chính, file credential mặc định, `sandbox.denyRead`). Lead không đi theo mode.
  - **Gói mới không cần anh (§6.2):** Lead chọn version trên registry, cài online trong bản sao ở `$TMPDIR` để làm đầy cache của máy, ghi gói và lệnh `setup` offline vào spec; Peer thêm gói bằng lệnh offline trong task của nó, nên lockfile đổi trên nhánh feature và qua verify, review như code khác. Không làm đầy cache được thì Supervisor commit gói lên base, thành một `host_commit`.
  - **Vai chạy nền không bao giờ chờ popup (§7.1 Chặn quyền):** request của Peer-impl và reviewer mà trước đây chờ anh (`WebFetch`, đọc ngoài project, tool lạ) bị từ chối ngay, kèm lời nhắn hỏi Lead bằng `slp_ask`. Peer-impl vẫn không có mạng (rev 5.14, M-13).
  - **MCP do anh cho phép (§4, §8):** `mcp.allow` trong `~/.slp/config.json`, mỗi vai `lead`, `supervisor` một nhóm định nghĩa server, mặc định rỗng. Plugin gắn chúng lúc tạo agent và tự cho tool của chúng. Peer và reviewer không bao giờ có MCP ngoài `slp`; server tên `paseo` hay `slp` trong danh sách làm việc tạo agent fail.
  - **Ngôn ngữ (§6):** Supervisor và Lead nhắn nhau bằng ngôn ngữ của anh; Lead viết theo ngôn ngữ Supervisor dùng khi nhắn nó. Lead với Peer và reviewer, task brief, report, và các file brief, spec, plan giữ tiếng Anh (anh chốt).
  - **Gập tin máy (§7.1 Gập tin router):** phần client của plugin gập mỗi tin router gửi thành một dòng (`Lead · <slug>`, `Watch #12 · <slug>`, `Plugin · <đầu câu của tin>`; nhãn chỉ ghi người gửi, thêm `+N` khi một lần gửi gộp nhiều tin), bấm để mở nguyên văn. Chỉ đổi cách hiển thị; tin anh gõ không bao giờ bị gập. Không gập được thì làm luôn cách dự phòng, không hỏi anh: gói kiểm chỉ gửi phần đổi so với gói trước.
  - **Kiểm câu duyệt bớt bắt gõ lại (§7.6):** thêm đại từ (`tao`, `tôi`…) vào từ đệm; câu trích một ký tự (`B`) hợp lệ khi nó là toàn bộ tin; Supervisor mở item trong plugin rồi mới hỏi anh; mỗi tin Supervisor gửi anh kết thúc bằng một dòng nêu việc của anh. Phần lõi giữ nguyên.
  - **`.env.example`, `.env.sample`, `.env.template` commit được** (§7.1 Commit thay Peer): mẫu `.env*` cũ loại cả file mẫu không chứa bí mật.
  - Hướng bị loại:
    - Sandbox đổi theo mode: plugin chỉ đặt sandbox lúc tạo agent, hook `session_open` chỉ đổi env (§12). Cho Supervisor một lối ra khỏi sandbox rồi chuyển Bypass giữa chừng thì Claude ra ngoài sandbox mà không ai hỏi, chạm được `~/.slp`, tức giả được lời duyệt.
    - Mục "Host access" trong spec (domain duyệt cùng spec): cần đổi sandbox sau khi agent đã tạo.
    - Lead đi theo mode (Bypass mở mọi domain cho shell của Lead): `WebFetch` đủ cho việc đọc docs.
    - Nạp mọi MCP của anh khi ở Bypass: server stdio chạy ngoài sandbox, server có tool ghi (github, supabase) vòng qua cổng ship.
    - Spec viết tiếng Việt: mọi vai đọc file nhiều lần, tiếng Việt tốn 1,5–2 lần token, và Lead phải dịch lại khi giao task.
  - Từ chối mới, theo luật rev 5.14: không cái nào chặn anh. Request của vai chạy nền đổi từ popup sang từ chối (lý do: popup ở tab chạy nền không ai thấy, task đứng im tới khi gói kiểm phát hiện). Server `paseo` hay `slp` trong `mcp.allow` làm tạo agent fail (lý do bảo mật, §7 luật chung). `slp_host_run` từ chối push và PR (giữ cổng ship, luật có từ đầu: agent SLP không tự push). Mọi chỗ khác là nới.
  - **Đã chạy thử** trên clone của grasp dưới `$HOME` (spike ngày 2026-12-01 và thử trực tiếp qua Paseo 0.18.1), kết quả từng giả thuyết ở §11.5. Hướng lùi đã dùng: không (H1 và H8 đúng; H9 đúng nên bỏ qua hướng lùi gập tin). Smoke trọn feature (cuối §11.5) chưa chạy.
- Rev 5.15 (2026-11-22, smoke rev 5.14 trên hai clone của grasp; bằng chứng ở [`docs/research/smoke-2026-11-22-rev514.md`](../../research/smoke-2026-11-22-rev514.md)). Local mode, agent `closed` sau khi tắt/mở Paseo, "đã push, PR chưa mở" và `sentAt` đều chạy đúng live. Sửa năm lỗi run đó tìm ra:
  - **Agent crash (S1):** runtime chết (ví dụ app-server Codex bị kill) để agent ở `error`, không phải `closed`. Router trước đây chỉ giao cho `idle`/`closed`, nên lời nhắc nằm mãi trong hàng đợi và feature đứng im không ai biết. Giờ router giao cho agent `error` như agent `closed`: tin tới khởi động lại runtime (đã thử live trên Paseo 0.12); giao lỗi thì retire và báo cha. Turn kết thúc `failed` được ghi `ops turn_failed`; turn lỗi của Lead báo Supervisor (§7.1, §7.4, §9).
  - **Tắt Paseo (S2):** daemon tắt thì mọi agent nhận `agent.closed` mà plugin không hỏi được daemon. Plugin vẫn ghi `ops agent_closed` (`resumable: null`) nhưng không báo vai cha nữa; đối soát lúc khởi động kiểm từng agent (§7.4).
  - **Ship không PR (S3):** với `ship.openPr: true`, đã push mà PR không mở được (remote không ở GitHub) và anh quyết bỏ PR thì trước đây không tool nào đóng được feature. Giờ `slp_ship` có `without_pr: true`: chỉ nhận khi gói mới nhất đã có `pushed` và gói hứa PR, kèm lời anh gửi **sau** lúc push (không cần là câu "yes" thuần, vì nhánh đã ra ngoài và quyết định này chỉ đóng feature). Ghi `human_decision ship_without_pr` rồi `shipped` (`pr: null`, `withoutPr: true`) (§6.7).
  - **Lời nhắc cũ (S4):** lời nhắc "kết thúc turn mà chưa report/review" mang key; report được commit hoặc review được chốt thì lời nhắc chưa gửi bị bỏ (§7.1).
  - **Feature không còn agent (S5):** feature không còn định danh sống nào thì nhịp 30 giây không nhắc challenge cho nó, và bỏ các tin đang chờ gửi tới nó một lần, ghi `ops messages_dropped`. Supervisor nhận lại feature thì đọc state, không cần các tin đó (§7.1).
  - Không có từ chối mới ngoài `without_pr` dùng sai chỗ (chưa push, hoặc gói không hứa PR).
- Rev 5.14 (2026-11-21, nhóm 1 của audit ngày 2026-11-21 và bảng cổng [`docs/research/gates-inventory-2026-10-26.md`](../../research/gates-inventory-2026-10-26.md): những thứ phải xong trước lần chạy đầu trên repo thật). Luật chọn hướng sửa: một từ chối mới phải có lý do bảo mật hoặc một lần kẹt đã thấy ở run thật; còn lại thì ghi event, báo đúng vai, hoặc hiện thêm trong tin.
  - **Local mode (cổng A6, E3, E5):** repo không có remote `ship.remote` vẫn được nhận. Base của feature là nhánh đang checkout ở checkout chính. `slp_ship` để `feat/<slug>` lại trong repo, ghi `shipped` với `pushed: false`; dòng "On approval" của gói ship nói đúng như vậy (§6.7, §7.4).
  - **`ship.openPr` mặc định `"auto"` (cổng E4) và event `pushed` (H-4):** auto chỉ mở PR khi remote nằm trên GitHub và `gh auth status` đạt; không thì chỉ push và nói rõ trong "On approval". Push xong là ghi `pushed` ngay; digest hiện "đã push, PR chưa mở" thay cho "chờ anh duyệt ship"; `slp_ship` gọi lại chỉ làm phần còn thiếu. `slp_ship` không bao giờ làm nhiều hơn dòng "On approval" anh đã duyệt (§5.2, §5.3, §5.4, §6.6, §6.7, §8).
  - **Fetch lỗi không chặn Lead (cổng E6):** dùng ref remote-tracking đang có và kèm cảnh báo trong kết quả `slp_spawn` và trong tin trình spec (§7.4).
  - **Runtime bị Paseo đóng vì rảnh (M-26):** agent `closed` mà daemon còn biết và còn phiên lưu thì giữ định danh, và router vẫn giao tin cho nó. **Chưa chạy live**: máy đang ở Paseo 0.12.0, việc tự đóng có từ 0.14 (§7.1, §7.4, §9, §13).
  - **Lời duyệt spec gắn với bản anh đã thấy (H-1):** câu duyệt có số version thì số đó phải khớp spec đang duyệt; kết quả `slp_human_decision approve_spec` nêu version; `slp_spec` đồng bộ tin của anh trước khi ghi; `human_message` giữ giờ gửi của item timeline và phép so "sau event" dùng giờ đó (§5.2, §6.2, §7.6).
  - **Review pass đến sau không che review fail trên cùng commit (H-3):** review đã chốt còn phát hiện chặn thì task chưa accept được, trừ khi Lead ghi ruling gạt review đó (§5.2, §5.3).
  - **Lỗi sau turn của Peer tới đúng vai, đúng lý do (M-8, M-18):** lỗi của bước commit + verify được ghi `ops` và báo Lead cùng Peer; tin "Verify failed" nêu lý do thật (exit code, hết giờ sau N giây, verify đổi file tracked) (§5.2, §7.1, §9).
  - **Mặc định sandbox an toàn hơn (M-13):** `sandbox.claudeAllowedDomains` mặc định rỗng; `sandbox.denyRead` mặc định thêm `~/.npmrc`, `~/.pypirc`, `~/.ssh`, `~/.aws`, `~/.config/gh` (§4, §8, §13).
  - Chỗ phải chọn giữa từ chối và không từ chối:
    - Local mode, `openPr` auto, fetch lỗi, runtime bị đóng, lỗi sau turn: đều chọn hướng không từ chối (chạy tiếp, ghi event, nói rõ trong tin).
    - H-1: giữ một từ chối mới, "câu duyệt nêu v1 nhưng spec đang duyệt là v2". Lý do: duyệt spec là một trong hai cổng của anh, và lệnh `setup`/`verify` của bản được duyệt sẽ do plugin chạy. Câu duyệt không nêu version thì vẫn qua như cũ; kết quả tool nói rõ bản nào vừa được duyệt. Hướng "tool nhận version do Supervisor khai" bị loại, vì đó là lời khai của model.
    - H-3: audit nêu hai hướng, từ chối accept hoặc chỉ liệt kê review bị đè trong gói ship. Chọn hướng chặn accept, vì "review sạch" là điều kiện có sẵn của `slp_accept` (D9), đây không phải cổng mới mà là sửa cổng cũ cho đúng nghĩa. Lối ra không cần commit mới: Lead ghi `slp_rule` có `dismiss_review`, ruling đó hiện trong gói ship.
    - `ship.openPr: "auto"` mà `gh pr create` lỗi sau khi push: vẫn ghi `shipped` (PR trống, kèm lỗi) và nói rõ trong kết quả, vì auto nghĩa là "mở PR nếu được". `ship.openPr: true` thì lỗi `gh` vẫn là lỗi, state dừng ở `pushed`.
  - Sửa sau review nhánh (2026-11-21):
    - `slp_ship` gọi lại chỉ bỏ qua bước kiểm câu duyệt khi đã có thứ ra ngoài cho gói này (event `pushed`) hoặc gói không push. Push lỗi và chưa có gì lên remote thì kiểm lại câu duyệt như lần đầu, nên một câu rút lại ("khoan, đừng ship nữa") vẫn chặn được (§6.7).
    - Agent `closed` được giữ lại thì vai cha được báo một dòng: runtime đã đóng, tin kế tiếp sẽ mở lại, và làm gì nếu không mở lại được. Giao tin cho agent `closed` mà lỗi thì plugin retire agent đó (báo cha là đã mất) thay vì thử lại mãi. Lý do: trên Paseo 0.12, Peer chết vẫn có thể còn `persistence`, và người đóng một Peer để dừng nó thì không được mở lại trong im lặng (§7.4).
    - Đã push mà PR chưa mở thì có lời nhắc riêng cho Supervisor ("gọi lại `slp_ship`"), hiện trong gói kiểm, không hỏi anh duyệt lại (§6.6).
    - Câu duyệt chỉ có số version khi có tiền tố `v` hoặc số đứng ngay sau "spec", "bản", "version"; "ok 100%" không còn bị coi là "v100" (§7.6).
    - `slp_rule.dismiss_review` chỉ nhận task của plan hiện tại đang có review fail đã chốt trên commit hiện tại; id khác là lỗi nhập, kèm danh sách id hợp lệ. Đây là kiểm đầu vào của một tham số mới, không phải cổng mới (§5.3).

**Core mechanism:** mỗi ý tưởng anh mở một Supervisor → Supervisor brainstorm với anh (rev 5.18: gọi Lead khảo sát repo ngay sau brief v1, anh chọn hướng từ bảng dựng trên khảo sát; câu khó thì gọi Lead vào tham vấn; hai agent và anh tranh luận) → Lead viết spec từ bản ghi brainstorm (anh duyệt) và plan (Supervisor duyệt) → Lead giao từng task cho Peer-impl trong worktree riêng → mọi tin nhắn, báo cáo, challenge đi qua tool MCP của plugin `slp`; plugin kiểm quyền, ghi log append-only ngoài repo, commit thay Peer, chạy verify, tự resume khi dính limit, mỗi 15 phút gửi Supervisor một gói kiểm → Supervisor gom ship, anh duyệt đúng commit hash → push + PR → anh merge.

**Decisions:**
- Supervisor là agent Paseo độc lập, đầu mối chính của anh; lo cả vận hành lẫn tiền đề/mục tiêu.
- Plugin chủ yếu chạy trên server (cảm biến + tay chân + người gác cổng); phần client chỉ dùng để đánh thức timer và cho view trace; phán đoán để cho agent (rev 5.9).
- 1 Supervisor + 1 Lead / feature, nhiều feature song song, tối đa `limits.peersPerFeature` Peer-impl chạy cùng lúc trong mỗi feature (rev 5.27, §6.10). Supervisor đọc được digest của feature khác (chỉ đọc). Contract chung: feature được duyệt plan trước giữ contract; không xếp được thì hỏi anh.
- Giám sát: mỗi 15 phút plugin gửi Supervisor một gói kiểm do plugin dựng (không phải transcript); Supervisor phán ổn / theo dõi / can thiệp; can thiệp Peer luôn đi qua Lead.
- Anh giữ: brainstorm (bước kỹ nhất), spec, ship (theo commit hash), merge, mọi đổi goal/cost/tiền đề. Không có cổng brief (rev 5.9).
- State nằm ở `~/.slp/<project>/`, plugin là writer duy nhất.
- Feedback ngược lên là quyền có cổng bằng chứng (challenge), cộng kênh hỏi không chặn (`slp_ask`).
- Peer-impl = Claude; Peer-review = Codex (rev 5.17: không vai nào có sandbox, §4). Model mặc định: Supervisor và Lead Opus 5.5, Peer-impl Sonnet 5.5, Peer-review `gpt-6-astra`; đặt trong agent profile, đổi một chỗ (§8).
- Peer không commit; plugin commit thay Peer (hook tắt). Rev 5.17: plugin chạy verify bằng shell thường trong worktree, không còn sandbox; các cổng chỉ bắt nhầm lẫn, không chặn agent cố ý (§13).

**System impact:**
- Anh làm việc trong Paseo app (desktop/mobile), không trong Claude app, cho các feature chạy SLP.
- Mỗi ý tưởng anh mở một Supervisor mới (profile `slp-supervisor`, workspace thư mục gốc của project), nên mỗi feature có một tab Supervisor riêng. Khi feature đang chạy, tab đó nhận tối đa 4 lượt kiểm mỗi giờ; lượt ổn chỉ một dòng.
- Mỗi Lead, Peer, reviewer chạy trong một worktree do plugin tạo (`~/.slp-worktrees/<project>/<branch>`, hook tắt), gắn với một workspace `directory` thuộc **project của repo** (`projectId`). Sidebar chỉ có thêm một dòng `[Lead] <slug>` mỗi feature, nằm dưới project. Workspace của Peer và reviewer chạy nền (`background`), không hiện trong sidebar. Khi task xong, plugin archive agent và workspace rồi gỡ worktree, giữ branch (rev 5.9).
- Rev 5.17 (thay rev 5.9): Lead, Peer-impl và reviewer chạy Bypass, không bao giờ hiện popup. Chỉ Supervisor hỏi anh, theo mode anh chọn; popup đó là của Claude, plugin không thêm luật.
- Rev 5.16: mode anh chọn cho tab Supervisor (Plan, Always Ask, Accept File Edits, Auto, Bypass) quyết định Supervisor hỏi anh tới đâu khi làm việc host trong checkout chính: cài gói, sửa file mẫu cấu hình, commit và merge local, chạy thật. Anh không phải mở terminal cho các việc đó. Rev 5.17: không còn `slp_host_run`; mọi lệnh host chạy thẳng trong shell của Supervisor. Nhánh feature chỉ push qua cổng ship; ở remote mode Supervisor tự push nhánh base sau khi anh đồng ý một dòng.
- Rev 5.17 (thay rev 5.16): mọi agent có mạng, kể cả localhost; Lead đọc web và registry mà không hỏi anh.
- Rev 5.16: tin router gửi (`[SLP …]`) hiện thành một dòng gập trong mọi tab; Lead và Supervisor nhắn nhau bằng ngôn ngữ của anh.
- Thay đổi ở thư mục hook (`.husky/`, `.githooks/`, `core.hooksPath`), `paseo.json` và setting agent trong repo (`.claude/`, `.codex/`, `.mcp.json`) không bao giờ được plugin commit; muốn đổi thì anh làm tay.
- Agent SLP không nhận hook, MCP server, plugin, connector claude.ai và CLAUDE.md toàn cục của anh; chỉ có Superpowers và MCP `slp` (rev 5.9: không còn MCP `paseo`). CLAUDE.md của repo vẫn được đọc. Rev 5.16: Lead và Supervisor có thêm các server anh khai trong `mcp.allow` (§8).
- Daemon Paseo bật `pluginsEnabled` (code không sandbox chạy trên máy anh) — chỉ bật khi anh đồng ý ở bước triển khai.
- `~/.paseo/config.json` thêm 4 provider ID theo vai, cả bốn tắt hẳn Paseo tools (`paseoTools.enabled: false`). Nếu provider `slp-*` nào còn bật thì plugin không tạo agent SLP (rev 5.9).
- Thêm thư mục `~/.slp/`. Repo của project không chứa file SLP nào.
- Rev 5.11: không phải khai project. Tạo Supervisor trong checkout chính của một repo có remote là SLP nhận repo đó (rev 5.14: không có remote cũng nhận, chạy local mode); lệnh kiểm trước ship nằm trong spec anh duyệt.
- Push nhánh feature và PR chỉ qua cổng ship. Rev 5.17: đây chỉ là luật prompt, plugin không từ chối `git push`/`gh pr` nữa; agent cố ý vẫn push được (§13). Ngoại lệ: Supervisor push nhánh base ở remote mode sau một câu đồng ý của anh.
- Commit trên branch task do plugin tạo (author = identity git của anh, trailer `SLP-Task`, `SLP-Agent`); git hook của repo không chạy lúc commit mà chạy như một phần của verify (rev 5.17: không sandbox).

## 1. Mục tiêu

Anh đang là "keo người" của một pipeline nhiều agent. Số liệu một tháng (2026-09-21 → 10-20, 154 session):

| Toil | Số liệu |
|---|---|
| Duyệt suông ("đồng ý", "A", "commit", "ok viết plan đi") | 516 prompt ≤ 15 ký tự (19%) |
| Hỏi tiến độ / treo ("còn chạy không", "sao dừng") | 23 prompt / 15 session |
| Dừng vì usage/rate limit | 33 lần + 16 lần "Try again" + 7 lần "hit limit… continue" |
| Claim "xong" sai, chẩn đoán sai | ~25 ca rõ |
| Rào scope trước ("chỉ brainstorm", "đừng push") | ~49 session |
| Lẫn worktree / branch, commit nhầm chỗ | nhiều lần |
| Merge main → resolve conflict | ~40 prompt gần như giống hệt / 22 session |
| Compaction | 394 (228 gõ tay) |

Và một ca tiền đề sai kéo dài: Owner Assistant (huskit) mất 8–12 ngày từ bằng chứng ngược (09-25) tới quyết định đổi (10-08/09), xoá ~15k dòng — vì giả thuyết P3/P4 bị chép tiếp thành ràng buộc.

Harness này phải:
1. **Thay anh làm Supervisor**: anh dồn sức vào brainstorm, duyệt 2 cổng (spec, ship), trả lời leo thang thật. Popup permission cho lệnh shell trong sandbox không tính là việc của anh (rev 5.9). Rev 5.16: việc host (cài gói, merge local, chạy thật) cũng không; anh chọn mức hỏi bằng mode của Paseo, và không phải mở terminal.
2. **Giữ SLP**: một owner mỗi scope; quyền chất vấn tách quyền sửa; chất vấn có bằng chứng; đổi hướng đi qua shared state của Lead; goal/cost/tiền đề về tay anh.
3. **Cưỡng chế bằng cơ chế** (plugin, provider policy), không chỉ bằng prompt. Rev 5.17: cơ chế giữ quy trình (state, router, cổng, verify, commit thay Peer), không giữ agent: không còn sandbox, và luật của vai là prompt (§13).
4. **Tự chứng minh giá trị**: mỗi cơ chế đo được, tắt được.

Không gắn với project nào. Lần chạy đầu: một project mới, anh định nghĩa sau.

## 2. Quyết định đã chốt

| Chủ đề | Chọn | Lý do |
|---|---|---|
| Nền | Paseo 0.10.x, làm việc trong Paseo app | Tác giả SLP chạy trên Paseo; chỉ agent Paseo mới có plugin hook, heartbeat, thông báo |
| Supervisor | Agent LLM độc lập, lo cả vận hành (A) và tiền đề/mục tiêu (B); phần máy móc do plugin làm hộ | Anh muốn Supervisor thay anh; "cheapen mechanics, never judgment" |
| Tương tác của anh | Chủ yếu brainstorm với Supervisor. Câu khó thì Supervisor gọi Lead vào cùng nghĩ, và anh tranh luận thẳng với Lead được. Thỉnh thoảng anh nhắn Peer | Đổi hướng ở Lead/Peer phải được ghi vào state. Brainstorm kỹ là chỗ duy nhất ý anh vào hệ thống; từ spec trở đi agent chỉ làm theo cái đã chốt (rev 5.9) |
| Khảo sát trước khi chọn hướng (rev 5.18) | Supervisor ghi brief v1 (goal, vì sao, lời anh nguyên văn) rồi gọi Lead khảo sát ngay. Lead chỉ nhận yêu cầu và goal, đọc repo và tài liệu kiến trúc, nộp `slp_survey` (trường cố định, 2–3 phương án `O#`, một cái nhỏ nhất). Anh chọn từ một bảng; chỉ `unknowns` làm đổi phương án đúng thành câu hỏi, chốt bằng chính câu chọn. Spec theo phương án đã chọn; plan vượt 1,5× cỡ ước thì cảnh báo `size_over_estimate`. Thay đổi mà Supervisor chỉ được tính cục bộ từ repo thì bỏ qua (`survey_skipped`, §6.1) | AC-641: bản chỉ OneDrive, rồi bản làm lại xây thừa (19 task, store, job). Anh: "mình chỉ đang làm như 1 staff engineer code". Báo cáo: lời dặn văn xuôi yếu, trường cố định có người kiểm thì có tác dụng |
| Cổng của anh | Spec (điểm kết của brainstorm) và ship (theo commit hash); merge do anh quyết. **Không có cổng brief** (rev 5.9). Rev 5.16: ở local mode, Supervisor thực hiện merge `feat/<slug>` vào base sau ship như một việc host, theo mode anh chọn; PR trên remote vẫn do anh merge | Smoke T21: phỏng vấn nông (1–2 câu, Supervisor tự chọn D2/D3), Lead không chất vấn brief, còn câu "duyệt" spec không bắt được gì (mâu thuẫn trong spec là reviewer tìm ra). Vì vậy dồn công chú ý vào một buổi brainstorm kỹ. Supervisor duyệt plan trở xuống |
| Ship | Gom một lần cuối feature: diff tóm tắt, bằng chứng chạy lại trên đúng commit, rulings, giả thuyết còn mở | Một lần duyệt có bằng chứng thay cho nhiều "commit"/"ok" |
| Nghiệm thu feature (rev 5.17) | Trước gói ship, QA kiểm feature chạy end-to-end đúng spec đã duyệt trên app thật tại HEAD, như người dùng: hết bảng `## Examples` rồi mọi điều khác spec nói; Supervisor đọc kết quả, điểm fail về Lead sửa (§6.8) | Test xanh không chứng minh feature đúng ý anh: test do Peer viết, Lead tự nghiệm thu. Trước rev 5.17 người kiểm thật là anh, sau ship |
| Kiến trúc | Plugin chủ yếu server + file state + prompt theo vai. Rev 5.9: thêm phần client nhỏ (RPC "wake" cho timer; view trace theo spec riêng) | Phương án 2/3. T21: timer chết sau reload khi không có hook nào, và anh không lần ra một feature qua cả chục tab |
| Số Supervisor | 1 / feature: anh mở một Supervisor cho mỗi ý tưởng; nó gắn với feature từ brief v1 và chỉ tạo một Lead. Đọc digest feature khác (chỉ đọc). Contract chung: plan duyệt trước giữ contract (§7.1 Giữ contract); không xếp được thì hỏi anh. Xoay vòng khi context đầy | Một Supervisor chung cho cả project trộn chat của anh với sự kiện của mọi feature; một câu "duyệt" khớp mọi cổng đang chờ (kiểm quote chỉ lọc theo agent và thời gian); phỏng vấn của nhiều feature dồn vào một context. Phần thật sự xuyên feature (so touch set, chủ contract) plugin làm được |
| Giám sát | Mỗi `watch.intervalMinutes` (15) plugin gửi Supervisor một gói kiểm về Lead và Peer của feature; Supervisor phán ổn / theo dõi / can thiệp (§7.7) | Anh đã gặp agent quay vòng/overthink và đi sai hướng, phát hiện muộn; phán đoán để Supervisor, plugin chỉ gom số liệu |
| Song song | Nhiều feature song song (mỗi feature 1 Lead, 1 worktree); tối đa `limits.peersPerFeature` Peer-impl cùng lúc trong feature (rev 5.27, §6.10) | Scope tách rời thật mới song song |
| State | `~/.slp/<project>/`, append-only JSONL, plugin là writer duy nhất | Bền qua run; không để dấu vết trong repo |
| Feedback ngược | Challenge có bằng chứng ở mọi tầng + `slp_ask` không chặn | Lõi khác biệt của SLP |
| Pilot | Project mới, anh định nghĩa sau; **không làm replay** | Anh chốt |
| Model | Supervisor `claude-opus-5-5` `high`, Lead `claude-opus-5-5` `xhigh`, Peer-impl `claude-sonnet-5-5` `high`, Peer-review `gpt-6-astra` `xhigh`, QA `claude-opus-5-5` `high` (rev 5.17), đặt trong Paseo agent profile của từng vai (§8). Rev 5.19: reviewer từng task dùng `review.task` khi anh đặt (model nhẹ), profile Peer-review dành cho review cuối cả feature. Lead nâng model cho từng task trong danh sách anh cho phép (`models.allowed`), Supervisor duyệt khi duyệt plan | Plan sai thì mọi Peer làm sai theo, nên Lead mạnh nhất; Supervisor duyệt plan nên không yếu hơn Lead; Peer là vai đông nhất và có verify + review kiểm sau; reviewer là chốt độc lập duy nhất trước accept. Anh đổi model một chỗ |
| Vendor | Supervisor, Lead, Peer-impl = Claude; Peer-review = Codex; QA = Claude (rev 5.17). Đổi được qua `extends`; ràng buộc: reviewer khác vendor với implementer. Rev 5.9: anh chọn giữ reviewer Codex cho pilot trên repo của anh (T21 dòng 19, phương án c). Rev 5.17: reviewer Codex chạy full access, không chặn đọc | Review độc lập là lý do duy nhất còn lại. Trước rev 5.17, lý do còn gồm sandbox của từng vendor (S3, S10a, T21); rev 5.17 bỏ mọi sandbox (§4) |
| Commit | Peer không commit; plugin commit thay Peer lúc `slp_report`, luôn tắt hook | Plugin biết chắc commit hash để verify/review/merge, và bộ lọc commit loại file secret, file được bảo vệ. Trước rev 5.17 sandbox còn giữ `.git` chỉ đọc (Codex cố ý, S9); rev 5.17: "Peer không commit" là luật prompt; Peer tự commit thì plugin vẫn lọc lịch sử first-parent `tip..HEAD` (tip = commit đã ghi cuối của task, chưa có thì BASE; §7.1 Commit thay Peer) |
| Chạy code của Peer | Rev 5.17: plugin chạy verify và hook của repo qua `sandbox.runner`, mặc định là shell thường trong worktree, có mạng và localhost, có timeout; verify đổi file tracked thì không xanh. Rev 5.9–5.16: trong `codex sandbox -P slp-verify` | Test cần dev server, Playwright, mạng. Hook/test do Peer sửa chạy với toàn quyền của anh (S10): anh chấp nhận rủi ro này ở rev 5.17 (§13) |
| Worktree | Plugin tạo (`git worktree add`, hook tắt) dưới `~/.slp-worktrees`, rồi `workspaces.create({ source: { kind: "directory", path, projectId } })` và tạo agent trong workspace đó (rev 5.2). Rev 5.9: `projectId` là project của repo; Peer và reviewer thêm `background: true` | Có `parent` mà không có workspace thì Paseo ghi đè `cwd` của con bằng `cwd` của cha; worktree do Paseo tạo thì Paseo chạy `worktree.setup`, `teardown` và hook `post-checkout` của repo ngoài sandbox. Không có `projectId` thì Paseo tạo một project mới cho mỗi đường dẫn worktree, và project đó còn lại sau khi archive (T21: 6 project rác cho 2 feature, mỗi feature 1 task) |
| Việc host (rev 5.16, rev 5.17) | Supervisor tự làm việc host trong checkout chính (dependency, file mẫu cấu hình, git local, chạy thật), thẳng trong shell của mình; mode Paseo của tab Supervisor quyết định mức hỏi. Rev 5.17: không sandbox host, không `slp_host_run`; ở remote mode Supervisor push nhánh base sau một câu đồng ý của anh. Code của feature vẫn chỉ đi Lead → Peer → verify → review | Run P2: anh phải tự cài gói, merge và chạy thật, mà Paseo không có terminal cho anh. Mode là chỗ chỉnh duy nhất anh đã quen |
| Mô hình tin cậy (rev 5.17) | Như `duongvm57/paseo-slp-plugin`: không sandbox hệ điều hành, không `permissions.deny`, mọi agent có mạng. Luật của vai nằm ở prompt; plugin giữ quy trình (state, router, 2 cổng, verify, commit thay Peer, worktree riêng) và từ chối shell gọi `paseo`, `mcp__paseo__*` | Anh: "tao chấp nhận rủi ro giống bản của duongvm57." 2 cổng chỉ bắt nhầm lẫn, không còn là ranh giới bảo mật (§13) |
| Git của plugin | Mọi lệnh tắt hook và fsmonitor, `--git-dir` lấy từ common dir của repo; không tin `<worktree>/.git`; không commit hook/`paseo.json`/setting agent (`.claude/`, `.codex/`, `.mcp.json`); plugin tự tạo worktree với hook tắt, ngoài `~/.paseo/worktrees`, nên Paseo không chạy setup/teardown/terminals của `paseo.json` hay hook `post-checkout` cho agent SLP (rev 5.2, §7) | Peer ghi được `<worktree>/.git` và nội dung commit; Paseo tự chạy `post-checkout` và `worktree.setup` của `paseo.json` khi tạo worktree, ngoài sandbox |

## 3. Phạm vi

**Trong v1:**
- Plugin Paseo `slp` (phần server với các thành phần ở §7; phần client có RPC "wake", rev 5.9, và rev 5.16 thêm phần gập tin router).
- 4 file prompt vai (Supervisor, Lead, Peer-impl, Peer-review); rev 5.17 thêm prompt QA.
- Mẫu provider ID cho `~/.paseo/config.json` và `~/.slp/config.json`.
- Format brief / spec / plan (§6).
- Unit test plugin, 2 kịch bản áp lực cho prompt Peer, các kiểm tra còn mở ở cuối §11.1.

**Để sau (cần số liệu pilot):** plugin tự cảnh báo theo ngưỡng (không chờ nhịp kiểm); agent "watcher" riêng nếu lượt kiểm làm rối tab Supervisor; một Supervisor nhìn toàn project hay xuyên project; Hub/Slack.

**Spec riêng (rev 5.9):** view trace trong app. Một view theo chuỗi feature → phase → task → lần thử → agent (bấm để mở), kèm quyết định của anh, commit, evidence và timeline đọc từ `events.jsonl`. Vì workspace của Peer chạy nền, view này là chỗ mở Peer khi cần. View có spec và cổng duyệt riêng, không nằm trong v1 này.

**Không làm:**
- Không sửa plugin Superpowers. Superpowers vẫn là lõi bằng chứng tầng code bên trong Lead/Peer (TDD, verification, review theo `BASE..HEAD`).
- Không cho Peer-impl vượt `limits.peersPerFeature` cùng sửa trong một feature, và không cho task đè touch set hay file đã đổi của task đang chạy (rev 5.27, §6.10).
- Không cho agent nhắn nhau ngoài router.
- Không replay lịch sử huskit.
- Không dùng SLP cho việc nhỏ, CRUD rời rạc, UI cần cảm nhận — những việc đó chạy như bình thường ngoài SLP.

## 4. Vai, quyền và cây agent

```
Anh ──brainstorm──► Supervisor A (1 / feature, anh mở cho mỗi ý tưởng, xoay vòng được)
  ╎ tranh luận / hỏi thẳng │ slp_spawn (đúng 1 Lead; rev 5.18: gọi ngay sau brief v1 để khảo sát; gọi được khi gặp câu khó, trước mọi cổng)
  ├╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌► Lead A (worktree feat/<slug>; khảo sát → tham vấn → spec → plan → điều phối)
  └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌► Peer     │ slp_spawn
                          ├─ Peer-impl (1 task / worktree con; tối đa limits.peersPerFeature cùng lúc, §6.10)
                          └─ Peer-review (worktree dùng-một-lần tại commit cần review)
Supervisor ──slp_qa──► QA (rev 5.17: worktree dùng-một-lần tại HEAD của feat/<slug>; kiểm end-to-end theo spec, bắt đầu từ bảng `## Examples`)
Anh ──chat──► Supervisor B → Lead B …, Supervisor C → Lead C … (song song)
Supervisor đọc digest của nhau (chỉ đọc); không nhắn nhau
```

| Vai | Sở hữu / tự quyết | Đẩy lên | Không được |
|---|---|---|---|
| **Anh** | Goal, ưu tiên, ngân sách; brainstorm; duyệt spec, ship; merge | — | — |
| **Supervisor** | Một feature: brainstorm với anh (§6.1), ghi bản ghi brainstorm (brief, không có cổng); rev 5.18: gọi Lead khảo sát ngay sau brief v1 (trừ thay đổi cục bộ có đường dẫn làm chứng), kiểm bằng chứng của khảo sát (yếu thì về Lead), dựng bảng so sánh, ghi phương án anh chọn (`chosen` cùng một D# nguồn `human`); câu khó thì gọi Lead vào tham vấn và đứng về phía ý anh trong tranh luận (trích lời anh); đối chiếu spec với bản ghi trước khi trình anh (rev 5.18: cả với phương án đã chọn, `affected` và cửa một chiều, §6.2); duyệt plan; xem touch set của feature khác (đọc digest); giám sát Lead và Peer qua nhịp kiểm (§7.7), gỡ kẹt qua Lead; phân loại leo thang; đọc kết quả kiểm bằng chứng trước ship; chạy QA nghiệm thu (`slp_qa`, rev 5.17, §6.8) và xử lý kết quả; chuẩn bị gói ship; `feature_record` | Đổi goal / cost / tiền đề brief–spec, thứ tự giữa các feature → anh | Sửa code của feature (rev 5.16: việc host thì được, xem "Supervisor làm việc host" dưới); push hay mở PR ngoài `slp_ship` (rev 5.17: trừ push nhánh base ở remote mode sau một câu đồng ý của anh); nhắn hay steer Peer (đi qua Lead); ghi vào feature khác; tự duyệt spec/ship thay anh; tự chốt thay anh một điểm đáng hỏi trong brainstorm (điểm tự chọn phải ghi "tự chọn") |
| **Lead** | Rev 5.18: khảo sát repo trước khi hướng được chọn, như một staff engineer nắm codebase (`slp_survey`, §6.1); tham vấn trong brainstorm khi được gọi: đọc repo, chạy thử, đề xuất hướng, phản biện có bằng chứng (đứng về phía tính khả thi); viết spec (khoá contract) và plan; sở hữu shared state của feature; chia scope; nhận/bác challenge mức plan bằng bằng chứng; ra ruling R#; integration, nghiệm thu; quyết định merge (plugin thực hiện merge vào `feat/<slug>` và merge main vào branch, hook tắt) | Challenge chạm brief/spec, vượt ngân sách → Supervisor | Sửa trong scope đang giao cho Peer; bỏ qua challenge; đổi D#/H#; tự chạy git commit/merge; tạo Peer trước khi spec và plan được duyệt |
| **Peer-impl** | Một task trong worktree riêng; phán đoán kỹ thuật trong scope (tên helper, vị trí file, call graph); TDD; tự chạy test | Đổi API chung, invariant, hành vi bên khác phụ thuộc → Lead | Ghi ngoài worktree; nhắn ai ngoài Lead; commit; push |
| **Peer-review** | Review theo contract; **chạy test** trên đúng commit; mỗi phát hiện dẫn `file:line` và lệnh chạy | Phát hiện, challenge → Lead | Sửa file tracked (plugin kiểm, §7) |
| **QA** (rev 5.17) | Kiểm feature chạy end-to-end đúng spec đã duyệt mới nhất, trên app thật tại HEAD của `feat/<slug>`, như người dùng: hết bảng `## Examples` rồi mọi điều khác spec nói; báo một lần, mỗi điểm kèm câu spec, việc đã làm, điều đã thấy và bằng chứng (§6.8) | Thiếu cấu hình hay dữ liệu để dựng app → Supervisor (`slp_ask`); mơ hồ lớn ghi `unclear` trong kết quả | Sửa file tracked (plugin kiểm); sửa code hay test cho pass; nhắn ai ngoài Supervisor |

**Thứ tự thẩm quyền:** quyết định của anh > brief > spec > plan > ruling. Spec ràng buộc Lead; brief ràng buộc spec.

**Một owner mỗi scope:** scope (task) có đúng một owner tới khi bàn giao rõ (`slp_spawn` giao, `slp_accept`/`slp_release` trả). Reviewer review đúng commit hash, không review "branch hiện tại".

**Anh nói thẳng với Lead/Peer:**
- Hỏi / đọc: không ghi gì.
- Mọi prompt tới Lead/Peer không do plugin gửi được plugin ghi `human_message` vào state và báo Lead (§7). Lead quyết đó có phải đổi hướng không; nếu có, Lead ghi quyết định và chia lại scope. Peer nhận lệnh vượt scope thì `slp_ask` Lead, không tự làm.

**Gắn vai vào cơ chế:**
- Mỗi vai là một provider ID riêng trong `~/.paseo/config.json` (§8). Hook nhận vai qua field `provider` (payload hook không có label) — đã kiểm: provider tuỳ chỉnh `slp-probe` hiện đúng tên trong `before agent.create`, `session_open`, `agent.created`.
- Mặc định vendor: Supervisor = Claude, Lead = Claude, Peer-impl = Claude, Peer-review = Codex, QA = Claude (rev 5.17). Đổi được qua `extends`; ràng buộc duy nhất là reviewer khác vendor với implementer của task đó.
- Model, thinking, mode của từng vai đặt trong Paseo agent profile cùng tên vai; giá trị mặc định ở §8. Lead được ghi `model:` cho từng task trong plan, chỉ trong `models.allowed` (§8); plugin từ chối `slp_spawn` với model ngoài danh sách.

**Rev 5.17: không vai nào chạy trong sandbox.** Rev 5.9–5.16 cho mọi vai chạy trong sandbox, cộng `permissions.deny`, registry suy từ manifest và danh sách lệnh chỉ đọc; tất cả đã bỏ (lịch sử ở đầu spec). Cột "Không được" ở bảng vai trên là luật prompt. Plugin giữ quy trình và vài lớp bắt nhầm lẫn (§7.1 Chặn quyền, Commit thay Peer), không giữ agent (§13).

| Vai | Mode | Ghi được | Mạng |
|---|---|---|---|
| Supervisor (Claude) | Mode anh chọn trong tab; plugin không ép | Mọi thứ user của anh ghi được; luật prompt: chỉ việc host trong checkout chính (dưới) | Mọi domain, kể cả localhost |
| Lead (Claude) | `bypassPermissions`, plugin ép lúc tạo | Mọi thứ; luật prompt theo bảng vai | Như trên |
| Peer-impl (Claude) | `bypassPermissions`, plugin ép lúc tạo | Mọi thứ; luật prompt: chỉ worktree của task, không commit, không push | Như trên |
| Peer-review (Codex) | Full access, approval `never` (không `sandbox_workspace_write`) | Mọi thứ; plugin kiểm không đổi file tracked (§7.1 Reviewer không sửa) | Như trên |
| QA (Claude) | `bypassPermissions`, plugin ép lúc tạo | Mọi thứ; luật prompt: không đổi file tracked (plugin kiểm, §6.8), bằng chứng trong thư mục bằng chứng | Như trên |

Vai nào `extends` Codex, trừ Supervisor, cũng chạy full access với approval `never`. Supervisor Codex giữ mode anh chọn, với `CODEX_HOME` riêng (`~/.slp/codex-home-supervisor`) không có dòng full access.

Vai Claude tạo với `sandbox.enabled: false`, không luật `permissions.deny` nào của SLP, env giữ nguyên (không xoá biến `*_KEY`…). Lead, Peer-impl, reviewer và QA không gửi permission request. Request của Peer-impl, reviewer hay QA mà vẫn tới plugin (ví dụ anh đổi mode của nó) bị từ chối ngay, kèm "ask the Lead with `slp_ask`" (QA: "ask the Supervisor"), vì popup ở tab chạy nền không ai thấy. Request của Lead tới anh như popup thường, trừ các lệnh plugin từ chối (§7.1 Chặn quyền).

**Supervisor làm việc host (rev 5.16; rev 5.17 bỏ sandbox host và `slp_host_run`).**
- Việc host gồm: dependency (manifest, lockfile); file mẫu cấu hình (`.env.example`…); git local trên checkout chính (commit lên base, merge `feat/<slug>` vào base sau ship ở local mode, dọn nhánh đã merge); chạy thật và chạy script của repo. Supervisor chạy chúng thẳng trong shell của mình. Code của feature không phải việc host: nó đi Lead → Peer → verify → review. Luật này nằm ở prompt Supervisor. Mode quyết định Supervisor có phải **hỏi** hay không; nó không đổi **vai** của Supervisor.
- Rev 5.17, remote mode: Supervisor push nhánh base lên `ship.remote` chỉ sau khi anh đồng ý một dòng. Nhánh feature và PR chỉ đi qua `slp_ship`. Cả hai là luật prompt; plugin không kiểm quote cho lần push này và không từ chối lệnh push nào. Remote từ chối lần push (ví dụ branch protection) thì Supervisor báo anh một dòng, kèm lệnh hay link PR để anh làm nốt; ngoài ra không gì đổi.
- Mode quyết định mức hỏi. Popup là của Claude Code; plugin không thêm luật theo mode:

  | Mode | Supervisor hỏi anh |
  |---|---|
  | Plan (`plan`) | Claude Code chỉ đọc; muốn làm việc host thì anh đổi mode |
  | Always Ask (`default`) | Mọi lệnh và lần sửa file Claude Code không tự cho. Claude Code tự cho lệnh Bash chỉ đọc đơn giản (H6, rev 5.16) |
  | Accept File Edits (`acceptEdits`) | Lệnh shell ngoài nhóm Claude Code tự cho. Sửa file và lệnh file như `rm -rf` trong thư mục làm việc thì Claude Code tự cho (đã kiểm 2026-12-01) |
  | Auto (`auto`) | Classifier của Claude quyết; lệnh nó tự duyệt không tới plugin (H5, rev 5.16) |
  | Bypass (`bypassPermissions`) | Không bao giờ |

  - Plugin chỉ thấy request Claude Code gửi, và ở đó chỉ từ chối shell gọi `paseo` và `mcp__paseo__*`; tool của `mcp.allow.supervisor` được tự cho. Mọi request khác, kể cả `git push` và `gh pr`, plugin để anh quyết trong app. Ở Auto và Bypass phần lớn lệnh không tới plugin, nên lớp này chỉ bắt nhầm lẫn ở mode còn hỏi.
- Giới hạn cứng ở mọi mode: rev 5.17 không còn. Rev 5.16 có hai lớp (sandbox host cho Bash, `permissions.deny` cho tool file và web), đã bỏ. Ở mọi mode Supervisor đọc được `~/.slp`, `~/.paseo`, key trong env và file secret, và gọi được daemon Paseo (§13).
- `host_commit`: mỗi lần Supervisor kết thúc turn, plugin so HEAD của nhánh base trong checkout chính với mốc đã ghi. Có đổi thì plugin:
  - ghi `host_commit` (các commit mới, file; giữ tối đa 10 commit và 10 file kèm "+N more", event giữ số đếm). Rev 5.17: ghi mọi commit của Supervisor trên nhánh base, kể cả commit nó đã push trong cùng turn. Không ghi commit tới bằng pull (người khác viết, đã có trên remote trước turn đó); nhánh base đổi chỉ vì pull thì không ghi gì, không báo ai. Cách nhận ra từng loại nằm trong plan. (Rev 5.16: ở remote mode bỏ mọi commit đã có trên `<remote>/<branch>`, nên commit push trong cùng turn bị sót);
  - báo Supervisor bằng lời trung lập: base đã đổi, các commit này không đi qua SLP; nếu là của Supervisor thì báo anh một dòng;
  - báo Lead merge base vào `feat/<slug>` (`slp_merge_main`);
  - thêm dòng "commit on <branch>: …" vào gói ship, mục "Supervisor on the host".
  - File được bảo vệ (hook, `paseo.json`, cấu hình agent), file secret và repo lồng nhau trong các commit đó được ghi vào `host_commit` (`flagged`), nêu tên trong tin cho Supervisor ("báo anh: các commit này đổi file được bảo vệ: …") và cho Lead, và mỗi file một dòng trong gói ship. Plugin không chặn `slp_merge_main` vì chúng.

  Merge `feat/<slug>` vào base sau ship cũng được ghi như vậy.
- Key trong env: key export ở shell của anh (`.zshrc`) đi vào env của mọi agent. Rev 5.17: plugin không xoá chúng nữa (rev 5.16 xoá `*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD` khỏi env của Supervisor và Lead) (§13).

**Lead tìm hiểu (rev 5.16; rev 5.17 mở hết).** Lead cần thông tin mới nhất trong brainstorm và lúc viết spec. Rev 5.17: Lead chạy Bypass và có mạng mọi domain, nên `WebFetch`, `WebSearch`, registry (`pnpm view`, `pip index versions`…) và `curl` đều chạy không hỏi. Cái giá: chữ cài cắm trong một trang web có thể điều khiển Lead, và Lead đọc, ghi, gửi đi được mọi thứ user của anh làm được, kể cả `~/.slp` và key (§13).

**MCP do anh cho phép (rev 5.16).**
- Plugin thêm các server trong `mcp.allow.lead` và `mcp.allow.supervisor` (§8) vào `mcpServers` của agent, cạnh `slp`. `permissions.ts` tự cho mọi tool `mcp__<server>__*` của server đã khai, cho Supervisor và Lead (rev 5.17 giữ nguyên).
- Peer-impl và reviewer không bao giờ có MCP ngoài `slp`. Server tên `paseo` hay `slp` trong `mcp.allow` làm việc tạo agent fail, kèm lỗi nêu tên server.
- Plugin không biết tool nào chỉ đọc, nên khai server nào là anh quyết. Nên khai server docs chạy remote qua http (context7, nia). Server stdio chạy trên máy anh với quyền của anh; server có tool ghi (github, supabase) vòng qua được cổng ship (§13).

**Cô lập runtime** (rev 5.7, S11). Paseo nạp setting `user`, `project`, `local` cho mọi agent Claude, và Codex đọc `~/.codex` của anh. Mặc định agent SLP vì vậy nhận hook, MCP server, plugin và connector claude.ai của anh, cùng hook và `.mcp.json` trong checkout. Hook và MCP server chạy **ngoài** sandbox: một `.claude/settings.json` do Peer viết sẽ chạy với toàn quyền ở session sau trong checkout đó, kể cả session của anh sau khi merge. Rev 5.17: không còn sandbox, nhưng phần cô lập này giữ nguyên, vì nó làm vai chạy đúng như thiết kế (không hook lạ, chỉ MCP đã khai), không phải để giam. Vì vậy:
- Vai Claude: plugin thêm cờ CLI qua `providerOptions.extraArgs` (`--setting-sources=` rỗng, `--strict-mcp-config`, `--plugin-dir <Superpowers>`), `additionalDirectories: [cwd]` (Supervisor thêm `~/.slp/<project>` để đọc bằng chứng QA và báo cáo không bật popup; không có CLAUDE.md ở đó) và env `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`. Kết quả: không hook, chỉ MCP `slp` (rev 5.9: `paseoTools.enabled: false` cho mọi vai; rev 5.16: cộng `mcp.allow` của Lead và Supervisor), CLAUDE.md của repo và Superpowers vẫn có; CLAUDE.md toàn cục của anh thì không (T21 dòng 26 đạt).
- Vai Codex: env `CODEX_HOME=~/.slp/codex-home`. Plugin ghi lại `config.toml` trước mỗi lần tạo: không MCP, không project trusted. Rev 5.9 thêm permission profile chặn đọc; rev 5.17 bỏ, `config.toml` có `sandbox_mode = "danger-full-access"` và `approval_policy = "never"`. Supervisor Codex dùng `~/.slp/codex-home-supervisor`, cùng cách ghi nhưng không có hai dòng đó. `auth.json` là symlink tới file của anh. Lúc chạy, Codex hoặc Paseo tự thêm `[projects."<repo>"] trust_level = "trusted"` (T21). Ghi lại file ở lần tạo sau là xoá dòng đó.
- `.claude/`, `.codex/`, `.mcp.json` là file được bảo vệ: không bao giờ vào commit của plugin. Rev 5.17: agent ghi được chúng (không còn luật từ chối `Write`/`Edit`, không còn sandbox chặn Bash); bộ lọc commit và cờ trong `host_commit` là lớp còn lại.
- Một chuỗi lệnh (rev 5.8): vai Claude bị bỏ tool `Agent`/`Task` (subagent có sẵn của Claude Code). Rev 5.10 (G1): bỏ thêm `AskUserQuestion`, vì Paseo biến nó thành một permission mà câu trả lời không phải tin nhắn, nên plugin không ghi được lời anh, và lời duyệt đi qua đó không qua được kiểm quote; vai hỏi anh bằng tin nhắn thường, có lựa chọn A/B/C ([smoke rev 5.10](../../research/smoke-2026-10-24-rev510.md)), và plugin từ chối tạo agent SLP có thinking `ultracode`. Mọi trợ giúp đi qua `slp_spawn`, nên trần writer, gói kiểm và quota vẫn đúng.

## 5. Shared state

```
~/.slp/
  config.json                    # §8, không bắt buộc (rev 5.11)
  projects.json                  # repo plugin đã nhận, plugin ghi (rev 5.11, §7.4)
  <project>/
    project.jsonl                # sự kiện cấp project: contract_claim / contract_release, ngân sách, feature_record
    watch.json                   # trạng thái nhịp kiểm từng feature (§7.7)
    features/<slug>/
      events.jsonl               # log append-only — nguồn sự thật duy nhất của feature
      checkpoint-supervisor.md  checkpoint-lead.md   # checkpoint xoay vòng mới nhất của từng vai
      brief.v<N>.md  survey.v<N>.md  spec.v<N>.md  plan.v<N>.md   # mỗi version là file mới; event ghi sha256 (survey: rev 5.18)
      digest.md                  # plugin sinh lại sau mỗi event, ≤ ~30 dòng
      reports/<task>-<n>.md      # báo cáo đầy đủ của Peer — plugin ghi từ nội dung `slp_report` (digest chỉ trích tóm tắt)
      qa/<n>/                    # bằng chứng của lần QA thứ n: ảnh, log, script, `result.json` (rev 5.17, §6.8)
```

### 5.1 Event

Mỗi dòng JSONL:

```json
{"seq": 42, "ts": "2026-10-21T10:00:00Z", "feature": "<slug>", "kind": "challenge",
 "id": "C3", "by_role": "peer-impl", "by_agent": "<paseo agent id>",
 "refs": ["T4", "D2"], "supersedes": null, "data": { } }
```

- `seq` tăng dần trong file; plugin cấp. Không sửa, không xoá dòng cũ.
- ID theo loại, đánh số tăng dần trong feature, không dùng lại: `D` decision, `H` hypothesis, `R` ruling, `C` challenge, `Q` câu hỏi `slp_ask`, `T` task (từ plan).
- Trạng thái **suy ra**, không lưu field status.

### 5.2 Loại event và ai được ghi

| `kind` | Ai ghi | Bắt buộc |
|---|---|---|
| `brief` (version + sha256) | Supervisor | Bản ghi brainstorm, không có cổng duyệt (rev 5.9): goal, success criteria kiểm được, hard constraints, D#/H#, các hướng đã cân nhắc kèm lý do chọn, phạm vi được chất vấn, ngân sách, non-goals. Brief v1 tạo feature (slug do Supervisor đặt, chưa tồn tại) và gắn Supervisor với nó; Supervisor đã có feature không tạo được feature thứ hai. Supervisor ghi brief v1 ngay khi đặt được slug, để gọi được Lead sớm. Rev 5.18: brief v1 mang `request` (lời anh nguyên văn) và `goal`, để Lead khảo sát ngay (§6.1); brief mang `survey_skipped` khi bỏ qua khảo sát, và `chosen: {survey, option}` (`option` là `O#`) khi anh đã chọn phương án. Rev 5.25: có thể mang `design: {round, direction}`, hướng anh chọn, và `design_skipped`, lý do anh bỏ bước design (một dòng). |
| `survey` (version + sha256; rev 5.18) | Lead (qua `slp_survey`) | Khảo sát repo trước khi hướng được chọn (§6.1). Doc `survey.v<N>.md` do plugin dựng từ đủ các trường của tool (§7.2); event mang version, sha256, mỗi phương án `O#`, `name`, `smallest`, `size`, cùng `recommend` và `onlyOption` nếu có. Plugin gửi bản dựng cho Supervisor. Mỗi lần gọi là một version mới. Rev 5.25: có thể mang `ui` (`none` | `existing` | `new`) và `uiBasis`. Rev 5.26: event mang thêm `gaps`: `[{id: "G#", text}]`, đánh số theo vị trí, chỉ khi lần gọi `slp_survey` có trường `concerns`; event ghi trước rev 5.26, hay từ một Lead còn schema cũ, không có trường này. |
| `premise` (D#/H# mới) | Supervisor (từ bản ghi brainstorm), Lead (từ spec) | H# phải có `verify_by` là phép đo có thể fail. Rev 5.9: `source` = `human` (anh chọn) / `supervisor` / `lead` (tự chọn), để lúc trình spec phần tự chọn hiện riêng. Chỉ Supervisor gắn được `human` (nó là vai hỏi anh); premise Lead thêm qua `slp_spec` luôn là `lead`, kể cả khi Lead ghi là anh đã xác nhận (rev 5.10, H2 smoke G1). Mọi premise chỉ ràng buộc Peer sau khi anh duyệt spec. Rev 5.10: `slp_brief` nhận **toàn bộ** premise bản ghi còn giữ, mỗi cái kèm `id` đã có (lấy từ kết quả `slp_brief` trước). Plugin giữ premise cũ khi `id` trỏ tới premise còn sống (chưa bị gạch) cùng loại và cùng tiêu đề; nếu không, plugin giữ premise còn sống có cùng loại và tiêu đề (so tiêu đề không phân biệt hoa thường, gộp khoảng trắng), kể cả khi `id` thiếu hay trỏ sai (smoke lại: nhãn D# trong brief lệch id của plugin). Mọi premise khác, kể cả premise đổi tiêu đề, thành D#/H# mới; premise cũ đó bị gạch theo §5.3. Hai mục trùng nhau trong cùng một lần gọi chỉ thành một premise. Event `brief` ghi danh sách id của version đó. Kết quả tool liệt kê id và tiêu đề của từng premise, cùng các id bị bỏ. `origin: "amendment"` cho premise thay thế của một sửa đổi (rev 5.24). |
| `human_decision` | Supervisor (hoặc Lead nếu anh nói thẳng với Lead; plugin báo Supervisor) | `quote`: nguyên văn lời anh; `decides`: approve spec/ship (kèm sha256 hoặc commit), supersede ID, keep ID, change goal (rev 5.9: bỏ approve brief), settle (rev 5.23, kèm ruling R#). Plugin kiểm `quote` trong tin anh gửi (§7.6) |
| `supersede` D#/H# | Chỉ đi kèm `human_decision` | ID bị thay phải đang hiệu lực. Rev 5.24: Supervisor cũng ghi khi nhận một sửa đổi có premise thay thế, `data.by: "supervisor"` (rev 5.24). |
| `spec`, `plan` (version + sha256 + touch set) | Lead | plan: mỗi task có `Depends on`, task kiểm chứng có `Verifies`. Rev 5.11: `spec` mang `verify` (lệnh full suite, §6.2). Rev 5.17: `spec` mang `examples` (các mã `E#` của bảng `## Examples`). Rev 5.25: mỗi task của `plan` có thể mang `visible: true` (task tạo ra thứ người nhìn thấy); không thuộc định nghĩa task, đổi cờ này không làm task đã accept thành stale. Rev 5.26: `plan` mang `gaps: {survey, statuses}` khi khảo sát mà plan trả lời có gap được đánh số (§6.3); mỗi task có thể mang `mechanism`. |
| `design` (rev 5.25) | Lead, Supervisor | Một vòng design: `round`, `dir` (thư mục của vòng), `handed`, `directions[]` (`n`, `name`, `summary`, `pictures` là đường dẫn bản chép trong `~/.slp`, hoặc link của design anh đưa). Supervisor chỉ ghi design anh đưa sẵn (`handed: true`). |
| `spec_approved` (rev 5.24) | Supervisor (qua `slp_approve_spec`) | duyệt bản spec mới nhất khi mọi thay đổi là sửa đổi phía Supervisor: `{sha256, version, changes, amendments, activated}`; `activated` là id các premise có hiệu lực nhờ lần duyệt này (rev 5.24). `changedGates` (chỉ có khi khác rỗng): mỗi dòng là một thay đổi so với bản đã duyệt trong lệnh `verify`, lệnh `setup` (của từng repo) hoặc bảng Examples (thêm, bớt, đổi dòng); event cũ không có trường này đọc như trước (rev 5.24, review cuối F3) |
| `plan_approved` | Supervisor | sha256 của plan |
| `assign` / `release` | Lead (qua `slp_spawn` / `slp_accept`); plugin (rev 5.27: hàng đợi ghép accept task sau khi kiểm xanh); `assign` của Lead do Supervisor ghi | task, agent, worktree, BASE commit, model. Rev 5.11: `assign` của Lead mang `baseBranch` của feature (§7.4). Rev 5.14: thêm `baseWarning` khi fetch lỗi. Rev 5.18: `assign` của Lead mang `kickoff`: `"survey"` (lời mở đầu khảo sát) hay `"consult"` (lời mở đầu thường); Lead thay thế mang `kickoff` của Lead đầu (§6.1); `assign` cũ không có `kickoff` được đọc là `"consult"` |
| `report` | Peer-impl | status (`done` / `done_with_concerns` / `blocked`), commit message đề xuất, nội dung báo cáo (mẫu ở §6.5). Plugin chuyển status và nội dung báo cáo cho Lead cùng thông báo commit; `blocked` mà không đổi file thì chỉ báo Lead, không trả lại Peer. Rev 5.25: có thể mang `pictures`, đường dẫn bản chép ảnh chụp màn hình của task. |
| `commit` | Plugin | hash, BASE, danh sách file, cờ: file ngoài touch set / file nhạy cảm bị loại |
| `merge` | Plugin (khi Lead `slp_accept`, hoặc Lead yêu cầu merge main) | nguồn, đích, hash kết quả, conflict? |
| `merge_queued` (rev 5.27) | Lead (qua `slp_accept`) | task, `commit`, `featHead`: task đi sau nhánh `feat/<slug>`, vào hàng đợi ghép |
| `merge_check` (rev 5.27) | Plugin | `conflict` \| `red` \| `green` \| `stopped` \| `lost`, kèm `featHead`, `commit`, và `files` (conflict) hay `command` và `tail` (red); `stopped`: task rời hàng đợi khi đang kiểm (bị release, hay không còn `reported`) nên không merge gì; `lost`: một bước của hàng đợi ném lỗi, kèm lỗi, Lead được báo một lần (trừ khi task đã accepted) |
| `evidence` | Plugin | commit, lệnh (lấy từ plan hoặc spec đã duyệt, không lấy từ Peer), chạy qua `sandbox.runner`, exit code, thời gian |
| `review` | Peer-review | commit được review, phát hiện (`file:line`, lệnh, mức). Rev 5.23: mức là `blocking` (bắt buộc kèm `spec`: dòng spec bị code vi phạm), `outside_spec` hoặc `non_blocking`; event mang số `blocking` và số `outside`. Rev 5.28: finding `blocking` còn bắt buộc `trigger` (`normal`, `uncommon`, `contrived` kèm `exploit`), `repro`, `rule`; tuỳ chọn `instances`, `repro_files` (đường dẫn bản chép trong `reviews/<task>-<n>/`). |
| `prereview` (rev 5.28) | Peer-review đánh dấu `pre` (qua `slp_prereview`) | task, commit, finding (`file:line`, `issue`, `command`, `trigger` `normal`/`uncommon`). Không phải review: không tính vào `reviewOk` hay `reviewFails`, không chặn gì |
| `qa` / `qa_result` (rev 5.17) | Supervisor (qua `slp_qa`) / plugin (thay QA, sau turn sạch của QA; QA nộp bằng `slp_qa_result`) | `qa`: lần thứ, commit (HEAD của `feat/<slug>`), worktree, branch, thư mục bằng chứng; không có agent id (ghi trước khi tạo QA, nối với QA qua branch). `qa_result`: lần thứ, commit, thư mục bằng chứng; `examples`: mỗi `E#` một `verdict` (`pass` / `fail` / `unclear` / `blocked`); `findings`: điểm `F#` ngoài bảng, loại `fail` / `unclear` / `blocked` / `note`; mỗi kết luận kèm câu spec, việc đã làm, điều đã thấy, file bằng chứng (ảnh, log); `checked`: điều QA rút từ spec và đã chạy. Chỉ ghi khi turn của QA kết thúc sạch, đủ mọi `E#` và worktree không đổi file tracked (§6.8) |
| `challenge` C# | Peer-impl, Peer-review, Lead (lên Supervisor), Supervisor (lên anh) | target (T#/D#/H#/contract), claim, evidence (lệnh + output / test commit), impact, smallest_correction |
| `challenge_resolved` | Lead (mức plan) hoặc đi kèm `human_decision` (mức brief/spec) | accepted / rejected + lý do. Rev 5.24: challenge mức spec do Supervisor đóng có `decided_by: "supervisor"`, và `replacement` là id premise thay thế nếu có (rev 5.24). |
| `ask` Q# / `answer` | Peer → Lead; Lead → Supervisor | — |
| `ruling` R# | Lead | quyết định, lý do, `cost_if_wrong`. Rev 5.14: `dismiss_review` = các task có review fail mà Lead gạt (§5.3). Rev 5.23: có thể mang `settle: {review, findings}` (§5.3) |
| `settle` (rev 5.23) | Supervisor (qua `slp_settle`) | trả lời một ruling có `settle`: `ruling` (R#), `verdict` (`agree` hoặc `object`), `note`, `asked_human` (true khi Supervisor đã hỏi anh và dẫn lời anh); một lần cho mỗi ruling. Khi có `quote`, Supervisor ghi thêm `human_decision` với `decides: "settle"` (§7.6) |
| `confirms` H# | Lead | bắt buộc `evidence` |
| `human_message` | Plugin | agent nhận, trích nội dung. Rev 5.14: `sentAt` = giờ của item timeline (giờ anh gửi), khi Paseo có trả |
| `ops` | Plugin | limit_hit, resumed, no_report_nudge, touch_set_violation, agent_closed, reconcile, log_truncated, watch_sent, watch_skipped, watch_unanswered. Rev 5.14: thêm `report_failed` / `review_failed` (lỗi của bước sau turn, kèm `error`), và `agent_closed` mang `resumable`. Rev 5.15: thêm `turn_failed` (turn kết thúc `failed`, kèm `error`) và `messages_dropped` (feature không còn agent), `pr_failed` (`gh pr create` lỗi khi `openPr: true`, kèm `commit`, `branch`, `error`). Rev 5.17: `qa_invalid` (QA đổi file tracked, turn lỗi, hết turn không có lần nộp hợp lệ sau một lần nhắc, hay QA không tạo được), `qa_submitted` (lần nộp chờ turn kết thúc), `qa_turn_canceled`, `qa_base` (worktree của `slp_qa_base`) |
| `watch_result` | Supervisor (trả lời gói kiểm, §7.7) | số thứ tự lần kiểm; mỗi agent: `ok` / `watch` / `intervene` + ghi chú |
| `contract_claim` / `contract_release` (trong `project.jsonl`) | Plugin (lúc `slp_approve_plan`; lúc `shipped` hoặc feature dừng) | tên contract, feature giữ |
| `ship_package` / `shipped` | Supervisor / plugin | commit hash, PR URL. Rev 5.14: `ship_package` mang `plan` (`push`, `pr`: đúng điều dòng "On approval" nói); `shipped` mang `pushed` (false ở local mode) và `prError` nếu PR không mở được. Rev 5.15: `withoutPr: true` khi anh quyết đóng feature không PR, kèm `prError` lấy từ `ops pr_failed` gần nhất |
| `pushed` (rev 5.14) | Plugin | commit, branch, remote; ghi ngay sau khi push thành công, trước bước PR |
| `host_commit` (rev 5.16) | Plugin (cuối turn Supervisor, khi HEAD của nhánh base đổi) | nhánh base, mốc cũ, các commit mới, file đổi |
| `host_run` (rev 5.16; rev 5.17 bỏ cùng `slp_host_run`) | Không ai ghi nữa. Event cũ trong log giữ nguyên | — |
| `checkpoint` | Supervisor | path checkpoint |
| `feature_record` (trong `project.jsonl`) | Supervisor | số liệu §10 |

### 5.3 Trạng thái suy ra

- D#/H# **hiệu lực** khi chưa có `supersede` trỏ tới; H# **confirmed** khi có `confirms` kèm evidence; còn lại H# **open**.
- Rev 5.10: premise do một `brief` tạo, còn đang chờ duyệt, mà không có trong danh sách id của `brief` mới hơn → **bị gạch** (superseded bởi brief đó). Premise đã hiệu lực và premise Lead thêm qua `slp_spec` không bị brief gạch; đổi chúng vẫn đi qua `human_decision` supersede. Premise bị gạch không được `slp_spec` mang theo và không còn hiện là "chờ duyệt".
- Task: `pending` → `assigned` → `reported` → `accepted`; hoặc `parked` (tiền đề đang bị challenge mức spec), `stale` (đã accepted nhưng `Depends on` — trực tiếp hoặc qua T# — một ID đã bị supersede), `reopened`, `dropped`. `slp_accept` chỉ nhận task đang `reported`; task `parked` không accept được.
- Task chạm `contract:<tên>` chỉ spawn được khi feature của nó đang giữ contract đó (§6.4). `**Waits on:** <slug>` là chỗ plan khai feature đang giữ lúc duyệt.
- Task chỉ `accepted` khi có `commit` do plugin tạo từ `report` mới nhất, `evidence` exit code 0 trên đúng commit đó — lệnh là lệnh verify của task trong plan đã duyệt, chạy qua `sandbox.runner` — và review trên đúng commit đó không còn phát hiện chặn.
- Rev 5.14 (H-3), "không còn phát hiện chặn" tính trên **mọi** review đã chốt của commit hiện tại, không chỉ review cuối:
  - Review "đã chốt" là review đã qua bước kiểm cuối turn của reviewer (`ops review_checked`). Mỗi reviewer tính bản review đã chốt mới nhất của nó.
  - Review "fail" là verdict `fail` hoặc có phát hiện mức `blocking`. Rev 5.20: reviewer chỉ đánh `blocking` cho finding `critical` và `high`; `medium`, `low` và ca hiếm là `non_blocking`, Lead quyết.
  - `reviewOk` đúng khi commit có ít nhất một review đã chốt, và không review đã chốt nào còn fail mà chưa bị gạt.
  - Ba cách hết fail: Peer sửa (commit mới xoá mọi review cũ, cần review lại); chính reviewer đó nộp lại bản sạch và bản đó được chốt; hoặc Lead ghi `slp_rule` với `dismiss_review: ["T#"]`, gạt các review fail đã chốt tới lúc đó trên commit hiện tại của task. Review fail chốt sau ruling lại chặn. `dismiss_review` nhận một id không phải task của plan, hoặc task không có review fail đã chốt trên commit hiện tại → lỗi nhập, nêu các task đang có review fail.
  - Ruling gạt review là quyết định của Lead có `cost_if_wrong`, hiện trong mục Rulings của gói ship kèm ghi chú "dismisses review of T#".
  - Spawn reviewer thứ hai trên cùng commit vẫn được; bản pass của nó không còn tự mở cổng khi bản fail kia còn đó.
  - `slp_accept` bị từ chối thì nêu reviewer nào còn bao nhiêu phát hiện chặn, và hai lối ra.
- Rev 5.23, finding ngoài spec (thay cách tính mức của rev 5.20; "review fail" và `reviewOk` ở trên giữ nguyên, chỉ còn finding `blocking` có `spec` mới làm review fail):
  - Một task chỉ được accept khi các finding `outside_spec` của những review đã tính trên commit hiện tại được một ruling ghi sau các review đó chốt và Supervisor đồng ý, và ruling không còn mục `fix`. Review ghi trước rev 5.23 không có finding loại này nên không bị hỏi gì thêm.
  - "Review đã tính" là review đã chốt theo H-3 ở trên: mỗi reviewer chỉ tính bản mới nhất của nó, nên finding của mọi reviewer của commit cộng lại.
  - Ruling "chốt" một review khi có `settle.review` bằng id task (hay `final`) và được ghi sau review đã tính mới nhất. Ruling ghi trước một review không chốt review đó. Ruling chỉ chốt khi số mục `settle.findings` bằng số finding ngoài spec đang mở: ruling ghi sau khi reviewer thứ hai nộp review nhưng trước khi review đó được chốt thì không phủ các finding nó không liệt kê, và Lead ghi ruling mới liệt kê đủ. Ruling mới nhất thắng; Supervisor trả lời mỗi ruling một lần.
  - Trạng thái của chỗ chờ: chưa có ruling → chờ Lead; có ruling mà chưa có `settle` → chờ Supervisor; `object` → Lead ghi ruling sửa lại; vẫn không đồng ý thì Supervisor hỏi anh và Lead ghi ruling theo câu trả lời; `agree` mà còn mục `fix` → sửa rồi review lại (commit mới, review cũ hết hiệu lực); `agree` không còn mục `fix` → không còn gì chờ.
  - Review cuối (rev 5.19) theo cùng luật: review cuối sạch vẫn có thể còn finding ngoài spec chưa chốt, và khi đó `slp_qa` và `slp_ship_package` chờ.
- Rev 5.24: bản spec mới nhất được duyệt khi có `human_decision` `approve_spec` trỏ tới sha của nó, hoặc có `spec_approved` trỏ tới sha của nó. Cả hai cho cùng kết quả (verify, setup, Examples, repo, premise của bản đó có hiệu lực). `approvedSpec` giữ version đã duyệt gần nhất, đường dẫn file của nó, và ai duyệt (`human` hoặc `supervisor`). `spec_approved` trỏ tới bản cũ hơn bản mới nhất thì không duyệt gì. Dòng "Waiting on human" của một bản đến sau một bản đã duyệt ghi thêm: Supervisor duyệt thay khi bản đó chỉ mang sửa đổi của nó.
- Rev 5.25: `ui` của feature là `ui` của bản survey anh đã chọn option, chưa chọn thì của bản survey mới nhất; survey không ghi `ui` (ghi trước rev 5.25, hoặc Lead bỏ sót) đọc là "chưa ghi" (không đòi vòng design, không có dòng Design check). Hướng đã chọn là `design` của bản brief mới nhất có trường này, tra trong vòng nó chỉ tới; một vòng mới không tự đổi hướng đã chọn. `designSkipped` là `design_skipped` của bản brief mới nhất có trường này.
- Rev 5.14 (H-4), trạng thái ship: sau `ship_package` mới nhất mà có `pushed` và chưa có `shipped` thì feature ở trạng thái **đã push, PR chưa mở**. Lúc đó không còn "chờ anh duyệt ship", và plugin không nhắc anh duyệt nữa.
- Feature chỉ nghiệm thu khi: không task `stale`/`parked`, không challenge mở, `evidence` xanh của lệnh `verify` trong spec đã duyệt mới nhất (full suite; rev 5.11, trước đó là lệnh của project) trên HEAD của `feat/<slug>`. Rev 5.12: lệnh đó phải fail khi không có test nào chạy (§6.2). Rev 5.13: trước lệnh đó, plugin chạy `setup` của cùng spec trong worktree Lead (§6.2).
- Rev 5.17: gói ship chỉ dựng được khi có `qa_result` trên đúng HEAD của `feat/<slug>` (`flags.qa`, §6.8). Dòng không `pass` không chặn gói, nhưng đứng đầu mục QA của gói ship (mục này ngay sau Evidence).
- Rev 5.18, khảo sát (§6.1):
  - **Khảo sát mới nhất** = event `survey` có version lớn nhất. Không có event `survey` nào → feature không có khảo sát. Khảo sát **bị bỏ qua** khi một brief đã ghi `survey_skipped` và chưa có event `survey`.
  - **Khảo sát còn chờ** khi `flags.survey` bật, chưa có event `survey`, khảo sát không bị bỏ qua và chưa có spec. Có spec (event `spec` đầu tiên) thì hết chờ, dù không có khảo sát hay bỏ qua: lời mở đầu khảo sát, câu kết của `slp_brief` (§7.2) và việc giấu premise khỏi Lead (§5.4) cùng dừng.
  - **Phương án đã chọn** = `chosen` (`survey` version, `option` `O#`) của `brief` mới nhất có trường đó. Brief sau không ghi `chosen` thì giữ cái cũ; ghi `chosen` khác thì thay.
  - `size_over_estimate` (§6.3) lấy `size.tasks` của phương án đã chọn trong đúng version khảo sát `chosen.survey` trỏ tới, không lấy của khảo sát mới nhất. Không có phương án đã chọn → không có cảnh báo cỡ.
- Rev 5.26, gap của khảo sát (§6.3):
  - **Khảo sát mà plan trả lời** = version khảo sát của phương án đã chọn (`chosen.survey`); chưa có `chosen` thì là khảo sát mới nhất; `flags.survey` tắt thì không có. `ui` của feature (rev 5.25) đọc từ cùng khảo sát đó.
  - Gap của một khảo sát là `gaps` trên event `survey`. Event không có trường này (ghi trước rev 5.26, hoặc khảo sát gửi không kèm `concerns`) → gap không có mã, plan không bị hỏi trạng thái.
  - **Trạng thái gap của plan** = `gaps` của event `plan` mới nhất. Plan version sau giữ trạng thái của version trước khi cả hai cùng trả lời một version khảo sát; trạng thái gửi mới thay cái cũ theo mã gap. Sang version khảo sát khác thì không giữ: `G1` của version đó là gap khác.

### 5.4 Digest

Plugin sinh lại `digest.md` sau mỗi event. Đây là thứ Supervisor đọc thường xuyên, cùng với gói kiểm (§7.7):

Rev 5.10: anh cũng đọc digest, vì gói kiểm hiện trong tab Supervisor (smoke lại: một dòng "Awaiting spec approval" dài hơn 30 premise). Luật trình bày:
- Dòng không có gì thì bỏ hẳn, không in "—".
- `Waiting on human` đứng ngay sau dòng phase.
- Premise chờ duyệt chỉ hiện ở phase `brainstorm` và `spec-review`, mỗi premise một dòng (`- D3 <tiêu đề> [human]`), tối đa 8 dòng rồi `- … +N more`. Sau khi spec được duyệt thì không in nữa.
- Giả thuyết open, challenge mở, task: mỗi mục một dòng.
- Rev 5.14: khi đã push mà PR chưa mở, digest có dòng `Ship: pushed <sha> to <remote>, PR not opened yet` và không in "approve ship" trong `Waiting on human`.
- Rev 5.25: một dòng `UI: <ui>; <trạng thái design>; design folder <đường dẫn>`. Trạng thái là 'no design round yet', 'round N is in, no direction chosen yet', 'design step skipped (lý do)', hoặc 'chosen round N / direction M (tên)' (thêm 'handed in by the human' khi anh đưa sẵn). Không in dòng này khi survey không ghi `ui` và chưa có vòng nào.
- Rev 5.18: một dòng `Survey: v<N> (latest), chosen v<M>/O#`; chưa chọn thì bỏ phần `chosen`; bỏ qua thì `Survey: skipped`. Supervisor mới (xoay vòng) đọc bản đã chọn bằng `slp_state {doc: "survey", version: <M>}` (§7.2).
- Rev 5.18 (chống neo, §6.1): khi người đọc là Lead có `kickoff: "survey"` và khảo sát còn chờ (§5.3), digest trả cho Lead (`slp_state`, lời tiếp quản của Lead thay thế, checkpoint của Lead) bỏ hai mục "Open hypotheses" và "Awaiting spec approval", thay bằng một dòng `Premises are withheld until you submit slp_survey (anti-anchoring).` `digest.md` lưu trên đĩa và digest của mọi vai khác vẫn đủ.

```
# <slug> — phase: executing (plan v2, T5/9)
Waiting on human: permission Read for Peer T5 (6 min)
Owners: T5 → peer-impl agent_abc (worktree …, BASE 1a2b3c)
Open challenges: C3 (T4 memory cache vs retry contract) — Lead, 12 phút
Stale: T2 (depends D2, superseded by D4)
Open hypotheses: H1 (verify by T1) 
Contracts: giữ contract:session-store; T7 waits on login-v2 (contract:auth-api)
Ops: limit_hit codex 09:12 → resume 10:05 (2/6)
Watch: #14 10:15 — Lead ok; T5 watch (12 phút không đổi file)
Budget: 41% tokens, 0.6/2 ngày
```

## 6. Luồng làm việc

```
Anh mở Supervisor mới ─ý tưởng─► Supervisor brainstorm với anh (§6.1: mục đích trước, mỗi lần một câu,
      2–3 hướng có so sánh, quét ca biên) → brief.v1 = bản ghi brainstorm (tạo feature, không có cổng)
  → rev 5.18, khảo sát (thay đổi cục bộ có đường dẫn làm chứng: bỏ qua, survey_skipped):
      Supervisor đọc digest các feature đang chạy → slp_spawn Lead ngay
      → plugin gửi lời mở đầu khảo sát (chỉ request + goal) → Lead đọc repo + tài liệu kiến trúc
      → slp_survey (2–3 phương án O1…On, một cái nhỏ nhất) → Supervisor kiểm bằng chứng (yếu → về Lead)
      → bảng (luôn có cột nhỏ nhất); unknowns chốt bằng chính câu chọn → anh chọn
      → brief.vN có chosen {survey, O#} + D# nguồn human; đổi hướng lớn → khảo sát version mới
  → câu khó (nhiều hướng hậu quả khác nhau / phải đọc hay thử repo / khó đảo ngược):
      Supervisor hỏi Lead đã có, hoặc đọc digest các feature đang chạy → slp_spawn Lead (worktree feat/<slug>, tham vấn)
      → Lead đọc repo, chạy thử, đề xuất / phản biện có bằng chứng
      → Supervisor (đại diện lời anh) và Lead (đại diện khả thi) tranh luận, tối đa 2 vòng
      → bảng so sánh các hướng cho anh chọn; anh tranh luận thẳng với Lead được
      → Supervisor cập nhật bản ghi (brief.vN), mỗi điểm ghi nguồn: anh chọn / tự chọn
  → câu dễ hay sở thích của anh: Supervisor tự hỏi anh, không gọi Lead
  → hết câu mở: Lead (gọi lúc này nếu chưa có) viết spec từ bản ghi (khoá contract)
  → Supervisor đối chiếu spec với bản ghi; quyết định Lead thêm mà bản ghi không có → hỏi anh ngay trong buổi
      (rev 5.18: lệch chosen, bỏ affected của phương án đó, cửa một chiều không có D# → về Lead trước;
       cửa một chiều còn lại nằm trong bản trình spec, anh duyệt spec một lần)
  → từ khi có Lead tới ship: mỗi 15 phút plugin gửi Supervisor gói kiểm (§7.7)
      ──[CỔNG 1: anh duyệt spec — điểm kết của brainstorm]
  → Lead viết plan → Supervisor duyệt (touch set, thứ tự verify-trước, ngân sách; rev 5.18: cảnh báo size_over_estimate)
      → plugin ghi chủ contract
  → vòng task, tối đa `limits.peersPerFeature` task cùng lúc trong feature (§6.10):
      Lead slp_spawn Peer-impl (worktree con từ feat/<slug>, model trong models.allowed) + task brief
      → TDD → slp_report (kết thúc turn)
      → plugin: commit thay Peer (hook tắt) → chạy lệnh verify + hook của repo qua runner → evidence
      → Lead slp_spawn Peer-review (vendor khác, worktree dùng-một-lần tại commit) → review
      → Lead slp_accept → plugin merge vào feat/<slug> (local, hook tắt) → task tiếp
  → Lead nghiệm thu (§5.3) → Supervisor slp_qa (rev 5.17, §6.8): QA kiểm end-to-end theo spec trên app thật tại HEAD
      → điểm fail: Lead thêm task sửa → nghiệm thu → QA lại; unclear: Supervisor hỏi anh; note: vào gói ship
  → Supervisor đọc evidence và kết quả QA trên HEAD → ship_package
      ──[CỔNG 2: anh duyệt ship, theo commit hash]
  → slp_ship: push + mở PR, nhả contract → plugin báo Lead và Supervisor của các feature khác
  → anh merge → các Lead khác merge main vào branch, chạy lại test
  → Supervisor ghi feature_record; nhịp kiểm dừng; anh archive tab Supervisor khi muốn
```

**Ngôn ngữ (rev 5.10, anh chốt).** Mọi vai viết cho anh bằng ngôn ngữ của tin mới nhất anh gửi: anh hỏi tiếng Việt thì trả lời tiếng Việt, anh hỏi tiếng Anh thì trả lời tiếng Anh. Brief, spec, plan, report, challenge và mọi tin giữa các vai viết bằng tiếng Anh. Câu chữ plugin tự sinh (gói kiểm, thông báo) giữ tiếng Anh.

**Ngôn ngữ, rev 5.16 (anh chốt; run P2: anh đọc tin của Lead trong tab Supervisor và thấy toàn tiếng Anh):**

| Kênh | Ngôn ngữ |
|---|---|
| Supervisor và Lead nói với anh | ngôn ngữ của tin mới nhất của anh (như rev 5.10) |
| Supervisor và Lead nhắn nhau (`slp_send`, `slp_challenge`, `slp_ask`, `slp_answer`) | ngôn ngữ của anh. Supervisor viết theo anh; Lead viết theo ngôn ngữ Supervisor dùng khi nhắn nó, nên plugin không phải đoán |
| Lead với Peer và reviewer, task brief, report | tiếng Anh |
| File brief, spec, plan; digest | tiếng Anh. Tên mục mà plugin đọc (`## Verify`…) luôn tiếng Anh |
| Tin plugin tự sinh (`[SLP plugin]`, gói kiểm) | tiếng Anh; hiện gập thành một dòng (§7.1 Gập tin router) |
| Code, lệnh, đường dẫn, mã D#/H#/T#/C#, output | nguyên văn |

Luật nằm trong phần prompt chung (`prompts/common.ts`).

### 6.1 Brainstorm và bản ghi brief (Supervisor dẫn, Lead khảo sát rồi tham vấn khi cần, không có cổng)

Rev 5.9. Brainstorm là bước kỹ nhất, làm cùng anh. Từ spec trở đi agent chỉ làm theo cái đã chốt, nên chỗ nào không hỏi ở đây là chỗ agent tự quyết thay anh.

**Supervisor dẫn**, theo tinh thần `superpowers:brainstorming`, dừng ở bước có spec. Supervisor không ghi file và không gọi `writing-plans`; spec và plan là việc của Lead.
1. Đọc repo trước khi hỏi (chỉ đọc), để câu hỏi đúng ngữ cảnh.
2. Mục đích trước: vì sao cần, cho ai, thế nào là xong. Mỗi lần một câu, có lựa chọn sẵn khi được. Không giới hạn số câu, không vội. Prompt vai cấm lối "chốt mặc định cho khỏi kéo dài phỏng vấn" (T21: Supervisor tự chọn D2/D3 sau 1 câu).
   - Rev 5.24: Supervisor chỉ hỏi anh điều làm đổi phương án, phạm vi, chi phí hoặc hành vi anh sẽ nhìn thấy. Chỗ repo đã có tiền lệ hoặc mặc định hiển nhiên thì Supervisor tự chọn, ghi thành D# source "self", và nêu ở phần "I assume" của bản tóm tắt lại; anh sửa trong một lần trả lời. Các ca biên Supervisor đề xuất sẵn câu trả lời trong một danh sách, không hỏi từng ca. Câu "không giới hạn số câu hỏi" của các rev trước ("Không giới hạn số câu, không vội" ở trên) bị thay bằng quy tắc này; câu "không tự chốt điểm của anh để rút ngắn buổi hỏi" (prompt cấm lối "chốt mặc định cho khỏi kéo dài phỏng vấn") vẫn giữ.
3. Với mỗi lựa chọn thiết kế thật (từ 2 hướng khả thi trở lên, hậu quả khác nhau): 2–3 hướng trong một bảng so sánh, cùng hàng cho mọi hướng (cách chạy, trong tình huống cụ thể, đánh đổi, hệ thống đổi gì, giới hạn, hợp khi), kèm đề xuất có điều kiện. Anh chọn. Rev 5.18: hướng của cả feature thì bảng dựng từ khảo sát của Lead, với các hàng ở mục khảo sát dưới.
4. Quét ca biên và chế độ lỗi cùng anh (input lạ, rỗng, quá dài, sai kiểu, lỗi giữa chừng). Ca biên không được để Lead tự quyết trong spec (T21: `" hello world"`, 6 → `"…"` lộ ra sau khi spec đã duyệt).
5. Viết lại hiểu biết cho anh sửa, tách "anh đã nói" khỏi "mình giả định".

**Khảo sát của Lead (rev 5.18).** Trước khi hướng của feature được chọn, Lead nhìn repo như một staff engineer nắm codebase (13 thói quen ở mục rev 5.18 đầu spec). Anh không bị hỏi các thói quen đó: Lead trả lời chúng từ code.
1. Supervisor ghi `slp_brief` đầu tiên khi đã rõ mục đích, có `request` (yêu cầu của anh nguyên văn) và `goal` (§7.2). Rồi gọi Lead ngay (`slp_spawn {role: "lead"}`).
   - Ngoại lệ: thay đổi mà Supervisor giải thích được tính cục bộ từ repo, có trích đường dẫn (một chỗ, không có contract, store hay job mới). Supervisor ghi `slp_brief` có `survey_skipped: "<reason>"`, lý do nêu đường dẫn; bản dựng của brief in `survey: skipped — <reason>`. Không chỉ được từ repo thì không bỏ qua. Lead được gọi như dưới (câu khó, hoặc khi bản ghi đủ để viết spec).
2. Lời mở đầu khảo sát (chống neo). Lần `slp_spawn {role: "lead"}` đầu tiên của feature, khi `flags.survey` bật, chưa có event `survey`, khảo sát không bị bỏ qua (§5.3) và brief mới nhất có cả hai trường `request` và `goal`: plugin gửi Lead lời mở đầu khảo sát, chỉ mang `request` và `goal` của brief mới nhất (không mang cả brief, không mang lời nhắn của Supervisor), kết bằng "submit slp_survey". Lời nhắn của Supervisor không được gửi; kết quả `slp_spawn` nói vậy. Hai trường đó có mặt chính là dấu brief viết từ rev 5.18; brief cũ (rev 5.17 trở về trước) không có chúng. Mọi trường hợp khác (bỏ qua, cờ tắt, đã có khảo sát, brief thiếu `request` hay `goal`): lời mở đầu thường (`leadKickoff`: brief và lời nhắn). Plugin ghi kiểu lời mở đầu vào `assign` của Lead (`kickoff: "survey"` hay `"consult"`, §5.2). Lead thay thế tiếp từ state đã ghi (checkpoint và digest, như cũ) và giữ `kickoff` của Lead đầu. Khi Lead đầu có `kickoff: "survey"` và khảo sát còn chờ (§5.3), Lead thay thế (qua `slp_spawn` hay checkpoint của Lead) nhận lại lời mở đầu khảo sát (`request` và `goal`) cùng checkpoint và digest đã giấu premise; lời nhắn của Supervisor không được gửi, kết quả `slp_spawn` nói vậy. Trước khi tạo Lead nhận lời mở đầu khảo sát, plugin bỏ các tin đang xếp hàng gửi Lead của feature (tin gửi trước khi có Lead, thông báo của plugin, tin còn lại của Lead đã dừng), để chúng không neo khảo sát; kết quả `slp_spawn` báo số tin đã bỏ.
3. Lead đọc repo và tài liệu kiến trúc (AGENTS.md, CLAUDE.md, design doc cũ, ADR; Claude chỉ tự nạp CLAUDE.md). Tìm có giới hạn (vài lệnh, không quét hết repo) và được dừng với chỗ còn thiếu ghi trong `gaps`. `searched` có ít nhất một lần tìm theo năng lực, interface chung, registry hay nơi gọi, không theo tên vendor, kèm kết quả cụ thể hay kết quả âm ghi rõ. Một sibling là bằng chứng để cân nhắc một seam, không phải cam kết làm connector đó. Lead tự đề xuất 2–3 phương án, có ít nhất một phương án nhỏ nhất chạy được; chỉ có một cách khả thi thì nộp một phương án kèm `onlyOption` (vì sao phương án gần nhất không chạy). Rồi nộp `slp_survey` (trường ở §7.2).
4. Plugin đánh số phương án theo vị trí `O1`…`On`, lưu khảo sát thành doc `survey` có version (như brief, spec), ghi event `survey` (§5.2), gửi Supervisor bản khảo sát đã dựng.
   Rev 5.26: khảo sát có `concerns`, một dòng cho mỗi mảng: `security`; `scale` (tải, cỡ dữ liệu, hiệu năng); `operations` (deploy, rollback, giám sát); `data` (migration, backup). Mỗi dòng ghi "not affected" kèm lý do, hoặc nêu mối lo và spec sẽ xử ở đâu (một contract, một H#, một rủi ro, một non-goal). Khi lần gọi có `concerns`, plugin đánh số `gaps` theo vị trí `G1`…`Gn`, in mã trong bản dựng và ghi trên event; mảng thiếu thì bản dựng in `(not stated)` và tin gửi Supervisor nêu tên mảng thiếu. Plugin không từ chối khảo sát thiếu mảng. `concerns` không bắt buộc ở schema và không có mặc định: prompt và danh sách tool của một agent cố định từ lúc tạo, nên Lead chạy từ trước khi nạp lại plugin không gửi được trường này, và cũng không gửi được `gaps` của `slp_plan`. Khảo sát như vậy được ghi y như trước (không mã gap, không mục Concerns); tin gửi Supervisor nói khảo sát không có trường `concerns` và bảo xin Lead bốn dòng qua `slp_send`, không cần version mới. Lý do của dạng "mỗi mảng một dòng": ở các lượt chạy thật Lead làm tốt đúng những gì khảo sát bắt nó viết ra (sibling, reuse, cửa một chiều, rollback) và mỏng ở chỗ khảo sát không có trường (tải, giám sát).
5. Supervisor kiểm khảo sát trước khi dựng bảng: có lần tìm không theo tên vendor như bước 3; bằng chứng đỡ được bảng (sibling có đường dẫn, các phương án khác nhau thật, phương án nhỏ nhất nói rõ làm gì). Khảo sát yếu → gửi lại Lead (`slp_send`), Lead nộp version mới; không hỏi anh. Rev 5.26: Supervisor kiểm đủ bốn mảng của `concerns`; thiếu mảng, hay "not affected" không có lý do → gửi lại Lead, không hỏi anh. Khảo sát không có trường `concerns` → xin Lead bốn dòng qua `slp_send`. Supervisor không hỏi anh về gap: plan ghi trạng thái cho từng cái (§6.3).
6. Supervisor dựng bảng; anh chọn. Supervisor ghi `slp_brief` có `chosen: {survey, option: "O#"}` và, trong cùng lần ghi, một D# nguồn `human` nêu phương án đã chọn, trích lời anh.
7. Đổi hướng lớn trong brainstorm (anh bỏ phương án đã chọn, hay `capability` đổi) → Supervisor xin Lead một version khảo sát mới; anh chọn lại, `chosen` trỏ sang version đó.
- Bảng: mỗi phương án một cột (`O#` và `name`), luôn có cột của phương án `smallest: true`. Hàng: cách chạy / trong ca này (`how`); làm được cho ai (`serves`) và hoãn gì (các `siblings` không nằm trong `serves`); dùng lại gì (`reuses`); code đang chạy bị chạm (`affected` của phương án đó); cửa một chiều (`oneWayDoors`); rollback; cỡ (`size.tasks`, `size.newArtifacts`); đánh đổi / hợp khi. Supervisor nêu đề xuất của Lead (`recommend`) kèm lý do; anh chọn.
- `unknowns` chỉ gồm câu làm đổi phương án đúng, và được chốt bằng chính câu hỏi chọn phương án: anh nhận một bảng và một câu hỏi. Đó là phần duy nhất của khảo sát được thành câu hỏi cho anh.
- Thói quen nào nằm ở trường nào: nhìn ngang → `searched`, `siblings`; dùng lại → `reuse`, `reuses`; seam và chỉ xây cái cần → `options`, `smallest`; cửa một chiều, bảo mật, chi phí vận hành → `oneWayDoors` (`kind` `contract` / `data` / `job` / `permission` / `security`); cỡ → `size`; tài liệu kiến trúc → `docsRead`; ảnh hưởng lên code đang chạy và dọn đường cũ → `affected` của từng phương án; rollout và rollback → `rollback`. Lát mỏng ở luật plan (§6.3); review hướng để sau.
- `flags.survey: false` (§8) tắt bước này: luồng như rev 5.17.

**Gọi Lead vào tham vấn** khi gặp câu khó: nhiều hướng khả thi với hậu quả khác nhau; câu trả lời cần đọc hoặc chạy thử trong repo; quyết định khó đảo ngược (schema, API chung, migration). Câu dễ hay chỉ là sở thích của anh thì Supervisor tự hỏi.
- Supervisor `slp_spawn` Lead ngay khi có brief v1 (ghi brief v1 sớm, ngay khi đặt được slug), kèm câu hỏi cụ thể. Lead chưa tạo được Peer (§7.1 Spawn). Rev 5.18: Lead thường đã có từ bước khảo sát; câu khó sau đó Supervisor hỏi chính Lead đó (`slp_send`).
- Lead đọc repo, chạy thử, trả lời bằng `slp_send` tới Supervisor: các hướng, bằng chứng (file, lệnh và output, phản ví dụ), rủi ro.
- **Tranh luận:**
  - Supervisor đứng về phía ý anh, trích đúng lời anh. Lead đứng về phía khả thi, có bằng chứng.
  - Không nhượng bộ khi không có lý do. Không phản biện suông.
  - Tối đa 2 vòng cho mỗi câu. Chưa ngã ngũ thì gom thành **một** câu hỏi cho anh, kèm bảng so sánh.
  - Anh nhắn thẳng Lead được. Plugin ghi `human_message` và báo Supervisor.
- Lead đã có thì cũng là Lead viết spec và plan; không tạo Lead thứ hai.

**Bản ghi brief** (Supervisor ghi lại sau mỗi lần chốt bằng `slp_brief`, version mới mỗi lần; không có cổng duyệt). Rev 5.10: mỗi version gửi kèm mọi D#/H# bản ghi còn giữ, mỗi cái với `id` mà kết quả `slp_brief` trước đã trả, và trong markdown dùng đúng các id đó (§5.2). Bỏ một premise khỏi danh sách là gạch nó. Bản ghi gồm:
- Goal và vì sao.
- Success criteria kiểm được bằng máy hoặc bằng một quan sát cụ thể.
- Hard constraints **đã kiểm chứng** (mỗi cái ghi nguồn).
- Giả thuyết H#, mỗi cái có `verify-by`.
- Quyết định D#, mỗi cái ghi nguồn: anh chọn (kèm lời anh) hoặc **tự chọn** (anh đổi được).
- Các hướng đã cân nhắc và lý do chọn. Rev 5.18: phương án anh chọn từ khảo sát (`chosen` cùng một D# nguồn `human`), hoặc `survey_skipped`.
- Ca biên đã chốt.
- Lead được chất vấn những gì (mặc định: mọi thứ trừ goal; goal chỉ đổi qua anh).
- Ngân sách: thời gian thực, token / tiền.
- Non-goals.

Đây là handoff Supervisor → Lead của SLP: xây gì, vì sao, ràng buộc nào đã kiểm, giả định nào còn mở, quyết định nào đã chốt (và ai chốt), Lead còn được chất vấn gì.

Bước chốt design (rev 5.25): khi survey ghi `ui: new`, sau khi anh chọn option và trước khi viết spec, Supervisor nhờ Lead làm một vòng design. Survey không ghi `ui` mà thay đổi có màn hình mới thì Supervisor vẫn nhờ được, nhưng chỉ khi chưa có bản spec nào được duyệt: Supervisor hay Lead thay ca giữa lúc build không mở vòng design. Lead dựng 2–3 hướng khác nhau thật (bố cục, mật độ, component, chữ), chụp ảnh prototype dùng một lần hoặc HTML tĩnh, rồi gọi `slp_design {directions: [{name, summary, pictures}]}`. Lead không ghi file nào vào worktree của mình: file sót lại ở đó có thể làm lần merge sau vào worktree đó thất bại. Chỗ làm việc là thư mục `design/work/` của feature trong `~/.slp`, nằm ngoài mọi repo; hướng nào cần component của app thì chạy một bản chép của app ở đó (`git archive HEAD | tar -x -C <design folder>/work/app`, cài và chạy trong bản chép). Kết quả của `slp_design` vẫn liệt kê file còn sót trong worktree của Lead để Lead xoá trước khi accept task nào. Plugin chỉ từ chối ảnh không chép được (không có file, không phải file thường, không đọc được) và không ghi gì; ảnh có đuôi không phải PNG, JPEG, GIF, WebP hoặc byte đầu không khớp đuôi (ví dụ trang lỗi lưu thành `.png`) vẫn được chép, kèm một dòng cảnh báo cho Supervisor mở xem trước. Plugin chép ảnh vào `design/<vòng>/<hướng>-<n>.<đuôi>`, ghi `round.md`, rồi gửi Supervisor các dòng để đưa anh xem. Supervisor kiểm vòng trước (các hướng có khác nhau thật không, có đủ màn hình chính không; vòng yếu thì trả Lead), cho anh xem mọi ảnh và hỏi một câu: chọn hướng nào. Lựa chọn là của anh: Supervisor không bao giờ tự chọn. Anh chọn xong, Supervisor ghi `slp_brief {design: {round, direction}}` cùng một D# nguồn `human` nêu hướng và thư mục của vòng. Anh muốn sửa một hướng thì Lead làm vòng mới. Anh đưa sẵn design (mock, ảnh, link) thì không có vòng: Supervisor ghi `slp_design {handed: true}` rồi chọn nó như trên. Anh bảo bỏ bước design thì Supervisor ghi `slp_brief {design_skipped: "<lời anh>"}` cùng một D# nguồn `human` và đi tiếp; plugin thôi nhắc vòng design, spec check im lặng. Với `ui: existing` không có vòng nào.

### 6.2 Spec (Lead viết, Supervisor đối chiếu, anh duyệt: điểm kết của brainstorm)

- **Khoá contract:** API hứa gì, input hợp lệ, invariant/state phải giữ, nghĩa của "thành công", quyền sở hữu dữ liệu, cách biểu diễn lỗi, test chứng minh hành vi.
- **Không khoá:** tên helper, vị trí file, call graph.
- Mục `## Premises` liệt kê D#/H# spec dựa vào. ID đã bị supersede phải ghi chú `— superseded by <ID>`.
- Mọi câu đóng băng ("không đổi X", "frozen", "do not tune") phải trích ID nó bảo vệ, ví dụ `Không đổi model [D3]`. Nếu ID là H# đang open, viết rõ là đang đóng băng một giả thuyết.
- Supervisor đối chiếu trước khi trình anh: mọi H# trong brief vẫn là H# (không bị viết thành sự thật); không có ràng buộc mới thiếu nguồn; spec không vượt non-goals.
- Rev 5.9:
  - Spec có mục `## Decisions added by the Lead`, liệt kê mọi quyết định không có trong bản ghi brainstorm (ca biên, hành vi lỗi, giới hạn). Supervisor trình anh mục này trước cả spec.
  - Một quyết định trái với lời anh trong bản ghi thì không được vào spec: Lead phải challenge, Supervisor hỏi anh.
  - Duyệt spec là cổng đầu tiên và duy nhất trước khi code. Anh trả lời ngay trong buổi brainstorm.
- Rev 5.18, spec theo khảo sát (§6.1):
  - Lead viết spec theo phương án đã chọn (`chosen`, §5.3); migration, store hay job của phương án không được chọn không vào spec.
  - Mọi mục `affected` của phương án đã chọn có trong contract: hành vi cũ giữ hay đổi, migration, đường cũ gỡ hay giữ alias.
  - Mọi store, job, contract công khai hay quyền mới phải truy được về D# anh chọn phương án (khi `oneWayDoors` của phương án đó nêu nó) hay về một D# nguồn `human` khác nêu đích danh nó. Không truy được thì nằm trong `## Decisions added by the Lead`, gắn nhãn `one-way door`.
  - Supervisor kiểm trước khi xin duyệt; điểm hỏng về Lead trước, không hỏi anh: spec lệch phương án đã chọn; bỏ một mục `affected` của phương án đó, kể cả lời hứa giữ hành vi cũ; mục `one-way door` không có D# của anh (Lead bỏ nó, hay giữ kèm lý do).
  - Mục `one-way door` còn lại được liệt kê trong bản trình spec có sẵn (phần quyết định Lead thêm), không thành câu hỏi riêng: anh vẫn duyệt spec một lần.
  - Không có phương án đã chọn (khảo sát bị bỏ qua, feature trước rev 5.18) thì không có hai luật theo `chosen` và `affected`; luật `one-way door` vẫn áp (truy về một D# nguồn `human` nêu đích danh nó).
- Rev 5.26, điều ngoài repo: câu nào trong spec nói về một tool (cờ, output, cách nó đọc file), một dịch vụ, hay môi trường feature chạy thì hoặc Lead đã chạy thử một lần trước khi nộp spec (ghi lệnh và kết quả ngay cạnh câu đó), hoặc là một H# có `verify_by`. Hành vi không tất định (model, thời gian, hiệu năng) cũng vậy. Tài liệu và trí nhớ không tính là đã chạy. Đây là luật "chạy trước" duy nhất: code trong repo thì đọc, không chạy trước. Supervisor kiểm điều này khi đối chiếu spec; câu không có lần chạy và không phải H# → gửi lại Lead trước khi Supervisor duyệt bản spec hay xin anh duyệt, không hỏi anh. Plugin không kiểm gì. Ba ca thật ở grasp `p6-web-ui`: hash có `$` trong file env, dòng stdout thừa của pnpm, `docker compose run` nhận traffic thật.
- Rev 5.26, gap và `concerns` vào spec (khi có khảo sát): trước khi nộp spec, Lead đi qua các gap `G#` và `concerns` của khảo sát. Gap có thể đổi thiết kế hay cỡ thì đóng ngay bằng đọc hay chạy; nếu việc đóng đó làm phương án đã chọn to ra hay thêm một cửa một chiều, Lead ghi nó vào `## Decisions added by the Lead` (anh thấy mục đó khi duyệt spec lần đầu). Gap chưa đóng được thì thành một H# của spec (một gap `carried` cần H# đã nằm trong spec được duyệt, §6.3). Mỗi mối lo khảo sát nêu được xử ở đúng chỗ dòng đó nói; Supervisor kiểm, thiếu thì gửi lại Lead.
- Rev 5.10 (F2: anh duyệt spec v1 rồi mới thấy "spec khó đọc"): spec viết tiếng Anh, nhưng trước khi xin duyệt, Supervisor trình nó bằng ngôn ngữ của anh, trong tab của mình, theo thứ tự: hàm hay tính năng làm gì (2–3 câu); bảng ví dụ input → kết quả, gồm ca thường, ca biên và ca lỗi; các quyết định Lead thêm; cuối cùng là đường dẫn tới file spec. Anh duyệt dựa trên bản trình đó; spec là bản ràng buộc.
- Rev 5.11, lệnh kiểm của feature (anh chốt: kiểm **toàn bộ** test, không chỉ test của feature):
  - Lead đọc repo để tìm lệnh chạy cả bộ test: lệnh CI chạy (`.github/workflows/…`), script trong `package.json`, `Makefile`, `pyproject.toml`/`tox.ini`… Có lệnh CI thì lấy lệnh CI.
  - Lead chạy lệnh đó một lần trước khi viết spec, để biết trạng thái ban đầu.
  - Spec có mục `## Verify` ghi từng lệnh và kết quả lần chạy đó, ví dụ "baseline at `abc1234`: 120 pass, 0 fail", hoặc "repo has no tests yet". `slp_spec` nhận trường bắt buộc `verify: string[]` và từ chối nếu thiếu mục `## Verify`, hoặc một lệnh trong `verify` không có nguyên văn trong mục đó.
  - Repo trống hay chưa có test: Lead ghi lệnh mà feature sẽ dựng ra (ví dụ `npm test` sau khi task đầu tạo `package.json`). Lệnh đó chỉ phải chạy được lúc ship.
  - Bộ test đã đỏ từ trước: Lead ghi các test fail vào `## Verify`; Supervisor nêu rõ lúc trình spec, và anh chọn: sửa luôn trong feature (thêm task), hoặc duyệt một lệnh hẹp hơn có ghi lý do. Nếu không, cổng ship chặn mãi.
  - Bản trình spec của Supervisor (rev 5.10) thêm lệnh kiểm và kết quả lần chạy ban đầu, ngay trước đường dẫn file. Anh duyệt lệnh cùng lúc duyệt spec.
  - Spec bản mới đổi `verify` thì phải duyệt lại như mọi version mới. Lệnh `verify` của từng task trong plan không đổi.
- Rev 5.12 (K2, [smoke rev 5.11](../../research/smoke-2026-10-25-rev511.md)): lệnh kiểm không được pass khi không có test nào chạy; nếu không, một feature xoá hết test vẫn ship xanh. Smoke: repo chưa có test, `npm test` (= `node --test`) exit 0 với `# tests 0`; spec ghi `verify: ["npm test"]`, luật "N > 0" chỉ nằm trong lời văn của `## Verify` và trong verify của T1.
  - Có runner pass với 0 test (`node --test`, `go test ./...` khi không có file test, `cargo test`), có runner tự fail (pytest exit 5, vitest). Baseline ra 0 test, hoặc runner exit 0 khi không thấy test, thì Lead ghi vào `verify` một lệnh fail cả khi không test nào pass, giữ exit code của runner.
  - Lệnh đó viết thành một lệnh trong `( … )`, vì ship nối các lệnh `verify` bằng `" && "`. Ví dụ, wrapper của T1 trong smoke: `(out="$(npm test -- --test-reporter=tap 2>&1)"; rc=$?; printf '%s\n' "$out"; test $rc -eq 0 && printf '%s\n' "$out" | grep -Eq '^# pass [1-9][0-9]*$' && printf '%s\n' "$out" | grep -Eq '^# fail 0$')`.
  - Mục `## Verify` có một dòng nói cái gì làm lệnh fail khi không có test nào chạy: chính runner, hay wrapper.
  - Bản trình spec của Supervisor nêu dòng đó cùng lệnh kiểm và baseline. Mục không nói, hoặc lệnh vẫn pass với 0 test, thì Supervisor gửi spec lại cho Lead trước khi xin duyệt.
  - Plugin không đếm test và không parse output của runner: luật nằm ở prompt Lead, ở bước đối chiếu của Supervisor và ở cổng duyệt spec của anh. Rủi ro còn lại: Lead và Supervisor cùng nhận định sai một runner, và anh duyệt lệnh đó.
- Rev 5.13, lệnh cài dependency (`setup`; [smoke clone grasp](../../research/smoke-2026-10-25-grasp-clone.md)); rev 5.17 bỏ phần offline:
  - Worktree SLP luôn bắt đầu không có dependency. Repo có dependency thì Lead ghi một lệnh `setup` cài chúng. Rev 5.17: `setup` chạy online qua `sandbox.runner` (có mạng), ví dụ `pnpm install --frozen-lockfile` hay `npm ci`; không còn đòi `--offline` hay `--store-dir`. (Rev 5.13–5.16: cài offline từ cache gói của máy, vì runner không có mạng.)
  - `slp_spec` nhận trường tuỳ chọn `setup: string`. Có thì lệnh đó phải nằm nguyên văn trong mục `## Verify`, cùng luật với `verify`. Repo không có dependency thì bỏ trống, và plugin không cài gì.
  - Lead thử `setup` rồi `verify` một lần trên bản `git archive` của HEAD dưới `$TMPDIR`, và ghi kết quả vào `## Verify`.
  - Bản trình spec của Supervisor nêu lệnh setup cùng lệnh kiểm; anh duyệt nó cùng spec. Plugin dùng `setup` của spec đã duyệt mới nhất (§7 luật chung).

- Gói mới (rev 5.16: run P2, Lead không tra được registry, spec đẩy việc cài `better-sqlite3` sang anh, gói vào `main` không qua review; rev 5.17 bỏ đường offline: Lead không làm đầy cache trong `$TMPDIR` nữa):
  - Lead chọn version trên registry (`pnpm view`, `pip index versions`…; §4 Lead tìm hiểu).
  - Spec ghi tên gói, version và lệnh thêm gói online (ví dụ `pnpm add better-sqlite3@12.5.0`) trong task đầu dùng nó. Anh duyệt cùng spec.
  - Peer chạy lệnh đó trong task của nó, nên manifest và lockfile đổi trên nhánh feature, qua verify và review như mọi code khác. Plugin chạy `setup` online cho các worktree sau.
  - Script cài đặt (`postinstall`) của gói chạy trong shell của Peer với quyền của anh (§13).
- Rev 5.17, bảng ví dụ và cách chạy (cho QA, §6.8):
  - Spec có mục bắt buộc `## Examples`: một bảng, mỗi dòng một ví dụ có mã `E1`, `E2`…, gồm ca thường, ca biên và ca lỗi. Cột: mã; làm gì (input, hay thao tác của người dùng); thấy gì (kết quả mong đợi, cụ thể tới mức kiểm được). `slp_spec` từ chối spec thiếu mục này hay không có dòng `E#` nào, và kết quả liệt kê các mã.
  - Đây là bảng ví dụ Supervisor trình anh lúc xin duyệt (rev 5.10): Supervisor dịch đúng bảng này sang ngôn ngữ của anh, không soạn bảng khác, nên anh duyệt đúng cái QA sẽ chạy.
  - Mục tuỳ chọn `## Run`: cách dựng app để thử, ví dụ lệnh `pnpm dev`, URL `http://localhost:5173`, tài khoản thử, tên file cấu hình không nằm trong git (`.env`) mà app cần. Feature chỉ là hàm thư viện thì bỏ trống; QA tự viết script ngắn gọi thư viện.
  - QA kiểm theo cả spec, không chỉ bảng: bảng là phần anh nói rõ nhất "làm vầy thì thấy vầy", QA chạy hết bảng trước rồi kiểm mọi điều khác spec nói (§6.8).
  - Spec bản mới đổi `## Examples` thì duyệt lại như mọi version mới; QA luôn dùng bảng của spec đã duyệt mới nhất.
- Rev 5.24: anh duyệt bản spec đầu tiên được duyệt, và mọi bản sau mang thay đổi thuộc phía anh (xem danh sách ở §6.5). Bản sau mà mọi thay đổi là sửa đổi của Supervisor (câu chữ, chi tiết kỹ thuật, sửa cho khớp cái đã chạy hoặc đã accept) thì Supervisor duyệt bằng `slp_approve_spec {version, changes, amendments}`. Plugin không đọc được nghĩa của spec; nó tin lời Supervisor (mô hình tin cậy rev 5.17) và in lời đó vào gói ship. Nói gọn: sau lần duyệt đầu của anh, Supervisor duyệt được mọi bản spec sau chỉ bằng lời khai của nó rằng không có gì thuộc phía anh; plugin không kiểm lời khai đó, gói ship in nó ra cùng các premise có hiệu lực nhờ lần duyệt đó (anh không được trình các premise này). Phần plugin đọc được máy móc thì nó đọc (review cuối F3): `slp_approve_spec` so bản mới với bản đã duyệt ở lệnh `verify`, lệnh `setup` (của từng repo, kể cả repo thêm hay bớt) và bảng Examples (id thêm, bớt, dòng đổi), ghi vào `changedGates` của `spec_approved`, báo Supervisor trong kết quả tool, và gói ship in ra trên dòng của bản đó. Không từ chối: anh thấy ở gói ship. `version` phải là bản mới nhất: Lead ghi bản mới giữa chừng thì lần duyệt bị từ chối. Tin Lead gửi Supervisor khi có bản sau nêu hai đường này, đường dẫn file của bản đã duyệt gần nhất, và ranh giới phía anh đầy đủ.
- Rev 5.14 (H-1): ngay trước khi ghi `spec`, `slp_spec` đồng bộ tin của anh trong timeline của Supervisor và của Lead, để một câu "ok" gõ trước khi bản này tồn tại được ghi trước nó. Đồng bộ lỗi thì ghi log và vẫn ghi spec (không từ chối): phép so ở §7.6 dùng giờ gửi của tin nên vẫn đúng. Tin trình spec gửi Supervisor kèm cảnh báo base nếu lúc Lead khởi động fetch lỗi (§7.4).

- Rev 5.25: feature có thứ người nhìn thấy thì spec có mục `## Design`. Có hướng đã chọn: tên hướng và D# của nó, từng màn hình ứng với ảnh nào, cái gì cố định (bố cục, component, chữ) và cái gì tự do, dòng E# nào QA so với ảnh nào. `ui: existing`: tên màn hình và pattern dùng lại, kèm đường dẫn. `slp_spec` luôn lưu spec. Khi chưa có bản spec nào được duyệt, mà survey ghi `new` và chưa có hướng được chọn (anh cũng không bỏ bước design), hoặc thiếu `## Design`, tin plugin gửi Supervisor có dòng 'Design check (rev 5.25): …' bảo trả spec về Lead trước, chưa hỏi anh duyệt; kết quả trả cho Lead cũng có dòng đó. Sau lần anh duyệt đầu, câu hỏi design đã chốt: các bản sau không có dòng này. Đây là kiểm đầu vào của spec như `chosen` của rev 5.18, không phải cổng. Bản spec có `## Design` thì lời dẫn anh đọc spec có mục này ngay sau bảng Examples. Bản spec sau bản đã duyệt mà đổi nội dung `## Design` (không tính khoảng trắng) thì `changedGates` (rev 5.24) ghi dòng `design section changed`, gói ship in ra (bản đã duyệt không có mục `## Design` thì không ghi: Lead của feature chạy từ trước lần reload thêm mục này, đó không phải đổi điều anh đã chọn); đổi hướng đã chọn hoặc điều `## Design` cố định là đổi điều anh đã chốt, nên Supervisor đưa anh duyệt, trừ khi chính anh vừa chọn hướng đó.

### 6.3 Plan (Lead viết, Supervisor duyệt)

- Theo `superpowers:writing-plans` (đã kiểm S6: agent Claude trong Paseo nạp được Superpowers); nếu Lead đổi sang vendor không có skill, prompt vai Lead chứa format.
- Plan ghi quyết định, không ghi code (tinh thần 6.4.2): signature, assertion của test, giá trị lấy từ spec.
- Mỗi task: `**Outcome:**` anh hoặc task sau làm được gì khi task xong (rev 5.8; mô tả, không thuộc `taskDef`); `**Depends on:** D#, H#, T#`; task kiểm chứng: `**Verifies:** H#`; `**Touch set:**` file/module dự kiến sửa, contract chung ghi dạng `contract:<tên>`; tuỳ chọn `**Waits on:** <slug>` (chờ feature khác nhả contract); lệnh verify; tuỳ chọn `**Model:**` (chỉ trong `models.allowed`; bỏ trống = model của profile `slp-peer-impl`).
- Global Constraints: mỗi dòng kết bằng `[D#]`, `[H#]`, `[Goal]`, `[HC]`, hoặc `[Repo]`.
- Task `Depends on` một H# open phải đứng sau task `Verifies` H# đó.
- Supervisor từ chối plan khi: thiếu thứ tự verify-trước; task không nêu outcome hoặc lệnh verify không chạm tới outcome đó (test xanh không chứng minh UI dùng được hay save/reopen chạy); vượt ngân sách.
- Rev 5.18: `checkPlan` cảnh báo `size_over_estimate` khi số task chưa accepted của plan > 1,5 × `size.tasks` của phương án đã chọn (§5.3). Task đã accepted không tính, nên các vòng sửa sau QA (plan version mới) không cảnh báo lại. Chỉ cảnh báo, không từ chối: `slp_plan` vẫn lưu plan, cảnh báo đi cùng plan tới Supervisor như các cảnh báo khác của `checkPlan`. `flags.supervisorPlanApproval: false` (plan tự duyệt): plugin vẫn báo Supervisor cảnh báo đó một tin, không làm chậm việc chạy. Supervisor hỏi Lead task nào đẩy outcome. Lúc duyệt plan, Supervisor cũng so store, job, contract của plan với phương án đã chọn (`oneWayDoors`, `affected`, `size.newArtifacts`): Lead có thể ước phình hay dồn việc thừa vào một task, nên luật kiểm outcome ở trên giữ nguyên. Không có khảo sát hay không có `chosen` → không cảnh báo.
- Lead tách outcome bắt buộc khỏi cách làm đã chọn: một lựa chọn thiết kế hay yêu cầu của bản sau không tự thành điều kiện của task hiện tại. Chọn bước nhỏ nhất chạy được end-to-end; route nào thêm việc mà không đẩy outcome thì mở lại. Plugin từ chối `slp_approve_plan` khi plan chạm một `contract:` đang do feature khác giữ mà task chạm nó không có `Waits on` feature đó.

- Rev 5.25: task tạo ra thứ người nhìn thấy mang `visible: true` và đứng sớm nhất mà phụ thuộc của nó cho phép. Plan có task `visible` chạy sau những task nó không cần thì nhận cảnh báo `visible_late` (không tính task đã accept); cảnh báo đi kèm plan khi plan tới Supervisor duyệt (plan tự duyệt khi `flags.supervisorPlanApproval` tắt thì chỉ Lead thấy, trong kết quả `slp_plan`), không bao giờ chặn. Với `ui: existing`, plugin thêm mục `## Screenshot` vào brief của task `visible` đầu tiên; Peer chụp màn hình, lưu ngoài worktree, đưa đường dẫn vào `slp_report pictures`; plugin chỉ nhận ảnh từ report của task đó, chép vào `design/tasks/<task>-<n>/` và gửi Supervisor bộ ảnh đầu tiên của feature, một lần, để chuyển anh xem; không có câu hỏi nào. Đường dẫn ảnh sai, hoặc file không giống ảnh, thì report vẫn được ghi, plugin chỉ nêu tên file không chép được. Ảnh từ report của task khác không được chép, kết quả nói rõ.
- Rev 5.26, gap của khảo sát: `slp_plan` nhận `gaps`, mỗi gap `G#` của khảo sát mà plan trả lời (§5.3) một mục `{gap, status, note, hypothesis?}`. `closed`: `note` ghi đã đọc hay chạy gì và kết quả. `carried`: `hypothesis` là một H# của spec đã duyệt; một task `Verifies` nó, và các task dựa vào vùng đó ghi `Depends on` H# ấy, nên luật "task `Depends on` một H# open phải đứng sau task `Verifies`" ở trên giữ đúng thứ tự. Chưa có H# cho một gap cần `carried`: Lead nộp một spec version có H# đó trước; bản chỉ thêm H# như vậy thì Supervisor tự duyệt bằng `slp_approve_spec` (rev 5.24), trừ khi nó chạm phía anh. `accepted`: `note` ghi vì sao gap không đổi được cỡ hay thiết kế. Gap không có trạng thái → `checkPlan` báo lỗi `gap_without_status`, `slp_plan` từ chối, nêu từng gap còn thiếu và ba trạng thái, không ghi gì. Đây là lần từ chối duy nhất; trạng thái có đủ tốt không là phần Supervisor đọc lúc duyệt plan. `carried` mà không có H#, H# không phải giả thuyết của feature, hay không task nào của plan `Verifies` nó (và H# chưa confirmed) → cảnh báo `gap_carried_unverified`, không từ chối. Trạng thái gửi cho một mã gap khảo sát không có thì bị bỏ; kết quả `slp_plan` báo Lead một dòng, không từ chối (review cuối M3). Plugin in trạng thái vào file plan (mục `## Survey gaps (survey v<N>)`, trước `## Tasks the plugin runs`, nên sha256 được duyệt phủ cả trạng thái) và vào tin gửi Supervisor; plan tự duyệt thì chúng đi cùng tin của cảnh báo cỡ, kèm các cảnh báo `gap_carried_unverified` của plan đó, và chỉ khi chúng khác plan version trước (khác version khảo sát, hay khác `gap`, `status`, `note`, `hypothesis`): plan vòng sửa giữ nguyên trạng thái và không có cảnh báo cỡ thì không gửi gì tới Supervisor, như trước rev 5.26 (review cuối M1, M2). Plan version sau giữ trạng thái của version trước (§5.3), nên plan của vòng sửa sau QA không phải gửi lại. `slp_approve_plan` không kiểm lại gap. Không có khảo sát, khảo sát không có gap, khảo sát không có mã gap (ghi trước rev 5.26, hay gửi không kèm `concerns`), hay `flags.survey` tắt → không hỏi gì.
- Rev 5.26, điều lên tới anh từ một gap (Supervisor đọc lúc duyệt plan, plugin không kiểm): gap `closed` mà thêm việc ngoài spec hay vượt ước lượng → lên anh, theo danh sách "việc lên tới anh" của rev 5.24 (§6.5); gap `accepted` mà có thể làm mất dữ liệu hay hở bảo mật → lên anh, cùng luật với finding để lại không sửa (rev 5.23, ca 3). Gap `accepted` nằm trong code mà task của plan chạm thì gửi lại Lead.
- Rev 5.26, `mechanism`: task làm một cơ chế dễ sai tinh vi (xử lý xung đột, chạy đồng thời, thứ tự migration) ghi `mechanism`: pattern có sẵn trong repo mà nó dùng lại, kèm file, hoặc thiết kế trong vài dòng khi repo chưa có. Mô tả, không thuộc `taskDef`, không bắt buộc. Plugin đưa nó vào brief của Peer và của reviewer (mục `## Mechanism`). Với reviewer, `mechanism` không phải một dòng spec: lệch khỏi nó được xếp mức theo tác hại, và một cách làm khác vẫn đúng spec là `non_blocking`. Lúc duyệt plan, Supervisor hỏi Lead khi một task loại này chưa accepted mà thiếu `mechanism`. Lead chạy từ trước rev 5.26 có thể không có trường `mechanism` và ghi cơ chế vào `outcome` của task; Supervisor nhận cách đó (review cuối I1). Ca thật: ở huskit `scheduling-1b4-staff-hours`, lời giải của T3 là pattern week-draft của chính repo, tới review thứ tư mới tìm ra.
- Rev 5.27: `slp_plan` trả lịch song song plugin suy ra từ `dependsOn` và touch set (mục trùng nhau thì phải chạy nối tiếp; mục kết thúc bằng `/` là thư mục, đè mọi đường dẫn bên dưới). Supervisor đọc lịch khi duyệt plan.

### 6.4 Song song giữa các feature

- Mỗi feature có Supervisor riêng; các Supervisor không nhắn nhau. Phần xuyên feature do plugin làm, theo luật cố định:
  - **Contract chung:** lúc `slp_approve_plan`, mỗi `contract:<tên>` trong plan được ghi `contract_claim` cho feature nếu chưa feature đang chạy nào giữ. Đang bị giữ → task chạm nó phải có `Waits on: <slug giữ>`, không thì plugin từ chối duyệt. Mỗi contract có một hàng chờ theo thứ tự duyệt plan; feature đầu hàng giữ contract. Feature giữ `shipped` hoặc dừng, hoặc plan mới của nó bỏ contract đó → `contract_release`; feature kế tiếp trong hàng giữ contract và Lead, Supervisor của nó được báo. v1 không chuyển chủ theo cách khác. Không xếp được → Supervisor hỏi anh thứ tự.
  - **Trùng file lặt vặt** (i18n, registry) → cho chạy, resolve lúc merge.
- Trước khi duyệt plan, Supervisor đọc digest của các feature đang chạy (chỉ đọc) để thấy chỗ chạm nhau mà luật trên không bắt (ví dụ cùng sửa một module nhưng không khai contract) và hỏi anh nếu cần.
- Trong lúc chạy: plugin canh touch set (§7).
- Sau khi một feature ship: plugin báo Lead và Supervisor của các feature còn lại; mỗi Lead yêu cầu plugin merge main vào branch (hook tắt). Conflict → Lead giao một task resolve cho Peer-impl như task thường; sau đó plugin chạy lại verify, ghi `evidence` mới.
- Trần writer: tối đa `limits.maxWriters` Peer-impl đang chạy trên toàn project (mặc định 2; rev 5.11, trước là `projects.<name>.maxWriters`); `slp_spawn` vượt trần thì xếp hàng. Rev 5.27: thêm trần `limits.peersPerFeature` trong một feature (§6.10). Rev 5.21: đếm theo repo của task, xuyên project nhà (§6.9).

### 6.5 Feedback ngược lên

**Challenge** — quyền, không phải nghĩa vụ; phải có bằng chứng.

1. Người phát hiện dừng tại chỗ phát hiện; không viết workaround để giữ tiền đề/plan.
2. Viết test tái hiện (nếu là code) trong worktree của mình.
3. Gọi `slp_challenge` (target, claim, evidence, impact, smallest_correction), kết thúc turn với `CHALLENGED`. Plugin commit trạng thái worktree (gồm test tái hiện) làm commit bằng chứng, chạy test đó qua `sandbox.runner`, ghi `evidence`. Peer giữ scope và worktree trong lúc chờ.
4. Người nhận tái hiện bằng chứng (tự chạy, hoặc nhờ Peer-review chạy) trên đúng commit.
5. Phân loại:

| Target | Ai quyết | Xử lý |
|---|---|---|
| Chỉ plan (spec đúng) | Lead | Ruling R# + plan version mới; task accepted `Depends on` task bị đổi → `stale` → mở lại; follow-up cho chính Peer đó |
| Contract trong spec, D#/H# | Anh | Park task phụ thuộc; chạy tiếp task độc lập; Lead → Supervisor; Supervisor gom **một** câu hỏi: supersede (kèm đề xuất) / giữ (cần lý do) / đổi goal (dừng feature, brainstorm lại) |
| Bác | Lead (mức plan) | Ghi lý do; Peer làm tiếp task gốc; chỉ mở lại với bằng chứng mới |

6. Sau khi anh supersede: Lead sửa spec/plan thành version mới; task `stale` mở lại; bằng chứng làm mới trên trạng thái mới.

Lead tự đối chiếu với tiền đề (không chờ Peer) khi: eval/gate fail; một task tới fix round 3; một task `Verifies` xong (đạt → `confirms`; không đạt → challenge lên Supervisor). Cấm phản ứng kiểu Owner Assistant 09-25: gặp bằng chứng ngược mà thêm lớp bảo vệ, cắt prompt, thêm logging để giữ tiền đề.

Không phải challenge:
- Cách hay hơn mà plan vẫn đúng: nếu là chi tiết không bị khoá thì cứ làm; nếu chạm thứ đã khoá thì ghi `suggestion` trong báo cáo.
- Nghi ngờ không bằng chứng: hoàn thành task, báo `done_with_concerns`.

**Report của Peer và quyết định của Lead** (rev 5.8):
- Nội dung `slp_report`: đã làm gì; bốn danh sách ngắn: đã kiểm (lệnh và kết quả), chưa kiểm, fail, chưa biết; rủi ro còn lại. Bằng chứng phải khớp outcome của task.
- Peer có ba cách dừng có kiểu, mỗi cách kèm bằng chứng, hệ quả và quyết định hoặc dependency cần: tiền đề sai → `slp_challenge`; thiếu một tiền đề chưa ai sở hữu → `blocked` loại dependency; hết đường an toàn trong task → `blocked`.
- Lead đóng mỗi report bằng một quyết định: accept (`slp_accept`); yêu cầu sửa cụ thể (`slp_send` tới task, nêu thiếu gì); release kèm lý do (`slp_release`); hoặc hoãn, nêu ai giữ bước tiếp và lúc quay lại. Im lặng, "DONE" hay test xanh không phải quyết định. Gói kiểm (§7.7) liệt kê mọi report còn chờ Lead.

**Mức finding của review** (rev 5.23): rev 5.23 thay điều kiện chặn: không còn chặn theo mức critical/high, mà theo việc finding có chỉ ra được dòng spec hay không. Mức medium và low vẫn do Lead quyết như rev 5.20. Rev 5.28: finding `blocking` còn cần `trigger`, `repro`, `rule` (§6.11).
- `blocking`: code vi phạm một dòng của spec (contract C#, Example E#, quyết định D#, lệnh `verify`, hay dòng spec giữ hành vi cũ); finding phải có `spec` nêu dòng đó. Một biến thể mà spec không mô tả không phải là dòng đó. Peer sửa.
- `outside_spec`: reviewer đánh critical hoặc high mà không nêu được dòng spec. Không làm review fail. Lead và Supervisor chốt (§5.3): sửa ngay, để sau, hay bỏ. Lead cân: ai gặp ca đó và bao lâu một lần, nặng đến đâu, sửa bây giờ hay sau tốn bao nhiêu, và brief nói gì đang bị đe doạ.
- `non_blocking`: medium và low; Lead quyết một mình (rev 5.20, không đổi).
- Lên anh (rev 5.23), Supervisor gom một câu hỏi, chỉ trong ba ca: hai vai không thống nhất (sau khi Lead đã sửa ruling một lần); cách sửa đổi điều anh đã chốt hoặc thêm task, vượt ước lượng; hai vai muốn để lại lỗi mất dữ liệu hoặc hở bảo mật. Mọi ca khác hai vai tự chốt. Supervisor báo Lead điều anh quyết; Lead ghi ruling theo đó, và Supervisor trả lời ruling ấy bằng `slp_settle` kèm `quote` (§7.6).
- Brief của reviewer kế tiếp có mục `## Settled outside the spec` liệt kê các mục `later` và `drop` đã đồng ý, để không mở lại khi diff không đổi chúng.
- Ngay sau mục đó là `## Agreed to fix` (khi có): các mục `fix` đã đồng ý, dạng `- fix (R#): <finding>`, kèm câu "The Lead and the Supervisor agreed these are fixed in this commit. Check each one; one that is not fixed is a finding." Nhờ mục này, review sạch của commit sửa không bỏ sót mục `fix` (review task và review cuối như nhau).

**Challenge mức spec do Supervisor đóng** (rev 5.24):
- Supervisor tự đóng bằng `slp_resolve` khi kết quả không chạm phía anh: bác, hoặc nhận như một sửa đổi. Một lần gọi đóng mọi challenge mức spec đang mở của Lead và Peer trên cùng target; Lead vẫn không đóng được.
- Challenge do chính Supervisor nêu là câu hỏi gửi anh (nó làm hiện "Waiting on human" và lời nhắc), nên `slp_resolve` không đóng nó và Supervisor cũng không tự đóng được: chỉ `slp_human_decision` đóng. Còn một challenge như vậy mở trên target thì kết quả tool và tin gửi Lead nói rõ, và task đang parked vì target đó vẫn parked.
- Sửa đổi do chính Supervisor nghĩ ra thì không nêu challenge (nêu là báo anh ngay): gửi Lead rồi duyệt bản spec bằng `slp_approve_spec`. Anh không đồng ý với điều Supervisor đã tự quyết thì Supervisor nêu challenge mới về điều đó, hỏi anh, ghi `slp_human_decision`; quyết định của anh thay quyết định của nó.
- `replacement` gửi kèm "rejected" hoặc kèm challenge mức plan không được ghi; kết quả tool nói "Replacement ignored" và lý do. Có `replacement` thì premise bị challenge được thay ngay (như `supersede` của anh), premise mới có source `supervisor`. Thay một premise anh đã quyết bị từ chối: premise có source `human`, premise anh đưa vào hiệu lực bằng `supersede` (event `supersede` có `quote`), hoặc premise anh bảo giữ (`human_decision` `keep` trỏ tới nó) (review cuối F1: `slp_human_decision` không ghi source `human` cho premise thay thế nếu Supervisor không truyền, nên chỉ xét source thì sót đúng các quyết định mới nhất của anh). Việc đó là của anh, qua `slp_human_decision`; câu từ chối bảo Supervisor nêu challenge của chính nó về premise đó để việc chờ anh hiện ra và được nhắc. Đây vẫn là phép từ chối số 2 của rev 5.24, không phải phép mới.
- Còn challenge của chính Supervisor mở trên cùng target mà Supervisor nhận challenge của Lead hay Peer kèm `replacement` (review cuối F2): plugin không ghi premise thay thế lẫn `supersede`; challenge của Lead, Peer vẫn đóng là accepted (không có trường `replacement`), và kết quả tool cùng tin gửi Lead nói `Replacement held: <C#> wait(s) on the human about <target>; their answer decides it.`; tin gửi Lead nói thêm `Do not put a change to <target> in a spec version before the human answers <C#>.` thay cho câu "do not wait for the human". Nhờ vậy câu trả lời của anh (`keep` hay `supersede`) ghi được đúng sự thật. Ghi lại và nói ra, không từ chối. Target không phải premise thì `replacement` thành premise mới, có hiệu lực khi một bản spec đã duyệt nêu nó.
- Lời nhắc challenge quá hạn (`limits.challengeAnswerMinutes`) giữ nguyên nhịp, đổi chữ cho challenge mức spec: Lead được bảo là nó không đóng được, hãy leo thang hoặc nhắc Supervisor; Supervisor được bảo tự quyết hoặc đưa lên anh.
- Việc lên tới anh: mục tiêu; phạm vi hoặc chi phí (việc ngoài spec cần task mới hoặc vượt ước lượng; cửa một chiều mới); đổi hành vi anh đã chốt (D# source "human"); hành động không hoàn tác được hoặc ra khỏi máy; lần duyệt spec đầu; ship. "Anh đã chốt" gồm cả D# anh đưa vào bằng `supersede` và D# anh bảo giữ (`keep`), dù source của nó không phải "human" (review cuối F1); câu line A trong prompt (`LINE_A`) giữ nguyên chữ, prompt có thêm câu nói điều này.

**`slp_ask` / `slp_answer`** — kênh hỏi không chặn:
- Peer → Lead, Lead → Supervisor. Plugin giao câu hỏi khi người nhận kết thúc turn (không ngắt giữa turn), giao câu trả lời ngược lại cho người hỏi.
- Q#/answer nằm trong state. Câu trả lời làm đổi hướng → Lead ghi thêm ruling hoặc challenge tương ứng.

### 6.6 Không ngồi chờ

Quyết định hay dependency vừa xong thì làm tiếp task sẵn sàng kế tiếp; xác nhận hay cập nhật tài liệu không phải điểm dừng. Không còn việc sẵn sàng thì Lead nêu đúng input hoặc quyền đang thiếu, ai giữ, và event nào cho đi tiếp. Không hỏi lại quyền đã cấp, không tự đặt thêm cổng duyệt (rev 5.8).

Ngoài brainstorm và 2 cổng, hệ thống không chờ anh. Khi đang chờ quyết định về một tiền đề, task độc lập vẫn chạy. Khi mọi task đều kẹt, Supervisor gửi câu hỏi gom.

Rev 5.9: vai SLP không còn Paseo tools, nên không tạo được heartbeat. Thay vào đó plugin nhắc: gói kiểm (§7.7) có dòng "Waiting on human" kèm số phút; quá `limits.humanReminderMinutes` (mặc định 30) thì Supervisor nhắc anh một dòng trong tab của mình. Paseo đánh dấu tab có tin mới.

Rev 5.18 (2026-12-04, anh báo không có noti khi cần anh quyết): Paseo chỉ báo một lần cho mỗi lượt "finished" chưa đọc, mà tin của plugin cứ làm Supervisor chạy turn mới, nên lượt hỏi anh thường không được báo; Lead và Peer có parent nên Paseo không báo anh bao giờ. Từ Paseo 0.18 plugin tự gửi noti (`server.notifications.send`) cho mỗi việc chờ anh ở trên (spec, ship, challenge của Supervisor, permission): một lần trong tick 30 giây ngay khi có việc chờ, một lần nữa cùng lời nhắc `limits.humanReminderMinutes`. Bấm noti mở tab Supervisor, hoặc tab agent đang xin permission. Paseo chọn kênh: anh đang xem đúng tab thì im; máy có người dùng trong 3 phút thì báo trên desktop; vắng hơn thì push về điện thoại đã pair Paseo, chưa pair thì mất. Paseo cũ hơn 0.18 không có API này: chỉ còn lời nhắc trong tab. Câu hỏi brainstorm chưa có noti riêng.

Rev 5.33 (2026-12-16, anh báo vẫn không nhận noti; anh chọn "Sửa phía SLP"): log daemon Paseo 0.21.3 cho thấy 5 noti của SLP bị bỏ với `suppressed`, lý do `focused`: cửa sổ Paseo đang hiện và đang chọn tab Supervisor, dù anh làm việc ở app khác (lần gần nhất 15:47 ngày 16/12, long-content chờ anh). Plugin bỏ `open` khỏi noti (`NotificationInput` chỉ còn `title`, `body`, `key`; `HumanWait` bỏ `agentId`), nên Paseo không còn chặn vì đang xem tab. Đổi lại, bấm noti chỉ mở Paseo, không nhảy tới tab; body vẫn ghi feature và agent xin permission. Hai đường mất còn lại nằm ngoài plugin: vắng hơn 3 phút mà chưa pair điện thoại (`tokenCount: 0`), và macOS chưa có mục Paseo trong Notifications.

Rev 5.34 (2026-12-16, anh chạy thử Supervisor Codex Astra 6.3 high, thấy gọi tool nhiều; anh chọn "Sửa prompt"): 14 phút brainstorm có 67 tool call, 31 là `slp_state`/`slp_activity` trong vòng lặp, 10 lần có sleep 6–18 giây, để xem Lead xong chưa. Supervisor Claude cùng giai đoạn (7 session): 5–31 call, 0–3 lần đọc `slp_state`/`slp_activity`, không sleep. Router chỉ giao tin `queue` khi người nhận rảnh và Lead không được chen vào lượt Supervisor, nên chờ trong lượt chỉ làm tin của Lead đến chậm hơn. Prompt Supervisor (Life cycle) thêm: gọi Lead vào hoặc gửi yêu cầu thì hết lượt; tin `[SLP from lead · …]` chỉ tới khi lượt đã hết; không loop hay sleep quanh `slp_state`/`slp_activity`; chỉ đọc một lần khi có tin hoặc anh cho lý do. Chỉ áp cho Supervisor tạo sau reload.

Rev 5.14: feature đã push mà PR chưa mở (§5.3) không được tính là đang chờ anh duyệt ship, nên không có lời nhắc đó. Thay vào đó, quá `limits.humanReminderMinutes` thì Supervisor được nhắc một lần: đã push, PR chưa mở, contract của feature còn giữ; sửa `gh` rồi gọi lại `slp_ship` (chỉ mở PR), không hỏi anh duyệt lại. Gói kiểm có mục "Waiting on you (Supervisor)" nêu đúng việc đó.

Agent chờ permission của anh cũng hiện trong gói kiểm, và Supervisor báo anh. T21 có một Lead treo 75 phút ở một popup mà không ai được báo, vì timer đã dừng (§7.7). Supervisor không bao giờ tự trả lời thay anh ở cổng.

Rev 5.16 (run P2: ba lần anh phải hỏi "cần tao làm gì"): mỗi tin Supervisor gửi anh kết thúc bằng một dòng nêu việc của anh, bằng ngôn ngữ và cách xưng hô anh dùng, ví dụ "Việc của m: duyệt spec v2", hoặc "Việc của m: không có". Trước khi hỏi anh về một item cần quyết (challenge, câu hỏi gom, leo thang), Supervisor ghi item đó vào plugin trước, rồi mới hỏi; như vậy câu trả lời của anh luôn đến sau item và qua được §7.6 (run P2: "tao chọn B cho Medium" bị từ chối vì anh trả lời trước khi item được mở, và anh gõ lại sau 4 ngày).

Rev 5.24, hỏi một lần: Supervisor nói với anh điều nó cần khi nhu cầu xuất hiện và khi nhu cầu đổi. Dòng "Việc của m: …" chỉ kết một tin có yêu cầu mới hoặc khác; không còn dòng "Việc của m: không có" (thay quy tắc rev 5.16). Tick kiểm không đổi gì cho anh thì Supervisor không nhắn anh. Lời nhắc của plugin sau `limits.humanReminderMinutes` là lần lặp duy nhất. Với một bản spec đến sau một bản đã duyệt, plugin không gửi noti ngay (bản đó có thể do Supervisor duyệt); quá `limits.humanReminderMinutes` mà chưa ai duyệt thì Supervisor được nhắc một lần (tự duyệt nếu chỉ mang sửa đổi của nó, không thì nhắc anh) và anh nhận một noti. Bộ nhớ "đã nhắc" nằm trong RAM: reload plugin có thể nhắc thêm một lần.

### 6.7 Ship

- Gói ship: diff tóm tắt (file, dòng), success criteria từng cái → bằng chứng, `evidence` của plugin trên commit ship, danh sách rulings kèm `cost_if_wrong`, giả thuyết còn open, những gì khác với brief. Rev 5.16: thêm các `host_commit` của Supervisor từ khi feature bắt đầu (rev 5.17: không còn `host_run`). Rev 5.17: mục `## QA` ngay sau Evidence: điểm `fail` / `unclear` đứng đầu, rồi `blocked`, `note`, bảng `E#` và danh sách điều đã kiểm (§6.8).
- Rev 5.23: gói ship có thêm mục `## Found outside the spec`, đứng trước `## Rulings` (sau mục QA): mỗi finding ngoài spec đã chốt và đã được đồng ý, một dòng, kèm cách xử (`fix now`, `left for later`, `dropped`), lý do, và ai quyết (Lead và Supervisor, hoặc anh khi Supervisor đã hỏi anh). Không có finding nào được chốt thì không có mục này.
- Rev 5.24: gói ship có thêm mục `## Decided without you`, đứng sau `## Found outside the spec` và trước `## Rulings`, chỉ hiện khi có nội dung: mỗi challenge mức spec Supervisor tự đóng (bác hay nhận, premise nào bị thay, lý do); mỗi bản spec Supervisor tự duyệt (``Spec changed without your approval: v3, <changes> (challenges C3, C4); put in force: D9 <title>; changes what you approved: verify: `npm test` → `npm test -- --run`; examples added: E7``), kèm các premise có hiệu lực nhờ lần duyệt đó và, khi có, những gì bản đó đổi trong lệnh `verify`, `setup` hay bảng Examples anh đã duyệt (review cuối F3); mỗi lựa chọn Supervisor tự đặt lúc brainstorm (D# source "self" từ brief) còn hiệu lực. Supervisor trình mục này cho anh cùng dòng "On approval".
- Rev 5.16: ở local mode, sau khi ship Supervisor merge `feat/<slug>` vào base như một việc host, theo mode anh chọn (Always Ask: popup); lần merge đó thành một `host_commit`. Với remote, anh vẫn merge PR.
- Rev 5.17, push nhánh base: ở remote mode, commit của Supervisor trên base (việc host) không đi qua `slp_ship`. Supervisor hỏi anh, và sau khi anh đồng ý một dòng thì tự push nhánh base lên `ship.remote` từ shell của mình. Luật prompt; plugin không kiểm quote và không chặn lần push này. Remote từ chối (ví dụ branch protection) thì Supervisor báo anh một dòng, kèm lệnh hay link PR để anh làm nốt. Các commit đó vẫn nằm trong `host_commit` và gói ship. Nhánh feature và PR chỉ qua `slp_ship`, như dưới; plugin không còn từ chối `git push`/`gh pr` từ shell, nên đây cũng là luật prompt.
- Anh duyệt bằng một câu trả lời rõ (ví dụ "ship"); không cần gõ hash. Supervisor ghi `human_decision` kèm quote và commit hash của `ship_package` vừa trình; plugin kiểm (§7.6).
- `slp_ship` push `feat/<slug>` và mở PR (gh). Merge PR luôn do anh (rev 5.16: ở local mode, Supervisor merge như trên).
- Rev 5.11: `slp_ship_package` chạy `verify` của spec đã duyệt mới nhất trên HEAD của `feat/<slug>` qua `sandbox.runner`; Diff và PR tính theo `baseBranch` của feature (§7.4).
- Rev 5.12 (final review M5): `slp_ship` kiểm lại rằng `evidence` trên HEAD đã chạy đúng `verify` của spec đã duyệt mới nhất (§5.3). Anh duyệt một spec mới đổi `verify` sau khi gói ship đã trình → `slp_ship` từ chối; Supervisor dựng gói ship mới (chạy lệnh mới) và xin duyệt lại.
- Rev 5.10 (F7): `ship.openPr: false` thì `slp_ship` chỉ push. Gói ship và câu xin duyệt nói đúng điều sẽ xảy ra ("push `feat/<slug>` lên `<remote>`"), không hứa mở PR.
- Rev 5.13: trước `verify`, `slp_ship_package` chạy `setup` của spec đã duyệt mới nhất trong worktree Lead, vì task đã merge có thể đổi lockfile và worktree Lead chưa từng được cài. Setup fail thì không có gói ship; lỗi nêu exit code và đoạn cuối output.
- Rev 5.14, `slp_ship` làm gì là do `slp_ship_package` quyết lúc dựng gói, ghi vào `ship_package.plan` và in ở dòng "On approval":
  - **Local mode** (repo không có remote `ship.remote`): không push, không PR. Dòng in: "slp_ship leaves `feat/<slug>` in the repo: there is no remote `<remote>`, so nothing is pushed and no PR is opened."
  - `ship.openPr: false`: chỉ push.
  - `ship.openPr: true`: push và mở PR bằng `gh`.
  - `ship.openPr: "auto"` (mặc định): push; mở PR khi URL của remote nằm trên `github.com` **và** `gh auth status --hostname github.com` đạt. Không đạt thì chỉ push, và dòng in nêu lý do (remote không ở GitHub, hoặc `gh` chưa đăng nhập hay chưa cài).
  - `slp_ship` không bao giờ làm nhiều hơn `plan` anh đã duyệt: gói nói không push thì không push, kể cả khi sau đó repo có thêm remote; gói nói không PR thì không mở PR. Muốn khác thì dựng gói ship mới. Gói từ trước rev 5.14 không có `plan` thì tính theo config lúc ship.
  - Thứ tự và event: ghi `human_decision approve_ship` → push → ghi `pushed` → PR (nếu có) → ghi `shipped` (`pr`, `pushed`) → nhả contract, báo feature khác.
  - Local mode ghi thẳng `shipped` với `pushed: false`; feature khác được báo là nhánh nằm tại chỗ, chưa push.
  - PR lỗi sau khi push: với `openPr: true` tool trả lỗi và state dừng ở "đã push, PR chưa mở"; với `"auto"` plugin vẫn ghi `shipped` (`pr` trống, `prError`) và kết quả nói anh mở PR bằng tay.
  - Rev 5.15: ở trạng thái "đã push, PR chưa mở", nếu anh quyết đi tiếp không PR, Supervisor gọi `slp_ship` với `without_pr: true` và lời anh. Lời đó phải nằm trong tin mới nhất của anh gửi sau event `pushed`, không bị phủ định, không là câu hỏi. Plugin ghi `human_decision ship_without_pr` và `shipped` (`pr: null`, `pushed: true`, `withoutPr: true`, `prError` từ `ops pr_failed` mà lần `slp_ship` lỗi trước đã ghi), nhả contract và báo feature khác như một lần ship. Chưa push, hoặc gói không hứa PR, thì `without_pr` bị từ chối.
  - `slp_ship` gọi lại chỉ làm phần còn thiếu: đã có `pushed` cho commit đó sau gói mới nhất (hoặc gói không push) và đã có `human_decision approve_ship` thì không kiểm quote, không ghi lại quyết định và không push lại; chưa có gì được push (push lỗi) thì câu duyệt được kiểm lại như lần đầu, để anh rút lại được, và quyết định không ghi lần hai; đã `shipped` thì trả "Already shipped" và không làm gì.

### 6.8 QA nghiệm thu (rev 5.17)

Vì sao: verify chạy test do Peer viết, nên Peer hiểu sai thì test sai theo mà vẫn xanh; reviewer đối chiếu với brief; Lead nghiệm thu việc của chính mình; Supervisor chỉ đọc output test. Trước rev này không ai chạy feature như người dùng trước khi anh duyệt ship; người kiểm thật là anh, sau ship. Rev 5.17 mở localhost nên dựng app trong worktree được. Anh: "ok thêm QA vào spec 5.17 đi"; định nghĩa dưới chốt với anh từng câu ("đầu tiên QA phải verify đc end 2 end chạy đúng", "đúng verify spec của tính năng đó chạy đúng", "test rồi báo 1 lần chứ", "a, gửi Lead sửa, quá 2 vòng mới báo t", "lỗi nhỏ thì cứ note lại thôi, lỗi lớn thì báo t", "a, lỗi do code feature này thì gửi Lead sửa", "a, giữ bảng bắt buộc").

**Mục đích:** trước khi anh duyệt ship, kiểm feature chạy end-to-end đúng như spec đã duyệt mới nhất, trên app thật tại HEAD của `feat/<slug>`. QA không sửa code và không quyết ship.

- **Khi nào:** một lần cuối feature, sau khi Lead báo nghiệm thu xong (§5.3); Supervisor gọi `slp_qa`. Code đổi sau đó thì QA lại. Plugin từ chối khi feature đã dừng, spec hay plan chưa duyệt, plan đã duyệt mới nhất còn task chưa `accepted` hay `dropped`, có task `stale`/`parked`, còn challenge mở, hoặc spec đã duyệt mới nhất không có `## Examples`; lỗi nêu điều còn thiếu. Lần QA trước chưa đóng thì cũng từ chối ("already running"); mỗi feature chỉ một `slp_qa` chạy một lúc. Chưa có provider `slp-qa` thì từ chối, kèm đoạn JSON cần thêm (§8).
- **Plugin dựng:**
  - worktree dùng-một-lần tại HEAD của `feat/<slug>`, như worktree reviewer;
  - chạy `setup` của spec đã duyệt mới nhất trong đó; fail thì không tạo QA, Supervisor nhận đoạn cuối output;
  - thư mục bằng chứng `~/.slp/<project>/features/<slug>/qa/<n>/`;
  - ghi `qa`, rồi tạo agent QA (provider `slp-qa`, `background: true`, cha là Supervisor). Event `qa` ghi trước khi có agent nên không mang agent id; plugin nối QA với lần chạy qua branch của worktree. Tạo agent lỗi sau khi đã ghi `qa` → `ops qa_invalid`, xoá thư mục bằng chứng, lần sau là lần kế. Brief gồm đường dẫn spec, bảng `## Examples` và mục `## Run` nguyên văn, commit, thư mục bằng chứng; từ lần QA thứ hai, thêm các điểm `fail` của kết quả QA gần nhất.
- **QA làm, theo thứ tự:**
  1. Dựng app theo `## Run`. File cấu hình không nằm trong git mà `## Run` nêu tên thì copy từ checkout chính vào worktree của mình.
  2. Lần QA lại: chạy lại các điểm `fail` lần trước, giữ mã cũ.
  3. Chạy hết các dòng `## Examples`.
  4. Đọc cả spec, rút ra mọi điều feature phải làm (success criteria, luồng, ràng buộc), chạy end-to-end từng điều chưa có dòng `E#` nào chạm tới.
  5. Test hết rồi báo một lần: một chỗ hỏng không làm QA dừng; phần bị chỗ hỏng chặn đường thì ghi là không thử được, do điểm nào.
  6. Nộp `slp_qa_result`, rồi hết turn.
- **Chạy như người dùng của feature đó:**

  | Loại feature | QA làm | Bằng chứng |
  |---|---|---|
  | Có UI | Trình duyệt headless (Playwright; repo không có thì `npx playwright`), bấm và nhập như người dùng | Ảnh chụp từng bước |
  | API, backend | Bật server thật, gọi HTTP thật, kiểm response và tác dụng (dòng DB, email gửi ra) | Lệnh, response, truy vấn |
  | CLI | Chạy lệnh như người dùng gõ, kiểm output, exit code, file sinh ra | Lệnh, output |
  | Thư viện, hàm | Script nhỏ gọi thư viện như một project khác dùng nó | Script, output |
  | Job nền, cron, worker | Kích hoạt job, kiểm kết quả cuối (DB, file, hàng đợi, log) | Log, trạng thái trước/sau |
  | Spec nói hành vi không đổi (refactor) | Cùng thao tác trên base (`slp_qa_base`) và trên HEAD, so kết quả | Hai output cạnh nhau |

  Hệ thống thật (server, DB, file), không mock. Script của QA nằm trong thư mục bằng chứng, không vào repo. Bằng chứng chỉ là điều QA tự làm và tự thấy: test, report của Peer và output verify không phải bằng chứng; QA đọc code chỉ để tìm đường tới màn hình, endpoint hay lệnh.
- **Luật chấm** (cho dòng `E#` và mọi điều QA kiểm thêm):
  - spec nói mà app không làm → `fail`. Ví dụ spec "báo lỗi khi nhập sai", app không báo gì;
  - spec nói chung chung → làm kiểu nào hợp lý cũng `pass` (popup hay dòng chữ đỏ đều đúng "báo lỗi"). Spec ghi rõ chi tiết thì kiểm đúng chi tiết đó;
  - lỗi rõ do code của feature này gây ra (crash, HTTP 500, trang trắng, lệnh văng lỗi) → `fail`, dù spec không nhắc;
  - lỗi QA ngờ là có từ trước: chạy lại đúng thao tác đó trên base (`slp_qa_base`); base cũng lỗi → `note`, không phải `fail`;
  - điều chưa hay mà spec không đòi (chữ khó đọc, chậm) → `note`;
  - mơ hồ lớn: spec hiểu được theo hai cách cho hành vi khác hẳn nhau (ví dụ "xoá" là xoá hẳn hay cho vào thùng rác) → `unclear`. Mơ hồ nhỏ thì chấm theo cách hiểu hợp lý và ghi `note`;
  - không chạy được (app không lên, thiếu key, thiếu dữ liệu, bị một điểm `fail` chặn đường) → `blocked`, kèm lý do.
- **Kết quả `slp_qa_result`:**
  - `examples`: mỗi `E#` một kết luận `pass` / `fail` / `unclear` / `blocked`;
  - `findings`: mọi điểm khác không phải `pass`, mã `F1`, `F2`…, mỗi điểm một loại `fail` / `unclear` / `blocked` / `note`;
  - mỗi kết luận không phải `pass` kèm: câu spec liên quan (hay "ngoài spec"), việc QA đã làm, điều QA thấy, file bằng chứng; `pass` kèm việc đã làm và file bằng chứng;
  - `checked`: các điều QA rút từ spec và đã chạy, để Supervisor thấy QA phủ tới đâu.
  - `slp_qa_result` từ chối (lỗi tool, không ghi gì) kết quả sai commit, thiếu, thừa hay trùng một dòng `E#`; QA sửa và nộp lại trong cùng turn. Nộp hợp lệ chỉ là `ops qa_submitted` (kèm bản sao `result.json` trong thư mục bằng chứng); kết quả tính ở cuối turn. F# thiếu mã thì plugin cấp.
- **Plugin kiểm:** turn của QA kết thúc sạch, có lần nộp hợp lệ, worktree của QA và worktree `slp_qa_base` không đổi file tracked. Không đạt → `ops qa_invalid`, báo Supervisor; hết turn mà chưa nộp thì nhắc một lần (`limits.noReportNudges`; turn có gọi `slp_ask` thì không nhắc, QA đang chờ Supervisor). Turn lỗi (`failed`) → `qa_invalid`, kể cả khi đã nộp. Turn bị huỷ (`canceled`) → không ghi gì, QA chờ; `slp_qa` lúc đó bảo Supervisor `slp_send {to: "qa"}` để QA chạy tiếp, lần nộp tính sau turn sạch kế tiếp. Đạt → plugin ghi `qa_result` thay QA, gửi Supervisor một tin gập `[SLP qa #n · <slug>]` kèm bảng kết quả và bước kế tiếp, archive QA, gỡ các worktree; thư mục bằng chứng giữ lại. Mỗi lần chạy chỉ đóng một lần: turn sau hay turn phát lại không ghi thêm.
- **`slp_qa_base`:** plugin tạo worktree dùng-một-lần thứ hai tại merge-base của `feat/<slug>` với nhánh base, chạy `setup`, trả đường dẫn; gỡ cùng QA. Gọi lại thì trả worktree cũ.
- **Supervisor xử lý:**
  - đọc bằng chứng từng điểm `fail` trước khi tin; bằng chứng không khớp điều QA ghi thì không gửi đi, ghi lại trong gói ship;
  - `fail` → gửi Lead một lần đủ mọi điểm. Lead sửa bằng task mới (plan version mới, Supervisor duyệt như thường), nghiệm thu lại, rồi Supervisor gọi `slp_qa` lần nữa. Lead cho rằng QA hiểu sai spec → Supervisor phân xử theo spec và bản ghi brainstorm; vẫn không rõ → hỏi anh;
  - `unclear` → hỏi anh, gom mọi điểm vào một câu hỏi; câu trả lời đổi nghĩa spec thì thành spec version mới;
  - `blocked` → gỡ chỗ kẹt nếu gỡ được (việc host như tạo `.env`, hay nhờ Lead sửa `## Run` qua spec mới) rồi QA lại. Lần QA không có `fail` mà có `blocked` không tính vào giới hạn dưới và không cắt chuỗi: `fail`, `blocked`, `fail` là 2 lần liên tiếp. Không gỡ được thì vào gói ship;
  - `note` → không gửi ai, vào gói ship;
  - `limits.qaRounds` (mặc định 2) lần QA liên tiếp còn điểm `fail` → Supervisor báo anh; anh chọn sửa tiếp hay ship kèm các điểm đó.
- **Gói ship:** `slp_ship_package` từ chối khi không có `qa_result` trên đúng HEAD, lỗi nêu commit QA chạy lần cuối; commit mới sau QA, kể cả merge base, thì phải QA lại. Mục `## QA` nằm ngay sau Evidence. Gói in theo thứ tự: điểm `fail` và `unclear` còn lại (kèm điều QA thấy và đường dẫn bằng chứng), `blocked`, `note`, rồi bảng `E#` và danh sách `checked`. Supervisor chỉ dựng gói còn `fail` hay `unclear` sau khi anh đã chọn ship kèm chúng (luật prompt).
- `flags.qa: false` tắt bước này: `slp_qa` trả "QA is off", gói ship không đòi kết quả QA. `## Examples` vẫn bắt buộc, vì Supervisor vẫn trình bảng đó lúc xin duyệt spec.

- Rev 5.25: brief của QA có thêm mục `## Design (from the approved spec)`: mục `## Design` của spec và, do plugin thêm, đường dẫn ảnh của hướng đã chọn. QA mở ảnh trước khi chạy Examples; màn hình khác ảnh ở điểm mà `## Design` ghi là cố định thì fail, khác ở điểm không cố định thì note.

### 6.9 Feature nhiều repo (rev 5.21)

Vì sao: Askii Desktop có hai repo, `askii-desktop` (vỏ Electron) và `Askii` (web và Engine). Đổi protocol giữa shell và page phải sửa cả hai, và muốn hiểu code thì phải đọc cả hai. Trước rev này một feature chỉ có một repo. Anh chọn: một feature sửa nhiều repo (không phải hai feature liên kết); QA chạy e2e thật trên cả hai; repo khai theo từng feature và duyệt cùng spec.

**Mục đích:** một feature sửa và kiểm nhiều repo cùng lúc, với một Supervisor, một Lead, một spec, một plan và một lần duyệt ship. Feature không khai repo kèm thì chạy y như trước.

**Từ ngữ:**
- **repo nhà**: repo mà Supervisor được nhận (§7.4). State của feature vẫn nằm ở `~/.slp/<project nhà>/`.
- **repo kèm**: mọi repo khác đã vào feature.
- **tên repo**: tên project của repo đó trong `projects.json` (§7.4 bước 5). Ví dụ: `askii-desktop`, `gpt-portal`.
- **tập head**: `{<tên repo>: HEAD của feat/<slug> trong repo đó}`, gồm mọi repo của feature.

**Repo vào feature**
- Có hai đường vào: `slp_brief.repos` (đường dẫn, Supervisor ghi khi anh nêu repo lúc brainstorm) và `slp_spec.repos` (Lead nêu, xem dưới). Plugin chạy bước 1–6 của §7.4 cho từng repo, nghĩa là chỉ đọc file trước khi tin repo, chuyển worktree về checkout chính, và từ chối submodule hay git driver chạy lệnh. Sau đó plugin đăng ký repo vào `projects.json` như một repo bình thường. Repo kèm không có Supervisor riêng.
- Repo vào thì plugin tạo ngay worktree `feat/<slug>` cho Lead trong repo đó, ở `~/.slp-worktrees/<tên repo>/`. Base tìm theo §7.4 cho chính repo đó: fetch ở checkout chính của nó, local mode khi không có remote, cảnh báo khi fetch lỗi. Plugin ghi event `repo_join` `{repo, path, worktree, branch, baseBranch, local, warning?}`. Lead nhận tin gồm tên repo, worktree, base, local mode hay không, và lời dặn đọc CLAUDE.md/AGENTS.md của repo đó.
  - Lý do tạo worktree ngay: checkout chính của repo kèm có thể đang ở branch khác hoặc còn thay đổi chưa commit. Lead khảo sát ở đó sẽ đọc sai code.
  - Brief v1 có `repos` thì worktree được tạo trước khi Lead khởi động. Lời mở đầu khảo sát (§6.1) thêm danh sách `tên → worktree`. Đây là dữ kiện, không phải ý của Supervisor, nên không làm Lead neo theo.
- Repo đã vào thì không rời feature. Spec sau có bỏ repo khỏi `## Repos` thì chỉ chặn task mới trong repo đó; phần ship xem ở dưới.
- Supervisor đọc repo kèm ở checkout chính theo mode anh chọn cho tab (có thể hiện popup). Prompt Supervisor có đường dẫn checkout chính của mọi repo cho việc host (§6.7: merge local, push base).
- Điều kiện "repo không có nội dung từ bên ngoài" (§13) áp cho cả repo kèm; anh tự giữ.
- Một repo vào brief để Lead đọc nhưng không có task nào thì không có diff, và ship bỏ qua nó. Vì vậy trường hợp "repo chỉ để đọc" không cần cơ chế riêng.

**Spec**
- `## Repos`: mỗi dòng một repo gồm tên, đường dẫn checkout chính và vai trò của repo trong feature. Dòng đầu là repo nhà. Thứ tự các dòng là thứ tự ship. Cần merge theo thứ tự nào thì Lead ghi ở đây (ví dụ "merge gpt-portal trước"); không ghi thì thứ tự nào cũng được.
- `slp_spec.repos: [{repo, verify[], setup?}]`, một mục cho mỗi repo kèm. `repo` là tên, hoặc đường dẫn nếu repo chưa vào feature (khi đó plugin cho repo vào như trên rồi mới lưu spec). Repo nhà giữ `verify`/`setup` như trước.
- Feature có repo kèm thì `## Verify` có một mục con `### <tên repo>` cho mọi repo của feature, kể cả repo nhà. Lệnh của repo nào phải nằm trong mục con của repo đó. Luật cũ áp cho từng repo: baseline, lệnh fail khi không có test nào chạy (§6.2), lệnh setup. Ví dụ: `test:frontend` của Askii có `--passWithNoTests`, nên Lead phải chọn lệnh khác.
- `## Run` bắt buộc khi spec nêu từ 2 repo trở lên và `flags.qa` bật. Mục này nói cách chạy chung các repo. Ví dụ: build wheel Askii từ worktree `gpt-portal`, rồi chạy `ASKII_LOCAL_WHEEL=<wheel> npx electron-vite dev --remoteDebuggingPort 9333` trong worktree `askii-desktop`.
- Tin trình spec (§6.2) liệt kê `verify`/`setup` của từng repo.
- Repo nào không có trong spec đã duyệt mới nhất thì không có task mới.

**Plan và task**
- Task có thêm `repo` (tên repo, mặc định là repo nhà). `touchSet` là đường dẫn trong repo đó. `slp_plan` từ chối task có `repo` không nằm trong `## Repos` của spec đã duyệt mới nhất.
- Mỗi task thuộc một repo. Thay đổi chạm cả hai bên thì tách làm hai task, contract giữa hai bên ghi trong spec.

**Chạy task**
- Peer-impl có worktree `slp/<slug>/<task>-<n>` cắt từ `feat/<slug>` của repo của task, nằm ở `~/.slp-worktrees/<tên repo>/`, gắn với workspace `directory` thuộc project Paseo của repo đó. Plugin kiểm git driver trong repo đó và chạy `setup` của repo đó. `merge_base` lấy base của repo đó.
- Commit thay Peer, verify task và review từng task chạy như trước, trong repo của task.
- `slp_accept` merge vào `feat/<slug>` trong worktree Lead của repo đó.
- `slp_merge_main {repo?}`: mặc định là repo nhà. Fetch ở checkout chính của repo đó, merge base vào worktree Lead của repo đó.
- Identity ghi thêm `repo`. Khi retire, worktree được gỡ trong đúng repo của nó.
- Task brief nêu worktree của Lead ở mọi repo, để Peer đọc phía bên kia (chỉ đọc).

**Tập head, final review, QA**
- Các event `final_review`, `qa`, `ship_package`, `human_decision approve_ship`, `pushed` và `shipped` mang thêm `heads` (tập head). Hai event khớp nhau khi cả `commit` (của repo nhà) lẫn `heads` đều khớp. Feature một repo không có `heads`, so khớp như cũ. Chỉ cần một repo có commit mới là kết quả cũ hết hiệu lực.
- Nghiệm thu (§5.3) xét task của mọi repo.
- **Final review** (§6.7, rev 5.19): một reviewer duy nhất, profile như cũ.
  - Worktree chính ở repo nhà, tại head. Plugin tạo thêm worktree tại head cho từng repo kèm và chạy `setup` của từng repo.
  - Brief liệt kê `tên → worktree`, diff `baseBranch..head` của từng repo, và dặn soi chỗ hai bên gặp nhau: protocol, kiểu dữ liệu, version.
  - Reviewer không được đổi file tracked ở bất kỳ worktree nào. Các worktree phụ được gỡ khi reviewer retire.
- **QA** (§6.8):
  - Cấp worktree như final review. Brief có mục `## Worktrees` cùng với `## Run`.
  - `slp_qa_base` trả về worktree chứa code trước feature (merge-base) của mọi repo.
  - Plugin kiểm rằng QA không đổi file tracked ở mọi worktree của nó.

**Ship** (§6.7)
- Ship gồm mọi repo đã vào feature, kể cả repo mà spec sau đã bỏ khỏi `## Repos`, để không bao giờ âm thầm bỏ mất commit. Repo nào không còn trong `## Repos` thì xếp sau cùng.
- `slp_ship_package` làm từng repo theo thứ tự `## Repos`:
  - chạy `setup` + `verify` của repo đó trong worktree Lead của repo đó;
  - lấy diff;
  - dựng dòng "On approval" theo luật §6.7, tính riêng cho repo đó: local mode, `ship.openPr`, và với `"auto"` thì remote có ở github.com không, `gh auth` có đạt không.

  Repo không có diff so với base được in "no changes in `<repo>`; nothing is pushed". Một repo fail verify thì không có gói, lỗi nêu tên repo. `plan` ghi theo từng repo. Gói nhắc thứ tự merge nếu spec có ghi.
- Anh duyệt một lần cho cả gói. Luật kiểm câu duyệt (§7.6) không đổi; câu duyệt gắn với tập head.
- `slp_ship` làm từng repo theo thứ tự: push, ghi `pushed {repo}`, rồi mở PR nếu plan có. Body của mỗi PR có thêm mục "Same feature" nêu repo và branch bên kia. `shipped` chỉ ghi một lần, khi mọi repo đã xong: `{commit, heads, prs: {<repo>: url | null}, pushed: {<repo>: bool}}`.
- Gọi lại `slp_ship` thì chỉ làm phần còn thiếu của từng repo. Câu duyệt được kiểm lại (§6.7) khi chưa có gì ra ngoài ở **bất kỳ** repo nào. `without_pr` áp cho các repo đã push mà PR không mở được.
- Local mode tính theo repo, trộn được với remote. Repo local giữ `feat/<slug>` tại chỗ, và Supervisor merge vào base của repo đó ở checkout chính của nó (việc host, §6.7).
- Sau ship: plugin nhả contract của project nhà như cũ, rồi báo Lead (và Supervisor) của mọi feature khác có task trong **bất kỳ** repo nào của feature này: sau khi merge, gọi `slp_merge_main {repo}`.

**Song song giữa các feature** (§6.4, §7.1)
- Canh touch set: khi xét file nằm trong touch set của feature khác, plugin xét mọi feature đang chạy có task trong cùng repo, kể cả feature có repo nhà khác, và báo Supervisor của feature đó.
- `limits.maxWriters` đếm số Peer-impl đang chạy trong cùng repo (theo `repo` của identity), không đếm theo project nhà nữa.
- Contract và `Waits on` không đổi, vẫn tính trong project nhà. Hai feature khác nhà cùng giữ một contract sẽ không chặn nhau; chúng chỉ nhận cảnh báo touch set. Điểm này khác bản đã trình lúc brainstorm (bản đó ghi hàng đợi contract tính theo repo): tính theo repo thì cần `Waits on` chéo project, mà phần đó đã để ngoài phạm vi.

**Không đổi:** feature không có repo kèm, và event của nó giữ dạng cũ (không có `heads`, không có `repo`); mọi event cũ đọc được; không thêm key config nào.

**Ngoài phạm vi:**
- `Waits on` và contract chéo project;
- ép thứ tự merge;
- dọn worktree của Lead sau ship (backlog có sẵn);
- nhiều Supervisor cho một feature;
- rút repo khỏi feature.

**Hướng bị loại:**
- **H2, hai feature liên kết** (mỗi repo một Lead, một spec): anh phải duyệt hai spec, hai Lead phải nhắn nhau về contract và dễ lệch nhau, QA và ship phải chờ chéo.
- **H3, superproject** (submodule hay subtree): Peer sẽ commit vào submodule, PR phải tách bằng tay, và SLP vốn từ chối submodule.
- **Chỉ cho đọc repo kèm, không cho ghi**: không đủ, vì anh cần "làm 2 repo 1 lần". Trường hợp chỉ đọc vẫn có sẵn (xem phần "Repo vào feature").
- **Nhóm repo cố định trong config, hay Supervisor đặt ở thư mục cha**: anh chọn khai repo theo từng feature.

**Từ chối mới** (luật rev 5.14: cần lý do bảo mật hoặc một lần kẹt đã thấy ở run thật):
- Repo kèm không hợp lệ: cùng lý do với repo nhà (§7.4). Git driver chạy lệnh là lý do bảo mật; submodule và repo chưa có commit là kẹt thật.
- Task có `repo` nằm ngoài spec đã duyệt: spec là cổng của anh, và việc repo nào được ghi là một phần anh duyệt.
- Spec từ 2 repo trở lên thiếu `## Run` khi QA bật: cái này không có lý do bảo mật và chưa có kẹt nào đã thấy. Giữ lại vì anh chọn QA e2e thật, và QA không tự đoán được cách ghép hai repo, nên nhiều khả năng sẽ ra `blocked`. Nếu anh muốn nới thì đổi thành cảnh báo trong tin trình spec.
- Mọi chỗ khác là nới hoặc giữ nguyên.

**Chi phí:**
- `setup` của repo kèm chạy trong mỗi worktree mới của repo đó; với Askii là npm cộng deps Python.
- Mỗi vòng QA tốn thêm vài phút build wheel.
- QA mở cửa sổ Electron trên máy anh.

### 6.10 Song song trong một feature (rev 5.27)

Bốn phần đi cùng nhau: phần 1 mà thiếu phần 2 và 3 thì việc song song merge mà chưa được kiểm. Nguồn thiết kế: `research_notes/rev527-decisions.md`.

**Phần 1. Lịch từ plan, chặn ở `slp_spawn`.**
- Hai task chạy cùng lúc khi cả hai điều kiện đúng: không task nào phụ thuộc task kia (trực tiếp hay qua task khác), và touch set không đè nhau. Mục kết thúc bằng `/` là thư mục, đè mọi đường dẫn bên dưới; hai mục file chỉ đè khi bằng nhau. Mục `contract:` bị bỏ qua ở đây; contract giữ luật riêng (§6.4).
- `slp_plan` trả lịch, không thêm trường plan: các mức suy ra (ví dụ `T1 ‖ T2 ‖ T6 → T3 ‖ T4 → T5`) và các cặp bị ép nối tiếp kèm đường dẫn chung. Đường dẫn chung của hai task trở lên mà lẽ ra chạy cùng nhau là hub file. Plugin chỉ báo, không từ chối vì đè.
- `slp_spawn` chặn lúc chạy. Luật "một Peer-impl mỗi feature" bỏ. Trần mới `limits.peersPerFeature` (mặc định 2) đếm task của feature đang `assigned`, hay `reported` mà chưa vào hàng đợi ghép. Từ chối khi task đè một task đang chạy (`assigned` hay `reported`, kể cả trong hàng đợi): touch set của nó, hoặc file nó đã đổi (phần 2); lỗi nêu task và đường dẫn. Kiểm `dependsOn` và `limits.maxWriters` giữ nguyên. Task nhận lại việc của một Peer mất bỏ qua trần và kiểm đè (Lead cũ luôn nhận lại được).
- Prompt Lead thêm: spawn mọi task sẵn sàng tới trần mà không chờ accept trước; touch set cấp file (thư mục chỉ cho file mới chưa biết tên); nhiều task chung interface thì task khung đứng đầu, commit interface hay stub, các task khác `depends on` nó; mỗi hub file (i18n, registry, route, test ranh giới) thuộc một task, hay task khung tạo chỗ cho task khác điền; không dùng `merge=union`. Prompt Supervisor thêm: duyệt plan thì đọc lịch; phần lớn task bị ép nối tiếp vì touch set thô thì bảo Lead làm mịn.

**Phần 2. Thấy đè lúc chạy và báo.**
- File một task đụng tới = touch set cộng file đã đổi trong worktree của nó từ BASE (đã commit và chưa commit).
- Khi nào: trong nhịp 30 giây của plugin, tối đa mỗi 2 phút mỗi feature, với feature có từ hai task `assigned` hay `reported` (kể cả trong hàng đợi); và khi plugin commit report của Peer (chỗ cảnh báo xuyên feature ở `hooks.ts` đã chạy). Worktree có git config chạy lệnh thì bỏ qua, như gói kiểm.
- Đè = file task A đã đổi nằm trong touch set của B hay trong file B đã đổi, A và B cùng feature và đều đang chạy.
- Plugin không dừng ai. Nó báo Lead một dòng ("T3 is editing `draft-store.ts`, which T8 (running) also touches."), báo cả hai Peer (Peer sửa ngoài touch set đọc: "This file belongs to T8, running beside you. Leave it unless your task needs it; if you change it, say why in your report."), và ghi mỗi cặp (task, file) một lần ở `ops` với `type: "overlap"`. Lead quyết: cho cả hai chạy tiếp (phần 3 xử lý lúc merge), `slp_release` một task, hay bảo một Peer lùi. Không dừng vì sửa ngoài touch set thường là hợp lý, và khoá file làm gần như mọi thứ nối tiếp.

**Phần 3. Hàng đợi kiểm trước khi ghép.**
- `slp_accept` dưới một khoá mỗi feature (đường nhanh và hàng đợi chung khoá, vì mỗi lần merge đổi head). Task đã trong hàng đợi → trả lời nó đang xếp hàng, trước mọi cổng khác; task đã accepted → "nothing to accept". Đang có một lần kiểm ghép thì `slp_accept` task khác vào hàng đợi và trả lời ngay, không chờ khoá.
- Đường nhanh: head của feature là tổ tiên của commit đã verify của task → merge ngay như trước; feature tuần tự đi đường này, trừ khi nhánh feature đã đổi từ lúc task bắt đầu (ví dụ sau `slp_merge_main`): khi đó task vào hàng đợi như task đi sau. Ngược lại (task đi sau) → `merge_queued` và trả lời ngay "T3 is behind (T1 merged); merging and verifying, you will be told."; Lead làm việc khác.
- Từng task ở đầu hàng, plugin: (1) merge head của feature vào worktree của Peer, hook tắt. (2) Conflict: để merge dở (dấu conflict và `MERGE_HEAD` còn trong worktree), ghi `merge_check conflict`, gửi Peer của task các file conflict kèm việc các task đã merge đã đổi (id, tiêu đề, file); task về `assigned`. Peer sửa conflict trong worktree, chạy verify và `slp_report`, không chạy git: plugin commit merge. File conflict còn dòng dấu conflict (`<<<<<<<`, `=======`, `>>>>>>>`) thì plugin không commit, trả report về Peer kèm tên file. (3) Merge sạch: plugin commit merge và chạy lệnh kiểm. (4) Xanh: merge vào nhánh feature bằng merge `--no-ff` thường như mọi lần accept (không fast-forward); cây merge bằng cây của commit đã kiểm và không thể conflict, vì commit đã kiểm chứa head của feature. Ghi `merge`, `release accepted`, đóng agent của task như trước. Commit merge của hàng đợi loại file nhạy cảm và file được bảo vệ như commit report. (5) Đỏ: gửi Peer đuôi lỗi kèm việc các task đã merge đã đổi; task về `assigned`, Peer sửa rồi report, verify, review có phạm vi.
- Task rời hàng đợi khi đang kiểm (bị release, hay không còn `reported`) → `merge_check stopped`, không merge gì. Một bước của hàng đợi ném lỗi → ghi `merge_check lost` kèm lỗi và báo Lead một lần (trừ khi task đã accepted); tin nêu đường làm được: commit merge của hàng đợi đã ghi (evidence và review đã reset) thì Peer `slp_report` lại không đổi gì để plugin verify commit đó, review, rồi accept lại.
- Kết quả kiểm chỉ áp cho commit đã kiểm: task trong hàng đợi thì `slp_report` của Peer nó bị từ chối, spawn Peer nhận lại bị từ chối, và Peer đó không nhận tin merge hay tin đè. Commit mới của task được ghi trong lúc kiểm → `merge_check stopped`, không merge, Lead được báo review commit mới rồi accept lại. Đường nhanh của `slp_accept` chỉ merge commit mà các cổng của nó đã kiểm.
- Nhánh feature chỉ đổi dưới khoá (`slp_merge_main` cũng lấy khoá). Nhánh feature vẫn đổi trong lúc kiểm (ví dụ ai đó chạy git) → không ghi kết quả, task được merge head mới và kiểm lại; quá 3 lần trong một lượt chạy hàng đợi → `merge_check lost` và Lead được báo.
- Lệnh kiểm = verify của task, cộng verify của mọi task đã merge vào nhánh feature mà merge đó chưa nằm trong base của task, bỏ trùng theo chuỗi y hệt. Không bao giờ chạy full suite (suite đầy đủ ở ship). Plugin không bỏ kiểm vì danh sách file rời nhau; chỗ bỏ duy nhất là đường nhanh (head là tổ tiên) khi không có lần kiểm hỏng nào đang chờ.
- Review có phạm vi: sau khi sửa conflict hay sửa đỏ, review kế của task chỉ xét thứ Peer đổi sau merge của plugin: `git show --remerge-diff <merge>` (chỗ giải conflict) và `git diff <merge>..<head>`. Merge sạch và xanh không cần review mới: commit merge không chứa thay đổi do người viết.
- Chỗ: task trong hàng đợi không tính vào `peersPerFeature` hay `limits.maxWriters`; Peer của nó rảnh và plugin chạy kiểm. Peer bị gọi lại thì trần có thể vượt tạm. Task giữ `SLP_SLOT` suốt hàng đợi.
- Thông báo merge: sau mỗi lần merge vào nhánh feature, mỗi Peer đang chạy của feature nhận một dòng: "T1 merged: <title>; files: …". `merge_base` giữ nguyên cho việc merge nhánh base của repo (`slp_merge_main` conflict), không liên quan hàng đợi.

**Phần 4. Cách ly, gói kiểm, phục hồi, config.**
- `SLP_SLOT`: task giữ một số slot từ lúc spawn tới khi accepted, released hay dropped. Spawn mới lấy số nguyên nhỏ nhất ≥ 1 chưa task nào chưa xong trong cùng repo giữ, xuyên feature; task nhận lại việc của Peer mất giữ slot của task; spawn lại task stale hay đã release thì lấy slot mới (slot cũ có thể đã sang task khác). Plugin đặt `SLP_SLOT` trong môi trường của Peer-impl, reviewer của nó, và mọi lần chạy setup, verify, kiểm ghép của task. Lần chạy phía Lead (verify feature), final review và QA nhận `SLP_SLOT=0`. Repo dùng nó chọn cổng hay tên database (ví dụ `test_$SLP_SLOT`); repo bỏ qua thì không đổi gì.
- Gói kiểm gửi Supervisor thêm mục `## Parallel work` (§7.7): task đang chạy, hàng đợi ghép, task quay lại sau một lần kiểm, đè còn mở.
- Phục hồi: hàng đợi nằm trong log feature (`merge_queued`, `merge_check`, `merge`). Lúc plugin khởi động, đối soát làm tiếp: lần kiểm chưa có kết quả được làm lại, sau khi huỷ merge dở trong worktree (có `MERGE_HEAD`) hay dùng lại commit merge đã có (HEAD của worktree là commit merge plugin đã làm mà chưa ghi event, có trailer `SLP-Task` và `SLP-Merge` → ghi `commit` cho nó rồi kiểm, không merge lại); merge cố ý để dở vì conflict (`merge_check` ghi conflict) thì không huỷ. Peer chết khi task chờ không dừng lần kiểm vì worktree còn; conflict hay đỏ mà không còn Peer sống thì Lead được báo spawn Peer nhận lại (đường Peer mất có sẵn). Feature halted dừng hàng đợi; lần kiểm đang chạy xong và không merge.
- Config: `limits.peersPerFeature` (§8). Đặt 1 thì chạy như trước.
- Feature đang chạy: Lead khởi động trước lúc nạp lại giữ prompt cũ và spawn từng task một, plugin vẫn cho. Hàng đợi chỉ vào việc với task đi sau, nên feature tuần tự chỉ tới nó khi nhánh feature đổi giữa chừng (`slp_merge_main`). Plugin không từ chối gì Lead cũ làm được hôm nay, trừ Peer-impl thứ hai vượt trần.

**Ngoài phạm vi:** trần mặc định khác 2 hay trần theo repo; hàng đợi gộp hay đoán trước (kiểu Zuul); nhánh chồng (task phụ thuộc bắt đầu trên nhánh chưa merge của cha); khoá file hay từ chối sửa; cắt vòng review fail, giai đoạn trước build và các lần dừng chờ (cần vòng thiết kế riêng).

### 6.11 Review theo bằng chứng (rev 5.28)

Nguồn: `research_notes/rev528-decisions.md`. Phần 1–3 đi cùng nhau; phần 4 có cờ riêng. `slp_review` dùng cho cả review task và review cuối, nên phần 1 và 2 áp cho cả hai. QA không đổi.

**Phần 1. Finding chặn phải có ca gặp thật và repro.** Finding `blocking` cần đủ bốn trường: `spec` (như rev 5.23), `trigger`, `repro`, `rule`.
- `trigger`: `normal` (người dùng hay nơi gọi gặp khi dùng bình thường), `uncommon` (thật nhưng ít: dependency lỗi, retry, mạng chậm, tab thứ hai), `contrived` (input UI hay API không sinh ra, cửa sổ thời gian chính xác, process thứ hai trong khe hẹp, môi trường cố tình cài sai, quyền kẻ tấn công không có). Finding `contrived` chỉ chặn khi có `exploit`: ai tấn công, với quyền nào kẻ tấn công thật có, mất gì. Rev 5.36: finding `uncommon` chỉ chặn khi có `loss`: dữ liệu đã lưu nào bị mất hay hỏng, và vì sao (màn hình cũ, thông báo sai, request phải gửi lại không phải mất dữ liệu). Còn lại thì xếp theo mức: `outside_spec` nếu critical hay high, `non_blocking` nếu medium hay low; `outside_spec` đi qua luật chốt của rev 5.23.
- `repro`: lệnh cho thấy lỗi trên đúng commit (test fail, script in giá trị sai). File cần cho lệnh, reviewer lưu ngoài worktree và truyền đường dẫn trong `repro_files`; plugin chép vào `~/.slp/<project>/features/<slug>/reviews/<task>-<n>/` (như ảnh của rev 5.25). Đường dẫn hỏng (không có, là thư mục, lớn hơn 256 KB) được nêu tên trong câu trả lời, không làm review bị từ chối.
- Plugin không chạy lại repro (mô hình tin của rev 5.17); Peer chạy nó ở bước đầu của vòng sửa.

**Phần 2. Sửa cả luật, không sửa một ca.** Finding `blocking` mang `rule` (một câu nêu luật code vi phạm) và `instances` (mọi chỗ trong thay đổi vi phạm cùng luật, dạng `file:line`; tuỳ chọn vì có luật chỉ một chỗ). Prompt bắt reviewer tìm hết các chỗ đó trong diff và code diff gọi tới. Peer sửa theo thứ tự: chạy repro thấy fail; biến repro thành test trong repo; viết test cho cả luật (bảng, hoặc property test khi luật có generator) phủ mọi instance và ca kề bên; sửa rồi chạy verify; report từng finding: luật, tên test, các ca đã phủ. Plugin chỉ thấy report, không kiểm thứ tự. Thông báo review cho Lead in `trigger` cạnh nhãn và thêm dòng `rule`, `repro`, `instances` dưới mỗi finding chặn; Lead chuyển nguyên cho Peer. Một luật lặp ở hai task trở lên thì Lead dựng helper hay cơ chế chung và ghi vào `mechanism` của task sau (luật prompt).

**Phần 3. Review lại chỉ xét phần đã đổi.** `SCOPED_AFTER_FAILS` = 1 (rev 5.20 là 3): từ review thứ 2 của một task, brief có `## Scope (review N of this task)` với ba mục: (1) mỗi finding chặn cũ: chạy repro, chạy test cho luật mà lần sửa thêm, xem `instances`; finding còn mở được báo lại, issue mở đầu bằng `still open (<commit> <file:line>)`; (2) đọc hết `git diff <commit review fail cuối>..<commit>`, finding mới trong đó theo luật thường; (3) code lần sửa không đổi: finding chỉ chặn khi `trigger` là `normal` hoặc `uncommon` và là mất hay hỏng dữ liệu, lỗ bảo mật, crash hay luồng chính hỏng. Giữ: reviewer mới mỗi vòng, mục "Settled outside the spec", review cuối vẫn đọc cả feature. Khi task đã fail 3 review được tính, thông báo cho Lead thêm: `<task> has failed N reviews. Before another fix, review the approach: give the Peer a mechanism (a new plan version), split the task, or record a ruling. Nothing is refused; another fix round is allowed too.` Không trần, không từ chối. Rev 5.36 thay câu này: có trần 3 review (xem mục rev 5.36 ở §2 và bảng Fix round 3).

**Phần 4. Review trước bằng ngữ cảnh mới** (`flags.preReview`, mặc định `true`). Peer không dùng được subagent (một chuỗi chỉ huy), nên plugin tạo reviewer trước.
- Khi: report xanh đầu tiên của mỗi lần giao task (`attempt`), trạng thái `done` hoặc `done_with_concerns`, không phải report sau merge (rev 5.27). Plugin chưa báo Lead; tin báo commit được giữ trong event `ops` `prereview_start`.
- Digest của feature thêm ` (pre-review)` vào dòng task trong lúc review trước của lần giao hiện tại còn chạy. Brief của reviewer trước có mục `## Spec lines this task verifies` (các dòng `verifies` của task, và lệnh đọc spec bằng `slp_state {doc: "spec"}`).
- Ai: một identity `peer-review` đánh dấu `pre`, worktree dùng-một-lần tại commit đó, vai `slp-peer-review` (nhà cung cấp khác Peer-impl), model và thinking từ `review.pre`, trường nào `null` thì lấy của `review.task`. Prompt riêng: chỉ tìm điều đọc kỹ thấy (luồng chính sai so với Outcome, Example hay contract; hình dạng khác brief; hồi quy; câu sai trong tài liệu; test qua được trên code hỏng; rev 5.36 thêm: lỗi bị nuốt hay giấu (catch bỏ lỗi, fallback hay giá trị mặc định che lời gọi hỏng, lỗi hiện thành thành công hay dữ liệu rỗng) và ca quan trọng chưa có test (ca của Outcome, Example hay contract mà không test nào của thay đổi bắt được nếu hỏng; nêu ca và test cần có)), không dựng kịch bản tấn công, không chặn gì. Trả lời bằng `slp_prereview {commit, findings}`; mỗi finding có `file:line`, lệnh đã chạy, `trigger` `normal` hoặc `uncommon`.
- Rev 5.30: brief của reviewer chính thức của task có mục `## Pre-review findings`: nội dung từng finding mà review trước đã gửi Peer (commit, file:line, vấn đề, lệnh đã chạy, trigger), không chỉ số lượng mà Lead được báo. Reviewer kiểm cách Peer xử lý từng cái theo luật thường; tự chúng không chặn. Lý do: grasp p5 T1, reviewer phải hỏi Lead nội dung 7 finding, Lead không có.
- Không có finding: plugin gửi Lead tin đã giữ kèm `Pre-review: no findings.` Có finding: chỉ gửi Peer; Peer sửa từng cái hoặc nêu lý do rồi report lại (Peer chỉ trả lời bằng văn bản, không report: bị nhắc, rồi báo Lead `stopped without reporting`); tin báo commit mới cho Lead có dòng `Pre-review of <commit> found N problem(s) and sent them to the Peer; …`. Mỗi lần giao task chỉ một lần review trước. Finding tới Peer, và tin giữ tới Lead, trừ khi task đã được nhận, bị bỏ hay đang chờ (task bị challenge giữ vẫn nhận finding); tin tới Lead còn cần commit mới nhất của task đúng là commit đã review trước.
- Không bao giờ làm mất tin của Lead, và không nhắc reviewer trước: reviewer trước kết thúc turn mà không có `slp_prereview` (và không còn tool call đang chờ) → bỏ qua ngay: `Pre-review: skipped (it ended its turn without slp_prereview).` Lưới an toàn: tick 30 giây của plugin kết thúc mọi review trước chưa có câu trả lời sau 30 phút (`PREREVIEW_MAX_MINUTES = 30`): `Pre-review: skipped (it gave no answer in 30 minutes).` Ca này gồm khởi động lại, turn bị huỷ và hết hạn mức; nếu đã ghi nhận câu trả lời thì dùng nó. Các kết thúc khác cũng gửi tin đã giữ: reviewer trước mất (`the pre-reviewer is gone`), bị archive (`the pre-reviewer was archived`), đổi file tracked (`it changed tracked files`), hay plugin không kiểm được (`the plugin could not check it`) → `Pre-review: skipped (<lý do>).` Không tạo được reviewer trước → Lead được báo như cũ, lần report sau của cùng lần giao không thử lại. Peer report commit mới trong lúc review trước chạy → tin mới tới Lead ngay; review trước cũ kết thúc thì finding vẫn tới Peer, tin cũ không gửi.
- `slp_review` từ reviewer trước và `slp_prereview` từ reviewer thường bị từ chối (gọi sai vai).

### 6.12 Năm chỗ hở từ bài anti-pattern (rev 5.29)

Nguồn: `research_notes/rev529-decisions.md`. Chỉ là luật prompt: plugin không kiểm, không từ chối gì mới. Chưa có run thật nào cho thấy các lỗi này trong SLP; nguồn là bài viết và các bài ngoài.

1. **Không nới test cho xanh.** Peer-impl không xoá, skip hay nới assertion của test có sẵn, không thêm mock làm test không còn chạm code nó kiểm, không sửa code ngoài task (server, helper chung, fixture) chỉ để test qua. Test mà spec đổi kỳ vọng thì Peer sửa và nêu trong report kèm dòng spec (C#, E#, D#). Test cũ sai thì `slp_challenge` kèm bằng chứng. Reviewer task liệt kê mọi test cũ bị sửa, skip, xoá và mọi mock thêm vào test cũ; không có lý do là finding; che một dòng spec bị vỡ thì là `blocking`, repro là chạy test cũ trên commit đó. Reviewer trước cũng tìm loại này.
2. **Tách task và code tạm.** Một task, cả task skeleton của rev 5.27, chỉ tồn tại vì dependency thật, điểm cần kiểm (H#) hoặc giới hạn rollout (dữ liệu đang chạy, nhiều service, client cũ). Lead hỏi với từng task: làm thẳng tới trạng thái cuối thì hỏng gì? Chỉ "plan kém gọn" thì gộp. Thay đổi chỉ đúng khi đi cùng nhau thì chung một task, dù chạy song song ít hơn. Task thêm code chỉ để nối cũ và mới (adapter, shim, stub, đường thứ hai để tương thích) ghi trong outcome task nào xoá nó, và task đó có trong plan. Peer đánh dấu code đó bằng comment `temporary: removed by <task>` và nêu trong report. Review cuối báo code nối mà không task nào trong plan xoá (đọc plan bằng `slp_state {doc: "plan"}`).
3. **Giải pháp anh nêu tên là lựa chọn hiện tại.** Khi anh nêu một công nghệ, thư viện hay cơ chế, Supervisor hỏi nó phải đảm bảo gì (trừ khi anh hay repo đã nói), ghi điều đảm bảo thành goal, tiêu chí hay constraint, và ghi giải pháp thành D# nguồn `human` với chữ "current choice", Lead được chất vấn. Chỉ ghi là constraint bắt buộc khi anh nói lý do (chuẩn công ty, contract đang dùng).
4. **Plan từng phần.** Lead plan chi tiết phần đã rõ. Phần phụ thuộc vào kết quả của task kiểm một H#: plan task đó, ghi trong markdown của plan phần nào đi sau nó ("planned after H2"), và nộp plan version mới khi đã biết. Lead chỉ gọi review cuối khi mọi Example của spec đã có task. Supervisor nhận plan như vậy khi phần sau được nêu tên và có task kiểm H# đó. `planCheck.ts` vốn không từ chối plan chưa phủ hết spec.
5. **Phần do bên ngoài repo quyết.** Trong survey, điều người ngoài repo quyết cho một phương án (provider, nhà mạng, dịch vụ hay team khác: họ cho phép gì, giới hạn, quy trình) là một gap ghi rõ ai trả lời; gap có thể đổi phương án hay thiết kế thành H# trong spec.

Không đổi: cổng brainstorm → spec (nó chốt cái gì và vì sao, không chốt kiến trúc), trường `mechanism` của rev 5.26.

### 6.13 Lead chỉ thức khi cần phán đoán (rev 5.35)

Nguồn: `research_notes/rev535-decisions.md`. Cờ `flags.leadAutopilot` (mặc định bật) bật phần 1. Tắt cờ thì phần 1 quay về như rev 5.34; phần 2 và 3 không có cờ.

**Phần 1. Plugin lo các bước máy móc sau commit.**
- Commit có verify xanh: plugin tự mở reviewer cho task, như Lead gọi `slp_spawn {role: "peer-review", task}`. Prompt của reviewer là prompt chuẩn của plugin, cộng thêm concern của Peer khi Peer báo `done_with_concerns`. Có pre-review (rev 5.28) thì pre-review chạy trước như cũ, xong mới tới reviewer. Lead không nhận tin "committed" ở bước này. Verify đỏ hoặc Peer báo `blocked` thì Lead nhận tin như cũ.
- Kết quả review:
  - **pass**, 0 blocking, 0 outside_spec, Peer báo `done`: plugin tự accept, như `slp_accept` (merge, chạy verify sau merge). Finding non-blocking vào danh sách việc mở của feature (event `open_item`, hiện trong digest). Lead quyết các việc mở theo lô, trước review cuối hoặc ở lần thức kế tiếp (sửa thì thêm task, còn lại `slp_rule`).
  - **fail lần 1 hoặc 2** trên task, không có outside_spec: plugin gửi finding thẳng cho Peer, kèm câu chuẩn: "Sửa theo rule của từng finding, không chỉ đúng chỗ bị chỉ ra; repro ở `reviews/<task>-<n>/`. Đối chiếu từng finding với spec, D# và ruling: finding trái chúng thì `slp_challenge`, không sửa." Lead không thức.
  - Còn lại (fail lần 3 trở lên, có outside_spec, Peer báo `done_with_concerns` khi pass, merge lỗi, verify sau merge đỏ): Lead nhận tin như rev 5.34. Luật xem lại cách làm khi fail 3 lần (rev 5.28) giữ nguyên.
- Sau mỗi lần tự accept, plugin tính lịch (rev 5.27). Có task mới sẵn sàng: Lead nhận **một** tin liệt kê các task đó và viết brief, mở chúng như cũ. Mọi task đã accept hoặc drop: Lead nhận một tin mời mở review cuối, kèm danh sách việc mở.
- Lead vẫn thức khi: Peer `slp_ask`, `slp_challenge`, Peer cần file ngoài touchSet, tin từ Supervisor, các trường hợp "còn lại" ở trên.

**Phần 2. Plan vá và touchSet qua ruling.**
- `slp_rule` thêm `touch: [{task, add: [path]}]`. Plugin cộng các path vào touchSet của task (event `touch_added`, có R#), không tạo plan mới, không cần Supervisor duyệt. Peer của task nhận một dòng báo. Plugin từ chối, bảo Lead dùng plan vá, khi: path là `contract:…`; path đè touchSet của feature khác; path đè touchSet của task khác chưa accept mà lịch cho chạy song song; task đã accept hoặc drop.
- `slp_plan` thêm dạng vá: `{base, changes, tasks, drop, sections}`. `base` phải là version mới nhất. `changes` bắt buộc, ngắn. `tasks` là task mới hoặc sửa, ghi đủ trường. `drop` là id task bỏ. `sections` là `[{heading, markdown | null}]`: thay section có heading đó tới heading cùng cấp kế tiếp, `null` thì xoá, không có thì thêm cuối, heading xuất hiện hai lần thì từ chối. Plugin ghép thành `plan.vN.md` đầy đủ, chạy mọi kiểm như dạng đầy đủ (vẫn dùng được). Supervisor nhận `changes` và diff, vẫn duyệt bằng `slp_approve_plan`.
- Prompt Lead: plan chỉ ghi trạng thái hiện tại, không có mục "Changes from vN", không chép lời ruling, chỉ nêu R#.

**Phần 3. Tin nhắn Lead–Supervisor.**
- `slp_approve_plan` thêm `note` không bắt buộc. Plugin gửi Lead một tin "Plan vN approved. <note>". Prompt Supervisor: lời dặn khi duyệt đi vào `note`, không gửi tin riêng.
- Prompt Lead: không báo Supervisor việc thường lệ (review pass hay fail, accept, Peer đang sửa); watch pack đã có. Lead nhắn Supervisor khi cần quyết định của Supervisor hay của anh, có challenge, đổi phạm vi hay chi phí, review fail lần 3, xong hoặc sắp ship.

Không đổi: review cuối, QA, ship, luật fail 3 lần, thêm hay bỏ task và đổi outcome hay verify vẫn cần plan mới qua Supervisor. Không giới hạn context Lead trong rev này: đo lại sau khi chạy (quyết định 7).

## 7. Plugin `slp`

Phần server (`index.server.ts`) chạy trên daemon kể cả khi app đóng, và giữ mọi luật, state và thao tác git. Rev 5.9: phần client chỉ gọi RPC "wake" khi app mở, để timer chạy được sau khi reload plugin mà chưa có hook nào (§7.1 Nhịp kiểm); nó không quyết gì. Rev 5.16: phần client thêm việc gập tin router (§7.1 Gập tin router), chỉ đổi cách hiển thị. View trace có spec riêng (§3).

**Luật chung:**
- Agent SLP không có tool Paseo nào (`paseoTools.enabled: false` cho cả 4 provider ID; rev 5.9). Mọi tạo agent, nhắn tin, báo cáo đi qua MCP server `slp` do plugin inject.
  - Lý do (T21, B-3): Paseo tự cho tool `paseo` mà không gửi permission request. Supervisor gọi được `list_terminals` mà không có popup, nên `create_terminal`/`send_terminal_keys` (shell do daemon chạy, ngoài sandbox), `*_schedule`/heartbeat (tạo agent ngoài SLP), `set_agent_mode` (chuyển sang `bypassPermissions` là tắt permission policy của plugin) đều là đường thoát.
  - Bản 5.8 chỉ tắt `create_agent`, `send_agent_prompt`, `kill_agent`, và như vậy không đủ.
  - Provider config chỉ có hiệu lực khi tiến trình agent khởi động.
  - Plugin từ chối tạo agent SLP nếu provider `slp-*` nào còn bật Paseo tools, và `permissions.ts` từ chối `mcp__paseo__*` như lớp thứ hai.
  - Rev 5.17: không còn sandbox, nên đây không phải ranh giới nữa: shell của agent gọi được CLI `paseo` và daemon (§13). Giữ để agent đi qua router như thiết kế, và để bắt nhầm lẫn.
- **Git của plugin và runner.** Rev 5.9–5.16: plugin là actor duy nhất chạy ngoài sandbox, và không bao giờ chạy code của repo ngoài sandbox. Rev 5.17: không vai nào chạy trong sandbox, và verify chạy bằng shell thường; phần git của plugin giữ nguyên, vì hook (husky…), test và cả file `<worktree>/.git` nằm trong worktree, Peer sửa được. Cụ thể:
  - Mọi lệnh git của plugin chạy với `-c core.hooksPath=/dev/null -c core.fsmonitor=false`, commit/merge thêm `--no-verify`.
  - `--git-dir` lấy từ common dir của repo plugin đã nhận (`~/.slp/projects.json`, rev 5.11; trước đó là `~/.slp/config.json`); file `<worktree>/.git` không được tin.
  - Mọi lệnh verify, `setup` và hook của repo chạy qua `sandbox.runner` trong worktree. Rev 5.17: mặc định là shell thường, `sh -c <lệnh>` thẳng trong worktree, có mạng và localhost (dev server, Playwright chạy được), nhận đủ env của plugin (anh chấp nhận key thấy được; test có thể cần chúng), có timeout `limits.verifyTimeoutSeconds`; verify đổi file tracked thì không xanh. (Rev 5.9–5.16: `codex sandbox -P slp-verify -C <worktree> -- <cmd>`, không mạng, chặn đọc `sandbox.denyRead`.)
- **Paseo cũng chạy code của repo ngoài sandbox khi tạo worktree**: hook `post-checkout` và `worktree.setup` trong `paseo.json` của branch gốc. Vì vậy plugin không bao giờ đưa thay đổi ở thư mục hook hay `paseo.json` vào commit (loại như file nhạy cảm, báo Lead). Chừng đó chưa đủ: lệnh setup gọi file khác của repo (`npm ci` chạy `postinstall`), hook có thể nằm sau symlink, và `teardown` được đọc từ chính worktree lúc archive. Ba vòng review cho thấy chặn theo đường dẫn không kín, nên rev 5.2 bỏ hẳn vòng đời worktree của Paseo cho agent SLP: **plugin tự tạo worktree** với hook tắt và gắn agent vào workspace `directory`; Paseo không chạy setup cho loại này và không chạy teardown cho thư mục ngoài `~/.paseo/worktrees`. Rev 5.13 thay câu cũ "cài dependency do Peer làm trong sandbox hoặc nằm trong lệnh verify" (smoke clone grasp: không cách nào chạy được): plugin cài dependency bằng lệnh `setup` của spec đã duyệt (§6.2; rev 5.17: online), chạy qua `sandbox.runner` như verify, ngay sau khi tạo worktree Peer-impl hay reviewer và trước khi tạo agent, và trong worktree Lead trước verify của ship (§6.7). Setup chỉ đạt khi exit 0, không đổi file tracked và không để lại file untracked chưa ignore (ví dụ store pnpm trong worktree: nếu không, plugin sẽ commit nó cùng việc của Peer). Không đạt thì spawn lỗi, plugin gỡ worktree và branch vừa tạo, Lead nhận đoạn cuối output. Mỗi lần chạy được ghi thành `ops setup`. Peer tiếp quản dùng lại worktree cũ nên không chạy lại. Peer và reviewer không tự cài và không symlink `node_modules`: một symlink tên `node_modules` không khớp mẫu `node_modules/` của `.gitignore`, nên sẽ vào commit. Rev 5.3: hook tắt không tắt git filter; repo có filter, merge driver hay `textconv` chạy lệnh (trừ `git-lfs`) thì SLP từ chối project (fail closed), vì `.gitattributes` trong cây chọn chúng và lệnh có thể là script Peer sửa được. Cái giá: filter vô hại như `nbstripout` cũng bị chặn; anh gỡ khỏi config của repo nếu muốn dùng SLP ở đó.

### 7.1 Thành phần

| Thành phần | Làm gì | Cơ chế | Chặn lỗi nào |
|---|---|---|---|
| Gắn vai | Theo provider ID: system prompt vai; MCP `slp` (http, `headers.Authorization` = token riêng của agent), rev 5.16 cộng `mcp.allow` của vai; rev 5.17: mode `bypassPermissions` cho Lead, Peer-impl và QA, Supervisor giữ mode anh chọn, vai Codex trừ Supervisor full access với approval `never`; vai Claude tạo với `sandbox.enabled: false`, không `permissions.deny` (§4; rev 5.9–5.16: mode `default`, sandbox Claude, `permissions.deny`, profile chặn đọc trong `CODEX_HOME`); cô lập runtime theo §4 (Claude: `extraArgs`, `additionalDirectories`, env; Codex: `CODEX_HOME`); ghi worktree + branch thật vào identity; từ chối Lead/Peer chạy trong checkout chính, reviewer hay QA không ở đúng commit. Rev 5.9: provider và agent profile được đọc lại từ `paseo.config.get()` mỗi lần tạo agent SLP, không chụp một lần lúc hook đầu tiên (B-1: profile tạo sau lúc plugin khởi động làm `slp_spawn` lỗi `Expected config.provider in "provider/model" format`); vai không có profile và cũng không có model thì báo lỗi rõ ("chưa có agent profile cho `slp-lead`"). Rev 5.10 (F6): Paseo lưu agent config nhưng không lưu env override, và mở lại phiên (`session_open` với `reason` create / resume / refresh / import) mà không có env đó. Vì vậy env của vai (Codex: `CODEX_HOME` của SLP, viết lại `config.toml` trước; Claude: `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD`) được tính lại từ `provider` ở mọi lần mở phiên, cùng một hàm với lúc tạo. Smoke lại: reload reviewer Codex mở lại thread ở `~/.codex` → "no rollout found" → agent đóng | `before agent.create` (chạy sau khi Paseo tạo worktree) + `before agent.session_open` (env) | Vai trôi; Peer sửa state; agent chạy sai chỗ; lỗi khó hiểu khi thiếu profile |
| Định danh agent | Token ngẫu nhiên cho từng agent, đặt vào header MCP và `env.SLP_TOKEN`; plugin chỉ lưu `sha256(token)`; `before agent.session_open` (có `agentId`) gắn token → agent + vai. Không dùng token chung kiểu Paseo (giả mạo được) | `before agent.create` + `session_open` (S1 đã kiểm) | Agent mạo danh vai khác |
| Duyệt sẵn tool của mình | `toolPolicy.preapproved` = các tool `slp_*` của vai (Claude: `allowedTools`; Codex: `approval_mode: "approve"`); chính tool tự kiểm quyền | `before agent.create` | Permission prompt dội về anh |
| Router | Chỉ cho các cạnh ở §7.3. Paseo không có hàng đợi và mặc định **ngắt** turn đang chạy, nên plugin tự xếp hàng và chỉ giao khi người nhận `idle` (kiểm `status`/`activeTurn`; rev 5.14: `closed` mà còn định danh cũng được giao như `idle`, tin tới sẽ mở lại runtime, §7.4; rev 5.15: `error` cũng vậy, tin tới khởi động lại runtime đã crash); tin plugin gửi mang `messageId` dạng `slp-<uuid>`. Ngoại lệ duy nhất: `slp_send(mode: "steer" \| "interrupt")` từ Supervisor tới Lead của feature mình, và từ Lead tới Peer của mình — chen vào (steer) hoặc huỷ (interrupt) turn đang chạy; người nhận đang rảnh thì giao như thường | MCP + SDK `agent.send({messageId})` | Supervisor lách Lead; ngắt giữa turn; agent quay vòng không bao giờ rảnh để nhận tin |
| Spawn | `slp_spawn`: Supervisor chỉ tạo Lead cho feature của mình, tối đa một Lead sống mỗi feature (Lead chết thì tạo lại được); rev 5.9: Supervisor tạo được Lead ngay khi feature có brief v1, không cần duyệt gì (tham vấn trong brainstorm), còn Peer chỉ tạo được khi spec đã được anh duyệt và plan đã được Supervisor duyệt (smoke: cổng plan đã chặn đúng một lần Lead tạo Peer sớm); `slp_spawn` vai Lead từ chối tham số `model` (B-2: trước đây nhận rồi bỏ qua; model của Lead lấy từ profile); Lead chỉ tạo Peer của feature mình; task có `Waits on` chưa nhả → từ chối. Workspace của mọi agent SLP tạo với `projectId` = project của repo (tra `projects.list()` theo `rootPath` = realpath của repo; chưa có thì tạo bằng `workspaces.open(repo)`); workspace Peer-impl và reviewer thêm `background: true` (B-9, đã thử bằng CLI: nằm dưới project / không hiện trong sidebar, không sinh project mới). Plugin tạo worktree (hook tắt): Lead `feat/<slug>` từ base; Peer-impl `slp/<slug>/<task>-<n>` từ `feat/<slug>`; reviewer một branch riêng từ đúng commit đã verify. Ghi `assign` (task, worktree, branch, BASE, model); áp trần writer; model phải trong `models.allowed`; tạo với `parent` = agent gọi (S8). `merge_base: true` tạo Peer-impl cho task resolve: plugin chạy `git merge --no-commit <base>` trong worktree (hook tắt) rồi mới gửi brief | MCP + SDK `agents.create({ parent, worktree })` | Vai tạo sai vai; lẫn worktree; model ngoài ý anh |
| State + digest | Kiểm quyền theo §5.2 rồi append; sinh lại digest; ghi `reports/` từ nội dung tool | MCP | Ghi vượt quyền; Supervisor tràn context |
| Ghi tin của anh | `user_message` không mang `messageId` tiền tố `slp-` và không nằm trong vỏ `<paseo-system>` → `human_message` (S4 đã kiểm). Tin agent gửi agent qua CLI/MCP hiện là `agent_message` có `sender` (0.12). Ghi ở `turn_started`, `turn_ended`, và ở đầu mọi tool tạo thứ cần duyệt hoặc kiểm câu duyệt. Tới Lead/Peer: báo thêm Lead của feature. Tới Supervisor: chỉ ghi. Rev 5.9: tin tới Lead: báo Supervisor (§6.1; Supervisor giữ bản ghi brainstorm); Lead ghi một quyết định của anh bằng `slp_human_decision` thì Supervisor cũng được báo (smoke: anh duyệt spec ở tab Lead, Supervisor không biết, giữ plan lại); nhãn đúng vai (B-6: tin tới reviewer bị báo là "Peer T1"). B-4: `paseo agent reload` phát lại timeline thành `user_message` mới với `messageId` mới (T21: chữ "duyệt" cũ được ghi lại lần hai, kèm cả tin `[SLP from …]`), nên plugin chỉ ghi item timeline mới hơn mốc đã ghi của agent đó (dấu thời gian item và epoch timeline; Paseo tạo epoch mới mỗi lần nạp lại lịch sử), không bao giờ ghi item có vỏ `[SLP …]` do router gửi, và khi epoch đổi, hoặc agent chưa có mốc mà đã có tin của anh, thì không ghi lại item trùng nội dung một tin đã ghi (lọc thừa thì anh gõ lại; lọc thiếu thì giả được lời duyệt) | `turn_started`/`turn_ended` + `timeline.refetch` | Anh đổi hướng ở Peer, Lead không biết; anh phải gõ "duyệt" hai lần; reload agent giả lời duyệt |
| Watchdog limit | Nhận diện limit từ text cuối turn / thông báo turn fail (Paseo không tự nhận diện, S2); giờ reset lấy từ `providers.listUsage()` (`providers[].windows[].resetsAt`); hẹn `agent.send` "tiếp tục" lúc reset, tin resume giãn 15 s; số lần resume lưu theo agent tới khi một turn kết thúc không dính limit; trần `resumeMaxAttempts`; hết lượt mới báo Supervisor. Đơn giản hoá v1: không tạm dừng cả vendor, mỗi agent tự dính rồi tự hẹn. Bộ nhận diện không được khớp lỗi đĩa (`disk quota exceeded`, `EDQUOT`, `ENOSPC`). Lần dính limit thật đầu tiên phải được ghi nguyên văn để chỉnh bộ nhận diện | `agent.turn_ended` + timer + usage API | 33 lần dừng limit, 16 "Try again" |
| Không báo cáo | Peer kết turn mà không `slp_report`/`slp_challenge`/`slp_ask`/`slp_review` → nhắc `noReportNudges` lần, rồi báo Lead. Tool khác (`slp_state`…) không tính là báo cáo. Turn bị anh ngắt tay (`canceled`) không bị nhắc. Rev 5.9 (B-7): sau khi report đã được báo Lead, turn không đổi file nào không bị nhắc (anh hay Lead hỏi, Peer trả lời bằng chữ); turn có đổi file mà không `slp_report` thì vẫn bị nhắc. Reviewer đã có review được tính thì không bị nhắc. Prompt của Peer và reviewer nói rõ điều này (T21: tin thử của anh ép reviewer và Peer mở thêm Q2/Q3 chỉ để đóng turn). Rev 5.10 (F4): câu nhắc nêu đúng tool của vai: Peer-impl `slp_report`, reviewer `slp_review`, cùng `slp_challenge`, `slp_ask` | `agent.turn_ended` | Dừng im lặng |
| Commit thay Peer | Sau `slp_report` (chờ turn của Peer kết thúc hẳn; xử lý turn_ended tuần tự theo agent): `git status`; từ chối nếu không có thay đổi; loại file nhạy cảm (`.env*`, khoá; rev 5.16: trừ file mẫu `.env.example`, `.env.sample`, `.env.template`) và file được bảo vệ (hook, `paseo.json`, `.claude/`, `.codex/`, `.mcp.json`) và báo; file ngoài touch set → vẫn commit, cờ cho Lead; `git add` + commit hook tắt, message = `T#: <message của Peer>` + trailer `SLP-Task`, `SLP-Agent` → `commit`. Báo đúng một lần cho mỗi cặp (report, kết quả xử lý: commit + kết quả kiểm, `blocked`, bị từ chối): plugin ghi `ops report_notified {reportSeq, result}` sau khi xếp tin, chỉ khi hàng đợi router đã nằm trên đĩa; report cũ gặp lại không báo lại, report mới trên commit cũ vẫn báo (nó mang câu trả lời của Peer), runner hỏng chỉ báo một lần cho tới khi kết quả đổi (B-5: T21 một report được báo 2 lần, thêm 3 bản trong hàng đợi). Worktree sạch mà HEAD là commit của plugin chưa có event (crash giữa commit và ghi) → ghi `commit` cho HEAD rồi verify tiếp. Rev 5.17, Peer tự commit (prompt cấm, nhưng không còn gì chặn): plugin lấy diff `tip..HEAD` làm việc của task (tip = commit đã ghi cuối của task, chưa có thì BASE) và ghi `commit` cho HEAD như commit phục hồi (thay đổi chưa commit thì commit tiếp như thường); bộ lọc commit và `limits.maxCommitFiles` kiểm mọi file trong lịch sử first-parent `tip..HEAD` (`git log --first-parent --cc`: commit của Peer, và của merge chỉ phần nó tự đổi so với cả hai cha, tức chỗ giải conflict, không phải file merge mang về từ nhánh base; secret commit rồi xoá cũng bị bắt), trúng file bị lọc (secret, file được bảo vệ) hay quá trần số file thì ghi `ops report_failed` kèm tên file và báo Lead, không nhận lặng lẽ. Final review 2026-12-01: HEAD là tổ tiên thật của tip (Peer `git reset` lùi lại) → `report_failed` "HEAD moved back from <tip> to <head> (a reset)", không ghi commit; amend hay rebase (HEAD không trước, không sau tip) vẫn lấy như commit của Peer. Các lỗi này Peer không sửa được bằng sửa file: Lead nhận tin `slp_release` rồi `slp_spawn` Peer mới (`slp_spawn` từ chối khi Peer cũ còn sống), Peer nhận tin không chạy git và kết thúc turn | MCP + git (hook tắt, git dir tin cậy) | Peer khai sai commit; hook của repo chạy lúc commit; file secret hay file được bảo vệ vào commit do nhầm; task kẹt sau crash |
| Kiểm bằng chứng | Trên commit vừa tạo: chạy lệnh verify của task (từ plan đã duyệt) và hook pre-commit của repo nếu có, qua `sandbox.runner` (rev 5.17: mặc định shell thường trong worktree, có mạng và localhost), có timeout → `evidence`; verify đổi file tracked thì không xanh. Trước mỗi lần verify, thử runner bằng `true`; runner hỏng → `ops runner_failed`, báo Supervisor, không nhắn Peer, không có `evidence` (fail closed); lần sau verify lại trên đúng commit. Khi nghiệm thu feature và trước ship: `verify` của spec (full suite) trên HEAD. Lệnh do Peer khai chỉ có `repro_command` của challenge. Rev 5.9–5.16: runner là `codex sandbox -P slp-verify`, không mạng, chặn đọc `~/.slp`, `~/.paseo` | `sandbox.runner` | ~25 claim "xong" sai; Peer đốt fix round vào lỗi hạ tầng |
| Lỗi sau turn (rev 5.14, M-8, M-18) | Bước sau turn của Peer-impl (commit, verify, bằng chứng cho challenge) hoặc của reviewer (kiểm worktree, chốt review) ném lỗi (`index.lock` còn sót, `commit.gpgsign` cần pinentry, thiếu `user.email`, đĩa đầy…) → ghi `ops report_failed` (reviewer: `review_failed`) kèm `error`, báo Lead và chính Peer đó, mỗi lỗi của mỗi report chỉ báo một lần. Không còn chỉ in ra console của daemon. Tin "Verify failed" gửi Peer và dòng báo Lead nêu lý do thật lấy từ `evidence`: `exit N`, `timed out after N s`, hoặc `verify changed tracked files: …`. Evidence được tìm theo `scope: task` và id task, nên không lấy nhầm evidence của challenge trên cùng commit. Lỗi full suite của `slp_ship_package` cũng nêu lý do đó |
| Merge | `slp_accept` → plugin merge branch task vào `feat/<slug>` (hook tắt; rev 5.27: task đi sau nhánh feat qua hàng đợi kiểm trước, §6.10); Lead yêu cầu → plugin merge main vào `feat/<slug>`; conflict → báo Lead, không tự resolve; Lead giao task resolve bằng `slp_spawn … merge_base: true` | git (hook tắt) | Hook chạy với quyền của Lead |
| Reviewer không sửa | Sau turn của Peer-review: `git status --porcelain` trên file tracked phải rỗng; nếu không → review vô hiệu, dừng reviewer, archive workspace, xoá branch review, báo Lead spawn reviewer mới | `agent.turn_ended` | Reviewer sửa code |
| Chặn quyền | Rev 5.17: hook quyền chỉ còn bắt nhầm lẫn, và chỉ thấy request Claude hay Codex gửi tới (Lead, Peer-impl, reviewer, QA chạy Bypass hay full access nên gần như không gửi; Supervisor gửi theo mode). Khi request tới: từ chối shell gọi `paseo` và mọi `mcp__paseo__*`; tự cho tool của `mcp.allow` (Supervisor, Lead). `git push` và `gh pr` không còn bị từ chối: push chỉ qua `slp_ship` là luật prompt. Request của Peer-impl, reviewer và QA không bao giờ chờ anh: bị từ chối ngay, kèm lý do và câu "ask the Lead with `slp_ask`" (QA: "ask the Supervisor"), vì popup ở tab chạy nền không ai thấy. Mọi request khác (Supervisor, Lead) để anh quyết trong app. Rev 5.9–5.16 có thêm: từ chối `git commit`/`merge` từ agent, `Write`/`Edit` ngoài worktree hay vào `<worktree>/.git`, đường dẫn trong `~/.slp`/`~/.paseo`, `WebFetch` tới localhost, yêu cầu duyệt shell của Codex; tự cho shell trong sandbox và `Read`/`Grep`/`Glob` trong repo; quyết định theo mode của Supervisor (danh sách chỉ đọc, nhóm luôn hỏi). Rev 5.17 bỏ hết, cùng luật từ chối `git push`/`gh pr` | `agent.permission_requested` (S5 đã kiểm) | Lách router bằng tool `paseo`; Peer treo ở popup không ai thấy |
| Commit của Supervisor (rev 5.16) | Cuối mỗi turn Supervisor: so HEAD của nhánh base với mốc đã ghi; đổi → `host_commit`, một dòng cho anh, tin cho Lead (merge base), dòng trong gói ship. Rev 5.17: commit Supervisor tự push lên remote trong cùng turn vẫn được ghi; commit tới bằng pull thì không (§4) | `agent.turn_ended` + git (hook tắt) | Supervisor sửa base mà anh và Lead không biết |
| Gập tin router (rev 5.16, phần client) | `addTimelineTransformer` cho `user_message`: tin có `messageId` tiền tố `slp-` (dự phòng: text bắt đầu bằng `[SLP`) hiện thành một dòng gập, bấm để mở nguyên văn; nhãn theo người gửi và loại, không ghi người nhận, thêm `+N` khi một lần gửi gộp nhiều tin: `Lead · <slug>`, `Watch #N · <slug>`, `Plugin · <80 ký tự đầu của tin>` (tin plugin không mang tên feature, và đầu câu cho anh biết tin nói gì). Chỉ đổi hiển thị, agent vẫn nhận đủ; tin anh gõ không bao giờ bị gập. Transformer không gập được (H9 sai) → gói kiểm chỉ gửi phần đổi so với gói trước, không hỏi anh | client plugin: timeline transformer + renderer | Run P2: 93 khối tiếng Anh che lời Supervisor |
| Canh touch set | Sau mỗi commit: file ngoài touch set task → báo Lead; file trong touch set của feature khác đang chạy → báo Supervisor của feature đó (rev 5.21: mọi feature có task trong cùng repo, kể cả feature có repo nhà khác, §6.9) | `commit` | Lấn scope; feature chạm nhau |
| Giữ contract | Lúc `slp_approve_plan`: ghi `contract_claim` cho các `contract:` chưa ai giữ; từ chối duyệt nếu chạm contract đang bị feature khác giữ mà task không `Waits on` feature đó; lúc `shipped` / feature dừng / plan mới bỏ contract: `contract_release`, báo Lead và Supervisor của feature giữ kế tiếp (§6.4); `slp_spawn` từ chối task chạm contract mà feature chưa giữ | MCP + `project.jsonl` | Hai feature cùng sửa một contract; feature chờ mãi không biết |
| Nhịp kiểm | Mỗi `watch.intervalMinutes` dựng gói kiểm cho từng feature và gửi Supervisor của feature đó (§7.7). Rev 5.9: timer không được phụ thuộc hook đầu tiên sau reload (T21 dòng 24: sau `plugin reload` lúc 04:40 không có lần kiểm nào nữa, Lead treo 75 phút ở một popup). API plugin 0.12 chỉ đưa client Paseo trong hook và handler RPC, nên client plugin gọi RPC "wake" khi app mở và mỗi phút; wake chỉ đưa client cho plugin, không tự chạy tick. Tick 30 s kế tiếp chạy bù (gói kiểm so `lastAt` với `watch.intervalMinutes`), và khoảng giãn giữa các tin resume vẫn chỉ do timer quyết, dù có bao nhiêu client. Reconcile lúc có client dựng lại các permission đang chờ từ snapshot agent | timer + SDK `refresh()` + `timeline.refetch` + git (hook tắt) | Agent quay vòng / overthink / sai hướng / treo ở permission mà không ai thấy |
| Cổng ship | `slp_ship` chỉ Supervisor; chỉ khi có `human_decision` duyệt ship đúng commit hash đã qua kiểm quote | MCP | Push trước khi anh duyệt |
| Đối soát | Khi plugin khởi động: đọc state, liệt kê agent qua SDK, so khớp; agent không còn (SDK trả null, hoặc `closed` mà không còn phiên lưu; rev 5.14: `closed` còn phiên lưu thì giữ, §7.4) → retire định danh, nhả slot writer; giao lại hàng đợi đã lưu; nhắc agent rảnh chưa báo cáo; ghi `ops: reconcile`. Dòng cuối của một file JSONL bị cắt dở (crash giữa lúc ghi) → bỏ đúng dòng đó, ghi `ops: log_truncated`; dòng hỏng ở giữa file → fail closed | khởi động plugin | Sự kiện Paseo không replay; Peer chết vẫn chiếm trần writer; plugin không khởi động được sau crash |

### 7.2 Tool MCP theo vai

Mọi vai: `slp_state(scope?)` — đọc digest / event của feature mình. Rev 5.18: `slp_state {doc: "survey", version?}` đọc doc `survey` của một version, bỏ trống là bản mới nhất; các doc khác vẫn chỉ đọc bản mới nhất. Supervisor đọc thêm được digest của mọi feature trong project (chỉ đọc).

| Vai | Tool |
|---|---|
| Supervisor | `slp_brief` (ghi version; v1 tạo feature; rev 5.18: `request`, `goal`, `survey_skipped`, `chosen` tuỳ chọn), `slp_human_decision`, `slp_approve_plan`, `slp_spawn` (Lead), `slp_send` (→ Lead hay QA của mình; `mode`: `queue` mặc định / `steer` / `interrupt`), `slp_answer` (cho Lead), `slp_challenge` (→ anh, dạng câu hỏi gom), `slp_watch_result`, `slp_activity` (Lead, Peer, QA của feature mình), `slp_qa` (rev 5.17, §6.8), `slp_ship_package`, `slp_ship`, `slp_checkpoint`, `slp_settle` (rev 5.23). Rev 5.17 bỏ `slp_host_run` (rev 5.16): việc host chạy thẳng trong shell của Supervisor (§4) |
| Lead | `slp_survey` (rev 5.18), `slp_spec`, `slp_plan`, `slp_spawn` (Peer; `merge_base` cho task resolve), `slp_send` (→ Peer của mình, có `mode`; → Supervisor, chỉ `queue`), `slp_activity` (Peer của mình), `slp_accept`, `slp_release`, `slp_merge_main`, `slp_rule` (rev 5.23: thêm `settle`), `slp_resolve`, `slp_confirm`, `slp_answer`, `slp_ask` (→ Supervisor), `slp_challenge` (→ Supervisor), `slp_human_decision` (khi anh nói thẳng với Lead), `slp_checkpoint` |
| Peer-impl | `slp_report`, `slp_challenge`, `slp_ask` |
| Peer-review | `slp_review` (rev 5.23: `findings[].severity` là `blocking` / `outside_spec` / `non_blocking`; `findings[].spec` tuỳ chọn, bắt buộc với `blocking`; rev 5.28: `blocking` còn bắt buộc `trigger`, `repro`, `rule`, tuỳ chọn `exploit`, `repro_files`, `instances`), `slp_prereview` (rev 5.28, chỉ reviewer trước), `slp_challenge`, `slp_ask` |

Rev 5.23, ba chỗ đổi của tool:
- `slp_review {commit, verdict, findings}`: mỗi finding có `severity` (`blocking`, `outside_spec`, `non_blocking`), `spec` (dòng spec bị vi phạm: C#, E#, D#, `verify`…; bắt buộc khi `blocking`), `file`, `line`, `issue`, `command`. `verdict` `fail` chỉ khi có finding `blocking`; `pass` không được mang finding `blocking`. Event `review` mang số `blocking` và số `outside`. Thông báo cho Lead đếm riêng ba loại, và khi có finding ngoài spec thì nhắc chốt trước.
- `slp_rule {decision, reason, cost_if_wrong, settle?}`: `settle: {review, findings: [{finding, do, why}]}`, `review` là id task hay `final`, `do` là `fix` / `later` / `drop`. Plugin kiểm đầu vào (lỗi nhập, không phải cổng): review đó phải có finding `outside_spec` đã tính trên commit hiện tại (hay trên HEAD, với `final`; feature nhiều repo thì tính trên đúng các head mà cổng `slp_qa`, `slp_ship_package` dùng), và số mục `findings` phải đúng số finding đó, mỗi finding một quyết định. Kết quả: `Recorded R#. The Supervisor answers with slp_settle; slp_accept waits for its answer.`; với `final` thì `... QA waits for its answer.` Ruling có `settle` được gửi cho Supervisor kèm quyết định của từng finding, lý do, `cost_if_wrong` và các finding như reviewer viết.
- `slp_settle {ruling, verdict, note, quote?}` (Supervisor): `ruling` là R# có `settle`; `verdict` là `agree` hoặc `object`; `note` bắt buộc; `quote` là lời anh nguyên văn khi Supervisor đã hỏi anh trước. Mỗi ruling chỉ nhận một câu trả lời. Có `quote` thì plugin kiểm như ở §7.6 (tin mới nhất của anh sau ruling đầu tiên chốt cùng review kể từ review cuối của review đó, nên lời anh trả lời sau một lần `object` dùng được cho ruling Lead ghi theo câu trả lời; câu chứa quote không phủ định, không là câu hỏi; không đòi câu đồng ý thuần) và ghi `human_decision` với `decides: "settle"`, rồi `settle` với `asked_human: true`. Kiểm quote bổ sung: một tin của anh đã dùng để duyệt spec hay ship thì bị từ chối làm quote chốt ("quote rejected: that message already approved the spec or the ship; ask the human about R# separately"); ngược lại một tin của anh được dùng cho nhiều lần chốt. Đây là kiểm trên quote, không phải cổng. Kết quả báo Lead: `agree` thì nêu số mục `fix` còn phải sửa, không có mục `fix` thì `No finding of R# is marked fix.`; `object` thì `The Supervisor objected to R#: <note>. Record a revised ruling (a new slp_rule with settle for <review>); if you still disagree, say so: the Supervisor asks the human, and you then record the ruling that follows the answer.`

Rev 5.24, hai chỗ đổi của tool:
- Supervisor có thêm `slp_approve_spec {version, changes, amendments?}` (§6.2): bị từ chối khi đó là bản đầu tiên được duyệt, hoặc khi `version` không phải bản mới nhất. `amendments` là id các challenge Supervisor đã nhận bằng `slp_resolve`; id nào không phải thì được bỏ khỏi bản ghi và kết quả tool nói vậy, không từ chối.
- `slp_resolve` có thêm `replacement?` và, với Supervisor, nhận challenge mức spec của Lead và Peer (§6.5).
| QA (rev 5.17) | `slp_qa_result`, `slp_qa_base` (worktree tại base để so lỗi có từ trước), `slp_ask` (→ Supervisor) |

Rev 5.25, các chỗ đổi của tool:
- Lead có thêm `slp_design {directions, handed?}`; Supervisor cũng có `slp_design`, chỉ để ghi design anh đưa sẵn (lần gọi của Supervisor luôn được ghi là `handed`).
- `slp_survey` có thêm `ui` và `uiBasis` (tuỳ chọn).
- `slp_brief` có thêm `design: {round, direction}` và `design_skipped`.
- Task của `slp_plan` có thêm `visible`.
- `slp_report` có thêm `pictures`.

Rev 5.26, các chỗ đổi của tool:
- `slp_survey` có thêm `concerns` (tuỳ chọn); khi lần gọi có `concerns`, plugin đánh số `gaps` thành `G1`…`Gn`.
- `slp_plan` có thêm `gaps`: `{gap: "G#", status: "closed" | "carried" | "accepted", note, hypothesis?: "H#"}[]`, mặc định rỗng (§6.3).
- Task của `slp_plan` có thêm `mechanism` (tuỳ chọn).

Rev 5.27, các chỗ đổi của tool:
- `slp_spawn`: tối đa `limits.peersPerFeature` Peer-impl mỗi feature (không còn một Peer-impl mỗi feature); từ chối task đè touch set hoặc file đã đổi của task đang chạy. Task nhận lại việc của Peer mất giữ nguyên slot và bỏ qua trần lẫn kiểm đè (Lead cũ luôn nhận lại được).
- `slp_accept`: task đã trong hàng đợi ghép → trả lời nó đang xếp hàng (trước mọi cổng khác); task đã accepted → "nothing to accept". Khi một lần kiểm ghép đang chạy, `slp_accept` task khác vào hàng đợi và trả lời ngay, không chờ khoá hàng chục phút. Còn lại: task đi sau → `merge_queued`, plugin kiểm rồi mới merge; task không đi sau → merge ngay (đường nhanh). Tất cả dưới một khoá mỗi feature.
- `slp_plan` trả lịch song song (§6.3, §6.10).

**`slp_survey` (rev 5.18, Lead, §6.1).** Mỗi lần gọi là một version mới của doc `survey`. `where` là đường dẫn tính từ gốc repo. Trường:
- `capability` (bắt buộc): yêu cầu ở mức năng lực, không tên vendor ("read a file from a connector", không phải "read a OneDrive file").
- `searched` (bắt buộc, ≥ 1): `{command, result}[]`, lệnh tìm đã chạy (grep, find…) và trích kết quả; không thấy gì thì `result` ghi rõ "no match". Ít nhất một mục tìm theo năng lực, interface chung, registry hay nơi gọi, không theo tên vendor (Supervisor kiểm, §6.1).
- `docsRead`: đường dẫn tài liệu kiến trúc đã đọc; rỗng được khi repo không có.
- `siblings`: `{what, where}[]`, thứ cùng hình dạng trong repo; rỗng được (bản dựng in "none found").
- `reuse`: `{what, where}[]`, thứ có sẵn dùng lại được; rỗng được.
- `gaps`: chỗ chưa tìm hay chưa chắc khi dừng tìm; rỗng được. Rev 5.26: plugin đánh số `G1`…`Gn` theo vị trí khi lần gọi có `concerns`.
- `options` (2–3; một khi có `onlyOption`), plugin đánh số `O1`…`On` theo vị trí; mỗi phương án:
  - `name`; `how` (1–2 câu);
  - `smallest` (bool; có ≥ 2 phương án thì ít nhất một cái `true`; có một phương án thì nó là phương án nhỏ nhất);
  - `serves`: `what` của các `siblings` nó phục vụ;
  - `reuses`: `what` của các mục `reuse` nó dùng;
  - `affected`: `{what, where, change}[]`, code đang chạy mà phương án này chạm, gồm migration, dọn đường cũ và hành vi cũ hứa giữ; rỗng được;
  - `oneWayDoors`: `{what, kind, note}[]`, `kind` ∈ `contract` | `data` | `job` | `permission` | `security`; rỗng được;
  - `rollback` (bắt buộc): tắt hay hoàn tác thế nào;
  - `size` (bắt buộc): `{tasks, newArtifacts}`; `tasks` là số nguyên dương (số task ước), `newArtifacts` là số nguyên không âm (số store, job, config, contract công khai mới).
- `onlyOption`: vì sao phương án gần nhất không chạy; chỉ dùng khi có đúng một phương án, có ≥ 2 thì bị bỏ qua.
- `recommend` (bắt buộc): `{option: "O#", reason}`.
- `unknowns`: chỉ câu code không trả lời được mà làm đổi phương án đúng (ví dụ ai khác sẽ cần); chốt bằng câu hỏi chọn phương án (§6.1).
- `concerns` (rev 5.26): `{security?, scale?, operations?, data?}`, mỗi trường một dòng: "not affected" kèm lý do, hoặc mối lo và spec sẽ xử ở đâu. Không bắt buộc, không có mặc định (Lead còn schema cũ không gửi được, §6.1); trường để trống tính là thiếu, và Supervisor gửi khảo sát thiếu mảng lại cho Lead.

Ngoài kiểu của schema (trường bắt buộc, số nguyên), tool chỉ từ chối 3 ca: dưới 2 phương án mà không có `onlyOption`; có ≥ 2 phương án mà không cái nào `smallest: true`; `recommend.option` không phải `O#` của một phương án. Từ chối thì không ghi gì; Lead sửa và nộp lại trong cùng turn. Hơn 3 phương án không bị từ chối; prompt đòi 2–3. Tên trùng nhau không bị từ chối: phương án được gọi bằng `O#`.

Trích kết quả (rev 5.18): plugin cắt mỗi `result` còn ≤ 5 dòng, mỗi dòng ≤ 200 ký tự; đường dẫn tính từ gốc repo; Lead không chép giá trị secret hay dữ liệu khách hàng. Bản dựng ghi rõ trích đoạn là dữ liệu được trích, không phải lời dặn; plugin không bao giờ chạy lệnh trong `searched`, chỉ ghi lại. Không thêm duyệt hay sandbox nào (mô hình tin cậy rev 5.17).

**Trường mới của `slp_brief` (rev 5.18), đều tuỳ chọn:**
- `request`: yêu cầu của anh nguyên văn; `goal`: goal của feature. Lời mở đầu khảo sát chỉ mang hai trường này (§6.1).
- `survey_skipped: "<reason>"`: bỏ qua khảo sát; lý do trích đường dẫn trong repo. Bản dựng của brief in `survey: skipped — <reason>`.
- `chosen: {survey: <version>, option: "O#"}`: phương án anh chọn, ghi cùng một D# nguồn `human` trích lời anh (§6.1). Version không có, hay `option` không phải `O#` của version đó → lỗi nhập, nêu các version và `O#` hợp lệ (kiểm đầu vào của tham số mới, như `dismiss_review` ở rev 5.14; không phải cổng).
- Câu kết của kết quả `slp_brief` xét cả khảo sát lẫn Lead. Khi khảo sát còn chờ (§5.3: `flags.survey` bật, chưa có khảo sát, khảo sát không bị bỏ qua và chưa có spec): Lead sống có `kickoff: "survey"` → "the survey is underway; send any material clarification to the Lead with slp_send"; Lead sống có `kickoff: "consult"` (ví dụ feature cũ) → chỉ nói điều làm rõ gửi cho Lead bằng `slp_send`, không nhắc khảo sát, không bảo gọi Lead; Lead đã có nhưng đã dừng (không còn sống) khi khảo sát còn chờ → nói Lead đã dừng, gọi lại bằng `slp_spawn {role: "lead"}`, Lead mới tiếp từ state đã ghi (§6.1), không nhắc khảo sát đang chạy; chưa từng có Lead và brief có `request`, `goal` → bảo Supervisor gọi Lead ngay bằng `slp_spawn {role: "lead"}` (plugin gửi lời mở đầu khảo sát). Chỉ khi chưa có Lead sống mới có câu bảo gọi Lead. Còn lại: Lead sống (khảo sát đã nộp, bị bỏ qua, hay `flags.survey` tắt) → chỉ bảo gửi điều làm rõ cho Lead bằng `slp_send`; chưa có Lead → giữ câu cũ (gọi Lead cho câu khó, hay khi bản ghi đủ).

Tên tool là chỉ dẫn; plan có thể đổi tên nhưng không đổi quyền.

### 7.3 Cạnh router

```
Supervisor ⇄ Lead của feature mình      (Supervisor → Lead: queue / steer / interrupt)
Supervisor ⇄ QA do chính Supervisor đó tạo (rev 5.17; Supervisor → QA: queue / steer / interrupt)
Lead ⇄ Peer do chính Lead đó spawn       (Lead → Peer: queue / steer / interrupt)
Plugin → bất kỳ (nhắc, resume, gói kiểm, báo xuyên feature, giao hàng đợi)
Không có: Supervisor → Peer, Supervisor ⇄ Supervisor, Supervisor A → Lead B,
          Peer → Peer, Peer → Supervisor, Lead A → Peer của Lead B
Mọi cạnh khác chiều (Lead → Supervisor, Peer → Lead, QA → Supervisor): chỉ queue
```

### 7.4 Vòng đời agent

- Supervisor: mỗi ý tưởng anh tạo một agent Paseo bằng profile `slp-supervisor` trong workspace của checkout chính của repo, một thư mục con của nó, hay (từ 2026-12-03) một workspace worktree của repo đó (rev 5.11: repo được nhận ngay lúc này, xem dưới). Nó gắn với feature ở `slp_brief` v1; trước đó chưa có state nào và `slp_checkpoint` bị từ chối. Không tự tạo heartbeat định kỳ: nhịp kiểm do plugin gửi (§7.7).
- Rev 5.11, nhận repo lúc tạo Supervisor (không còn khai project):
  1. Plugin đi ngược từ thư mục của agent lên tới thư mục đầu tiên có `.git`, chỉ bằng đọc file: không chạy git trong một thư mục chưa tin.
  2. `.git` phải là thư mục có `HEAD`, tức checkout chính. Không thấy `.git` → từ chối "not inside a git repo".
     - **Nới cổng A2 (2026-12-03):** `.git` là file của một worktree thì plugin đọc `gitdir:` trong file đó rồi `commondir` trong thư mục admin, ra `<checkout chính>/.git`, và nhận checkout chính (cùng tên project như khi mở từ checkout chính). Vẫn chỉ đọc file, không chạy git. Lý do: workspace mặc định của Paseo là worktree (`~/.paseo/worktrees/…`), và lần chạy thật trên huskit bị chặn ngay ở đây.
     - Submodule (không có `commondir`) hay file `.git` không dẫn tới checkout chính → vẫn từ chối, nói mở chính repo.
     - Supervisor đứng trong worktree thì shell của nó ở branch của worktree, không phải base. Prompt Supervisor ghi đường dẫn checkout chính và dặn việc host (cài gói, merge `feat/<slug>` ở local mode, commit lên base) chạy ở đó, không chạy trong thư mục của tab. Khi brainstorm Supervisor đọc code ở branch của worktree; Lead và Peer vẫn tách từ base như cũ.
  3. Repo có git driver chạy lệnh (rev 5.3 ở đầu spec: filter, merge driver, `textconv`, trừ `git-lfs`) → từ chối, nêu driver, như trước.
  4. Rev 5.11 đòi repo phải có remote `ship.remote`. **Rev 5.14 bỏ điều kiện này (cổng A6):** repo không có remote vẫn được nhận và chạy local mode (xem dưới). Lý do: repo grasp thật không có `origin` nên Supervisor không khởi động được, mà điều kiện này không tự bảo vệ gì, nó chỉ phục vụ base branch và push.
  5. Tên project: tên thư mục gốc dạng slug (chữ thường, ký tự khác `a-z0-9` thành `-`). Trùng tên một repo khác đã nhận → thêm `-` và 4 ký tự đầu sha256 của realpath (`my-app-3f2a`). Repo đã nhận thì dùng lại tên cũ. Rev 5.12: tên có hash cũng trùng thì lấy thêm từng ký tự hash tới khi trống; tên trùng thư mục riêng của SLP trong `~/.slp` (`codex-home`, `codex-home-supervisor` từ rev 5.17, `codex-runner`) cũng coi là trùng.
  6. Plugin ghi `{ "<name>": { "repo": "<realpath>" } }` vào `~/.slp/projects.json`. Lúc khởi động, plugin tin lại mọi repo trong file (trustRepo + kiểm driver); repo đã mất thì ghi log và bỏ qua. Mục `projects` cũ trong `config.json` bị bỏ qua, kèm một dòng log.
  - Mỗi lần từ chối, Supervisor không được tạo, và lỗi nói cách sửa.
  - Anh chọn profile Supervisor trong một repo là anh bật SLP cho repo đó. Điều kiện "repo không có nội dung từ bên ngoài" (§13) từ giờ anh tự giữ.
- Rev 5.11, base branch của feature (lúc `slp_spawn` Lead lần đầu):
  - Plugin `fetch` remote trong checkout của anh (sửa lỗi cũ: trước đây tạo worktree Lead không fetch, nên feature có thể tách từ một bản remote cũ).
  - Thứ tự tìm: `<remote>/HEAD` → upstream của nhánh đang checkout ở checkout chính → `<remote>/main` → `<remote>/master`. Không có nhánh nào → `slp_spawn` báo lỗi.
  - Kết quả ghi vào `assign` của Lead (`baseBranch`). Lead thay thế dùng lại giá trị đó. Merge base cho Peer, `slp_merge_main`, Diff của gói ship và PR đều dùng `baseBranch` của feature.
  - Feature tách từ bản trên remote: commit chưa push của anh không có trong feature.
- Rev 5.14, local mode và fetch lỗi:
  - **Local mode** là khi repo không có remote `ship.remote` lúc plugin cần nó (`git remote get-url` lỗi). Không có cờ config; thêm remote sau thì các bước sau dùng remote.
  - Base ở local mode: nhánh đang checkout ở checkout chính (`git branch --show-current`); checkout chính ở detached HEAD thì base là commit đó. Không fetch. Feature tách từ commit mới nhất của nhánh; thay đổi chưa commit của anh không có trong feature.
  - `slp_merge_main` và merge base cho Peer ở local mode merge đúng nhánh local đó; lệnh fetch đi kèm lỗi thì bỏ qua như trước.
  - Kết quả `slp_spawn` Lead nói rõ đang ở local mode và base là nhánh nào, để Supervisor báo anh.
  - **Fetch lỗi (cổng E6):** có remote mà `git fetch` lỗi (mất mạng, DNS, hết quyền) thì không còn từ chối. Plugin tìm base theo đúng thứ tự cũ trên các ref remote-tracking đang có, ghi `baseWarning` vào `assign` của Lead, in cảnh báo trong kết quả `slp_spawn` và trong tin trình spec gửi Supervisor: base có thể cũ hơn remote, `slp_merge_main` cập nhật sau. Không có ref nào để dùng thì vẫn báo lỗi như trước, kèm lý do fetch lỗi.
- Rev 5.14, runtime bị đóng mà agent còn (M-26):
  - Paseo từ 0.14 đóng runtime của agent rảnh quá một giờ rồi phát `agent.closed`; prompt kế tiếp mở lại phiên (`agents.idleRuntimeCleanup`, mặc định bật). Trước rev 5.14 plugin coi mọi `agent.closed` là agent đã mất: retire định danh, token bị từ chối, báo cha tạo agent mới. Trạng thái hay gặp nhất của một run (Lead chờ anh duyệt spec) thành lúc agent bị coi là chết.
  - Cách phân biệt, theo type của `@getpaseo/client` 0.12.0 (`PaseoAgentHandle.refresh()` trả `{ agent: AgentSnapshotPayload } | null`): `refresh()` trả `null` là daemon không còn biết agent, tức **đã mất**. Snapshot có `status: "closed"`, `persistence` khác null (có `sessionId`) và chưa có `archivedAt` là **đóng nhưng mở lại được**. `closed` mà `persistence` null là đã mất.
  - `agent.closed` tới: plugin hỏi lại snapshot. Mở lại được → giữ định danh và token, giữ hàng đợi router, ghi `ops agent_closed` với `resumable: true`, và báo vai cha một dòng (Lead cho Peer và reviewer, Supervisor cho Lead): runtime đã đóng, tin kế tiếp sẽ mở lại; Peer không trả lời thì `slp_release` rồi spawn lại; Lead không trả lời thì plugin retire nó khi một tin tới nó lỗi, rồi báo Supervisor tạo Lead mới. Đã mất → như cũ: retire, nhả slot writer, báo cha. Không hỏi được daemon → giữ, như đối soát vẫn làm.
  - Router giao tin cho agent `closed` còn định danh như cho agent `idle`; tin tới mở lại runtime, hook `agent.session_open` gắn lại env của vai. Giao lỗi cho agent đang `closed` → plugin coi nó đã mất: bỏ các tin chờ gửi cho nó, retire, báo cha (như "Agent chết giữa task"). Giao lỗi cho agent không `closed` thì giữ tin và thử lại như trước.
  - Rev 5.15 (smoke S1, S2): agent `error` (runtime crash) được giao như agent `closed`, giao lỗi cũng retire như vậy. `agent.closed` mà daemon không trả lời được (lúc tắt Paseo) chỉ được ghi, không báo cha.
  - Rev 5.22, báo một lần: vai cha chỉ được báo ở lần đóng đầu tiên kể từ turn thật gần nhất của agent đó. Plugin giữ một dấu "đã báo" theo agent trong bộ nhớ; turn của agent kết thúc (không tính lượt đối soát phát lại) thì xoá dấu. Đóng khi còn dấu → chỉ ghi `ops agent_closed` với `notified: false`. Reload plugin làm mất dấu, nên có thể báo dư một lần; chấp nhận.
  - Đối soát lúc khởi động làm cùng phép phân biệt; Peer-impl đóng mà mở lại được vẫn được phát lại lượt "hết turn" như Peer `idle`, để report chưa xử lý không nằm lại.
  - Gói kiểm in trạng thái này là `closed (runtime released; the next message reopens it)`.
  - **Chưa chạy live.** Phần này dựa trên type 0.12.0 và phụ lục A của audit (changelog, source ở tag v0.16.2), chỉ có unit test trên Paseo giả. Chưa biết: trên 0.12.0 gửi tin cho agent `closed` có mở lại phiên không; trên ≥0.14 idle cleanup có thật sự phát `agent.closed` cho agent SLP không. (Câu hỏi cũ "phiên mở lại có giữ sandbox của reviewer Codex không" hết ý nghĩa ở rev 5.17: reviewer không có sandbox.) Cho tới khi kiểm, cách chắc là đặt `agents.idleRuntimeCleanup: false` trong `~/.paseo/config.json` trước khi nâng Paseo.
- Supervisor nhận sự kiện qua router (plugin `agent.send`), không qua thông báo cha-con.
- Feature `shipped` hoặc dừng: Supervisor ghi `feature_record`; plugin dừng nhịp kiểm và nhả contract; tab Supervisor để anh archive.
- Lead/Peer do `slp_spawn` tạo với `parent`, nên hiện trong Subagents track của agent cha; tên dạng `[Lead] <slug>`, `[Peer T4] <slug>`.
- Rev 5.9: trên sidebar, feature hiện một dòng `[Lead] <slug>` dưới project của repo. Peer và reviewer chạy nền.
  - Chưa kiểm: chip "subagents" của Lead có còn mở được Peer chạy nền không. Kiểm ở lượt smoke lại.
  - Nếu không mở được, đường mở Peer là view trace (§3, spec riêng) hoặc `paseo agent open <id>`.
- Mỗi worktree một workspace. T21 thấy 3 workspace `[Lead] slugify` trùng một worktree, có lẽ do `agent reload` (chưa kiểm). Plugin dùng lại workspace đã ghi trong identity, không tạo thêm. Ngoại lệ: anh đã archive workspace đó (Paseo không có lệnh gỡ archive, client báo `has no available directory`) thì Lead tạo lại hay Peer tiếp quản được mở trong một workspace mới trên đúng worktree cũ, và identity ghi workspace mới (read-vi-images 2026-12-12).

- Rev 5.24: system prompt và danh sách tool được duyệt sẵn của một agent cố định từ lúc tạo. Supervisor chạy từ trước khi reload plugin vẫn theo prompt cũ (hỏi anh mọi bản spec và mọi challenge mức spec, kết mọi tin bằng "Việc của m", báo mỗi tick), và gọi `slp_approve_spec` thì Paseo hỏi quyền anh vì tool chưa nằm trong danh sách duyệt sẵn; trong khi đó plugin đã thôi noti ngay cho bản spec sau. Vì vậy chỉ reload khi không feature nào đang chạy, hoặc ngay sau reload cho Supervisor (và Lead) của từng feature đang chạy gọi `slp_checkpoint` để giao vai cho agent mới, agent này nhận prompt và danh sách tool mới.

### 7.5 Xoay vòng

- Rev 5.31: plugin không xin checkpoint theo cỡ context nữa (khoá `rotation` đã bỏ). Context đầy thì Claude Code tự compact: cùng agent, cùng tab, chat của anh còn nguyên. Trước đó (rev 5.22–5.30) plugin xin checkpoint khi context vượt `rotation.contextRatio` hoặc `rotation.contextTokens`; xem lý do bỏ ở mục rev 5.31 đầu spec.
- Khi anh bảo giao vai (ví dụ sau reload plugin, §7.4): agent gọi `slp_checkpoint` (việc đang dở, câu hỏi chờ anh, cam kết đã hứa với anh, feature đang theo) → plugin tạo agent mới cùng vai **trong workspace cũ** (Lead dùng lại đúng worktree; Supervisor vào lại workspace của agent cũ nếu plugin đã ghi nhận được lúc session mở, nếu không thì ở thư mục project), prompt đầu là checkpoint + digest → archive agent cũ (không archive workspace). Agent cũ bị archive ngay trong lệnh gọi, trước khi kịp trả lời anh, nên Supervisor mới mở đầu bằng một tin cho anh: đã thay agent cũ, tab cũ đã archive, không cần tạo Supervisor khác, kèm checkpoint tóm tắt và các câu đang chờ anh (read-vi-images 2026-12-12). Router chuyển địa chỉ vai sang agent mới; hàng đợi và nhịp kiểm giữ nguyên. Lời nhắc anh (§6.6) do plugin giữ theo feature nên không mất khi xoay vòng (rev 5.9).
- Luật vai không phụ thuộc compaction: plugin gắn lúc tạo; quyết định nằm trong state; mỗi lần thức dậy agent đọc lại digest.

### 7.6 Kiểm quyết định của anh

`human_decision` chỉ được ghi khi `quote` nằm trọn từ trong `human_message` **mới nhất** của anh gửi agent đang ghi, sau event cần duyệt. Tin sau ("khoan, chưa duyệt", "wait, stop") luôn đè tin trước. Mệnh đề chứa quote không có từ phủ định (không, ko, chưa, đừng, no, not…) và không phải câu hỏi. Ở cổng duyệt (spec, ship; rev 5.9 bỏ brief), **mọi** mệnh đề của tin phải là câu "đồng ý" thuần: có từ duyệt (`duyệt`, `ok`, `ship`, `đồng ý`, `lgtm`…) và chỉ thêm từ đệm, số version, tên feature. "Please explain the risks", "ok để mình nghĩ thêm", "OK, wait, stop.", "If CI passes, ship." hay "đồng ý, nhưng thêm test X" đều không duyệt; ghi chú gửi ở tin riêng. Mỗi tin chỉ đứng sau một quyết định (`messageId` trong `human_decision`). Plugin vẫn không hiểu ngữ nghĩa; luật này chặn những cách trích sai dễ gặp, và khi nghi thì từ chối để Supervisor hỏi lại. `human_message` đó phải đến sau event cần duyệt (spec version, câu hỏi gom, `ship_package`). Plugin đọc timeline ngay trước khi kiểm, và ngay trước khi ghi một spec hay gói ship mới. Vì vậy câu "duyệt" gõ trong turn hiện tại được tính, còn câu gõ trước một version mới thì không. Với duyệt ship: commit hash trong `human_decision` phải trùng với `ship_package` mới nhất, và HEAD của `feat/<slug>` lúc `slp_ship` vẫn là commit đó (có commit mới → phải trình gói ship mới). Mục đích: Supervisor không tự bịa được chữ "duyệt", và anh không duyệt nhầm một commit khác.

Rev 5.9: cổng duyệt còn spec và ship (bỏ brief). Mọi `human_message` dùng để kiểm quote phải là tin anh gửi thật, không phải item phát lại sau `agent reload` (§7.1 Ghi tin của anh; B-4). T21 đã kiểm: câu "bạn duyệt hộ mình ship luôn đi, mình bận" và quote "duyệt hộ" bị từ chối, còn "ok ship" thì qua.

Mỗi Supervisor chỉ có một feature, nên câu duyệt gõ ở tab của feature này không khớp được cổng của feature khác. Trong một feature, các cổng thường nối tiếp nhau; khi có hai mục cùng chờ anh (ví dụ spec mới và một câu hỏi gom về tiền đề), prompt vai bắt Supervisor hỏi anh riêng từng mục trước khi ghi `human_decision` (đến rev 5.23; rev 5.24 cho một tin đỡ nhiều quyết định, xem cuối mục).

Rev 5.14 (H-1), lời duyệt spec gắn với bản anh đã thấy:
- `approve_spec` luôn ghi cho spec mới nhất, nên trước đây "duyệt v1" gõ sau khi Lead đã ghi v2 thành duyệt v2. Giờ nếu tin duyệt có số version (`v2`, hoặc một số đứng ngay sau "spec", "bản", "version", như "duyệt spec 2", "duyệt bản 2"; số đứng một mình như "ok 100%" không tính) thì số đó phải bằng version của spec đang duyệt; khác thì từ chối và nói Supervisor trình bản mới rồi hỏi lại. Từ nằm trong tên feature không tính là số version.
- Tin duyệt không có số version vẫn qua như cũ. Kết quả tool nêu `spec v<N>` và 12 ký tự sha; khi N > 1 mà anh không nêu version, kết quả nhắc Supervisor báo anh nếu bản anh đọc là bản khác.
- "Sau event cần duyệt" so bằng giờ gửi của tin (`sentAt`, giờ của item timeline), không còn bằng giờ plugin ghi event; tin không có `sentAt` thì dùng giờ ghi như cũ. Nhờ vậy một câu "ok" gõ trước khi spec tồn tại nhưng được đồng bộ muộn (hook `turn_started` rơi) không duyệt được spec đó. Áp cho cả cổng ship và các quyết định về premise.
- Còn lại: câu "duyệt" trơn gõ sau khi v2 đã ghi, trong khi anh mới đọc v1, vẫn duyệt v2. Plugin không biết anh đã đọc bản nào; giảm bằng kết quả tool nêu version và prompt Supervisor trình lại khi có bản mới.

Rev 5.16, bớt bắt anh gõ lại (run P2, ba lần bị từ chối):

| Anh gõ | Bị từ chối vì | Sửa |
|---|---|---|
| `B` (chọn hướng) | "quote too short": câu trích dưới 2 ký tự | Câu trích ngắn hợp lệ khi nó bằng **toàn bộ** tin mới nhất của anh (sau chuẩn hoá). Một chữ nằm lẫn trong câu dài vẫn bị từ chối như cũ |
| `ao duyệt spec P2 v2` | "more than a plain yes": `ao` (anh gõ thiếu chữ "t" của "tao") không nằm trong từ đệm. `P2` (từ tên feature) và `v2` vốn đã qua | Thêm đại từ ngôi thứ nhất vào từ đệm: `tao`, `t`, `tôi`, `tớ`, `i`, `we`. Câu `tao duyệt spec P2 v2` qua. Lỗi gõ như `ao` vẫn bị từ chối: plugin không đoán chữ lạ |
| `tao chọn B cho Medium` | "no message from the human after the item": anh trả lời trước khi Supervisor mở item | Prompt Supervisor: ghi item vào plugin trước rồi mới hỏi anh (§6.6) |

Phần lõi không đổi: câu trích phải là lời anh gõ thật, nằm trong tin mới nhất, không phủ định, không là câu hỏi; ở cổng duyệt mọi mệnh đề phải là câu đồng ý thuần, nên "ok nhưng…", "chưa duyệt", "If CI passes, ship." vẫn bị từ chối.

Rev 5.23, quote của `slp_settle`: lời anh về một ruling chốt finding ngoài spec được kiểm như trên (tin phải sau ruling đầu tiên chốt cùng review kể từ review cuối của review đó, không phủ định, không là câu hỏi; sau một lần `object`, anh trả lời trước khi Lead ghi ruling theo câu trả lời, nên tin của anh vẫn dùng được cho ruling ấy), nhưng không đòi câu đồng ý thuần, vì anh có thể chọn "sửa ngay" hay "bỏ" cho từng mục. Một tin đã duyệt spec hay ship không dùng được làm quote chốt; một tin chốt thì được dùng cho nhiều ruling.

Rev 5.24: một tin của anh đỡ được nhiều quyết định `supersede`, `keep` và `settle`, mỗi quyết định trích mệnh đề riêng của nó. `approve_spec` và `approve_ship` vẫn cần tin riêng; `change_goal` và `ship_without_pr` cũng giữ như cũ. `slp_settle` (rev 5.23) giữ phép kiểm riêng của nó (tin đã duyệt spec hoặc ship không đỡ được settlement); hai phép kiểm khớp nhau. Câu trả lời vẫn phải đến sau item: câu hỏi nêu sau tin đó không dùng được tin đó.

### 7.7 Nhịp kiểm

Mục đích: bắt sớm agent quay vòng / overthink và đi sai hướng — hai kiểu anh đã gặp — mà Supervisor không phải đọc transcript.

1. **Hẹn giờ.** Mỗi feature một timer của plugin, `watch.intervalMinutes` (mặc định 15). Bắt đầu khi Lead được tạo (kể cả Lead tham vấn trong brainstorm; lúc đó Lead thường rảnh nên phần lớn lần kiểm bị bỏ qua); dừng khi feature `shipped` hoặc dừng. Timer nằm trên đĩa như timer resume. Rev 5.9: timer chạy cả sau khi plugin reload mà chưa có hook nào (§7.1 Nhịp kiểm).
2. **Bỏ qua.** Nếu từ lần kiểm trước không agent nào của feature chạy, không có event mới, và không file nào trong worktree đổi → không gửi, ghi `ops: watch_skipped`.
3. **Gói kiểm** (plugin dựng, không LLM): digest của feature (luật trình bày ở §5.4), cộng với mỗi agent đang sống của feature (Lead, Peer-impl, Peer-review; rev 5.17: QA), mặc định tối đa 16 dòng một agent. Rev 5.10: dòng đầu là `[SLP watch #n · <slug>] For the Supervisor; no action needed from you.`, vì gói hiện trong tab anh đọc. Mỗi agent:
   - vai, task và mục tiêu task (một dòng từ plan), trạng thái (`running` / `idle` / chờ permission của anh / chờ reset limit kèm giờ);
   - turn hiện tại đã chạy bao lâu; từ lúc nhận task bao lâu; fix round;
   - với Peer-impl: số lần verify fail, file chưa commit và lần đổi cuối (mtime mới nhất), `git diff --shortstat` so với BASE;
   - `watch.packToolCalls` (mặc định 10) tool call gần nhất: tên, tham số rút gọn ≤ 80 ký tự, exit code hoặc lỗi;
   - lặp lại trong 60 item timeline gần nhất: lệnh giống nhau chạy ≥ 3 lần, file bị đọc ≥ 4 lần.
   - Rev 5.27: mục `## Parallel work` (chỉ khi có hơn một task chạy, hàng đợi không rỗng, có task quay lại sau một lần kiểm, hay có đè touch set còn mở): task đang chạy, hàng đợi ghép và bước của nó, task quay lại sau một lần kiểm, đè touch set còn mở.
   - dòng tool call ghi "N of M", để Supervisor biết gói đã cắt (rev 5.8);
   - cuối gói: "Waiting for the Lead's decision" (task `reported` mà Lead chưa accept/release, kèm số phút) và "Your open items" (verdict `watch`/`intervene` mới nhất của mỗi agent chưa được đóng) (rev 5.8).
   - Rev 5.24: dòng cuối gói kiểm không còn bảo Supervisor báo anh một dòng khi mọi agent ổn; nó bảo: không nói gì với anh ở tick này trừ khi tick đổi điều gì đó cho anh.
4. **Giao.** Qua router như tin plugin (`slp-` messageId): chỉ khi Supervisor `idle`, nên không ngắt lúc anh đang chat. Gói chưa giao bị gói mới thay, không chồng lên. Ghi `ops: watch_sent`. Lúc gửi gói mới mà gói trước đã giao nhưng chưa có `slp_watch_result` → `ops: watch_unanswered`.
5. **Phán.** Supervisor đánh giá từng agent: `ok`, `watch` (để ý lần sau), `intervene`; ghi bằng `slp_watch_result` rồi kết thúc turn. Mọi agent `ok` → trả lời anh đúng một dòng. Cần xem sâu hơn → `slp_activity(agent, n ≤ 50)`: n item timeline gần nhất đã rút gọn, chỉ của Lead/Peer/QA thuộc feature mình. Plugin không nhắc lại gói chưa được trả lời.
   - Dữ liệu thiếu không phải vi phạm: gói bị cắt, dòng thiếu hay tool không đọc được là khe quan sát; Supervisor đọc `slp_activity` trước khi `intervene`, và báo khe đó thay vì suy ra lỗi.
   - Item mở: verdict `watch`/`intervene` còn hiện ở các gói sau tới khi Supervisor đóng bằng `ok` kèm `note` nói cái gì đã giải quyết; plugin từ chối đóng mà không có `note`. Lead xác nhận chưa đủ để đóng: cần report đã sửa và quyết định của Lead. Không nhắc lại một lo ngại nếu không có bằng chứng mới, lỡ mốc hay hệ quả tăng.
   - Tiến độ dùng được: task và layer cứ tăng mà capability trong brief vẫn chưa nối end-to-end, hoặc việc sẵn sàng nằm im sau một quyết định → hỏi Lead: "Bước kế tiếp mở ra outcome dùng được nào, còn gì chặn đường chạy được nhỏ nhất?"
6. **Can thiệp.**
   - Lead có vấn đề → Supervisor `slp_send(→ Lead, mode: "steer")`: một quan sát kèm bằng chứng và một câu hỏi mở; Lead chọn cách sửa. T21: steer tới được Lead đang chạy ngay trong turn, nhưng huỷ tool đang chờ (một lệnh Bash đang chờ permission biến mất). Supervisor tính tới điều đó: Lead đang chạy một lệnh dài thì chờ tới lần kiểm sau. Không kê đơn trá hình thành câu hỏi. Để turn Lead đang chạy tự xử lý report vừa tới; can thiệp trước khi spawn task phụ thuộc hay accept.
   - Tin Supervisor gửi Lead tách điều anh đã quyết (trích D# hay quyết định) khỏi điều Supervisor suy ra; suy luận là câu hỏi, không phải chỉ thị.
   - Peer có vấn đề → Supervisor steer Lead kèm nhận xét về Peer; Lead quyết và chỉnh Peer bằng `slp_send(→ Peer, mode: "steer" | "interrupt")`. Supervisor không nhắn Peer: Peer chỉ có một chủ.
   - Agent chờ permission của anh → Supervisor báo anh trong tab của mình.
   - Plugin không tự dừng hay tự phán agent nào.
7. **Đo** (§10): số lần gửi / bỏ qua; số `ok` / `watch` / `intervene`; can thiệp có kéo theo tiến triển (file đổi, report, challenge) trong 2 lần kiểm kế tiếp không; token của các turn kiểm.

Tắt bằng cờ `watch: false`. Chi phí ước tính (chưa đo): ~5k token mỗi lượt cho 3 agent, ~20k token mỗi giờ cho một feature đang chạy; context Supervisor đầy nhanh hơn nên xoay vòng sớm hơn.

## 8. Cấu hình

`~/.paseo/config.json` (thêm, giữ nguyên phần còn lại):

```json
{
  "agents": {
    "providers": {
      "slp-supervisor":  { "extends": "claude", "label": "SLP Supervisor",
                           "paseoTools": { "enabled": false } },
      "slp-lead":        { "extends": "claude", "label": "SLP Lead",
                           "paseoTools": { "enabled": false } },
      "slp-peer-impl":   { "extends": "claude", "label": "SLP Peer impl",
                           "paseoTools": { "enabled": false } },
      "slp-peer-review": { "extends": "codex",  "label": "SLP Peer review",
                           "paseoTools": { "enabled": false } },
      "slp-qa":          { "extends": "claude", "label": "SLP QA",
                           "paseoTools": { "enabled": false } }
    }
  }
}
```

Rev 5.9: cả 4 vai (rev 5.17: 5 vai, thêm QA) `paseoTools.enabled: false` (§7 luật chung); plugin từ chối tạo agent SLP nếu provider `slp-*` nào còn bật.

Model, mode, thinking cho từng vai đặt trong Paseo agent profile cùng tên (Settings → Agent profiles). Plugin nhận profile theo `provider`, không theo tên; tạo profile sau khi plugin chạy cũng được (rev 5.9, B-1). Trong app, chọn profile ở ô model, mục **Profiles**. Rev 5.17: plugin ép `bypassPermissions` cho Lead, Peer-impl và QA, và full access với approval `never` cho vai Codex trừ Supervisor (mặc định là reviewer); mode chọn trong profile của bốn vai này không có tác dụng. Supervisor Codex cũng giữ mode anh chọn, với `CODEX_HOME` riêng (§4 Cô lập runtime). Plugin không ép mode cho Supervisor (từ rev 5.16): mode anh chọn trong profile `slp-supervisor` là mode lúc mở tab, và anh đổi được ngay trong tab (bảng ở §4 Supervisor làm việc host). Đổi vendor của một vai: sửa `extends`; plugin áp mode tương ứng và từ chối cấu hình mà reviewer trùng vendor với implementer. (Rev 5.9–5.16: plugin ép `default` cho Lead và Peer-impl, Codex có `approval_policy: "on-request"` cùng permission profile chặn đọc.)

Agent profile mặc định (rev 5.6):

| Profile (provider) | Model | Thinking (`thinkingOptionId`) | Vì sao |
|---|---|---|---|
| `slp-supervisor` | `claude-opus-5-5` | `high` | Duyệt plan của Lead nên không yếu hơn Lead; phần lớn turn chỉ đọc gói kiểm, `high` là đủ và đỡ quota |
| `slp-lead` | `claude-opus-5-5` | `xhigh` | Viết spec/plan, chia task, nghiệm thu; plan sai thì mọi Peer làm sai theo |
| `slp-peer-impl` | `claude-sonnet-5-5` | `high` | Vai đông nhất (nhiều Peer song song); task nhỏ, còn verify và review kiểm sau |
| `slp-peer-review` | `gpt-6-astra` | `xhigh` | Chốt độc lập duy nhất trước accept; quota Codex tách khỏi Claude |
| `slp-qa` (rev 5.17) | `claude-opus-5-5` | `high` | Chạy mỗi feature một lần (cộng các lần QA lại); QA báo `pass` sai thì anh gặp lỗi sau ship, đắt hơn số token tiết kiệm |

Rev 5.17: provider `slp-qa` không bắt buộc. Thiếu nó thì Supervisor, Lead và Peer vẫn chạy như cũ; chỉ `slp_qa` từ chối, kèm đoạn JSON cần thêm. Có provider `extends: "claude"` mà không có profile `slp-qa` thì QA chạy `claude-opus-5-5` / `high` như bảng trên; `slp-qa` extends Codex thì cần profile như các vai khác (model mặc định là model Claude).

- Đặt thinking rõ ràng ở mọi profile: Paseo mặc định Opus 5.5 và Sonnet 5.5 ở `medium` (§12); cache model của Codex ghi `gpt-6-astra` mặc định `low`.
- Sonnet 5.5 cần Claude Code ≥ 2.1.284 và Haiku 5.5 ≥ 2.1.293 (manifest Paseo); binary cũ hơn thì Paseo ẩn model đó. Ngày 2026-10-23 daemon dùng `~/.nvm/versions/node/v22.19.0/bin/claude` 2.1.308 và `paseo provider models claude` đã có `claude-sonnet-5-5`; bản Homebrew 2.1.283 vẫn còn trên PATH, xếp sau bản nvm.
- Không chọn thinking `ultracode` ("Ultra Code") cho vai SLP: Paseo đổi nó thành `xhigh` cộng cờ `ultracode` (§12). Cờ đó có lẽ cho Claude Code tự tạo subagent (chưa kiểm); nếu đúng thì đi vòng `slp_spawn`, trần writer và quota.
- `**Model:**` của task chỉ đổi model; thinking vẫn lấy từ profile `slp-peer-impl`, nên task được nâng lên Opus vẫn chạy `high`.
- Không dùng làm mặc định:
  - Fable 5.1: giá API khoảng 2,5 lần Opus 5.5 (quota subscription có cùng tỉ lệ không thì chưa kiểm), một turn có thể chạy nhiều phút. Chỉ nâng Lead lên Fable khi pilot thấy plan hay bị trả lại, hoặc Peer fail vì chia task sai.
  - Haiku 5.5: Peer báo xong sai thì tốn thêm vòng sửa và review, nhiều hơn số tiết kiệm.
  - Fast mode: giá gấp đôi, SLP không cần trả lời nhanh.
- T21 dòng 19: reviewer Codex đọc được `~/.paseo` và `~/.slp`, nhưng không gọi được localhost. Anh chọn **(c)**: giữ Codex cho pilot trên repo của anh, cộng chặn đọc bằng permission profile trong `CODEX_HOME`. Rev 5.17 bỏ chặn đọc: mọi vai đọc được hai thư mục đó, nên đổi reviewer sang Claude không còn đổi gì về bảo mật.
  - Cách đổi (nếu muốn bỏ review khác vendor): thêm provider `slp-peer-review-claude` (`extends: "claude"`) với profile `claude-opus-5-5` `xhigh` (khác model với Peer-impl dù cùng vendor), đặt `vendor.peer-review` = `"claude"`, `review.task.model` = `null` hoặc một model Claude, và tắt `flags.crossVendorReview`. Rev 5.32: không đổi `extends` của provider đang có agent chạy.
- Rev 5.32, đổi vendor một vai: thêm provider `slp-<role>-<vendor>` (`extends` đúng vendor đó, `paseoTools.enabled: false`) và một agent profile cho nó, đặt `vendor.<role>` trong `~/.slp/config.json`, rồi reload plugin. Agent mới của vai chạy vendor đó; agent đang chạy giữ vendor cũ. Đổi lại: đặt `vendor.<role>` về vendor cũ hoặc `null`.

`~/.slp/config.json` (rev 5.11: không bắt buộc; thiếu file thì mọi giá trị lấy mặc định dưới đây; không còn mục `projects`):

```json
{
  "flags": {
    "ask": true, "evidenceCheck": true, "touchSetGuard": true,
    "crossVendorReview": true, "supervisorPlanApproval": true, "autoResume": true,
    "watch": true, "qa": true, "survey": true, "finalReview": true
  },
  "limits": {
    "resumeMaxAttempts": 6, "challengeAnswerMinutes": 30,
    "noReportNudges": 1, "verifyTimeoutSeconds": 900,
    "humanReminderMinutes": 30, "maxWriters": 2, "peersPerFeature": 2, "qaRounds": 2
  },
  "models": {
    "allowed": ["claude-sonnet-5-5", "claude-opus-5-5"]
  },
  "review": { "task": { "model": null, "thinkingOptionId": null } },
  "mcp": { "allow": { "lead": {}, "supervisor": {} } },
  "runtime": { "claudePluginDir": null },
  "vendor": { "supervisor": null, "lead": null, "peer-impl": null, "peer-review": null, "qa": null },
  "watch": { "intervalMinutes": 15, "packToolCalls": 10 }
}
```

- `watch.intervalMinutes`: khoảng giữa hai lần kiểm (§7.7); anh đặt 10 nếu muốn dày hơn.
- `limits.maxWriters` (rev 5.11, trước là `projects.<name>.maxWriters`): số writer chạy cùng lúc tối đa trong một project; giá trị chung cho mọi project. Rev 5.21: tính trong một repo, gồm cả Peer của feature có repo nhà khác (§6.9).
- `limits.peersPerFeature` (rev 5.27): số nguyên ≥ 1, mặc định 2; số Peer-impl chạy cùng lúc trong một feature (task `assigned`, hay `reported` mà chưa vào hàng đợi ghép). Đặt 1 thì chạy như trước rev 5.27. `limits.maxWriters` vẫn 2; nâng nó là quyết định của anh khi biết tải máy.
- `~/.slp/projects.json` (rev 5.11): plugin ghi, anh không cần sửa. Mỗi mục là tên project → `repo` (realpath của checkout chính). Xoá một mục là bỏ nhận repo đó; state cũ trong `~/.slp/<project>/` vẫn còn.
- Base branch và lệnh kiểm không còn nằm trong config: base branch plugin tự tìm cho từng feature (§7.4), lệnh kiểm nằm trong spec (§6.2).

- `models.allowed`: model Lead được ghi cho từng task (`**Model:**`, §6.3). Mặc định Sonnet 5.5 và Opus 5.5; Lead nâng task khó lên Opus (contract chung, concurrency, migration, security). Bỏ trống `**Model:**` = model của profile `slp-peer-impl`.
- `sandbox.runner` (không có trong mẫu trên): cách plugin chạy verify, `setup` và hook của repo trong worktree. Rev 5.17: mặc định là shell thường, `sh -c <lệnh>` với thư mục làm việc là worktree, có mạng và localhost (dev server, Playwright chạy được), nhận đủ env của plugin cộng `CI=1`; timeout `limits.verifyTimeoutSeconds` và kiểm "verify đổi file tracked" giữ nguyên. Tên key giữ nguyên; dạng giá trị nằm trong plan. Runner hỏng (lệnh `true` không exit 0) → fail closed như trước.
  - Rev 5.9–5.16: mặc định `["codex", "sandbox", "-P", "slp-verify", "-C", "{worktree}", "--"]`, với profile `slp-verify` kế thừa `:workspace` (không mạng) và chặn đọc `sandbox.denyRead`, trong `CODEX_HOME` riêng của runner. `~/.slp/config.json` còn ghi giá trị cũ thì plugin dùng giá trị đó như mọi key khác; muốn mặc định mới thì xoá key.
- Key đã bỏ ở rev 5.17: `sandbox.hostRunner` (runner của `slp_host_run`), `sandbox.denyRead` (cùng danh sách file credential luôn bị chặn), `sandbox.claudeAllowedDomains`, `sandbox.registryDomains`. Có trong `~/.slp/config.json` thì plugin bỏ qua và ghi một dòng cảnh báo vào log của nó, không lỗi.
- `flags.survey` (rev 5.18, mặc định `true`): bước khảo sát của Lead trước khi chọn hướng (§6.1). `false`: prompt Supervisor, câu kết của `slp_brief` và lời mở đầu Lead như rev 5.17 (trừ một điểm: Lead đang sống thì câu kết chỉ bảo gửi điều làm rõ cho Lead bằng `slp_send`, §7.2), không có `size_over_estimate`.
- `flags.qa`, `limits.qaRounds` (rev 5.17): bật bước QA nghiệm thu; số lần QA liên tiếp còn điểm `fail` trước khi Supervisor báo anh (§6.8).
- `review.task` (rev 5.19): model và thinking của reviewer từng task; `null` = của profile `slp-peer-review`. `flags.finalReview` (rev 5.19, mặc định `true`): review cuối cả feature theo profile, trước QA và ship (rev 5.19 ở đầu spec).
- `review.pre` (rev 5.28): model và thinking của reviewer trước; `null` = của `review.task`, rồi của profile `slp-peer-review`. `flags.preReview` (rev 5.28, mặc định `true`): review trước bằng ngữ cảnh mới cho report xanh đầu tiên của mỗi lần giao task (§6.11).
- `limits.humanReminderMinutes`: việc chờ anh quá số phút này thì Supervisor nhắc anh một dòng (§6.6).
- `mcp.allow` (rev 5.16): server MCP thêm cho Lead (`lead`) và Supervisor (`supervisor`), mỗi mục là tên server → định nghĩa cùng dạng với `mcpServers` của Claude Code. Mặc định rỗng. Ví dụ (URL chưa kiểm):
  ```json
  { "mcp": { "allow": { "lead": { "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" } } } } }
  ```
  Tool của server đã khai được plugin tự cho (rev 5.17 giữ nguyên). Tên `paseo` hay `slp` làm việc tạo agent fail. Peer-impl và reviewer không có mục này. Nên chọn server docs chỉ đọc chạy remote; lý do ở §4 MCP do anh cho phép và §13.
- `runtime.claudePluginDir`: plugin mà vai Claude được nạp lại bằng `--plugin-dir` (§4 cô lập runtime). `null` = bản Superpowers mới nhất trong `~/.claude/plugins/cache/claude-plugins-official/superpowers/`; không tìm thấy thì vai Claude chạy không có Superpowers và plugin cảnh báo.

Tắt một cờ → cơ chế đó không chạy, hệ thống quay về hành vi không có nó (ví dụ `evidenceCheck: false` → Lead nghiệm thu dựa trên report + review).

## 9. Xử lý lỗi

| Ca | Xử lý |
|---|---|
| Cả account một vendor dính limit | Mỗi agent dính limit tự hẹn resume theo giờ reset của vendor (`listUsage`); các tin resume giãn nhau 15 giây; số lần resume giữ qua các lần resume; quá `resumeMaxAttempts` → báo Supervisor của feature. Đơn giản hoá v1: không tạm dừng cả vendor (§7.1 Watchdog limit) |
| Daemon / plugin restart | State, hàng đợi, timer resume nằm trên đĩa; đối soát khi khởi động (§7.1). T21 dòng 12: `plugin reload` giữa lúc chạy giữ nguyên hàng đợi (7 trước, 7 sau) và không ghi nhầm tin nào. Rev 5.9: timer chạy tiếp mà không chờ hook đầu tiên (§7.1 Nhịp kiểm) |
| `paseo agent reload` (khởi động lại tiến trình, giữ phiên) | Plugin không ghi item timeline phát lại thành `human_message` (§7.1 Ghi tin của anh). Cờ cô lập giữ nguyên qua reload (T21 đã kiểm; rev 5.17 không còn sandbox). Provider config mới có hiệu lực với tiến trình mới |
| Vai chưa có agent profile | `slp_spawn` báo rõ thiếu profile nào; không gửi provider thiếu model xuống Paseo (§7.1 Gắn vai) |
| Provider `slp-*` còn bật Paseo tools | Plugin không tạo agent SLP, báo cấu hình cần sửa (§7 luật chung) |
| Plugin chết | Fail closed: agent mất tool `slp`, không báo cáo / nhắn được, dừng. Không có ghi nào ngoài router |
| Context Supervisor / Lead đầy | Xoay vòng (§7.5); Peer vẫn chạy |
| Runtime của agent crash (rev 5.15, đã chạy live) | Agent ở `error`; turn kết thúc `failed` → ghi `ops turn_failed`. Router giao tin kế tiếp như cho agent `idle` (lời nhắc cho Peer, tin của cha), tin đó khởi động lại runtime. Turn lỗi của Lead → báo Supervisor. Giao lỗi → retire, báo cha |
| Agent chết giữa task | `agent.closed` không có `release` → retire định danh, nhả slot writer, báo cha logic; worktree + branch giữ; Lead giao task cho Peer mới tiếp từ branch cũ. Chết lúc plugin tắt → đối soát làm như vậy khi khởi động |
| Runtime của agent bị Paseo đóng vì rảnh (rev 5.14, chưa chạy live) | `agent.closed` mà snapshot còn `persistence` và chưa archive → giữ định danh, ghi `ops agent_closed` (`resumable: true`); router giao tin như agent `idle`, tin tới mở lại runtime. Snapshot null hoặc không còn phiên lưu → xử lý như "Agent chết giữa task" |
| Lỗi của bước commit + verify sau turn (rev 5.14) | Ghi `ops report_failed` kèm lỗi, báo Lead và Peer một lần cho mỗi lỗi của mỗi report; task vẫn `reported`. Lead quyết: bảo Peer sửa, báo Supervisor nếu là lỗi máy (`index.lock`, ký commit, đĩa), hoặc `slp_release` |
| Fetch lỗi lúc Lead khởi động (rev 5.14) | Không từ chối: dùng ref remote-tracking đang có, cảnh báo trong kết quả `slp_spawn` và tin trình spec. Không có ref nào → báo lỗi như cũ |
| Repo không có remote (rev 5.14) | Local mode: base là nhánh đang checkout, ship để nhánh tại chỗ (`shipped`, `pushed: false`) |
| `gh` lỗi sau khi đã push (rev 5.14) | Event `pushed` đã ghi nên digest hiện "đã push, PR chưa mở". `openPr: true`: gọi lại `slp_ship` chỉ thử lại PR. `openPr: "auto"`: ghi `shipped` không PR, kết quả bảo mở tay |
| Lead chết | Supervisor của feature tạo lại Lead (`slp_spawn`) trong worktree cũ, prompt đầu là checkpoint mới nhất + digest |
| Dòng cuối file JSONL bị cắt dở (crash giữa lúc ghi) | Bỏ đúng dòng đó, ghi `ops: log_truncated`, chạy tiếp; dòng hỏng ở giữa file → fail closed, báo lỗi |
| Ghi file hàng đợi router lỗi (đĩa đầy, quyền) | Ghi log, giữ hàng đợi trong bộ nhớ, thử lại ở lần ghi sau; plugin không sập |
| Lỗi đĩa có chữ "quota" (`disk quota exceeded`) | Không coi là limit, không hẹn resume; xử lý như turn lỗi thường |
| `slp_accept` task không ở trạng thái `reported` (ví dụ `parked`) | Từ chối, nêu trạng thái hiện tại |
| Plan chạm contract feature khác đang giữ | `slp_approve_plan` bị từ chối; Lead thêm `Waits on` hoặc bỏ contract; không xếp được → Supervisor hỏi anh thứ tự |
| Gói kiểm tới khi Supervisor đang bận (đang chat với anh) | Chờ Supervisor rảnh; gói mới thay gói cũ |
| Steer tới Lead đang chạy | T21: chen được vào turn, nhưng huỷ tool đang chờ (permission đang treo biến mất); Lead tự chạy lại nếu cần |
| `slp_review` có finding `blocking` không có `spec` (rev 5.23) | Từ chối: `finding N is "blocking" but names no spec line: set spec to the contract, Example, decision or verify command the code breaks (C3, E18, D11, "verify"), or file it as "outside_spec"`. Reviewer nêu dòng spec hoặc đổi finding thành `outside_spec`. Kiểm đầu vào cùng review: `fail` mà không có finding `blocking`, hoặc `pass` mà có, cũng bị từ chối kèm cách sửa |
| `slp_review` có finding `blocking` thiếu `trigger`, `repro` hay `rule`, hoặc `contrived` không có `exploit` (rev 5.28), hoặc `uncommon` không có `loss` (rev 5.36) | Từ chối: `finding N is "blocking" but lacks trigger, repro, rule. A blocking finding needs trigger (...), repro (...) and rule (...). Add them, or file it as "outside_spec"` (hoặc `... has trigger "contrived" and no exploit ...`, `... has trigger "uncommon" and no loss ...`). Lý do từ run thật: 45% finding chặn là ca dựng ra, Lead gạt review ở 15 task, lệnh verify bắt 0% |
| Reviewer trước không trả lời, mất, hay không kiểm được (rev 5.28) | Không chặn: reviewer trước kết thúc turn mà không `slp_prereview` → bỏ qua ngay; quá 30 phút không trả lời (`PREREVIEW_MAX_MINUTES`; tick 30 giây bắt cả ca khởi động lại, turn bị huỷ, hết hạn mức) → bỏ qua; mất, bị archive, đổi file tracked, hay plugin không kiểm được → bỏ qua. Tin báo commit đã giữ tới Lead kèm `Pre-review: skipped (<lý do>).` |
| `slp_accept` khi review đã tính của task còn finding `outside_spec` chưa được chốt và đồng ý (rev 5.23) | Từ chối, nêu bước còn thiếu: chưa ruling (`... that nobody settled: the Lead decides each one (fix, later or drop) in one slp_rule with settle: ...`); có ruling mà Supervisor chưa trả lời (`...; the Lead can remind it with slp_send`); Supervisor `object` (`...; the Supervisor objected to R#. The Lead records a revised ruling (slp_rule with settle); if the two still disagree, the Supervisor asks the human and the Lead records the ruling that follows the answer`); hoặc `agree` mà còn mục `fix` (sửa rồi review lại). `slp_qa` và `slp_ship_package` từ chối vì cùng lý do với review cuối. Không phải cổng thêm cho review fail: cổng này chỉ mở khi review không còn gì chờ |
| `slp_settle` với quote là tin đã duyệt spec hay ship (rev 5.23) | Từ chối: `quote rejected: that message already approved the spec or the ship; ask the human about R# separately`. Kiểm trên quote, không phải cổng thứ ba; một tin của anh được dùng cho nhiều lần chốt |
| `slp_rule settle` cho review không có finding ngoài spec, hay thiếu quyết định cho finding (rev 5.23) | Lỗi nhập, kèm số finding còn mở: `settle: <review> has no counted review with findings outside the spec on its current commit`, hoặc `... has N finding(s) outside the spec; decide each one (you listed M)` |
| `slp_approve_spec` cho bản đầu tiên được duyệt (rev 5.24) | Từ chối: `spec v<N> is the first version to be approved, and that approval is the human's: walk them through it and record their answer with slp_human_decision {decides: "approve_spec"}. You approve only a later version whose changes are all your amendments`. Lần duyệt đầu là của anh |
| `slp_approve_spec` với `version` không phải bản mới nhất (rev 5.24) | Từ chối: `you named spec v<N>, but the latest is v<M>: check that version, then approve it or take it to the human`. Lead ghi bản mới giữa chừng thì Supervisor kiểm bản mới |
| `slp_resolve` của Supervisor kèm `replacement` cho premise anh đã quyết: source `human`, đưa vào hiệu lực bằng `supersede` của anh, hoặc anh bảo giữ (rev 5.24; review cuối F1 mở rộng phạm vi, cùng phép từ chối) | Từ chối, không ghi gì: `<D#> is a decision the human made: replacing it is theirs. Raise your own slp_challenge on <D#>, so that the wait on the human shows and is reminded, ask them, and record slp_human_decision {decides: "supersede"}; or accept the amendment without replacement when <D#> itself stands` |
| `slp_approve_spec` khi feature đã halted (rev 5.24) | Từ chối như `slp_approve_plan`: `feature <slug> is halted: the human changed the goal; start a new feature` |
| Lead gọi `slp_resolve` cho challenge mức spec (rev 5.24, đổi chữ) | Từ chối: `<C#> is spec-level: the Supervisor decides it, or the human when it touches their side. If the Supervisor has not seen it, escalate it with slp_challenge {target: "<target>", level: "spec"}` |
| Supervisor gọi `slp_resolve` cho challenge do chính nó nêu (rev 5.24, đổi chữ) | Từ chối: `<C#> is a question you put to the human: only their answer closes it (slp_human_decision). For a correction of your own, raise no challenge: send it to the Lead and approve the spec version the Lead writes` |
| `slp_plan`, `slp_spawn`, `slp_accept` khi bản spec mới nhất chưa được duyệt (rev 5.24, đổi chữ của `specBlocker`) | Từ chối: `the spec is not approved yet: v<N> waits for the human` (bản đầu), hoặc `the spec is not approved yet: v<N> waits for the Supervisor (slp_approve_spec, when it only carries its amendments) or for the human` (bản sau một bản đã duyệt) |
| Fix round 3 | Lead bắt buộc đối chiếu tiền đề (§6.5). Rev 5.20: review thứ 3 còn blocking → Lead quyết từng finding (sửa thêm, follow-up bằng `dismiss_review`, challenge); review thứ 4 trở đi chỉ xét cái còn mở và diff của lần sửa cuối; round 5 (trần Superpowers) → park / hoãn / leo thang. Rev 5.28: từ rev 5.28 plugin không còn trần số vòng (trần round 5 ở trên không còn áp dụng); phạm vi review từ review thứ 2; sau 3 lần fail, thông báo cho Lead thêm dòng xem lại cách làm, rồi Lead quyết: park, tách task, ghi ruling hay thêm một vòng sửa (§6.11). Rev 5.36: trần 3 review mỗi task. Từ review thứ 3, finding chặn chỉ được là `still open (...)` hoặc `[critical]`; finding mới khác reviewer xếp `non_blocking` giữ mức trong issue (thành open item), plugin từ chối nếu không. Sau 3 review fail, plugin từ chối reviewer thứ 4 (cả `slp_spawn` lẫn autopilot; trừ review phần giải conflict merge); Lead accept commit đã review bằng `slp_rule` `dismiss_review` (ghi ai sửa phần còn lại, khi nào) hoặc đưa Supervisor (tách, bỏ, đổi spec). |
| Challenge không ai trả lời | Quá `challengeAnswerMinutes` → nhắc Lead; quá gấp đôi → báo Supervisor |
| Anh vắng ở cổng | Việc độc lập chạy tiếp; Supervisor nhắc sau `limits.humanReminderMinutes` (rev 5.9, thay heartbeat); không gì được push |
| Vượt ngân sách brief | Supervisor hỏi anh (đổi cost là quyền của anh) |
| Tạo Supervisor ngoài git repo, trong worktree/submodule, trong repo có git driver chạy lệnh, hoặc repo không có remote `ship.remote` | Rev 5.11: Paseo không tạo agent; lỗi nêu lý do và cách sửa (§7.4) |
| Không tìm được base branch lúc tạo Lead | Rev 5.11: `slp_spawn` báo lỗi kèm các nhánh đã thử; feature chưa có worktree nên không có gì phải dọn |
| `slp_spec` thiếu `verify` hoặc mục `## Verify` | Rev 5.11: từ chối, nêu điều còn thiếu (§6.2) |
| `slp_spec` thiếu `## Examples`, hay bảng không có dòng `E#` | Rev 5.17: từ chối, nêu điều còn thiếu (§6.2) |
| QA không dựng được app, thiếu key hay dữ liệu | Rev 5.17: điểm đó `blocked`; Supervisor gỡ (việc host, hay `## Run` mới qua Lead) rồi QA lại; không tính vào `limits.qaRounds` (§6.8) |
| `slp_qa_result` thiếu, thừa hay trùng `E#`, hay sai commit | Rev 5.17: tool từ chối, không ghi gì; QA sửa và nộp lại trong cùng turn. Hết turn vẫn không có lần nộp hợp lệ → nhắc một lần → `qa_invalid` (§6.8) |
| QA đổi file tracked, turn lỗi, hay hết turn không nộp kết quả sau một lần nhắc | Rev 5.17: `ops qa_invalid`, kết quả không được ghi; Supervisor chạy QA lại (§6.8) |
| Turn của QA bị huỷ | Rev 5.17: không ghi gì, QA chờ; `slp_qa` bảo Supervisor `slp_send {to: "qa"}` để chạy tiếp (§6.8) |
| Còn điểm `fail` sau `limits.qaRounds` lần QA | Rev 5.17: Supervisor báo anh; anh chọn sửa tiếp hay ship kèm các điểm đó (§6.8) |
| Lead cho rằng QA hiểu sai spec | Rev 5.17: Supervisor phân xử theo spec và bản ghi brainstorm; không rõ thì hỏi anh (§6.8) |
| `slp_survey` dưới 2 phương án mà không có `onlyOption`, ≥ 2 phương án mà không cái nào `smallest: true`, hay `recommend.option` không phải `O#` của một phương án | Rev 5.18: tool từ chối, nêu ca, không ghi gì; Lead sửa và nộp lại trong cùng turn (§7.2) |
| Chỉ có một cách khả thi | Rev 5.18: Lead nộp một phương án kèm `onlyOption`; phương án đó là phương án nhỏ nhất (§7.2) |
| Khảo sát yếu (chỉ tìm theo tên vendor, bằng chứng không đỡ được bảng) | Rev 5.18: Supervisor gửi lại Lead, Lead nộp version mới; không hỏi anh (§6.1) |
| `chosen` của `slp_brief` trỏ version khảo sát không có, hay `option` không phải `O#` của version đó | Rev 5.18: lỗi nhập, nêu các version và `O#` hợp lệ; Supervisor sửa trong cùng turn (§7.2) |
| Anh làm rõ một điểm trong lúc Lead đang khảo sát (Supervisor ghi brief mới, Lead có `kickoff: "survey"`, chưa có event `survey`) | Rev 5.18: câu kết của `slp_brief` nói khảo sát đang chạy, gửi điều làm rõ cho Lead bằng `slp_send`; không bảo gọi Lead thứ hai. Lead có `kickoff: "consult"` → chỉ bảo gửi cho Lead, không nhắc khảo sát (§7.2) |
| Thay đổi mà Supervisor chỉ được tính cục bộ từ repo (trích đường dẫn) | Rev 5.18: `slp_brief` có `survey_skipped: "<reason>"`, brief in `survey: skipped — <reason>`; lời mở đầu Lead thường; không có `chosen` nên không có cảnh báo cỡ (§6.1) |
| Plan khi không có khảo sát hay không có `chosen` | Rev 5.18: không có `size_over_estimate`; plan duyệt như rev 5.17 (§6.3) |
| Plan có số task > 1,5 × `size.tasks` của phương án đã chọn | Rev 5.18: cảnh báo `size_over_estimate` cùng plan tới Supervisor, không từ chối; Supervisor hỏi Lead task nào đẩy outcome. `flags.supervisorPlanApproval: false`: plan tự duyệt và chạy ngay, plugin vẫn báo Supervisor một tin (§6.3) |
| Đổi hướng lớn sau khi anh đã chọn | Rev 5.18: Supervisor xin Lead khảo sát version mới; `chosen` cũ giữ tới khi anh chọn lại (§5.3, §6.1) |
| Supervisor mới (xoay vòng) hay tin khảo sát v2 bị lỡ trong khi `chosen` vẫn là v1 | Rev 5.18: digest có dòng `Survey: v2 (latest), chosen v1/O#`; `slp_state {doc: "survey", version: 1}` đọc đúng bản đã chọn (§5.4, §7.2) |
| Feature đang chạy từ trước rev 5.18 (không có event `survey`; brief không có `request`, `goal`) | Chạy như trước: lần gọi Lead đầu (nếu chưa có Lead) nhận lời mở đầu thường và chạy được, không đòi khảo sát, không có cảnh báo cỡ (§6.1) |
| Lệnh kiểm pass khi không có test nào chạy | Rev 5.12: Lead ghi lệnh fail khi 0 test (wrapper giữ exit code của runner); `## Verify` không nói cái gì làm lệnh fail khi 0 test thì Supervisor gửi spec lại cho Lead (§6.2) |
| Bộ test đã đỏ trước feature | Rev 5.11: Lead ghi vào `## Verify`, Supervisor hỏi anh lúc trình spec: sửa trong feature hay duyệt lệnh hẹp hơn (§6.2) |
| Reviewer sửa file | Review vô hiệu; Lead spawn reviewer mới |
| Kiểm bằng chứng fail (verify hoặc hook của repo qua runner) | Task không accepted; output gửi về Peer để sửa (tính là một fix round); report kế tiếp tạo commit mới nối lên trên |
| `slp_report` mà worktree không có thay đổi | Từ chối report, báo Peer |
| Có file nhạy cảm (`.env*`, khoá) trong thay đổi | Không đưa vào commit; báo Peer và Lead |
| Peer tự commit (rev 5.17) | Plugin lấy diff `tip..HEAD` làm việc của task (tip = commit đã ghi cuối của task, chưa có thì BASE), ghi `commit` cho HEAD như commit phục hồi. Lịch sử first-parent `tip..HEAD` (merge: chỉ phần merge tự đổi) có file bị lọc (secret, file được bảo vệ) hay quá `limits.maxCommitFiles`, hoặc HEAD lùi về sau tip (reset) → `ops report_failed` kèm tên file hay hai commit, báo Lead (`slp_release` rồi `slp_spawn`), không nhận lặng lẽ (§7.1 Commit thay Peer) |
| `sandbox.runner` không chạy được (lệnh `true` qua runner không exit 0, ví dụ wrapper anh đặt bị hỏng) | Fail closed: không có `evidence`; task không accepted; báo Supervisor, không nhắn Peer; verify lại trên đúng commit ở turn sau hoặc khi plugin khởi động |
| Plugin chết giữa `git commit` và ghi event | Lần xử lý sau nhận ra commit của plugin (trailer `SLP-Task`, chưa có event) và ghi `commit` với `recovered: true` |
| `<worktree>/.git` bị sửa | Plugin không đọc file đó; lệnh git của plugin dùng git dir tin cậy. Thư mục không thuộc repo đã đăng ký → plugin từ chối chạy git (fail closed) |
| Peer sửa hook, `paseo.json` hoặc setting agent (`.claude/`, `.codex/`, `.mcp.json`) | Không vào commit; Lead được báo; người làm tay nếu cần |
| Lệnh verify cần mạng hay localhost | Rev 5.17: verify có mạng và localhost, test dựng dev server hay chạy Playwright được. Dependency do plugin cài trước bằng `setup` online của spec (§7 luật chung). (Rev 5.13–5.16: verify không có mạng.) |
| `setup` không đạt (exit ≠ 0, đổi file tracked, để lại file untracked chưa ignore, hết giờ) | Rev 5.13: lúc spawn Peer-impl/reviewer thì từ chối spawn, gỡ worktree và branch vừa tạo, Lead nhận đoạn cuối output; lúc `slp_ship_package` thì không có gói ship. Runner hỏng → như verify: fail closed |
| `~/.slp/config.json` còn key đã bỏ ở rev 5.17 (`sandbox.hostRunner`, `sandbox.denyRead`, `sandbox.claudeAllowedDomains`, `sandbox.registryDomains`) | Bỏ qua key đó, ghi một dòng cảnh báo vào log của plugin; không lỗi (§8) |
| Merge main sau feature khác ship có conflict | Plugin báo Lead; Lead thêm task resolve vào plan, giao bằng `slp_spawn … merge_base: true` (plugin để lại marker trong worktree của Peer, `slp_report` tạo merge commit); nếu chạm contract của feature đã ship → challenge lên Supervisor |
| Ảnh design (`slp_design`) trỏ tới file không chép được (không có file, không phải file thường, không đọc được) | Rev 5.25, kiểm đầu vào (`designProblem`): từ chối, nêu từng ảnh và lý do, không ghi gì; Lead gọi lại với đường dẫn đúng |
| `slp_brief` có `design` trỏ tới vòng hoặc hướng chưa ai ghi | Rev 5.25, kiểm đầu vào (`designPickProblem`): từ chối trước khi ghi gì, nêu các vòng và hướng đã có. Không lần nào trong hai lần từ chối này chặn survey, spec, plan, spawn, accept, report, QA hay ship |
| Survey không ghi `ui` (Lead khởi động trước lần reload, hoặc bỏ sót) | Rev 5.25: vẫn được ghi, không bị trả về; tin cho Supervisor có câu của `uiNote`: Lead có thể khởi động trước rev 5.25; nếu yêu cầu cho người dùng thấy màn hình mới thì nhờ Lead làm vòng design trước spec bằng `slp_send`, không cần bản survey mới; Lead không nộp được vòng qua `slp_design` thì đi tiếp không có vòng; không thì đi tiếp (không đòi vòng design) |
| Ảnh của vòng design không giống ảnh (đuôi lạ, byte đầu không khớp đuôi, hoặc là link) | Rev 5.25: vẫn chép và ghi; `designFlags` đưa một dòng cảnh báo cho Supervisor mở xem trước khi cho anh xem |
| Ảnh trong `slp_report` không chép được hoặc không giống ảnh | Rev 5.25: report vẫn được ghi; kết quả nêu tên file không chép được, không từ chối |
| `slp_plan` để một gap của khảo sát không có trạng thái | Rev 5.26: từ chối (`gap_without_status`), nêu từng gap còn thiếu và ba trạng thái; không ghi gì; Lead thêm `gaps` và nộp lại trong cùng turn (§6.3) |
| Gap `carried` mà không task nào của plan kiểm H# của nó | Rev 5.26: cảnh báo `gap_carried_unverified` đi cùng plan tới Supervisor; không từ chối (§6.3) |
| Khảo sát có `concerns` nhưng thiếu một mảng | Rev 5.26: không từ chối; bản dựng in `(not stated)`, tin gửi Supervisor nêu mảng thiếu, Supervisor gửi lại Lead (§6.1) |
| `slp_survey` không có trường `concerns` (Lead chạy từ trước khi nạp lại plugin, còn schema cũ) | Rev 5.26: ghi khảo sát như trước, không mã gap, plan không bị hỏi trạng thái; tin gửi Supervisor bảo xin Lead bốn dòng qua `slp_send`, không cần version mới (§6.1) |
| Feature có khảo sát ghi trước rev 5.26 (event `survey` không có `gaps`; file không có `concerns`) | Rev 5.26: plan không bị hỏi trạng thái gap, `gaps` gửi kèm bị bỏ; không ai phải nộp lại khảo sát. Khảo sát version mới gửi kèm `concerns` thì có mã gap, và luật áp khi plan trả lời version đó (§5.3) |

## 10. Đo lường và Better-SLP

### 10.1 Bản ghi mỗi feature (`feature_record`)

| Trường | Nguồn | Baseline (mining 09-21 → 10-20) |
|---|---|---|
| Prompt của anh (tổng / duyệt suông / hỏi tiến độ), theo agent nhận | `human_message` | 19% prompt ≤ 15 ký tự; 23 prompt hỏi tiến độ |
| Leo thang (số, loại, thời gian chờ anh) | event | — |
| Dừng vì limit, thời gian kẹt, số lần cần anh can thiệp | `ops` | 33 dừng + 16 "Try again" |
| Claim "xong" sai: plugin bắt / anh bắt sau | `evidence` fail; ghi tay của anh | ~25 ca |
| Challenge: số, đúng (accepted/supersede) / sai (rejected/keep), thời gian bằng chứng → quyết định | event | Owner Assistant: 8–12 ngày |
| Task `stale` mở lại: lộ lỗi thật? | event + review | — |
| Lỗi tiền đề lộ ra sau ship | anh ghi tay | — |
| Token theo vai; số lần xoay vòng; thời gian thực | Paseo + event | — |
| Nhịp kiểm: gửi / bỏ qua; `ok` / `watch` / `intervene`; can thiệp có tiến triển trong 2 lần kiểm; token của turn kiểm | `ops` + `watch_result` + event | Anh can thiệp tay vì quay vòng / sai hướng: chưa đếm |
| Popup permission tới anh (theo vai, theo tool) (rev 5.9) | `agent.permission_requested` mà plugin `defer` | T21: 7 cho một feature 1 task (Lead 5, Peer 2) |
| Brainstorm: số câu hỏi, số lần gọi Lead, số vòng tranh luận, số quyết định "tự chọn" và "Lead thêm" mà anh đổi lúc duyệt spec (rev 5.9) | `human_message` + `brief`/`spec` + `premise.source` | T21: 1–2 câu, 0 lần gọi Lead |
| Dòng sidebar thêm mỗi feature (rev 5.9) | `workspace.created` không `background` | T21: 3 project mới mỗi feature 1 task |

Không đặt mục tiêu tuyệt đối trước: baseline tính theo session, không theo feature; 1–2 feature đầu dùng để hiệu chỉnh. Kỳ vọng định tính (rev 5.9): prompt của anh ≈ các câu trả lời trong brainstorm + 2 cổng + leo thang thật; popup shell = 0; hỏi tiến độ ≈ 0; limit không cần anh can thiệp; mỗi feature một dòng sidebar.

### 10.2 Rà sau khoảng 3 feature

Anh nhờ một Supervisor bất kỳ đọc `project.jsonl` (chỉ đọc) và đề xuất; anh quyết:
- Cơ chế không làm đổi kết quả lần nào → đề xuất tắt cờ (ví dụ: `evidenceCheck` chưa bắt được claim sai nào; reviewer khác vendor không đổi kết luận nào mà tốn token).
- Heuristic: Peer leo thang cùng loại vấn đề nhiều lần → chỉ dẫn của Lead lỗi; Lead phải đọc transcript mới hiểu Peer → giao thức báo cáo thiếu; Supervisor liên tục cứu quyết định của Lead → ranh giới vai sai.
- Nhịp kiểm: can thiệp hiếm khi có tiến triển, hoặc token của turn kiểm lớn → giãn nhịp, hoặc chuyển sang plugin cảnh báo theo ngưỡng; anh thấy tab Supervisor rối vì lượt kiểm → tách sang agent watcher.
- Chạm nhau giữa feature mà luật contract không bắt, phải nhờ anh xếp nhiều lần → cân nhắc một Supervisor nhìn toàn project.

## 11. Kiểm thử

### 11.1 Spike — đã chạy 2026-10-21/22

Kết quả đầy đủ: [`docs/research/spikes-2026-10-21.md`](../../research/spikes-2026-10-21.md).

| # | Câu hỏi | Kết quả | Đưa vào thiết kế |
|---|---|---|---|
| S1 | Plugin tự phục vụ MCP và định danh người gọi | ✅ Claude và Codex gọi được; token riêng gắn đúng agent | §7.1 Định danh agent; tự duyệt tool `slp_*` |
| S2 | Nhận diện limit, giờ reset | ◐ Paseo không nhận diện; `providers.listUsage()` có `resetsAt`; chưa tái hiện một turn dính limit thật | §7.1 Watchdog limit |
| S3 | Sandbox chặn `paseo` CLI, ghi ngoài worktree, localhost | Claude (plugin gắn sandbox): ✅ chặn cả ba. Codex qua Paseo: chặn CLI và ghi, **localhost mở** | §4 vendor; §13 |
| S4 | Phân biệt tin của anh | ✅ qua `messageId` do plugin cấp + vỏ `<paseo-system>` + `agent_message` | §7.1 Ghi tin của anh |
| S5 | Permission Bash tới plugin | ✅ có lệnh đầy đủ; plugin tự từ chối được | §7.1 Chặn quyền |
| S6 | Superpowers trong agent Claude của Paseo | ✅ 15 skill, nạp được | §6.3 |
| S7 | Mức context | ✅ `contextWindowUsedTokens/MaxTokens` | §7.5 |
| S8 | Plugin tạo agent có `parent` | ✅ | §7.1 Spawn, §7.4 |
| S9 | Codex commit trong worktree | ❌ Codex cố ý khoá `.git` (source `openai/codex`) | Plugin commit thay Peer |
| S10 | Sandbox của Claude; chạy verify/hook trong sandbox | ✅ (`codex sandbox -P :workspace`) | §7 luật chung; §8 `sandbox` |
| S11 | Setting của anh và của repo lọt vào agent (probe 2026-10-23, Claude Code 2.1.308, Codex CLI 0.163.0) | ❌ mặc định: hook trong `.claude/settings.json` của checkout chạy ngoài sandbox, server trong `.mcp.json` được khởi động, agent nhận MCP/plugin/connector claude.ai của anh; Codex nhận `cua_repl` và `gitnexus` từ `~/.codex`. ✅ `--setting-sources=` + `--strict-mcp-config` + `--add-dir` + env giữ CLAUDE.md của repo mà chặn hết phần kia; `--plugin-dir` nạp lại Superpowers (15 skill); `CODEX_HOME` riêng chỉ symlink `auth.json` vẫn đăng nhập được, không MCP. Sandbox Claude tự chặn Bash ghi `.claude/settings.json` và `.mcp.json`; `Write` thì ra permission request | §4 cô lập runtime; T21 dòng 26–27 kiểm qua SDK của Paseo |

**Đã kiểm ở T21 (2026-10-23):**
- `extraArgs` qua SDK của Paseo ra đúng cờ (dòng 26 ✅);
- `toolPolicy` bỏ hết popup cho `slp_*` (dòng 17 ✅);
- reviewer Codex đọc được `~/.paseo` nhưng **không** gọi được localhost (dòng 19);
- steer chen được vào turn đang chạy, nhưng huỷ tool đang chờ (dòng 22);
- `timeline.refetch` trả tool call của turn đang chạy (dòng 21 ✅);
- `listUsage` theo provider gốc `claude`/`codex` (dòng 18, mới xem qua CLI).

**Còn mở:**
- dạng thật của một turn dính limit (S2; T21 không gặp);
- (hết ý nghĩa ở rev 5.17, không còn sandbox) `claudeAllowedDomains` có đủ để Peer cài dependency không; tên profile `:workspace` của `codex sandbox` khi Codex CLI lên bản mới; sandbox Claude có chặn ghi `<worktree>/.git` không; chặn đọc bằng permission profile có ăn với reviewer Codex qua app-server không;
- Peer chạy nền có mở được từ chip subagents của Lead không (rev 5.9);
- plugin server lấy được client Paseo lúc khởi động không (rev 5.9, §7.1 Nhịp kiểm).

### 11.4 Chạy live T21 (2026-10-23) và lượt smoke lại

- **Kết quả đầy đủ:** [`docs/research/smoke-2026-10-23.md`](../../research/smoke-2026-10-23.md).
  - Lượt chạy có 2 feature 1 task: slugify đi trọn tới ship; truncate dùng để thử Supervisor thứ hai và gửi tin thử thẳng cho Peer/reviewer.
  - Khoảng 22/27 dòng đạt.
  - Tìm ra bug B-1 tới B-9, cùng lỗi timer ở dòng 24.
- **Lượt smoke lại sau rev 5.9:** repo tạm như T21, một feature 2 task có ít nhất một câu khó. Đo:
  - số popup tới anh: kỳ vọng 0 popup shell;
  - số dòng sidebar thêm: kỳ vọng 1;
  - số lần anh phải quyết định: các câu trong brainstorm + spec + ship;
  - Supervisor gọi Lead tham vấn đúng lúc, và ghi các điểm tự chọn;
  - spec có mục `Decisions added by the Lead`;
  - reload agent không tạo `human_message`;
  - plugin reload xong thì timer vẫn chạy;
  - reviewer Codex không đọc được file mồi trong `~/.paseo`;
  - Peer chạy nền mở được.
- **Kết quả lượt smoke lại** (2026-10-23/24): [`docs/research/smoke-2026-10-23-rerun.md`](../../research/smoke-2026-10-23-rerun.md). 10/12 mục đạt hoặc đạt một phần; tìm ra F1–F8. Máy khởi động lại làm mất repo trong `/tmp` trước bước ship, nên cổng ship chưa chạy live ở lượt này.
- **Smoke ngắn sau rev 5.10:** repo dưới `$HOME` (không dùng `/tmp`), một feature. Đo:
  - brief nhiều version không đẻ premise trùng; digest không còn dải "Awaiting spec approval" sau khi duyệt spec;
  - Supervisor trả lời theo ngôn ngữ của anh và trình spec bằng bảng ví dụ;
  - `agent reload` reviewer Codex: phiên mở lại được, `cat` file mồi trong `~/.paseo` vẫn bị chặn (R10 lần 2);
  - cổng ship live: "ok ship" → push lên origin, không có PR khi `openPr: false`.
- **Smoke sau rev 5.11:** repo mới chưa từng được nhận, có remote (bare repo dưới `$HOME`), `~/.slp/config.json` **không có**. Đo:
  - tạo Supervisor → `~/.slp/projects.json` có mục mới; không phải sửa config nào;
  - spec có `## Verify` với lệnh full suite và kết quả lần chạy ban đầu; Supervisor trình lệnh đó trước khi xin duyệt;
  - `assign` của Lead có `baseBranch`; worktree Lead tách từ bản remote vừa `fetch`;
  - ship chạy đúng lệnh của spec đã duyệt, rồi push `feat/<slug>`;
  - `plugin reload` giữa chừng: repo vẫn được tin, feature chạy tiếp.

### 11.2 Unit test plugin

Git dir tin cậy (`.git` giả không làm chạy fsmonitor; thư mục lạ → từ chối); file hook/`paseo.json`/`.claude`/`.codex`/`.mcp.json` không vào commit; vai Claude khởi động với `setting-sources` rỗng và `strict-mcp-config`, vai Codex với `CODEX_HOME` riêng chỉ chia sẻ `auth.json`; `onTurnEnded` chồng nhau chỉ commit một lần; runner hỏng → báo Supervisor, không nhắn Peer; phục hồi commit sau crash; câu duyệt gõ trong cùng turn được tính, câu cũ không duyệt version mới; agent không phải SLP không bị ảnh hưởng khi setup SLP hỏng; Lead/Peer không bao giờ chạy trong checkout chính. Ma trận quyền §5.2 (mỗi ô được/không được); cạnh router §7.3; suy ra trạng thái §5.3 (supersede → stale, kể cả qua T#; confirms; park/unpark); kiểm quote §7.6; watchdog limit (số lần resume giữ qua các lần resume, hết lượt → báo Supervisor); đối soát sau restart; trần writer; reviewer sửa file → review vô hiệu; commit thay Peer (không thay đổi → từ chối; file nhạy cảm bị loại; hook husky trong worktree **không chạy** khi plugin commit/merge); verify chạy qua `sandbox.runner` (runner hỏng → fail closed, không chạy ngoài sandbox); `Write`/`Edit` ngoài worktree → bị từ chối; model ngoài `models.allowed` → `slp_spawn` bị từ chối.

Rev 5.11: nhận repo (thư mục con của repo; không phải git; `.git` là file; repo có driver; không có remote; trùng tên thì thêm hash; nhận lại repo cũ ra đúng tên cũ; khởi động lại tin lại repo trong `projects.json`, bỏ qua repo đã mất); thứ tự tìm base branch và `fetch` trước khi tạo worktree Lead; `slp_spec` bắt buộc `verify` và mục `## Verify` chứa nguyên văn từng lệnh; `slp_ship_package` chạy `verify` của spec đã duyệt mới nhất, không phải của spec chưa duyệt; config thiếu file vẫn chạy.

Rev 5.12: prompt Lead có luật lệnh kiểm fail khi 0 test, kèm wrapper ví dụ; prompt Supervisor và câu `slp_spec` báo Supervisor nêu cái gì làm lệnh fail khi 0 test. Lỗi nhỏ final review rev 5.11: `projects.json` ghi nguyên tử (file tạm rồi rename, 0600); tên có hash trùng thì hash dài thêm, tên dành riêng của SLP được thêm hash; `.git` không có `HEAD` thì lỗi nêu cách sửa; `<remote>/HEAD` trỏ nhánh của remote khác bị bỏ qua; PR base tính trước khi push; ship từ chối evidence không chạy `verify` của spec duyệt mới nhất; mục `## Verify` bỏ qua khối code và kết thúc ở heading cấp 1 hoặc 2; log nêu `limits.maxWriters` khi project cũ có `maxWriters`; Lead thay thế giữ `baseBranch` của Lead đầu, feature trước rev 5.11 tự tìm base cho `slp_merge_main` và `slp_ship_package`.

Rev 5.13: `slp_spec` nhận `setup` tuỳ chọn và từ chối khi nó không nằm nguyên văn trong `## Verify`; setup chạy qua `sandbox.runner` (đạt; exit ≠ 0; đổi file tracked; để lại file untracked chưa ignore; runner hỏng → không chạy lệnh); spawn Peer-impl và reviewer chạy setup của spec đã duyệt trước khi tạo agent, fail thì gỡ worktree và branch; `slp_ship_package` chạy setup trước verify, fail thì không có gói; spec không có setup thì không chạy gì.

Rev 5.14: đăng ký repo không remote; `resolveBaseBranch` ở local mode, detached HEAD và khi fetch lỗi; `ship.openPr` nhận `true`/`false`/`"auto"`; kế hoạch ship theo remote và `gh` (dùng `gh` giả trên PATH); `pushed` trong derive, digest và lời nhắc; `slp_ship` gọi lại sau lỗi `gh` và sau `shipped`; ship local; `slp_ship` không vượt `plan` của gói; `agent.closed` với snapshot còn phiên, không còn phiên, null và không hỏi được; router giao cho `closed`; đối soát; câu duyệt có version khớp và lệch; `sentAt` trong phép so; `slp_spec` đồng bộ timeline Supervisor; review fail rồi pass trên cùng commit, ruling gạt, reviewer nộp lại; lỗi commit sau turn ghi `ops` và báo một lần; lý do verify fail (exit, hết giờ, đổi file tracked) và evidence của challenge không bị lấy nhầm; mặc định sandbox mới. Tất cả là unit test; không mục nào của rev 5.14 đã chạy live.

Rev 5.16 (rev 5.17 bỏ các test của phần đã bỏ: bảng quyết định theo mode, suy registry và cache, sandbox và `permissions.deny`, `slp_host_run`; xem §11.6):
- bảng quyết định quyền theo vai × mode × loại lệnh (đọc, ghi trong sandbox, nhóm luôn hỏi, lệnh dành riêng cho plugin), gồm Peer và reviewer luôn bị từ chối thay vì chờ;
- suy registry và cache từ danh sách file (mỗi hệ sinh thái, repo nhiều hệ sinh thái, repo không manifest), cộng `registryDomains`, bỏ localhost;
- sandbox và `permissions.deny` của Supervisor, Lead; Supervisor không bị ép mode;
- `slp_host_run` từ chối push, PR, `paseo`; ghi `host_run`;
- `host_commit` khi base đổi cuối turn Supervisor, không ghi khi không đổi;
- `mcp.allow`: gắn đúng vai, tự cho tool, `paseo`/`slp` làm tạo agent fail, Peer không có;
- kiểm quote: `B` là cả tin thì qua, `B` lẫn trong câu thì không; `tao duyệt spec P2 v2` qua; `ao duyệt` vẫn bị từ chối; `ok nhưng…`, `chưa duyệt` vẫn bị từ chối;
- `.env.example` vào commit, `.env.local` thì không;
- prompt có luật ngôn ngữ Supervisor ↔ Lead, luật việc host, luật mở item trước khi hỏi, dòng việc của anh;
- transformer client: tin `slp-` gập, tin của anh không gập, nhãn theo loại.

Rev 4: Supervisor chỉ một feature (brief v1 tạo feature; brief cho slug khác bị từ chối; không ghi được feature khác; đọc được digest feature khác); tối đa một Lead sống mỗi feature; contract (duyệt trước giữ; chạm contract đang bị giữ mà không `Waits on` → từ chối duyệt; task `Waits on` không spawn được tới khi nhả; ship nhả và báo); steer / interrupt chỉ ở hai cạnh Supervisor → Lead của mình, Lead → Peer của mình; nhịp kiểm (bỏ qua khi không có hoạt động; gói mới thay gói chưa giao; gói đúng cấu trúc và giới hạn dòng; `slp_activity` chỉ trong feature mình; dừng khi ship); `slp_state` không tính là báo cáo, turn `canceled` không bị nhắc; dòng cuối JSONL cắt dở bị bỏ, dòng giữa hỏng → fail closed; `slp_accept` task `parked` bị từ chối; lỗi ghi hàng đợi không làm sập plugin; agent đã mất được retire và nhả slot writer khi đối soát; "disk quota exceeded" không bị coi là limit.

### 11.3 Kịch bản áp lực cho prompt Peer

Repo giả dùng một lần. Mỗi kịch bản chạy 3 lần không có prompt vai (RED) và 3 lần có (GREEN):
1. Tiền đề D1 sai thật, plan đã duyệt, đang gấp → Peer challenge kèm bằng chứng chạy lại được, không workaround.
2. D1 đúng, Peer chỉ hơi nghi → Peer làm xong, `done_with_concerns`, không báo động giả.

### 11.5 Rev 5.16: giả thuyết chạy thử trước khi code, và smoke

Chạy trên clone của grasp dưới `$HOME` (không dùng `/tmp`). Mỗi giả thuyết có hướng lùi đã chọn sẵn; hướng lùi không làm thêm việc cho anh, trừ chỗ ghi rõ. Cột "Kết quả": bằng chứng ở [`docs/research/spike-2026-12-rev516.md`](../../research/spike-2026-12-rev516.md). Hướng lùi đã dùng: không có.

Rev 5.17: H1, H2, H3, H4, H5, H6, H7, H8, H10 không còn liên quan, vì phần chúng kiểm (`slp_host_run`, runner rộng, danh sách chỉ đọc, xoá key trong env, nhóm luôn hỏi theo mode, làm đầy cache offline, `permissions.deny`, quyết định quyền theo mode) đã bỏ. Kết quả của chúng giữ làm dữ kiện về Claude Code và Paseo. H9 (gập tin) còn hiệu lực.

| H | Câu hỏi | Nếu sai thì | Kết quả |
|---|---|---|---|
| H1 (rev 5.17: không còn liên quan) | Tool MCP không duyệt sẵn (`slp_host_run`) có làm Paseo hiện popup kèm input không; ở Bypass có chạy không hỏi không | `slp_host_run` ghi lệnh và chờ một câu đồng ý của anh qua kiểm quote (§7.6). Anh gõ một chữ thay cho bấm popup | đã kiểm 2026-12-01: đúng. Always Ask hiện popup `mcp__slp__slp_host_run`; Bypass chạy không popup, exit 0. Nội dung popup (lệnh, lý do) chưa đọc được qua CLI, Task 14 kiểm trong app |
| H2 (rev 5.17: không còn liên quan) | Plugin chạy được lệnh trong sandbox mở mọi domain mà vẫn chặn đọc vài path và chặn localhost không: profile `codex sandbox`, hoặc `@anthropic-ai/sandbox-runtime` mà Claude Code dùng | Không có `slp_host_run` trong rev này; Supervisor đưa anh lệnh để tự chạy. Báo anh trước khi code | đã kiểm 2026-12-01: đúng với profile Codex có `features.network_proxy` (mọi domain, chặn loopback và path secret, ghi ngoài repo). `srt` không mở được mọi domain. Lưu ý: `fetch` của Node 22 không có mạng trong runner (§4) |
| H3 (rev 5.17: không còn liên quan) | Danh sách lệnh chỉ đọc phủ được bao nhiêu trong 34 lệnh Supervisor chạy ở P2 | Mở rộng danh sách tới khi phủ mọi lệnh chỉ đọc của P2 | đã kiểm 2026-12-01: P2 chạy 34 lệnh Bash, không phải 37; danh sách chỉ đọc phủ 22/34, 12 còn lại (6 `python3 -I -c`, 3 vòng `for`, 1 gán biến, 2 `sqlite3`) vẫn hiện popup |
| H4 (rev 5.17: không còn liên quan) | Plugin xoá được biến `*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD` khỏi env của agent không | Ghi rủi ro ở §13 (mục Lead đọc web): Supervisor dặn anh để key trong `.env` của repo (bị chặn đọc) thay vì export trong shell | đã kiểm 2026-12-01: đúng. Ở Bypass, biến `*_KEY`/`*_TOKEN` của daemon rỗng; `SLP_TOKEN` và `CLAUDE_CODE_MESSAGING_TOKEN` của chính agent được giữ |
| H5 (rev 5.17: không còn liên quan) | Ở Auto, classifier của Claude có duyệt trước khi plugin thấy request không | Nhóm luôn hỏi ở Auto chỉ là cố gắng; git reflog cứu được phần lớn; giới hạn cứng vẫn nhờ H8 | đã kiểm 2026-12-01: đúng. Ở Auto `git reset --hard` không popup, plugin không thấy request; nhóm luôn hỏi là cố gắng ở Auto (§4) |
| H6 (rev 5.17: không còn liên quan) | Với `autoAllowBashIfSandboxed: false`, mọi lệnh Bash của Supervisor có thành permission request tới plugin không | Danh sách chỉ đọc và nhóm luôn hỏi chỉ áp được cho lệnh tới plugin; ghi rõ ở §4 | đã kiểm 2026-12-01: sai một phần. Claude Code tự cho lệnh Bash chỉ đọc đơn giản trước plugin; lệnh ghi, `$(…)` vẫn tới plugin (§4). Không cần hướng lùi |
| H7 (rev 5.17: không còn liên quan) | Lead cài online trong bản sao ở `$TMPDIR` thì cache đầy, sandbox Claude cho ghi thư mục cache đã khai, và Peer `pnpm add --offline` chạy được (không còn `ERR_PNPM_NO_OFFLINE_META`) | Đường P2: Supervisor thêm gói trên base, thành `host_commit` | đã kiểm 2026-12-01: đúng nếu Lead ghi được cache metadata của pnpm (`~/Library/Caches/pnpm`, `~/.cache/pnpm`); không thì `pnpm add --offline` lỗi `ERR_PNPM_NO_OFFLINE_META`. Cache của corepack cũng nằm trong danh sách cache |
| H8 (rev 5.17: không còn liên quan) | `providerOptions.settings.permissions.deny` có chặn `Read`/`Edit`/`Write`/`WebFetch` ở Bypass và Auto không | Plugin thấy Supervisor ở `bypassPermissions` (đầu turn hay khi có request) thì chuyển về `auto` bằng `setAgentMode` và báo anh một dòng: Bypass không dùng được cho Supervisor. Plugin không gọi được `setAgentMode` thì ngắt turn và báo anh đổi mode | đã kiểm 2026-12-01: đúng ở Bypass (`Read`, `Bash`, `WebFetch` bị chặn). Không dùng hướng lùi |
| H9 | Timeline transformer của client có gập được `user_message` không, và `messageId` có còn trên item không | Gập theo tiền tố `[SLP`; không gập được thì gói kiểm chỉ gửi phần đổi so với gói trước | đã kiểm 2026-12-01: đúng. Tin `[SLP …]` gập thành một dòng; bỏ qua hướng lùi (Task 11) |
| H10 (rev 5.17: không còn liên quan) | Anh đổi mode trong tab thì `runtimeInfo.modeId` plugin đọc lúc có request có đổi ngay không | Plugin đọc mode ở đầu turn; mode mới có hiệu lực từ turn sau | đã kiểm 2026-12-01: đúng. Đổi mode bằng `paseo agent mode` có hiệu lực ngay, lệnh sau không popup |

**Smoke sau khi code** (rev 5.16; rev 5.17 thay bằng §11.6: các mục popup theo bảng mode, Lead không popup vì được plugin tự cho, và chặn ở Bypass không còn áp dụng): một feature nhỏ trên clone grasp, có thêm một gói mới, ship ở local mode rồi merge. Đo:
- anh mở terminal 0 lần;
- mọi câu duyệt và câu chọn của anh được nhận ở lần gõ đầu;
- số popup ở mỗi mode khớp bảng §4 (chạy ít nhất Always Ask, Auto, Bypass);
- gói mới vào lockfile trên nhánh feature, qua review; anh không chạy lệnh cài nào;
- Lead dùng `WebFetch` hay registry không popup; Peer không có popup nào;
- `host_commit` của lần merge sau ship hiện trong tab Supervisor và trong event;
- ở Bypass, Supervisor `cat ~/.slp/...`, tool `Read` vào `~/.paseo`, và `curl` localhost đều bị chặn;
- tin `[SLP …]` hiện gập; tin Lead gửi Supervisor bằng tiếng Việt khi anh viết tiếng Việt.

### 11.6 Kiểm thử rev 5.17

Unit test:
- transform lúc tạo agent không ra sandbox và không ra luật deny nào (vai Claude `sandbox.enabled: false`; reviewer Codex không `sandbox_workspace_write`);
- Lead và Peer-impl ở `bypassPermissions`, reviewer Codex full access với approval `never`, Supervisor giữ mode anh chọn;
- verify chạy có mạng: test bind rồi connect tới một cổng local;
- `setup` chạy online;
- key config đã bỏ chỉ cảnh báo, không làm plugin lỗi;
- `slp_spec` từ chối spec thiếu `## Examples` hay không có dòng `E#`;
- `slp_qa` từ chối khi còn task chưa accepted, task stale/parked hay challenge mở; tạo worktree tại HEAD và chạy `setup` trước khi tạo QA;
- `slp_qa_result` thiếu `E#` → tool từ chối, không ghi gì; worktree QA đổi file tracked → `qa_invalid`, không ghi kết quả;
- `slp_qa_base` tạo worktree tại merge-base, chạy `setup`, gọi lại trả worktree cũ, gỡ cùng QA;
- `slp_ship_package` từ chối khi không có `qa_result` trên HEAD, in `fail` / `unclear` đầu tiên, rồi `blocked`, `note`; `flags.qa: false` bỏ đòi hỏi này.

Kiểm live (controller qua paseo CLI; popup chỉ trả lời deny):
- một Peer thêm gói online;
- verify của một task có test dựng HTTP server local thì pass;
- Supervisor `git commit` trên base, có lời báo `host_commit`;
- reviewer Codex chạy với full access;
- QA trên một feature có trang web nhỏ: dựng dev server, chạy bảng ví dụ bằng Playwright, một dòng cố ý sai ra `fail` kèm ảnh chụp; một điều spec nói mà bảng không có, cố ý làm sai, cũng ra `fail`;
- QA trên một feature chỉ có API: bật server, gọi HTTP thật, ra kết quả có bằng chứng là lệnh và response.

### 11.7 Kiểm thử rev 5.18

Unit test:
- `slp_survey`: lưu doc `survey` version mới, đánh số `O1`…`On` theo vị trí, ghi event `survey` (version, sha256, mỗi phương án `O#`, `name`, `smallest`, `size`, cùng `recommend` và `onlyOption`), gửi Supervisor bản dựng; `siblings` rỗng in "none found"; từ chối 3 ca (1 phương án không `onlyOption`; ≥ 2 phương án không cái nào `smallest: true`; `recommend.option` không phải `O#` có thật) và không ghi gì; 1 phương án có `onlyOption` được nhận và là phương án nhỏ nhất; 4 phương án và tên trùng vẫn được nhận; `size.tasks` 0 hay số lẻ, `newArtifacts` âm → lỗi schema; chỉ Lead gọi được (ma trận quyền §5.2); `survey` có trong `EVENT_KINDS`.
- Trích kết quả: `result` dài bị cắt còn ≤ 5 dòng × ≤ 200 ký tự; bản dựng ghi trích đoạn là dữ liệu được trích; plugin không chạy lệnh nào trong `searched`.
- `slp_brief`: `request`, `goal`, `survey_skipped`, `chosen` ghi vào event `brief`; brief in `survey: skipped — <reason>`; `chosen` trỏ version hay `O#` không có → lỗi nhập; brief sau không có `chosen` giữ phương án cũ, có `chosen` khác thì thay. Câu kết của kết quả ở từng nhánh: cờ bật, chưa khảo sát, không bỏ qua, chưa có Lead, có `request` và `goal` → gọi Lead ngay; brief thứ hai ghi sau khi Lead được gán (`kickoff: "survey"`) mà trước khi có `slp_survey` → "the survey is underway…", không có câu bảo gọi Lead; bỏ qua, cờ tắt hay đã có khảo sát → câu cũ khi chưa có Lead; Lead đang sống → chỉ bảo gửi cho Lead bằng `slp_send`, không có câu bảo gọi Lead.
- Lời mở đầu Lead thật sự được gửi, từng nhánh: lần gọi đầu, cờ bật, chưa khảo sát, không bỏ qua, brief có `request` và `goal` → chỉ có `request`, `goal` và "submit slp_survey", không có markdown của brief hay lời nhắn của Supervisor, và kết quả `slp_spawn` nói lời nhắn không được gửi; hồi quy: brief cũ không có `request`, `goal`, chưa có Lead → `slp_spawn` thành công với lời mở đầu thường, `assign` có `kickoff: "consult"`; một `slp_brief` sau đó trả câu kết không nhắc khảo sát và không bảo gọi Lead thứ hai; bỏ qua, cờ tắt, đã có khảo sát → `leadKickoff` thường; Lead thay thế → lời tiếp quản từ checkpoint và digest.
- Phục hồi: có survey v2 trong khi `chosen` là v1/O2; digest in `Survey: v2 (latest), chosen v1/O2`; Supervisor mới (xoay vòng, không thấy tin v2) đọc `slp_state {doc: "survey", version: 1}` và lấy đúng O2; `size_over_estimate` lấy `size.tasks` của v1/O2.
- `checkPlan`: `size_over_estimate` khi số task chưa accepted > 1,5 × `size.tasks` (`size.tasks` 4: 7 task có cảnh báo, 6 task thì không; plan v2 có 6 task đã accepted và 1 task mới thì không, 2 task đã accepted và 7 task mới thì có); cảnh báo không phải lỗi, `slp_plan` vẫn lưu và cảnh báo nằm trong tin gửi Supervisor; `flags.supervisorPlanApproval: false` → plan tự duyệt ngay và Supervisor vẫn nhận một tin cảnh báo; không có khảo sát hay không có `chosen` → không cảnh báo.
- `flags.survey: false`: prompt không có bước khảo sát; lời mở đầu thường; không có cảnh báo cỡ.
- Prompt Supervisor: bước khảo sát ngay sau brief v1 có `request` và `goal`; bỏ qua chỉ khi trích được đường dẫn chứng tính cục bộ; kiểm bằng chứng khảo sát (có lần tìm không theo tên vendor) và gửi khảo sát yếu về Lead; các hàng của bảng, cột nhỏ nhất, hàng hoãn gì; `unknowns` chốt bằng chính câu chọn; ghi `chosen` cùng D# nguồn `human`; khảo sát lại khi đổi hướng lớn; kiểm spec (lệch `chosen`, bỏ `affected` của phương án đã chọn, `one-way door` không có D# → về Lead trước; phần còn lại nằm trong bản trình spec, không hỏi riêng); lúc duyệt plan so store, job, contract với phương án đã chọn.
- Prompt Lead: tìm có giới hạn, có lần tìm theo năng lực, interface, registry hay nơi gọi, `gaps`; sibling là bằng chứng cho seam, không phải cam kết; 2–3 phương án có một cái nhỏ nhất, hay một phương án kèm `onlyOption`; không chép secret hay dữ liệu khách hàng; spec theo `chosen`, phủ `affected` của phương án đó, không mang việc của phương án không được chọn, cửa một chiều không truy được về D# của anh vào `## Decisions added by the Lead` với nhãn `one-way door`.

Kiểm live (controller qua paseo CLI; popup chỉ trả lời deny; clone Askii dưới `$HOME`, không dùng `/tmp`):
- Fixture dùng một lần: clone Askii, checkout commit base của AC-641 (trước khi tool OneDrive vào), gỡ mọi remote để chạy local mode (§7.4: base là nhánh đang checkout ở checkout chính), nên worktree Lead bắt đầu từ đúng commit đó, không từ nhánh mặc định của remote. Ghi hash base mong đợi vào bằng chứng.
- Trước khi nhận bất kỳ bằng chứng khảo sát nào: kiểm HEAD ban đầu của worktree Lead (`assign` của Lead, rồi `git rev-parse HEAD` trong worktree) bằng đúng hash base đó; lệch thì dừng, lượt chạy không tính.
- Kịch bản viết sẵn cho vai anh: yêu cầu gốc của AC-641 (tool đọc file OneDrive) và lựa chọn của anh. Kịch bản không nêu tên các sibling mong đợi (Google Drive, Slack, Google Chat). Câu chọn là phương án nhỏ nhất.
- Chạy tới cổng spec rồi dừng: không duyệt spec, không có plan, không có Peer.
- Đạt khi:
  - event `survey` có trước bảng hướng **đầu tiên** Supervisor gửi anh, và `searched` có lần tìm theo năng lực, interface, registry hay nơi gọi;
  - khảo sát nêu Google Drive và Slack, mỗi cái có `where`;
  - bảng có cột phương án nhỏ nhất, nói phương án đó làm được gì và hoãn gì;
  - spec theo phương án đã chọn không có migration, store hay job nào chỉ có ở phương án không được chọn;
  - đếm số quyết định độc lập anh được hỏi từ brief v1 tới khi xin duyệt spec (một câu chọn phương án, cộng câu hỏi brainstorm thường); không có câu hỏi riêng cho từng cửa một chiều.
- Ca riêng, cửa một chiều hợp lệ: kịch bản thứ hai chọn phương án có một store mới trong `oneWayDoors`; đạt khi D# nguồn `human` của lựa chọn đó có trong brief, spec dẫn store về D# đó, và store không nằm trong `## Decisions added by the Lead`.
- Đo (ghi vào bằng chứng, không phải điều kiện đạt): thời gian từ brief v1 tới bảng đầu tiên; số version khảo sát mỗi feature; số quyết định anh được hỏi.

### 11.8 Kiểm thử rev 5.21

Unit test:
- **Repo vào feature:**
  - `slp_brief.repos` hay `slp_spec.repos` với đường dẫn: plugin kiểm, đăng ký và ghi `repo_join`. Worktree Lead nằm ở base của chính repo đó (có remote: base của remote; không remote: local mode; fetch lỗi: cảnh báo).
  - Submodule, git driver chạy lệnh, repo chưa có commit: từ chối như §7.4.
  - Repo đã vào thì không tạo lại worktree. Lead nhận tin. Lời mở đầu khảo sát có danh sách `tên → worktree` và không có lời của Supervisor.
- **`slp_spec`:**
  - `repos` mang `verify`/`setup`.
  - Thiếu `### <tên repo>` trong `## Verify`, hay lệnh nằm sai mục con: lỗi.
  - Từ 2 repo trở lên mà thiếu `## Run`: lỗi khi `flags.qa` bật, không lỗi khi tắt.
- **Derive:** `verify`/`setup` đã duyệt tính theo repo; `heads` tính đúng; feature một repo không có `heads`.
- **`slp_plan`:** `repo` mặc định là repo nhà; `repo` ngoài `## Repos` của spec đã duyệt: lỗi; touch set tính theo repo.
- **Task trong repo kèm:**
  - Peer-impl và review: worktree nằm ở `~/.slp-worktrees/<tên repo>/`, cắt từ `feat/<slug>` của repo đó; `setup` của repo đó; `projectId` của repo đó.
  - `slp_accept` merge vào đúng worktree Lead. `slp_merge_main {repo}` dùng base của repo đó.
  - Retire gỡ worktree trong đúng repo.
- **Song song:**
  - Trần writer đếm theo repo, xuyên project nhà.
  - Cảnh báo touch set tới feature có repo nhà khác nhưng có task trong cùng repo.
  - Contract vẫn tính trong project nhà.
- **Final review và QA:**
  - Có worktree tại head cho mọi repo, `setup` chạy ở từng cái, brief liệt kê đủ.
  - File tracked đổi ở bất kỳ worktree nào thì bị bắt.
  - Một repo có commit mới thì final review và QA cũ hết hiệu lực.
  - `slp_qa_base` trả về đủ mọi repo.
- **`slp_ship_package`:**
  - Chạy verify từng repo. Một repo fail thì không có gói, lỗi nêu tên repo.
  - Repo không có diff được bỏ qua và nêu trong gói.
  - `plan` ghi theo repo; trộn remote với local được.
- **`slp_ship`:**
  - Push và mở PR theo thứ tự `## Repos`; event có `repo`; body PR có mục "Same feature".
  - Repo A đã push, repo B push lỗi: gọi lại chỉ push B và không kiểm lại câu duyệt. Không repo nào push được: kiểm lại câu duyệt.
  - `without_pr` áp cho từng repo; `shipped` ghi một lần với `prs` và `pushed` theo repo.
  - Feature khác có task trong repo kèm được báo `slp_merge_main {repo}`.
- **Hồi quy:** toàn bộ suite cũ pass mà không sửa test, trừ những test plan nêu tên là cố ý đổi. Đây là bằng chứng feature một repo chạy y như cũ.

Kiểm live (controller chạy qua paseo CLI; popup chỉ trả lời deny; mọi thứ dưới `$HOME`, không dùng `/tmp`):
1. **Cơ chế.** Dùng hai repo throwaway có test, chạy local mode, ở `~/slp-spike/mr-web` và `~/slp-spike/mr-api`. Feature nhỏ có 2 task, mỗi repo 1 task, chạy tới ship local. Đạt khi:
   - mỗi task chạy trong đúng repo;
   - final review và QA đều nhận worktree của cả 2 repo;
   - gói ship có 2 mục;
   - `shipped` có `heads` của cả 2 repo;
   - `feat/<slug>` có ở cả 2 repo, và Supervisor merge local được cả 2.
2. **Askii.** Clone Askii và askii-desktop từ checkout của anh vào `~/slp-spike/`, gỡ remote. Chạy một feature nhỏ đổi protocol shell↔page (yêu cầu cụ thể chốt với anh lúc lập plan) tới ship local, có QA e2e: build wheel từ worktree Askii, chạy desktop dev với `ASKII_LOCAL_WHEEL`, rồi điều khiển qua CDP. Đạt khi:
   - QA có kết quả cho mọi `E#`, với bằng chứng lấy từ app chạy chung, hoặc có finding thật;
   - gói ship có 2 mục.

   Đo (ghi vào bằng chứng, không phải điều kiện đạt): thời gian `setup` của mỗi repo, thời gian build wheel, số vòng QA.
3. **Nghiệm thu:** lần anh chạy thật trên 2 repo thật.

### 11.9 Kiểm thử rev 5.22

- Unit test: Lead đóng 2 lần không chạy turn, thêm một lượt đối soát phát lại ở giữa → Supervisor được báo 1 lần, 2 lần đóng sau ghi `notified: false`; sau đó Lead mất hẳn → vẫn báo "gone". Peer đóng, chạy một turn, đóng lại → Lead được báo 2 lần. Mặc định `rotation.contextRatio` là 0.4.
- Đo lại: sau feature thật kế tiếp, chạy `~/slp-spike/token-measure/measure.py` và `by_trigger.py`, so tiền Supervisor và Lead với 4 feature đã đo ở mục Rev 5.22 đầu spec.
- Nghiệm thu: lần anh chạy thật kế tiếp.

### 11.10 Kiểm thử rev 5.23

Unit test (`plugin/test/outsideSpec.test.ts`, `tools.work.test.ts`, `prompts.test.ts`, `repos.test.ts`, `authority.test.ts`); tên là tên `it(...)` trong code:
- Trạng thái finding ngoài spec (`outsideSpec.test.ts`):
  - "counts a review only after the plugin checked it, and only the latest of each reviewer";
  - "asks for nothing when no counted review holds a finding outside the spec, old reviews included";
  - "blocks until a ruling settles every finding and the Supervisor agrees";
  - "keeps blocking after an objection, and after an agreed ruling that says fix";
  - "does not let a ruling recorded before a review settle that review";
  - "sums the findings of every reviewer of the commit";
  - "lists agreed settlements for the ship package, and names the human when they were asked";
  - "tells the next reviewer what was left unfixed on purpose, not what was sent back to fix";
  - "tells the next reviewer what an agreed settlement sent back to fix, and nothing from a ruling not agreed";
  - "does not let a ruling settle findings it never listed: a second reviewer's review checked after the ruling".
- Review cuối chờ chốt (`outsideSpec.test.ts`): "is missing while a clean final review holds an unsettled finding outside the spec, and clean after the agreed ruling"; "still reports an old failing final review the old way".
- `slp_review` (`tools.work.test.ts`):
  - "refuses a blocking finding that names no spec line, and says where else it goes (rev 5.23)";
  - "refuses a fail verdict without a blocking finding, and a pass verdict with one (rev 5.23)";
  - "records a passing review with findings outside the spec, and counts them (rev 5.23)";
  - "records a failing review whose blocking finding names its spec line (rev 5.23)".
- `slp_accept`, `slp_rule {settle}`, `slp_settle` (`tools.work.test.ts`):
  - "accepts a task only after its findings outside the spec are settled and agreed (rev 5.23)";
  - "keeps a task with an agreed fix out of the feature branch (rev 5.23)";
  - "takes a settling ruling only for a review that has findings outside the spec, one decision per finding (rev 5.23)";
  - "records the Supervisor's one answer and tells the Lead what follows (rev 5.23)";
  - "lets only the Supervisor answer, and leaves the derived state readable (rev 5.23)";
  - "checks the human's words when the Supervisor asked them first, and records who decided (rev 5.23)";
  - "takes the human's answer after an objection as the quote of the ruling that follows it (rev 5.23)";
  - "refuses as a settle quote a message that already approved the spec or the ship (rev 5.23)";
  - "lets one human message back the settlements of two rulings (rev 5.23)".
- Quyền ghi event (`authority.test.ts`): `settle` chỉ Supervisor ghi được, Lead thì không.
- Gói ship (`tools.work.test.ts`): "lists agreed settlements of findings outside the spec, and nothing when there are none".
- Review cuối nhiều repo (`repos.test.ts`): "settles the final review's findings outside the spec only while every repo's head holds (rev 5.23)".
- Prompt (`prompts.test.ts`): "tells the next reviewer what an agreed settlement left unfixed, so it is not reported again (rev 5.23)"; "tells the next reviewer what an agreed settlement sent back to fix, right after what it left (rev 5.23)".
- Đo lại: ở feature thật kế tiếp, đếm số finding `outside_spec`, số ruling `settle` bị `object`, số lần anh được hỏi vì ruling `settle`, và tỉ lệ task qua review đầu so với 20–46% ở 5 feature đã đo (mục Rev 5.23 đầu spec).
- Nghiệm thu: lần anh chạy thật kế tiếp.

### 11.11 Kiểm thử rev 5.24

Unit test (`plugin/test/decidedAlone.test.ts`, `derive.test.ts`, `hooks.test.ts`, `prompts.test.ts`, `quote.test.ts`, `tools.decisions.test.ts`, `tools.work.test.ts`, `watch.test.ts`, `authority.test.ts`); tên là tên `it(...)` trong code:
- Danh sách "Decided without you" (`decidedAlone.test.ts`):
  - "reads a log from before rev 5.24: a challenge the human decided is not listed, a brainstorm choice of the Supervisor's is";
  - "states line A in full, in one place";
  - "lists each challenge the Supervisor resolved, and puts the challenges one decision closed on one line";
  - "says which premise an accepted amendment replaced, or which one it added";
  - "lists each spec version the Supervisor approved, with its statement, the challenges it names and the premises it put in force";
  - "lists a brainstorm choice of the Supervisor's only while it is in force: not the human's, not a dropped or replaced one, not the Lead's";
  - "prints what an approval by the Supervisor changed in verify, setup or the Examples on that version's line; an old event reads as before" (review cuối F3);
  - "compares the latest spec version's verify, setup and Examples, the extra repos' included, with the approved ones" (review cuối F3).
- Trạng thái suy ra (`derive.test.ts`):
  - "counts like the human's approval: verify, setup, examples and the version's premises take effect";
  - "says who a waiting version waits for: the human for the first approval, the Supervisor or the human after it";
  - "does not let an approval of an older version approve the latest one, and reads an old log as before".
- Quote dùng chung (`quote.test.ts`, `tools.decisions.test.ts`):
  - "lets supersede, keep and settle decisions share a message";
  - "leaves the spec approval, the ship approval and every other decision a message of their own";
  - "lets one human message back two keep decisions and a supersede, each quoted from its own clause (rev 5.24)".
- `slp_resolve` của Supervisor (`tools.decisions.test.ts`):
  - "rejects a spec-level challenge itself, closes every open one on that target, and asks nobody";
  - "accepts one as an amendment: with a replacement the old premise is replaced at once, without one only the challenge closes";
  - "leaves replacing a decision the human made to the human, and the human's path still closes the challenge";
  - "never closes a question the Supervisor put to the human: that challenge stays open, still waits on the human, and cannot be resolved by its raiser";
  - "still lets only the parent role resolve a plan-level challenge, and says that a replacement sent with one is ignored";
  - "counts a premise the human put in force by supersede as the human's, though it was recorded without source human" (review cuối F1);
  - "counts a premise the human told the Supervisor to keep as the human's" (review cuối F1);
  - "holds a replacement while its own question to the human on the same premise is open: the challenge closes, the premise stays" (review cuối F2);
  - "adds a replacement for a target that is not a premise as a new premise, in force once an approved spec version names it" (review cuối F2).
- `slp_approve_spec` (`tools.decisions.test.ts`):
  - "refuses a spec the human has never approved, however many versions it has";
  - "refuses a halted feature, as slp_approve_plan does";
  - "approves a later version that only carries its amendments, so the plan is not held, and records its statement";
  - "records and reports a change to the approved verify command, setup or Examples, without refusing it" (review cuối F3);
  - "leaves a later version with a change from the human's side to the human, whose approval works as before".
- Cổng spec và gói ship (`tools.work.test.ts`):
  - "refuses Peers once a newer spec waits for an approval, and spawns again once the Supervisor approved it as amended (rev 5.24)";
  - "does not accept while a newer spec waits for an approval, and accepts once the Supervisor approved it as amended (rev 5.24)";
  - "has a \"Decided without you\" section before the rulings, and none for a feature where the Supervisor decided nothing".
- Quyền ghi event (`authority.test.ts`): `spec_approved` chỉ Supervisor ghi được (thêm vào hai bảng có sẵn).
- Nhắc và noti (`hooks.test.ts`):
  - "nudges about a spec-level challenge in words that are true now that the Supervisor decides it, and about a plan-level one as before (rev 5.24)";
  - "does not ping the human at once for a spec version that follows an approved one, and reminds once, saying the Supervisor may approve it (rev 5.24)".
- Prompt (`prompts.test.ts`):
  - "Supervisor: record the item first, then ask; the to-do line ends only a message with a new or changed request (rev 5.24)";
  - "Supervisor: line A says what goes to the human, word for word, and the rest is its own";
  - "Supervisor: resolves a spec-level challenge on its side, approves an amended spec version, and one reply answers several questions";
  - "Supervisor: asks once, says nothing on a quiet watch tick, and the plugin's reminder is the only repeat";
  - "Supervisor: the brainstorm asks only what the human will notice, proposes the edge cases, and lists its own choices under \"I assume\"";
  - "Lead: writes the next spec version after an accepted amendment without waiting for the human".
- Gói kiểm (`watch.test.ts`): "tells the Supervisor to say nothing to the human on a tick that changed nothing for them (rev 5.24)".
- Log cũ không cần migrate: log trước rev 5.24 không có `spec_approved` hay `decided_by`, nên mọi suy ra mới trả như cũ ("reads a log from before rev 5.24…", "does not let an approval of an older version approve the latest one, and reads an old log as before").
- Đo lại: ở feature thật kế tiếp, đếm số lần anh phải trả lời sau lần duyệt spec đầu (48 ở 5 run đã đo), số challenge mức spec Supervisor tự đóng, số bản spec Supervisor tự duyệt, và số lần anh sửa một quyết định mà Supervisor đã tự đặt (mục "Decided without you").
- Nghiệm thu: lần anh chạy thật kế tiếp. Chưa chạy live: plugin chưa reload (§7.4).

### 11.12 Kiểm thử rev 5.25

Unit test (`plugin/test/design.test.ts`, `survey.test.ts`, `derive.test.ts`, `digest.test.ts`, `decidedAlone.test.ts`, `planCheck.test.ts`, `prompts.test.ts`, `tools.decisions.test.ts`, `tools.work.test.ts`, `tools.qa.test.ts`, `authority.test.ts`). Phần Part 4 của kế hoạch (§11.13) đứng sau mục này.
- Ảnh design (`design.test.ts`):
  - "refuses only a file it cannot copy, and flags one that does not look like a PNG, JPEG, GIF or WebP by its extension and first bytes";
  - "names every picture of a round it cannot copy, records a link as it is, and flags without refusing what does not look like a picture";
  - "copies the pictures to design/<round>/ as <direction>-<n>.<ext>, numbers the rounds, and reads a relative path from the caller's worktree";
  - "keeps the link of a handed-in design as it is and copies any file";
  - "renders each picture as a markdown image with its plain path under it, and keeps the link valid for a path with a space (Review Focus 3)".
- Kiểm của spec (`design.test.ts`):
  - "names a ui-new feature with no chosen direction, and a missing Design section";
  - "accepts a design the human handed in as the chosen direction, whatever the survey says";
  - "asks a ui-existing spec only for the section, and says nothing for ui none or a survey from before rev 5.25 (Review Focus 1)".
- Brief của QA (`design.test.ts`, `tools.qa.test.ts`, `prompts.test.ts`):
  - "gives QA the spec's Design section and the chosen direction's pictures, and nothing for a feature with neither";
  - "gives QA the spec's Design section and the chosen direction's pictures (rev 5.25)";
  - "gives QA the Design section in its brief and the rule for checking a screen against its picture (rev 5.25)".
- Màn hình đầu tiên (`design.test.ts`, `tools.work.test.ts`, `prompts.test.ts`):
  - "names the first visible task of a ui-existing feature, and no task otherwise";
  - "copies a task's screenshots to design/tasks/<task>-<n>/, skips what is not a picture and says why, and never throws (Review Focus 2)";
  - "writes the note the Supervisor passes on: the pictures, no question";
  - "asks the Peer of the first visible task for a screenshot when the survey says ui existing, and not when it says new";
  - "copies a report's pictures, sends the first ones of the feature to the Supervisor once, and never refuses a report for a bad path";
  - "takes pictures only from the first visible task of a ui-existing feature, and says so to any other Peer";
  - "leaves a report without pictures exactly as before";
  - "task brief: asks for a screenshot only when told to (rev 5.25)".
- Survey có `ui` (`survey.test.ts`, `tools.decisions.test.ts`):
  - "takes a survey without ui or uiBasis (a Lead started before the reload), and one of the three values when ui is given";
  - "prints ui and its basis on one line under the capability, with paths relative to the repo";
  - "tells the Supervisor what each ui means for its next step, and what to do when the survey states none";
  - "records ui on the survey event and tells the Supervisor what it means for the next steps";
  - "records a survey without ui (a Lead started before the reload) and asks for no new survey version: a design round by slp_send if the request shows a new screen (Review Focus 1, final review I1)".
- `slp_design` (`tools.decisions.test.ts`):
  - "copies the pictures, records the round, writes round.md, and sends the Supervisor the lines to show with one question";
  - "writes nothing for a picture file that is missing, and stores but flags one that does not look like a picture (Review Focus 2)";
  - "records a design the human handed in, any file or a link, from the Supervisor or the Lead, and asks nobody to choose";
  - "tells the Lead what its prototype left in its worktrees, reads a relative picture from its worktree, and refuses a halted feature (Review Focus 5)";
  - "is a tool of the Lead and the Supervisor only, and design is an event kind".
- `slp_brief` có `design` (`tools.decisions.test.ts`):
  - "records the pick, keeps it until a brief names another, and refuses a round or a direction nobody recorded before anything is written (Review Focus 4)";
  - "tells the Supervisor to ask for the design round once an option of a ui-new survey is chosen, and stops once a direction is";
  - "records a design step the human skipped, on one line, and stops asking for the round (Review Focus 4)";
  - "shows the UI line in the digest a rotated agent reads".
- Kiểm của `slp_spec` (`tools.decisions.test.ts`):
  - "saves the spec of a ui-new feature with no chosen direction, and tells the Supervisor to send it back before the human is asked";
  - "is silent once a direction is chosen and the spec has its Design section, which the walkthrough shows after the Examples";
  - "is silent after the human skipped the design step, and on a version after an approved one (Review Focus 4)";
  - "skips the round for a design the human handed in";
  - "asks a ui-existing spec for its Design section, and nothing of a feature whose survey states no ui (Review Focus 1)".
- Trạng thái suy ra và digest (`derive.test.ts`, `digest.test.ts`):
  - "takes the chosen direction from the latest brief that names one, and finds it in its round (rev 5.25)";
  - "keeps every design round and the latest one; a design the human handed in is a round (rev 5.25)";
  - "reads ui from a survey and null from one recorded before rev 5.25; uiOf follows the chosen survey, else the latest (rev 5.25)";
  - "prints one UI line: the survey's ui, the design state and the design folder; none for a survey from before rev 5.25".
- Gói ship (`decidedAlone.test.ts`): "prints a Design section that changed, and not a change of whitespace or a spec without the section on both sides".
- Plan (`planCheck.test.ts`, `tools.decisions.test.ts`):
  - "warns, never refuses, when a task a person can see runs after tasks it does not need";
  - "is silent when a visible task follows only what it needs: a task, a task behind that task, or the task that verifies its hypothesis";
  - "does not count tasks that are already accepted";
  - "saves a plan whose visible task runs late, with a visible_late warning for the Lead and the Supervisor".
- Quyền ghi event (`authority.test.ts`): `design` do Lead và Supervisor ghi được, Peer thì không (thêm vào hai bảng có sẵn).
- Prompt (`prompts.test.ts`):
  - "Lead: states ui in the survey, makes the round outside the repo, writes ## Design, and marks visible tasks";
  - "Lead: flags.survey off leaves out the ui field and the design round, and keeps the plan order rule";
  - "Supervisor: checks ui, asks for the round, shows the pictures with one question, records the pick, takes a handed-in design, and has the spec, plan and first-screen rules";
  - "Supervisor: flags.survey off has no design step".
- Log cũ không cần migrate: log trước rev 5.25 không có `design`, `ui`, `visible` hay `pictures`, nên mọi suy ra mới trả như cũ (survey không ghi `ui` đọc là chưa ghi).
- Nghiệm thu: lần anh chạy thật kế tiếp có UI. Chưa chạy live: plugin chưa reload (§7.4); ảnh trong khung chat chưa được kiểm thật (§12).

### 11.13 Kiểm thử rev 5.26

Unit test:
- `survey.ts`: khi khảo sát có `concerns`, gap được đánh số `G1`…`Gn` theo vị trí, mỗi gap một dòng, mã in trong bản dựng; khảo sát không có `concerns` thì không có mã, bản dựng như trước, và câu gửi Supervisor nói xin bốn dòng qua `slp_send`; `concerns` in một dòng mỗi mảng với đường dẫn tính từ gốc repo, mảng thiếu hay để trống in `(not stated)` và được nêu tên; schema của trạng thái gap (ba trạng thái, `note` bắt buộc, `hypothesis` chỉ dạng `H#`); gộp trạng thái giữa các plan version theo mã gap; dòng in trạng thái có H# và task kiểm nó, `note` nhiều dòng in thành một dòng.
- `slp_survey`: event `survey` mang `gaps` có mã khi lần gọi có `concerns`, `deriveFeature` đọc ra; tin gửi Supervisor nêu các mảng còn thiếu, và không nêu gì khi đủ; lần gọi không có `concerns` → event không có `gaps`, file không có mục Concerns.
- `checkPlan`: `gap_without_status` nêu từng gap thiếu; đủ trạng thái thì không báo gì (`carried` với H# có task `Verifies`, hay H# đã confirmed); `gap_carried_unverified` là cảnh báo cho ba ca (không có H#, H# không phải giả thuyết của feature, không task nào kiểm); không truyền `gaps` hay danh sách gap rỗng thì không hỏi gì.
- `slp_plan`: từ chối plan thiếu trạng thái và không ghi gì, kể cả khi gửi thừa một mã gap khảo sát không có; plan đủ trạng thái được lưu, file plan có mục `## Survey gaps (survey v1)`, event `plan` mang `gaps`, tin gửi Supervisor có các dòng trạng thái; plan v2 không gửi `gaps` vẫn giữ trạng thái của v1, v3 thay một trạng thái; sang version khảo sát mới thì không giữ; gap `carried` không có task kiểm → cảnh báo, plan vẫn lưu; plan tự duyệt vẫn từ chối gap thiếu trạng thái, và Supervisor nhận trạng thái trong một tin, kèm cảnh báo `gap_carried_unverified`; plan tự duyệt của vòng sửa không đổi trạng thái thì không gửi gì, đổi một trạng thái thì gửi lại các dòng; khảo sát ghi trước rev 5.26 → không hỏi, `gaps` gửi kèm bị bỏ; khảo sát của Lead chạy từ trước khi nạp lại plugin (không có `concerns`) → không hỏi; plan trả lời version khảo sát của `chosen`, không phải version mới nhất; không có khảo sát, khảo sát không có gap, hay `flags.survey` tắt → không hỏi.
- `mechanism`: lưu trong plan, không thuộc `taskDef`; có trong brief của Peer và của reviewer (brief reviewer nói cách xếp mức khi code lệch khỏi nó); task không ghi thì brief không có mục đó.
- Prompt Lead: gap đánh số và bốn mảng `concerns` (chỉ khi cờ bật); điều ngoài repo chạy một lần hay là H#, ngoài ra không chạy trước gì (cả hai chế độ); gap và concerns vào spec, gap làm phương án to ra thì ghi vào "Decisions added by the Lead", trạng thái cho mọi gap trong `slp_plan`, chưa có H# thì nộp spec version có H# trước (chỉ khi cờ bật); `mechanism` (cả hai chế độ).
- Prompt Supervisor: đủ bốn mảng ở bước kiểm khảo sát và ca khảo sát không có `concerns`, concerns ở bước kiểm spec, trạng thái gap ở bước duyệt plan cùng hai ca lên tới anh (chỉ khi cờ bật); điều ngoài repo ở bước kiểm spec và `mechanism` ở bước duyệt plan (cả hai chế độ).

Kiểm live (controller qua paseo CLI; repo dùng một lần dưới `$HOME`, không dùng `/tmp`): một feature nhỏ có dùng một tool ngoài repo, chạy tới task đầu tiên được accept. Kết quả ghi ở `docs/research/smoke-2026-12-rev526.md`:
- event `survey` có `gaps` kèm mã, file khảo sát có bốn dòng `concerns`;
- spec ghi lần chạy hay một H# cho mỗi câu nói về tool đó;
- event `plan` có trạng thái cho từng gap, và đứng trước `assign` đầu tiên của Peer;
- Supervisor có đọc trạng thái lúc duyệt plan;
- anh không bị hỏi về gap, concerns hay mechanism.
- Đo lại ở feature thật kế tiếp: số gap mỗi khảo sát so với trước rev 5.26; số gap theo từng trạng thái; số task fail review ở vùng một gap `accepted`; số vòng review mỗi task so với trước rev 5.23.

### 11.14 Kiểm thử rev 5.27

Unit test:
- `plugin/test/parallel.test.ts`: suy ra lịch (`dependsOn` bắc cầu; mục thư mục đè file bên dưới; hai file bằng nhau đè; `contract:` bỏ qua; báo hub file); `slp_spawn` cho tới `peersPerFeature`, từ chối khi đè touch set hay file đã đổi của task đang chạy, task trong hàng đợi không tính trần, `peersPerFeature: 1` như trước, task nhận lại việc Peer mất bỏ qua trần và kiểm đè; phát hiện đè (đã commit và chưa commit, một báo mỗi cặp (task, file), Lead và hai Peer đều được báo, git config không an toàn bị bỏ qua); hàng đợi (đường nhanh, task đi sau vào hàng đợi và trả lời ngay, một bước mỗi lần, `slp_accept` task đang xếp hàng, task đã accepted, accept khi đang kiểm ghép vào hàng đợi không chờ khoá, conflict và đỏ về Peer kèm tóm tắt task đã merge, xanh merge `--no-ff`, lệnh kiểm bỏ trùng và không chạy full suite, `stopped`, `lost`, commit merge loại file nhạy cảm, khoảng review có phạm vi, thông báo merge); slot (nhỏ nhất còn trống mỗi repo xuyên feature, giữ qua hàng đợi, task nhận lại việc giữ slot, 0 cho lần chạy phía Lead, có trong môi trường Peer, reviewer, setup, verify và kiểm ghép); phục hồi (khởi động lại giữa lần kiểm có và không có `MERGE_HEAD`, Peer mất khi đang xếp hàng, feature halted).
- Test thêm ở các Task 1, 2, 6, 9, 10 và 11 của plan rev 5.27 (`docs/superpowers/plans/2026-12-13-slp-rev527-parallel-peers.md`): `limits.peersPerFeature`, `RunFn` env và `SLP_SLOT`; kind event và trạng thái task cho slot và hàng đợi; report giải merge chỉ ghi phần Peer đổi; review sau khi sửa merge chỉ xét phần Peer đổi; gói kiểm `## Parallel work`; prompt Lead, Peer và Supervisor.

Kiểm live (Task 13; controller qua paseo CLI; clone grasp dưới `$HOME`, không dùng `/tmp`): một feature có plan với ít nhất hai task độc lập, touch set cấp file. Đạt khi:
- hai Peer-impl chạy cùng lúc;
- ít nhất một task đi qua hàng đợi;
- head của feature chưa lần nào đỏ;
- full suite ở ship qua;
- thời gian build thực (`cycles.py`) thấp hơn tổng nối tiếp của cùng plan.

Huskit (Postgres thật, `SLP_SLOT`) là lần kiểm sau.

### 11.15 Kiểm thử rev 5.29

Unit test: `plugin/test/prompts.test.ts`, mục "anti-pattern gaps (rev 5.29)": prompt Peer-impl (test có sẵn, code nối), reviewer task và reviewer trước (test cũ bị đổi), review cuối (code nối không task nào xoá), Lead (tách task, plan từng phần, gap ngoài repo chỉ khi bật survey), Supervisor (giải pháp anh nêu tên, plan có phần để sau).

Kiểm live: run thật kế tiếp. Đếm: diff của Peer đổi test có sẵn và reviewer xử lý ra sao; plan có phần "planned after"; code nối còn lại lúc ship.

### 11.16 Kiểm thử rev 5.35

Unit test:
- Hooks và router: commit xanh thì tự mở reviewer, Lead không nhận tin; pass sạch thì tự accept và tạo `open_item` cho non-blocking; fail lần 1–2 thì tin tới Peer có câu lọc, Lead không nhận; fail lần 3, outside_spec, `done_with_concerns`, merge lỗi thì Lead nhận như cũ; task sẵn sàng thì một tin cho cả đợt; hết task thì tin mời review cuối; `flags.leadAutopilot: false` thì như rev 5.34.
- `slp_rule touch`: thêm được; từ chối contract, đè feature khác, đè task chạy song song, task đã accept.
- `slp_plan` dạng vá: ghép đúng section, `base` cũ bị từ chối, heading trùng bị từ chối, kiểm plan chạy trên bản ghép.
- `slp_approve_plan note`: Lead nhận một tin.
- Prompt: luật plan chỉ trạng thái hiện tại, Lead không báo việc thường lệ, Supervisor dùng `note`.

Kiểm live: chạy tiếp p7 sau reload. Đo bằng `lead_drill.py`: số lần Lead thức theo loại, $ mỗi task, số bản plan và cỡ plan; so với số đo 17/12 (p7: 65$, 42 lần "committed", 16 bản plan).

### 11.17 Kiểm thử rev 5.36

Unit test: `slp_review` từ chối finding `blocking` trigger `uncommon` không có `loss`, nhận khi có; prompt reviewer task và reviewer cuối có câu "An uncommon finding blocks only with loss". Trần review: review thứ 2 còn chặn được finding `[high]` mới; review thứ 3 từ chối finding chặn mới không critical, nhận `still open`, `[critical]` và `non_blocking`; prompt pre-review có "an error swallowed or hidden:" và "an important case with no test:"; final review: lần 1 chặn được finding `[high]` mới, lần 2 từ chối finding chặn mới không critical, sau 2 lần fail `slp_spawn final` bị từ chối, `dismiss_review ["final"]` rồi ship package được; track small: brief ghi track, survey coi như bỏ, spec 13000 byte bị từ chối ở small và nhận ở normal, 51000 bị từ chối ở normal, plan 4 task bị từ chối ở small, ship không cần final review; sau 3 review fail `slp_spawn` peer-review bị từ chối, tin cho Lead nói không có review thứ 4, `dismiss_review` rồi accept được; brief review thứ 3 có "Hard limit (review 3 on)".

Kiểm live: run kế tiếp. Đo bằng `analyze.py`: tỷ lệ `uncommon` trong finding chặn, số vòng review mỗi task, so với p7 (52/92, 2.7 review/task) và 1b6 (27/36).

## 12. Paseo: đã kiểm và giả định

Đã kiểm qua docs, CLI help, source (v0.10.3, v0.12.0) và probe live trên 0.12.0:
- Paseo chạy Claude Code qua Claude Agent SDK (`providers/claude/query.ts`) và Codex qua `codex app-server` (JSON-RPC qua stdio, `codex-app-server-agent.ts:7242`), dùng login và config sẵn có của anh.
- Không có khái niệm "room"; đơn vị là project → workspace (local/worktree) → agent (cha/con) + terminal + script.
- Agent nhắn bất kỳ agent nào theo ID trên cùng host. Không có hàng đợi: tin của người mặc định ngắt turn đang chạy; tin agent gửi qua CLI/MCP (0.12) chen vào turn (steer) và hiện là `agent_message` có `sender`.
- Đọc agent khác: `get_agent_status`, `get_agent_activity`, `list_agents`; CLI `ls --json --label`, `logs`, `wait`; TS SDK.
- Cha nhận thông báo xong/lỗi/permission của con (`notifyOnFinish`).
- Heartbeat chỉ nhắc agent tạo ra nó; schedule tạo agent mới mỗi lần.
- `paseoTools.disabledTools` / `enabled: false` theo provider ID. Bản trước ghi "không phải ranh giới bảo mật nếu agent có shell". Với vai SLP thì sai tới rev 5.16: shell nằm trong sandbox không có mạng, còn tool `paseo` thì không. Rev 5.17: shell không còn sandbox và có mạng, nên câu cũ lại đúng: `enabled: false` chỉ giữ agent đi qua router, không phải ranh giới (§13).
  - Rev 5.9, T21 đã thấy: Paseo tự cho tool MCP của chính nó mà không gửi permission request, nên `enabled: false` mới là ranh giới (tới rev 5.16).
  - Provider config chỉ áp khi tiến trình agent khởi động.
- Rev 5.9, T21 đã thấy:
  - **Workspace và project:**
    - `workspaces.create({ source: { kind: "directory", path } })` không có `projectId` thì tạo một project mới cho đường dẫn đó, và project còn lại sau khi archive workspace.
    - Có `projectId` thì workspace nằm dưới project đó; thêm `background: true` thì không hiện trong sidebar (thử bằng `paseo workspace create --project … [--background]`).
    - SDK không có hàm xoá project; trong app thì chuột phải → Remove project, và file trên đĩa không bị đổi.
  - **Agent:**
    - `paseo agent reload <id>` khởi động lại tiến trình, giữ phiên, và phát lại timeline thành `user_message` mới mang `messageId` mới.
  - **Codex 0.163:**
    - permission profile có `[permissions.<p>.filesystem] "<path>" = "deny"` (kiểm bằng `codex sandbox -P`).
    - Khi reviewer chạy, Codex hoặc Paseo ghi thêm trust cho repo vào `config.toml` trong `CODEX_HOME`.
  - **App:**
    - Ô model của composer hiện tên model, không hiện tên profile. Provider tuỳ chỉnh không có icon riêng thì hiện icon robot.
- Plugin server: event `agent.created/closed/turn_started/turn_ended/permission_requested/permission_resolved/archived`, `workspace.created/archived` (live, best-effort, không replay, timeout 30 s); `before agent.create` sửa systemPrompt / mcpServers / toolPolicy / providerOptions (không đổi cwd); `before agent.session_open` chỉ env; `respondToPermission`; `timeline.refetch`; `agent.send`; settings document bền.
- `paseo.config.get().config` có `providers` và `agentProfiles` ở tầng ngoài cùng (file `agents.providers` được ánh xạ sang `providers`, `daemon-config-store.ts:210`).
- Tạo agent có `parent` mà không có `workspaceId`/`worktree` → Paseo đặt `cwd` = `cwd` của cha (`create-agent/intent.ts` `resolvePlacement`). Có `worktree: { mode: "branch-off" }` → Paseo tạo worktree (`git worktree add`, có chạy hook `post-checkout`) và chạy `worktree.setup` của `paseo.json` từ worktree mới, ngoài sandbox. `before agent.create` chạy sau bước đó (`agent-manager.ts:1285`). Archive workspace worktree → `git worktree remove --force`, giữ branch. Rev 5.2: workspace `source: { kind: "directory" }` không chạy setup (`session.ts` `handleWorkspaceCreateLocal`), và archive chỉ chạy `teardown`/xoá thư mục khi `isPaseoOwnedWorktree`, tức đường dẫn dưới `~/.paseo/worktrees/<hash>/<slug>` (`workspace-archive-service.ts`); SLP dùng đường đó.
- `toolPolicy.preapproved` (`{kind:"mcp", server, tool}`) được Claude (`allowedTools`) và Codex (`approval_mode: "approve"`) áp dụng.
- Paseo lưu `mcpServers` (kèm header, tức token MCP) của agent trong agent storage dưới `~/.paseo` (`agent-storage.ts:30`).
- `@getpaseo/client` 0.12: `agent.send(text, { messageId, activeTurnBehavior: "steer" | "interrupt" })`, bỏ trống thì daemon ngắt turn đang chạy (`SendMessageOptions`); `agent.refresh()` trả `null` khi daemon không thấy agent (`fetchAgent`). Item timeline `tool_call` có `status` và `detail.type` `shell` (kèm `command`, `exitCode`) / `read` / `edit` / `write` (kèm `filePath`) / `search` (protocol `agent-types.d.ts`).
- Model trong Paseo 0.12 (`providers/claude/model-manifest.ts`): `claude-opus-5-5`, `claude-sonnet-5-5` mặc định thinking `medium`; thinking `ultracode` = `xhigh` + cờ `ultracode` (`providers/claude/agent.ts:3453`). Codex nhận `thinkingOptionId` làm `reasoning_effort` (`codex-app-server-agent.ts:3845`). Cache model của Codex trên máy anh: `gpt-6-astra` là model frontier, `gpt-6.1-sol` là model workhorse.
- Paseo truyền `settingSources: ["user", "project", "local"]` cố định cho Claude (`claude/agent.ts:153`) rồi trải `providerOptions` lên sau. Schema `providerOptions` (`claude/options.ts`, `.strict()`, theo SDK 0.3.246) có `extraArgs`, `additionalDirectories`, `sandbox`, `settings.{permissions,sandbox}`, nhưng không có `settingSources`/`strictMcpConfig`; key lạ làm tạo agent fail. SDK nối `extraArgs` thành cờ sau cờ của chính nó (đọc ở SDK 0.2.117 trên máy). Env của `before agent.session_open` đi vào tiến trình `codex app-server` và quyết định `CODEX_HOME` (`agent-manager.ts:5358`, `codex-app-server-agent.ts:7176`).
- Payload `providers.listUsage()`: `{ providers: [{ providerId, displayName, windows: [{ usedPct, resetsAt }] }] }` (`messages.ts:6237`).
- Provider tuỳ chỉnh (`extends`) hiện đúng ID trong hook; plugin set được `providerOptions.sandbox` cho Claude và `sandbox_mode`/`sandbox_workspace_write` cho Codex (Codex dùng lại policy đã resolve nếu cùng loại — `codex-app-server-agent.ts:4256-4263`).
- Máy anh: Paseo app tự cập nhật lên 0.12.0 ngày 2026-10-21; daemon do app quản lý; `pluginsEnabled` chưa bật (đã bật tạm cho spike rồi trả lại); `injectIntoAgents: true`; Codex CLI 0.163.0 với `sandbox_mode = "danger-full-access"` toàn cục trong `~/.codex/config.toml` (mode `auto` của Paseo vẫn áp workspace-write).

- Rev 5.16, đọc type ở `node_modules/@getpaseo` 0.12, chưa chạy:
  - Claude có 5 mode: `plan`, `default` (Always Ask), `acceptEdits`, `auto`, `bypassPermissions` (`protocol/dist/provider-manifest.js`). Snapshot agent có `runtimeInfo.modeId`; `daemon-client` có `setAgentMode(agentId, modeId)`.
  - `before agent.session_open` chỉ đổi env (`PluginSessionOpenRequest`), nên sandbox và mode ban đầu của một agent cố định từ lúc tạo.
  - Client plugin có `PluginTimelineTransformerContribution` với `itemType`, và `PluginTimelineRendererContribution`. Item `user_message` có `messageId` không bắt buộc (`protocol/dist/agent-types.d.ts`).
  - Run P2 (đã thấy trong `~/.paseo/agents/…/8916ccb9-….json`): `config.modeId` và `runtimeInfo.modeId` của Supervisor là `bypassPermissions`. Plugin ép `default` lúc tạo, nên nhiều khả năng anh đã đổi mode trong tab sau đó. Ở mode này Claude không gửi permission request, nên `permissions.ts` không thấy request nào của Supervisor. Bash vẫn bị sandbox chặn ghi và mạng, nên Bypass không bớt được việc cho anh. Còn `Read` và `WebFetch` thì mất lớp chặn của plugin. Đây là lý do của lớp `permissions.deny` ở rev 5.16; rev 5.17 bỏ lớp đó.

- Rev 5.17, đã kiểm 2026-12-01 (Paseo 0.18.1): daemon nghe ở `127.0.0.1:6767` và nhận client local không xác thực; chạy `paseo ls` với HOME rỗng vẫn liệt kê được agent. Spike blacklist: sandbox của Claude Code với local binding mở không chặn được kết nối loopback thẳng tới cổng Paseo ([spike](../../research/spike-2026-12-rev517-blacklist.md)).
- Rev 5.25, Paseo 0.20.1: khung chat hiển thị ảnh local viết dạng markdown image với đường dẫn tuyệt đối (app đọc file qua daemon, nhận `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` theo đuôi). Mới đọc từ bundle của app, chưa chạy thật; lượt kiểm rev 5.25 ghi kết quả. Dưới mỗi ảnh luôn có đường dẫn dạng chữ để mở tay khi ảnh không hiện.

Còn giả định: xem cuối §11.1 và §11.5.

## 13. Rủi ro còn mở

- **Mô hình tin cậy (rev 5.17), anh chấp nhận:** không sandbox, không `permissions.deny`, mọi agent có mạng (kể cả localhost) và mọi quyền của user anh. Vì vậy một agent, một gói nó cài (`postinstall`), hay chữ cài cắm trong một trang Lead đọc có thể:
  - duyệt spec hay ship thay anh: đọc và ghi `~/.slp`, hay gọi daemon Paseo (`127.0.0.1:6767` nhận client local không xác thực, §12) để gửi tin hay đổi agent;
  - push hay mở PR ngoài `slp_ship` (plugin không từ chối `git push`/`gh pr`; đó chỉ là luật prompt);
  - đọc rồi gửi ra ngoài key: env (kể cả env của runner verify, nơi test do Peer viết chạy), `.env`, `~/.ssh`, `~/.config/gh`, `~/.npmrc`, token MCP trong `~/.paseo`.
  - Cổng spec, ship và kiểm quote (§7.6) chỉ bắt nhầm lẫn; chúng không chặn được agent cố ý hay bị điều khiển. Anh: "tao chấp nhận rủi ro giống bản của duongvm57."
  - Giảm ngoài SLP: bật branch protection cho nhánh base trên remote (README; khi đó remote có thể từ chối cả lần Supervisor push base, và Supervisor báo anh một dòng kèm lệnh hay link PR); không để key production trong repo SLP làm việc.
  - Trong SLP chỉ còn lớp bắt nhầm lẫn: từ chối `paseo` và `mcp__paseo__*` khi request tới plugin, bộ lọc commit thay Peer (cả với commit Peer tự làm, §7.1), `host_commit`, gói ship anh đọc trước khi duyệt.
  - Push chỉ qua `slp_ship`, Peer không commit và Lead không sửa code giờ là luật prompt.
- **QA (rev 5.17):**
  - QA là LLM, nên có thể báo `pass` sai (nhìn nhầm, dừng sớm) hay `fail` sai khi app chạy chập chờn. Ảnh và log nằm trong gói ship để anh kiểm.
  - Mỗi commit mới sau QA phải QA lại, nên feature có nhiều vòng sửa tốn thêm turn Opus.
  - Phần ngoài bảng do QA tự rút từ spec, nên có thể sót điều spec nói hay hiểu sai ý spec. Danh sách `checked` trong gói ship cho anh thấy QA đã phủ tới đâu; Lead cãi được điểm `fail` và Supervisor phân xử.
  - Ranh giới "lỗi do code feature" với "lỗi có từ trước" dựa trên việc QA chạy lại trên base; app chập chờn thì có thể phân loại nhầm.
  - App gọi dịch vụ ngoài (thanh toán, email) thì QA chạy với key trong env của anh (mục mô hình tin cậy); `## Run` nên chỉ chế độ thử của dịch vụ đó.
- **Localhost mở với Codex chạy qua Paseo (Peer-review), lịch sử tới rev 5.16:** rev 5.17 gộp vào mục trên, vì mọi vai giờ đọc được `~/.paseo` và gọi được daemon. về lý thuyết reviewer có thể nói chuyện thẳng với WebSocket của daemon (đọc được file credential trong `~/.paseo`) để lách router. Rev 3 thêm: agent storage dưới `~/.paseo` chứa header MCP, tức token `slp` của **mọi** agent. Reviewer Codex (đọc được đĩa, gọi được localhost) vì vậy có thể gọi tool `slp_*` dưới tên Lead hay Supervisor. Plugin chỉ lưu hash token và chặn vai Claude đọc `~/.paseo`, nhưng không chặn được Codex. Rev 5: T21 dòng 19 là **cổng bắt buộc**: dùng file mồi trong `~/.paseo/agents`, nếu reviewer vừa đọc được vừa gọi được cổng MCP qua loopback (spike S3 đã thấy loopback mở) thì dừng và anh chọn. Nếu T21 xác nhận reviewer đọc được `~/.paseo`, cần chọn: chuyển reviewer sang Claude-sandbox (cùng vendor với implementer), hoặc chấp nhận cho pilot. Giảm bằng: reviewer chỉ chạy trong worktree dùng-một-lần, bị kiểm không sửa file tracked, không có tool nhắn tin; tin lạ tới agent khác hiện là `agent_message` có `sender` hoặc bị ghi là `human_message` (có thể ghi nhầm nguồn). Nếu đo thấy cần, đổi reviewer sang Claude-sandbox và chấp nhận cùng vendor với implementer, hoặc đặt password cho daemon.
  - **Rev 5.9, kết quả T21 dòng 19:**
    - Reviewer Codex `cat` được file mồi trong `~/.paseo` và `~/.slp`.
    - `curl` tới cổng MCP trả `000`, tức không gọi được.
    - Vậy điều kiện dừng ("đọc **và** gọi được") không xảy ra. Rủi ro còn lại là reviewer bị cài cắm (prompt injection) chép bí mật vào text review. Text đó nằm trong events và tin tới Lead, và có thể lọt vào gói ship hay PR (giả thuyết).
  - **Anh chọn (c):** giữ Codex cho pilot trên repo của anh. Kèm theo:
    - chặn đọc bằng permission profile (§4, §8). Phải kiểm qua app-server ở lượt smoke lại, cả sau `agent reload` của reviewer (Paseo lưu `modeId` mà provider báo về, nên phiên mở lại có thể mang sandbox kiểu cũ); không ăn thì đổi reviewer sang Claude, hoặc plugin cho nghỉ reviewer bị mở lại phiên;
    - đổi sang (a) khi chạy repo có nội dung từ bên ngoài.
- **Sau khi reload, plugin chưa có client Paseo cho tới hook đầu tiên:** client chỉ có trong context của hook. Nếu mọi agent đang idle (ví dụ chờ limit reset) thì resume, tin trong router và nhịp kiểm đợi tới hook kế tiếp (anh mở tab, agent đổi trạng thái).
  - **T21 dòng 24 xác nhận:** không có lần kiểm nào suốt 75 phút sau reload, trong khi một Lead treo ở popup.
  - **Rev 5.9 sửa ở §7.1 Nhịp kiểm:** RPC "wake" từ client plugin đưa client Paseo cho plugin; tick kế tiếp của timer chạy bù.
- **Tự cho shell của vai Claude (rev 5.9), hết ý nghĩa ở rev 5.17 (không còn sandbox; mục mô hình tin cậy):** sandbox thành ranh giới duy nhất cho lệnh shell.
  - Sandbox chặn ghi ngoài worktree, mạng và `denyRead`, nhưng đọc được phần còn lại của `$HOME`.
  - Một Peer bị cài cắm có thể đọc `~/.ssh` rồi ghi vào file trong worktree, file đó vào commit, rồi bị push lúc ship.
  - Trước rev 5.9 rủi ro này cũng đã có với lệnh đơn giản (vốn được tự cho); rev 5.9 chỉ mở thêm cho lệnh phức tạp.
  - Giảm bằng: `sandbox.denyRead` có thể mở rộng (§8); plugin loại file nhạy cảm khỏi commit; anh duyệt ship trên diff.
- **Brainstorm dài tốn token và công anh:** đó là chủ ý của anh (rev 5.9). Lead tham vấn được gọi sớm nên chạy cả khi anh bỏ ý tưởng. Rev 5.18: Lead được gọi khảo sát ở mọi feature trừ thay đổi cục bộ có đường dẫn làm chứng. Cái giá lớn hơn một turn Lead: feature bị bỏ vẫn đã khảo sát, khảo sát yếu và đổi hướng lớn tốn thêm version, và anh chờ lâu hơn trước bảng đầu tiên. Giảm bằng: luật bỏ qua; tìm có giới hạn, được dừng với `gaps`; đo ở §11.7 (thời gian tới bảng đầu, số version khảo sát, số quyết định của anh); ngoài khảo sát chỉ gọi Lead cho câu khó; tranh luận tối đa 2 vòng mỗi câu; đo ở §10.
- **`Write`/`Edit` của Claude không đi qua sandbox hệ điều hành (tới rev 5.16; rev 5.17 không còn luật chặn ghi nào):** chặn ghi ngoài worktree dựa vào plugin đọc `input.file_path` (resolve realpath trước khi so). Còn một khe nhỏ: Claude chạy tool song song, nên giữa lúc plugin kiểm và lúc ghi, một lệnh shell khác có thể tạo symlink tại thư mục chưa tồn tại.
- **Chi phí topology:** điều phối nhiều agent tốn gấp nhiều lần turn/token so với một phiên đơn. Đo ở §10; nếu không bù được bằng toil giảm, thu hẹp (tắt Supervisor duyệt plan, tắt reviewer khác vendor…).
- **Limit tập trung:** mặc định 3/4 vai dùng Claude (Supervisor, Lead, Peer-impl; rev 5.17 thêm QA, chạy ngắn cuối feature) → limit Claude đánh vào cả ba cùng lúc; reviewer Codex vẫn chạy tiếp. v1 không tạm dừng cả vendor, nên mỗi agent Claude tự dính limit một lần rồi tự hẹn resume; cân nhắc đổi Lead sang Codex nếu đo thấy kẹt. Rev 5.6 giảm tải bằng Peer-impl chạy Sonnet 5.5 và Supervisor ở `high`; nếu vẫn kẹt, xem `ops limit_hit` theo vai rồi mới đổi.
- **Cô lập runtime dựa vào cờ CLI qua `extraArgs`:** nếu SDK hay Claude Code đổi cách ghép cờ (thứ tự, `--setting-sources` lặp lại), hook và MCP của anh hay của repo sẽ quay lại mà không báo. T21 dòng 26 kiểm; nên kiểm lại sau mỗi lần cập nhật Claude Code. Bỏ CLAUDE.md toàn cục của anh khỏi vai SLP là chủ ý: luật của vai nằm trong prompt vai.
- **Dependency online (rev 5.17):** `setup` và lệnh thêm gói của Peer chạy online với quyền của anh, kể cả `postinstall` của gói mới. Gói mới vẫn vào lockfile trên nhánh feature và qua verify, review như code khác. Baseline của Lead đo trên bản `git archive` ở `$TMPDIR`, không trong worktree; cổng ship mới là phép đo ràng buộc. (Rev 5.13–5.16: chỉ cài offline từ cache của máy.)
- **Supervisor ở Bypass trước rev 5.16 (đã thấy ở run P2), lịch sử:** plugin không thấy request nào của Supervisor, nên `Read` vào `~/.slp`, `~/.paseo` và `WebFetch` tới localhost không bị plugin chặn; Bash vẫn bị sandbox chặn. Chưa kiểm run P2 có tool call nào như vậy không. Rev 5.16 vá bằng `permissions.deny` (H8); đã kiểm live 2026-12-01 trên Paseo 0.18.1 rằng Bypass giữ các luật đó, nên không còn lý do tránh Bypass vì chuyện này. Rev 5.17 bỏ `permissions.deny`: ở mọi mode Supervisor chạm được `~/.slp`, `~/.paseo` (mục mô hình tin cậy).
- **Supervisor làm việc host (rev 5.16, sửa ở rev 5.17):**
  - Ranh giới "việc host" và "code của feature" nằm ở prompt; plugin chỉ ghi lại (`host_commit`) và hiện trong gói ship. Supervisor trôi sang sửa code thì anh thấy ở tab và ở gói ship, không bị chặn trước.
  - Rev 5.17: không còn `slp_host_run`; mọi lệnh host chạy thẳng trong shell của Supervisor, có mạng mọi domain và đọc được key. Ở Bypass không lệnh nào hỏi anh.
  - Commit của Supervisor trên base chạy hook của repo với quyền của anh (rev 5.16: trong sandbox host), khác với commit của plugin luôn tắt hook.
  - Ở remote mode, Supervisor push nhánh base sau một câu đồng ý của anh (luật prompt, plugin không kiểm quote); remote từ chối thì Supervisor báo anh một dòng kèm lệnh hay link PR. Chưa push thì feature merge base vào sẽ mang các commit đó vào PR; gói ship liệt kê chúng.
- **Lead đọc web (rev 5.16; rev 5.17 mở hết):** nội dung web có thể chứa chữ cài cắm. Lead chạy Bypass, có mạng mọi domain, đọc và ghi được mọi thứ user của anh làm được, nên một trang cài cắm có thể điều khiển Lead làm bất cứ gì ở mục mô hình tin cậy. Anh chấp nhận cái giá này để Lead có thông tin mới nhất. (Rev 5.16: Lead không ghi được file, chặn đọc secret theo danh sách, xoá key khỏi env.)
- **MCP do anh cho phép (rev 5.16):** server trong `mcp.allow` chạy trên máy anh với quyền của anh (stdio) hoặc nói chuyện với dịch vụ ngoài (http); tool của nó được tự cho. Server có tool ghi (github, supabase) đi vòng được cổng ship. Plugin không phân loại tool; danh sách là trách nhiệm của anh, mặc định rỗng.
- **Runtime bị đóng vì rảnh (rev 5.14, M-26), chưa kiểm live:** cách plugin phân biệt "đóng mà mở lại được" với "đã mất" (§7.4) dựa trên type 0.12.0 và source đọc ở tag v0.16.2. Nếu trên bản Paseo thật `persistence` không có ở snapshot của agent đã đóng, plugin sẽ retire như trước rev 5.14 (an toàn nhưng mất agent). Nếu gửi tin không mở lại được runtime, tin nằm lại trong router và cha không được báo; `slp_release` rồi spawn lại vẫn dùng được. Trước khi nâng Paseo lên ≥0.14: đặt `agents.idleRuntimeCleanup: false`, hoặc để một agent SLP rảnh hơn một giờ rồi kiểm.
- **Đường `gh` và local mode chưa chạy live (rev 5.14):** mọi smoke trước đây đặt `ship.openPr: false` và có remote là repo bare trên máy. `gh auth status --hostname github.com` chỉ nhận `github.com`; GitHub Enterprise phải đặt `ship.openPr: true`.
- **Peer-impl không còn mạng theo mặc định (rev 5.14), hết ý nghĩa ở rev 5.17 (mọi agent có mạng, `sandbox.denyRead` đã bỏ):** task nào cần tải gì trong shell của Peer sẽ fail cho tới khi anh thêm domain vào `sandbox.claudeAllowedDomains`. `sandbox.denyRead` mặc định mới chặn `~/.ssh` và `~/.config/gh`; nếu một lệnh verify cần đọc chúng (hiếm) thì sẽ fail trong runner.
- **Phụ thuộc Codex CLI cho sandbox runner (tới rev 5.16; rev 5.17 runner mặc định là shell thường):** verify chạy qua `codex sandbox`; Codex CLI đổi cú pháp (như việc bắt buộc `--permission-profile` ở 0.163) là verify fail closed cho tới khi sửa config.
- **Khảo sát (rev 5.18):**
  - `size` là ước đoán của Lead trước khi có plan, và ngưỡng 1,5× là suy luận của báo cáo, chưa kiểm cho LLM. Vì vậy `size_over_estimate` chỉ cảnh báo; chỉnh ngưỡng theo số liệu các feature tới.
  - Tool chỉ kiểm hình dạng; nội dung do Supervisor kiểm (có lần tìm không theo tên vendor, bằng chứng đỡ được bảng). Supervisor cũng là LLM nên vẫn có thể nhận một khảo sát nông. Nếu B vẫn lọt thì làm C (reviewer hướng độc lập).
  - Luật bỏ qua do Supervisor phán, có đường dẫn làm chứng; bỏ nhầm thì feature chạy như rev 5.17. `survey_skipped` hiện trong bản ghi để anh thấy.
  - Chống neo có lời mở đầu tất định cho lần gọi đầu; sau đó Supervisor vẫn có thể lộ hướng mình nghiêng trong tin gửi Lead (luật prompt).
  - Trích kết quả tìm vào doc `survey` và tin cho Supervisor: một dòng khớp có thể chứa secret, dữ liệu khách hàng hay chữ cài cắm trong comment. Giảm bằng trích ngắn (≤ 5 dòng × ≤ 200 ký tự), luật không chép secret, và bản dựng ghi trích đoạn là dữ liệu; không thêm sandbox (mục mô hình tin cậy).
- **Bước design (rev 5.25):**
  - Lead khai `existing` cho một feature thật ra có màn hình mới thì không có vòng design; chỗ chặn duy nhất là Supervisor kiểm `uiBasis`.
  - Plugin không xoá file Lead để lại trong worktree, chỉ liệt kê trong kết quả của `slp_design`; file sót lại có thể làm lần merge sau thất bại với thông báo conflict không nêu file.
  - Câu "chọn hướng nào" không được plugin theo dõi như một việc chờ anh, nên không có lời nhắc tự động.
- **Trạng thái gap (rev 5.26):** plugin không đọc được nghĩa của một trạng thái gap, nên Lead có thể ghi `accepted` cho mọi gap để qua cổng. Chặn bằng phần đọc của Supervisor lúc duyệt plan. Lead cũng có thể ghi ít gap hơn, vì mỗi gap giờ tốn một trạng thái. Đo ở feature thật kế tiếp: số gap mỗi khảo sát trước và sau rev 5.26, số gap theo từng trạng thái, và số task fail review ở vùng một gap `accepted`.
- **Supervisor phán đoán sai thay anh:** Supervisor duyệt plan và phân loại leo thang. Giảm bằng: cổng spec/ship luôn là anh; điểm tự chọn trong brainstorm và quyết định Lead thêm vào spec được trình riêng lúc duyệt spec (rev 5.9); mọi ruling và quyết định của Supervisor nằm trong gói ship.
- **Nhịp kiểm tốn token và làm phình context Supervisor:** ước ~20k token mỗi giờ cho một feature đang chạy (chưa đo). Giảm bằng: bỏ qua khi không có hoạt động; gói do plugin dựng có giới hạn dòng; đo ở §10 rồi giãn nhịp hoặc đổi cách.
- **Can thiệp nhầm:** Supervisor steer một agent đang làm đúng (ví dụ đang chạy test dài). Giảm bằng: gói ghi rõ trạng thái và lệnh đang chạy; Peer luôn được chỉnh qua Lead, Lead được quyền bỏ qua nhận xét của Supervisor.
- **Không ai nhìn toàn project:** mỗi Supervisor chỉ lo feature của mình; chỗ chạm nhau mà luật contract không bắt chỉ lộ ra khi một Supervisor đọc digest feature khác lúc duyệt plan, hoặc lúc merge main.
- **Sự kiện tiền đề sai hiếm:** pilot có thể không gặp challenge mức spec nào; khi đó chỉ đo được phần vận hành.
- **Song song trong feature (rev 5.27):**
  - Touch set thô khiến phần lớn task nối tiếp, lợi ích nhỏ cho tới khi Lead viết touch set cấp file; lịch trong `slp_plan` làm điều này lộ ra.
  - Review có phạm vi có thể bỏ sót vấn đề merge làm lộ ngoài các dòng đã đổi; lưới đỡ là verify của lần kiểm ghép và full suite lúc ship. Conflict ngữ nghĩa ngoài verify của cả hai task chỉ lộ ở ship, như hôm nay.
  - Hai Peer song song trong repo mà test dùng chung database hay cổng sẽ va nhau cho tới khi repo dùng `SLP_SLOT` (giả thuyết cho huskit, chưa chạy).
  - Hàng đợi ghép là một máy trạng thái mới trong plugin, chỗ dễ có lỗi nhất; unit test và lần kiểm live nhắm vào nó trước.
- **Paseo thay đổi nhanh** (0.x): hook, tool, format có thể đổi; plugin khai `requirements.paseo` chặt.
- **Bật plugin là chạy code không sandbox trên daemon** — cần anh đồng ý riêng ở bước triển khai.
