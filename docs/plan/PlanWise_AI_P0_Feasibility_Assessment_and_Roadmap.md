# PlanWise AI — Đánh giá khả thi và lộ trình triển khai P0

STATUS: UNAPPROVED — PLANNING ONLY

Ngày 01/12/2026 · Nhánh `develop` · Baseline `fe2668658f2c78096b0599b6a59b876fa5f35270`

Đầu vào là *PlanWise_AI_P0_Requirements.md* v1.0, mục 1–9, và yêu cầu audit do người dùng cung cấp. Mức ưu tiên sản phẩm của cả 19 IMP đã được xác nhận. Các đề xuất về nghiệp vụ, thứ tự kỹ thuật, contract và migration trong báo cáo chờ TV1 quyết định. **[Mã]** là hành vi hoặc thiếu sót xác định được từ repository. **[Suy luận]** là hậu quả hoặc interleaving suy ra, chưa chạy tái hiện. **[Đề xuất]** là thiết kế cho phiên triển khai sau.

## 1. Executive Summary

- **Có đủ nền tảng để phát triển 19 IMP trong Modular Monolith hiện tại.** Dự án đã có Group/Membership, Task, Assignment, Calendar, engine xác định, batch có version, validation, transaction PostgreSQL, mô hình UI và test cho từng phần. Điểm thiếu lớn nhất là transaction xuyên vòng đời task–phân công–lịch, metadata lịch sử và Notification thật.
- **Không có IMP nào đủ cơ sở ghi DONE theo AC v1.0.** IMP-03/04/05/06/10/12 có phần bám sát code hiện tại. Ví dụ trưởng nhóm đã nhập được mô tả và thời lượng, thành viên đã đổi trạng thái, trưởng nhóm đã thu hồi và API đã nhận `taskId` để giao lại. Các khoảng trống tập trung ở đọc chi tiết, điều kiện trạng thái, quyền trong transaction, thông báo, Calendar và lịch sử.
- **Khóa hai quyết định trước khi sửa lifecycle.** Giữ một lần giao hiệu lực mỗi Task đã có BR-04 và unique index. Chốt khi một lần giao kết thúc thì trạng thái Membership/Assignment/Task/Session nào thay đổi, và cách tính remaining của lần giao mới. D18 hiện chỉ lọc theo quyền lúc đọc và cho lần giao cũ hiện lại khi tái gia nhập. Muốn kết thúc lần giao khi rời nhóm phải ghi quyết định thay phần này của D18.
- **Ổn định Lịch biểu và xác thực sớm, đồng thời làm vertical slice thông báo và chi tiết Group Task.** Lịch cá nhân đang bỏ dữ liệu Fixed Event, dùng timezone trình duyệt và thiếu refresh khi confirm stale. Hai vấn đề xác thực cần giải quyết trước mở đăng ký thật. Các thay đổi lịch đã chốt cần test Pg có kiểm soát thứ tự commit.
- **Bảo vệ mốc demo hiện hữu.** Kế hoạch gốc đặt hạn 03/12/2026 và sáu luồng demo. Tại thời điểm audit 01/12, không có bằng chứng đủ để cam kết cả gói P0 mới trong phần thời gian còn lại hoặc xác nhận gate đã đạt. Dùng các mốc ổn định ở mục 10 để bàn giao từng lát, giữ đủ 19 IMP là P0. [Mốc kế hoạch](README.md#L15) · [Gate E2E](../e2e/demo-flows.md#L175)

## 2. Current System Audit

### 2.1 Baseline và chất lượng bằng chứng

| Hạng mục | Kết quả |
|---|---|
| Git | `develop` sạch trước khi tạo báo cáo. `HEAD` bằng local tracking ref `origin/develop` tại SHA ở đầu tài liệu. Local tracking ref `origin/main` ở `8260f78`. Kế hoạch dùng `develop` làm tích hợp và `main` làm release. |
| Commit trên baseline | `fe26686` chính sách mật khẩu/email, `999d536` timezone Task cá nhân, `c7a6b96` FE Dashboard, `e8af5e9` BE Dashboard, `a713e0d` lưới nhóm, `60f12a0` TTL 5 phút, `af2841b` D18, `8b3c097` FE-3, `96bc4c8` D17, `f7aa5f7` xác minh/reset qua email, `3e91bc4` UI thời gian rảnh/sự kiện. Đây là bằng chứng có trong ancestry local. |
| Tài liệu | Đối chiếu thiết kế Word FR-01–11, BR-01–15, UC-03/04/11, HC-01–09, NFR, ERD và migration. Knowledge/Handover mà v1.0 dẫn chiếu không có trong danh mục tài liệu đã tìm trong repo. Root CLAUDE và bảng readiness E2E có dòng cũ về FE chưa làm. Mã và ancestry ghi rõ phần đã merge. |
| Quy trình | Kế hoạch WBS và Git Flow, chủ sở hữu OpenAPI/migration là TV1. Workflow mục 0 có cổng kích hoạt A1–A8. Trạng thái từ xa, tiến độ branch cá nhân, kết quả PR live và hiệu lực các cổng chưa được xác minh. |

Nguồn [README](../../README.md) · [Thiết kế Word](<../../PlanWise Document/PlanWise AI Document .docx>) · [ERD](<../../PlanWise Document/system design/ERD.png>) · [PROJECT_STATE](../PROJECT_STATE.md) · [Quy trình review](../ai/WORKFLOW.md#L5) · [Kế hoạch Git](05_GIT_PR_PLAN.md).

### 2.2 Backend, API, Security

| Module | Hành vi hiện tại và khả năng mở rộng |
|---|---|
| Auth / Profile | Register 202, verify/resend, login JWT, forgot/reset, logout stateless, `GET/PUT /users/me`. SMTP gửi sau commit qua pool có giới hạn, lỗi gửi chỉ có log, TTL 5 phút. Reset đổi `tokenVersion`. JWT kiểm issuer và token version, nhưng thiếu active/existence thống nhất. Dùng policy Auth hiện hữu cho xác thực invitee, tách email Auth khỏi notification in-app. [AuthController](../../Code/backend/src/main/java/group16/webapp/modules/auth/controller/AuthController.java#L63) · [MailDispatcher](../../Code/backend/src/main/java/group16/webapp/common/mail/MailDispatcher.java#L53) · [FIX-01/02](#6-stabilization--technical-prerequisites) |
| Group / Membership / Invitation | CRUD hiện có tạo/xem/sửa thông tin Group, chưa có delete Group public. Thêm theo email tạo/reactivate membership ngay. D16 một ACTIVE LEADER, chuyển quyền riêng, rời có expected successor, bỏ quyền của creator lịch sử. Service khóa Group trước thay đổi membership. Invite pending/accept/decline/revoke chưa có. Tái dùng `GroupAccessApi`, chuẩn hóa email, thao tác activate membership và điều kiện D16. [GroupServiceImpl](../../Code/backend/src/main/java/group16/webapp/modules/group/service/impl/GroupServiceImpl.java#L83) · [D16–18](../../Code/backend/CLAUDE.md#L28) |
| Task cá nhân | D15, `/tasks` chỉ của owner, `group_id IS NULL`, chưa xóa mềm. CRUD, filter, phân trang, status, version. Title 255, duration nguyên dương, deadline nullable và chấp nhận quá khứ theo contract hiện có. `actualDurationMinutes` là trường nhập tay khi update Task cá nhân, không phải đo thời gian theo Assignment. [TaskService](../../Code/backend/src/main/java/group16/webapp/modules/task/service/TaskService.java#L58) · [TaskUpdateRequest](../../Code/backend/src/main/java/group16/webapp/modules/task/dto/TaskUpdateRequest.java) |
| Group Task / Assignment | Một bản ghi Task có `group_id` và creator/owner. POST Assignment nhận đúng một trong `newTask`/`taskId`. Lần giao tồn tại độc lập với Task; accept/decline/revoke dùng conditional update; D17 assignee ACCEPTED + ACTIVE đổi status với `taskVersion`; leader list và revoke dựa quyền hiện tại. Chưa có API CRUD Group Task độc lập, view chung, detail đầy đủ, trạng thái terminal lúc giao lại, lịch sử có snapshot hay revoke reason. `TaskApi` và `AssignmentApi` là điểm tái sử dụng. [Assign service](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L76) · [Assignment DTO](../../Code/backend/src/main/java/group16/webapp/modules/assignment/dto/AssignmentTaskSummary.java#L13) · [TaskApi](../../Code/backend/src/main/java/group16/webapp/modules/task/api/TaskApi.java#L11) |
| Availability / FixedEvent | Quy tắc tuần trong timezone tài khoản, gộp khoảng, CRUD; FixedEvent ONCE/WEEKLY với ngày hiệu lực. Create/Update sự kiện trả `SESSION_AFFECTED` khi phát hiện giao với lịch chốt trong phạm vi quét. Rule update/delete và đổi timezone chưa có quy trình đánh giá ảnh hưởng chung. [AvailabilityService](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/AvailabilityService.java#L65) · [FixedEventService](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/FixedEventService.java#L178) |
| Calendar / Scheduling / Rescheduling | `/calendar` trả timezone, sự kiện và phiên chốt theo chủ lịch. Group availability trả member IDs + khoảng BUSY đã gộp. Generate/Edit/Delete/Discard/Confirm phủ luồng đề xuất, chưa có thay thế phiên đã chốt theo xác nhận có chủ đích. Chi tiết mục 2.5. [CalendarService](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/CalendarService.java#L42) · [GroupAvailabilityServiceImpl](../../Code/backend/src/main/java/group16/webapp/modules/group/service/impl/GroupAvailabilityServiceImpl.java#L41) · [ScheduleController](../../Code/backend/src/main/java/group16/webapp/modules/schedule/controller/ScheduleController.java#L35) |
| Notification / job | V3 có bảng, kiểu, read state, index. `NoOpNotificationApi` chỉ log debug, generate gọi `SCHEDULE_PROPOSAL_READY`. Assignment chưa phát sự kiện lưu bền vững; không tìm thấy controller notification, `@Scheduled`/`@EnableScheduling` cho deadline. Dùng module và bảng có sẵn. [NotificationApi](../../Code/backend/src/main/java/group16/webapp/modules/notification/api/NotificationApi.java) · [V3](../../Code/backend/src/main/resources/db/migration/V3__create_notifications_table.sql#L6) · [Generate trigger](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L161) |
| Dashboard / AI | `/dashboard/summary` hợp nhất personal + ACCEPTED còn membership, đếm unique Task, tách sắp đến hạn trong `[now, now+24h)` và quá hạn. Không có Group dashboard/reminder. AI parse làm bản nháp, validator JSON, request hash, timeout và fallback nhập tay. Engine độc lập với Gemini. [DashboardService](../../Code/backend/src/main/java/group16/webapp/modules/dashboard/service/DashboardService.java#L40) · [AiTaskParseService](../../Code/backend/src/main/java/group16/webapp/modules/ai/service/AiTaskParseService.java) |

**Contract.** OpenAPI snapshot có 33 path và 47 operation, base thực tế `/api/v1`. Envelope `ApiResponse<T>(success, code, message, data, timestamp)`, field errors trong `data`, xung đột lịch có `data.conflicts`. Bean Validation trên request, `AppException` và `GlobalExceptionHandler` cho mapping 400/401/403/404/409, trong đó stale version và data conflict là hai trường hợp khác nhau. Response DTO theo quyền, không trả entity. Mỗi thay đổi contract có review TV1, cập nhật test và snapshot theo hướng dẫn, đồng bộ FE generated types. Kiểm tra quy tắc chống V8 duplicate và auth tại tầng dữ liệu/service, không dựa vào việc FE ẩn nút. [OpenAPI](../api/openapi-v1.json) · [Quy trình contract](../api/README.md) · [ApiResponse](../../Code/backend/src/main/java/group16/webapp/common/dto/ApiResponse.java#L8) · [Handler](../../Code/backend/src/main/java/group16/webapp/common/exception/GlobalExceptionHandler.java)

### 2.3 Frontend và UX

| Khu vực | Đã có | Còn thiếu hoặc cần làm rõ |
|---|---|---|
| Router / Shell | Public guards, protected routes, sidebar và menu mobile, theme, hệ Design token, Dashboard page, NotFound. `/tasks` là landing. | `/overview` có API thật nhưng ẩn điều hướng và `/notifications` giữ chỗ ẩn. Thêm đường dẫn thông báo khi lát notification có dữ liệu và quyền. |
| Group / Inbox | Group detail phân quyền hành động theo Leader, tạo nhóm, add/remove/leave/transfer. Panel Assignment của Leader, inbox PENDING và ACCEPTED theo FE-3. | Thiếu edit tên/mô tả nhóm dù API có, Group Task list/detail và chọn task có sẵn. Form giao đã có description/duration, DTO đọc thiếu hai trường. Member chưa có CTA xem nội dung đầy đủ trước phản hồi. |
| Tasks / History | Personal Task list, filters, loading/empty/errors, dialog chi tiết/sửa/xóa, 409 reload; dùng account timezone kể từ `999d536`. | History tách từ màn hình hoạt động; khi reload do xung đột, giữ bản nháp và cho áp lại có chủ đích. Deadline-to hiện loại đúng mốc end; nhãn nên diễn đạt quy ước. |
| Calendar / Settings | Lưới ngày/tuần, banner proposal, dialogs, fixed events và availability CRUD trong Settings, warning `SESSION_AFFECTED`. | Lưới bỏ FixedEvent, xử lý timezone browser, raw task IDs, nhãn tiếng Anh, dialog không cùng primitive accessible, thiếu flow stale đồng nhất. Header riêng trùng với app shell. |
| API và state | API client envelope, token-aware 401, hooks/store token + epoch/request sequence cho inbox/group/accepted. Tải lại sau mutation quan trọng, tránh kết quả cũ và POST lặp. | Với Notification, Group Tasks, History và Calendar mới, áp dụng cùng nguyên tắc fetch bằng account/resource, reset khi logout/chuyển tài khoản, refetch các query liên quan sau mutation, focus/aria/loading/empty/error/403. API fetch dùng trực tiếp, chưa có mặc định timeout. |
| UX khả dụng | Có breakpoint và danh sách responsive ngay trong source. GroupDialog đã có keyboard/focus; lưới nhóm có text hỗ trợ. | Đo trên browser ở 360 px và bàn phím tại mốc QA. Lưới tuần rộng cuộn ngang, nên dùng day/list mode và target có tên khi mở cảnh báo. Tình trạng hiển thị thực tế chưa kiểm. |

Nguồn [Router](../../Code/frontend/src/app/router.tsx#L27) · [Nav](../../Code/frontend/src/app/nav.ts#L22) · [Group detail](../../Code/frontend/src/features/groups/components/GroupDetailPage.tsx#L231) · [GroupDialog](../../Code/frontend/src/features/groups/components/GroupDialog.tsx) · [Store FE-3](../../Code/frontend/src/features/assignments/acceptedTasksStore.ts) · [API client](../../Code/frontend/src/lib/apiClient.ts#L103).

### 2.4 Database và bảo toàn dữ liệu

| Entity/table | Ràng buộc hiện tại | Hệ quả P0 |
|---|---|---|
| `users`, token tables | BIGINT identity, email unique, zone IANA ở service, cờ active, version JWT V14, token hash và TTL V2/V15. | Tách vòng xác minh tài khoản khỏi GroupInvitation. Không xuất token/PII. |
| `team_groups`, `group_members` | V7 FK group/user, unique cặp, role/status và joined/left. V11/V12 lưu lịch sử thay đổi, V13 khôi phục index một ACTIVE LEADER, service bảo đảm có successor. | Invite mới là bảng riêng, membership cũ vẫn hợp lệ. Không tạo invite lịch sử giả. |
| `tasks` | V4 title/description, estimate/actual, deadline, status, soft-delete, version và owner index. V7 thêm FK Group. | Dùng description có sẵn, truy vấn theo group, lịch sử riêng. Group Task không lấy creator làm nguồn quyền. |
| `task_assignments` | V8 FK Task/assignee/assigner, CHECK decline reason và respondedAt, unique partial theo task cho PENDING/ACCEPTED, index task/assignee. REVOKE giữ respondedAt. | Đủ bản ghi từng lần giao, thiếu actor/reason/time/cause thu hồi, giá trị chốt để thống kê và lịch sử. ACTIVE membership là điều kiện nghiệp vụ riêng, một hàng còn PENDING/ACCEPTED vẫn giữ chỗ unique dù người nhận đã rời. |
| `schedule_proposals`, `schedule_sessions` | V10 một PROPOSED/user, version. Session FK task, owner, composite FK proposal/user, CHECK status/time. Không FK tới assignment, không exclusion overlap, kiểm HC tại service. | Hủy future bằng đổi status, giữ PK/giờ gốc. Cần liên kết provenance lần giao mới, nullable cho legacy. Cần danh sách phiên dự định thay thế cho IMP-21. |
| `notifications` | V3 FK recipient, type CHECK, cặp `reference_type/reference_id` đa hình, read flag/readAt, index recipient/read/time. | Thêm `event_key` unique theo recipient, bổ sung enum bằng migration mới, ở service giới hạn reference types và quyền mở link. |
| `availability_rules`, `fixed_events`, `ai_request_logs` | V5–6 theo user, wall clock tuần/UTC cho mốc thực, ràng buộc recurrence; V9 ghi hash/usage. | Giữ sự kiện cá nhân và audit AI trong quyền hiện có. Cần index mới chỉ khi truy vấn P0 và đo dữ liệu cho thấy cần. |
| Chưa có trong Flyway | Invitation, links, lịch sử snapshot/event, conflict occurrence, deadline job data, liên kết session–assignment. ERD có rest_blocks nhưng đã cắt; ID thực tế BIGINT. | Dùng migration additive theo cấp số TV1. Migrate thử DB sạch và fixture có lifecycle cũ, xác minh FK/unique/index, giữ NULL khi thiếu nguồn tin; rollback bằng tương thích app/schema trước khi quyết định phục hồi theo môi trường. |

Nguồn [Migration V1–V15](../../Code/backend/src/main/resources/db/migration/) · [V7 membership](../../Code/backend/src/main/resources/db/migration/V7__create_team_groups_and_group_members_tables.sql#L21) · [V8 Assignment](../../Code/backend/src/main/resources/db/migration/V8__create_task_assignments_table.sql#L7) · [V10 lịch](../../Code/backend/src/main/resources/db/migration/V10__create_schedule_proposals_and_sessions_tables.sql#L37) · [Cutover D16](../db/single-leader-cutover.md).

### 2.5 Scheduling Engine và Calendar

- **Generate.** `TaskApi.schedulableTasks` lấy personal TODO/IN_PROGRESS và Group Tasks thuộc `AssignmentApi.acceptedTaskIds` đã lọc membership D18. Availability trừ FixedEvent và `CONFIRMED/COMPLETED`, theo khoảng nửa mở. Engine xếp priority giảm, deadline tăng (không hạn xếp sau), remaining, createdAt, ID, đặt một phiên liền vào khoảng sớm nhất. Chia khoảng ở nửa đêm địa phương. Deadline đã qua/thiếu khoảng → lý do kèm phút chưa xếp. D14 giới hạn 366 ngày cho query/generate và tổng span khi edit. Đây là engine xác định, không dùng LLM. [Engine](../../Code/backend/src/main/java/group16/webapp/modules/schedule/engine/SchedulingEngine.java#L20) · [Task eligibility](../../Code/backend/src/main/java/group16/webapp/modules/task/service/TaskService.java#L160) · [Generate](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L79)
- **Remaining hiện tại.** `max(0, estimated − tổng phút CONFIRMED/COMPLETED của user/task)`. Trừ giờ đã được dành chỗ, chưa đo giờ thực hiện, và chưa phân biệt lần giao. Khác user có budget độc lập theo mặc định; giao lại cùng người có thể bị trừ phiên thuộc lần cũ. Phiên đã qua chưa xác nhận thực hiện vẫn trừ như kế hoạch. FE nhập `datetime-local` tới phút nhưng bản API nhận `Instant`; `minutesBetween` làm tròn xuống. Khi đưa ra rule mới về độ chính xác, test phút lẻ để tránh nhiều phiên ngắn làm lệch quota. Giữ lại hành vi legacy tới khi có quyết định. [Remaining](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L433) · [SlotCalculator](../../Code/backend/src/main/java/group16/webapp/modules/schedule/engine/SlotCalculator.java#L114)
- **Edit/Confirm.** Edit/delete kiểm proposal còn PROPOSED, lock proposal trước ghi, so version. Discard có version và đổi trạng thái, generate thay đề xuất cũ và tạo PROPOSED mới. Confirm lock proposal, đọc dữ liệu hiện hành, dùng `ConstraintValidator` cho HC-01–08 và commit toàn bộ. HC-09 được áp ở vòng đời nghiệp vụ, bảo vệ lịch chốt. Planner bây giờ chưa có luật SLOT/minimum theo Knowledge. Không thêm luật đó bằng một refactor. [Validator](../../Code/backend/src/main/java/group16/webapp/modules/schedule/engine/ConstraintValidator.java#L18) · [Confirm, discard, edit](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L200)
- **Giới hạn lưu và hiển thị.** Generate trả unscheduled nhưng không lưu, GET/edit/delete trả rỗng. `getCurrentProposal` chỉ internal, FE phục hồi cùng tab bằng ID đã biết và có thể tạo proposal mới làm mất proposal cũ đang ở thiết bị khác. Calendar committed không loại bỏ phiên theo eligibility hiện tại, và truy vấn title theo task ID có thể tiếp tục trả title Group Task lịch sử cho người đã rời nhóm. Khi thêm quyền snapshot, phải rà cả Calendar, Proposal, deep link và title resolution. [Proposal persistence](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L181) · [Calendar titles](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/CalendarService.java#L106) · [FE phục hồi](../../Code/frontend/src/features/schedule/api/scheduleApi.ts#L203)
- **Phân loại nguyên nhân.** FixedEvent mất trên lưới và timezone là lỗi FE. Mất unscheduled là contract/lưu trữ backend và state FE. Confirm với interleaving, cleanup và truy vết là lỗi service/transaction/mô hình dữ liệu. Lõi earliest-fit hiện dùng được cho cả hai phương án reschedule nếu chuẩn bị đúng input; xem mục 7.

### 2.6 Testing và CI/CD

CI `gitflow-check` trong `.github/workflows/ci.yml` có job gitflow, Java 25 build, PostgreSQL 16 Testcontainers và FE lint/build `tsc -b + vite build`. Profile test H2 cô lập và tắt Flyway; PostgreSQL suite bật Flyway và ràng buộc thật. Có engine/validator unit, contract, auth/mail giả lập, test Group/Assignment/Calendar/Task, test đồng thời Assignment/Group và lịch. Một số test concurrency schedule dùng stand-in module nên chưa chứng minh race xuyên Auth/Group/Task/Availability. `check:api-client` và `check:theme` là kiểm tra frontend riêng ngoài các lệnh CI hiện hành. Bảng E2E còn trống, bằng chứng tại mục 16. Repo có Dockerfile backend, Vite dev proxy; không thấy frontend Dockerfile/nginx/production compose trong tree baseline. [CI](../../.github/workflows/ci.yml#L76) · [Gradle](../../Code/backend/build.gradle#L44) · [Test profile](../../Code/backend/src/test/resources/application-test.properties) · [E2E](../e2e/demo-flows.md#L175)

**NFR là mục tiêu cần đo lại.** Thiết kế đặt CRUD p95 < 200 ms theo tải chuẩn, Generate < 500 ms với 50 Task/7 ngày, trang chính < 3 s trên cấu hình 4G, giao diện từ 360 px, ≥70% coverage Service/Engine, timeout Gemini 5 s và ≥80% trường đúng trên 30 câu mẫu. Không có đo độc lập các chỉ số đó trong phiên này. Các thay đổi P0 cần đo riêng query phân trang/job/aggregate và độ trễ khóa; không đổi SLA theo đặt đoán. [Thiết kế, bảng 6.1](<../../PlanWise Document/PlanWise AI Document .docx>)

## 3. Requirement Traceability Matrix

Các trạng thái áp dụng cho **AC P0**, không phải chỉ định tên endpoint. `P` = PARTIAL, `F` = FOUNDATION_READY, `N` = NOT_IMPLEMENTED, `I` = IMPLEMENTED_UNVERIFIED, `R` = NEED_REFACTOR, `Q` = NEED_CLARIFICATION, `B` = BLOCKED. Cột Test nói về test **có trong source** tới baseline; chưa chạy lại. Không có hàng DONE. `—` nghĩa là không cần persistence riêng.

| IMP | Yêu cầu | BE | FE | DB | Test | Tổng | Bằng chứng / khoảng trống chính |
|---|---|---|---|---|---|---|---|
| 01 | Mời và xác nhận vào nhóm | N | F | F | F | N | [Group service](../../Code/backend/src/main/java/group16/webapp/modules/group/service/impl/GroupServiceImpl.java#L97) thêm trực tiếp; thiếu Invite, transition và cổng đồng ý. |
| 02 | Notification in-app | F | N | F | F | F | [V3](../../Code/backend/src/main/resources/db/migration/V3__create_notifications_table.sql#L6), [no-op](../../Code/backend/src/main/java/group16/webapp/modules/notification/service/impl/NoOpNotificationApi.java); thiếu persist/list/count/read và event key. |
| 03 | Mô tả Group Task | P | P | I | P | P | [DTO tạo](../../Code/backend/src/main/java/group16/webapp/modules/assignment/dto/AssignmentCreateRequest.java#L38) có description; [DTO đọc](../../Code/backend/src/main/java/group16/webapp/modules/assignment/dto/AssignmentTaskSummary.java#L13) thiếu, chưa có sửa task nhóm. |
| 04 | Thành viên hoàn thành, báo Leader | P | P | F | P | P | [AS-03](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L199), FE-3 có status; chưa metadata/notify/cleanup/transitions chốt. |
| 05 | Giao lại việc bị từ chối | P | N | I | P | P | [Create](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L115) hỗ trợ taskId, [V8](../../Code/backend/src/main/resources/db/migration/V8__create_task_assignments_table.sql#L35); thiếu UX, terminal guard, history/notify. |
| 06 | Hủy task hoặc thu hồi | P | P | F | P | P | [Revoke](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L175) đã có; thiếu task cancel/reason/cause, atomic cleanup. |
| 07 | Đồng bộ Calendar khi mất hiệu lực | R | F | F | P | P | [D18 filter](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L218), [calendar](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/CalendarService.java#L51); mất eligibility nhưng chưa cleanup/version xuyên nguồn. |
| 08 | Bảo toàn việc đã thực hiện | P | N | P | F | P | [V10](../../Code/backend/src/main/resources/db/migration/V10__create_schedule_proposals_and_sessions_tables.sql#L41); thiếu ghi COMPLETED từ UI/API, provenance chưa phân biệt lần giao. |
| 09 | Xem việc chung | F | N | F | F | F | [Assignment list](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L77) leader-only khi có groupId; cần Task-centric list/detail cho member. |
| 10 | Kiểm soát quyền | P | P | F | P | P | [SecurityConfig](../../Code/backend/src/main/java/group16/webapp/config/SecurityConfig.java#L79), D15–18; thiếu active guard chung và quyền/resource DTO mới. |
| 11 | Thông báo cập nhật task | N | N | F | F | F | [Dữ liệu Task](../../Code/backend/src/main/java/group16/webapp/modules/task/entity/TaskEntity.java), [no-op](../../Code/backend/src/main/java/group16/webapp/modules/notification/service/impl/NoOpNotificationApi.java); thiếu patch Group Task + diff/outcome. |
| 12 | Kiểm tra ảnh hưởng lịch | P | P | F | P | P | [FixedEvent warning](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/FixedEventService.java#L178), [validator](../../Code/backend/src/main/java/group16/webapp/modules/schedule/engine/ConstraintValidator.java); thiếu impact nhiều nguồn, exclude self, xử lý sau đổi. |
| 14 | Links tham khảo | N | N | N | N | N | [Task entity](../../Code/backend/src/main/java/group16/webapp/modules/task/entity/TaskEntity.java), [DTO giao](../../Code/backend/src/main/java/group16/webapp/modules/assignment/dto/AssignmentCreateRequest.java#L38); thiếu mô hình link và validation. |
| 17 | History | F | N | P | F | F | [List](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L98) join Task hiện hành và lọc membership; thiếu snapshot, terminal events, quyền đọc cũ và paging. |
| 18 | Sắp đến hạn | N | N | F | F | F | [Dashboard](../../Code/backend/src/main/java/group16/webapp/modules/dashboard/service/DashboardService.java#L63) thống kê dueSoon; chưa job/dedupe/reminder. |
| 20 | Group Dashboard | F | F | F | F | F | [Dashboard cá nhân](../../Code/backend/src/main/java/group16/webapp/modules/dashboard/service/DashboardService.java#L40), [FE](../../Code/frontend/src/features/dashboard/components/DashboardPage.tsx); thiếu aggregate theo Group và người thực hiện. |
| 21 | Reschedule sau thay đổi | F | F | F | P | F | [ScheduleService](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L315); Generate giữ committed, chưa scoped replacement/diff/atomic confirm. |
| 30 | Quá hạn | F | P | F | P | F | [Dashboard](../../Code/backend/src/main/java/group16/webapp/modules/dashboard/service/DashboardService.java#L84), Task có badge suy ra; thiếu phát notification định kỳ. |
| 31 | Thông báo xung đột lịch | F | P | F | P | F | [FixedEvent](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/FixedEventService.java#L229), [V3](../../Code/backend/src/main/resources/db/migration/V3__create_notifications_table.sql#L20) có type, chưa lưu active/resolved, dedupe và link chủ lịch. |


## 4. Detailed Requirement Assessment

Các mục dưới dùng bằng chứng ở mục 2–3 và AC v1.0 tương ứng. Công thức effort, độ khả thi và phase theo mục 5. “Giữ” áp dụng cho mục tiêu sản phẩm, mọi điều chỉnh AC đều đi qua TV1.

### IMP-01 — Xác nhận lời mời vào nhóm

- **Giá trị và baseline.** Tránh thêm nhầm tài khoản và trao quyền xem Group khi người nhận chưa đồng ý. Leader mời, invitee tự xử lý. Hiện `GroupServiceImpl.addMember` activate ngay. Có email lookup, unique membership, D16 lock/successor, form thêm email, dialog và nhóm test membership.
- **Giải pháp và tác động.** Tạo GroupInvitation riêng với unique PENDING theo group/invitee, status và actor/timestamps. Khu vực Leader xem/thu hồi, inbox người nhận xem lượng thông tin tối thiểu. Accept khóa invitation và Group theo thứ tự đã rà, kiểm current leader policy, active account, status và membership, activate MEMBER đúng một lần rồi ghi notification kết quả cùng transaction. Chuyển hành động thêm trực tiếp sang lời mời trên **mọi đường gọi public** trước rollout, giữ lịch sử membership cũ. Giữ hai inbox mời/giao việc phân biệt, dùng chung Notification.
- **Kiểm thử và chốt.** AC-01, E2E-01/02/18. Hai Accept, Accept vs Revoke/Decline/transfer, self/duplicate/ineligible, outsider xem/click, legacy member, rollback membership/notification. Chốt OP-02/14 và lời mời khi người mời mất quyền. Khuyến nghị tái kiểm current authority và vô hiệu theo quy tắc công bố, tránh lời mời cũ âm thầm có hiệu lực.

### IMP-02 — In-app Notification

- **Giá trị và baseline.** Một chuông cho mời nhóm, giao việc, thay đổi và lịch. V3 + enum + `NotificationApi` là nền, no-op hiện chưa có CRUD notification. Poll theo lần mở/focus và khoảng nhẹ đủ cho nhóm nhỏ.
- **Giải pháp và tác động.** Persist trong module hiện hành, list phân trang theo recipient, unread count, read one/all với timestamp. Thêm event key xác định từ sự kiện, status version hoặc occurrence và unique DB theo người nhận. Ghi cùng transaction với mutation nội bộ, dùng insert idempotent để duplicate không làm rollback thao tác hợp lệ. Link theo type/entity, mở lại qua API có guard, fallback thông báo tối thiểu nếu resource hết quyền. Dùng cùng read-model cho chuông và trang. Không đưa lý do nhạy cảm, task notes hay giờ lịch riêng vào event chung. Chi tiết event ở mục 7.
- **Kiểm thử và chốt.** AC-02, E2E-03/12/13/18. Rollback không có record, reread/read-all lặp, phân trang ổn định, hai device badge, cross-user read/count/mark, dead link và expired token. Chốt contract event/key và semantics đánh dấu tất cả khi có record mới. Gate WP-1 trước khi các producer được nghiệm thu.

### IMP-03 — Mô tả chi tiết Group Task

- **Giá trị và baseline.** Assignee hiểu yêu cầu trước khi nhận, member hiểu task chung. `newTask.description`, `estimatedDurationMinutes`, `TaskEntity.description` và textarea đã có. DTO Assignment đọc task version, title/deadline/priority/status nhưng thiếu mô tả/thời lượng. UC-03 yêu cầu xem nội dung trước phản hồi.
- **Giải pháp và tác động.** Mở rộng read model chi tiết theo group/task hoặc theo Assignment đã được phân quyền, dùng chung dạng đọc trước khi Accept. Tách form tạo/chỉnh từ form giao đang có và tái dùng field/error/layout. Patch với version cho Leader, giữ text nhiều dòng, validate giới hạn phía server rồi hiện lỗi theo field, dùng text rendering. Không cần thêm cột description. Thay đổi thực của task đã giao đi qua IMP-11; bảo toàn D15 và form personal/AI.
- **Kiểm thử và chốt.** AC-03 và E2E-03/19. Unicode, nhiều dòng, rỗng, quá giới hạn, text HTML hiển thị như text, role và stale form giữ bản nháp. Giữ title 255, duration nguyên dương, deadline tùy chọn và cho phép quá khứ từ repo. Chốt riêng giới hạn description mới tại OP-08.

### IMP-04 — Thành viên hoàn thành và báo trưởng nhóm

- **Giá trị và baseline.** FE-3 và D17 đã có status chọn lưu tức thì, phiên bản Task và kiểm assignee còn ACTIVE. Hiện assignee được chuyển tự do ba trạng thái, kể cả reopen, và Assignment tiếp tục ACCEPTED.
- **Giải pháp và tác động.** Tái dùng PATCH status, actor/LOCK D17 và trạng thái. Trong transition TODO/IN_PROGRESS → COMPLETED, lưu actor/thời điểm và event, giữ Assignment ACCEPTED làm dữ liệu lần giao, gỡ phiên mất hiệu lực và báo current Leader duy nhất theo event, dashboard đọc Task hiện hành. Hoàn thành task không tự đánh dấu Session COMPLETED. FE có nút hoàn thành, thông tin ảnh hưởng có thể xem, giữ UX báo stale. Nếu TV1 chọn Leader reopen, mở action riêng kèm lý do, kiểm assignment hợp lệ, tạo event mới. Đây là thay đổi D17 được phê duyệt riêng.
- **Kiểm thử và chốt.** AC-04, E2E-06/13/18. Đúng actor, kỳ vọng không duplicate khi bấm lại, PENDING/outsider/revoke, complete vs confirm/cancel/revoke hai thứ tự, rollback, reopen không khôi phục lịch cũ. Block phát hành đến WP-3/4, quyết định OP-04/06/12.

### IMP-05 — Giao lại task đã bị từ chối

- **Giá trị và baseline.** Leader giữ nguyên mô tả/links và chọn người khác, tránh copy task. Nhánh `taskId` và V8 đã hỗ trợ tạo lần giao mới, giữ lần DECLINED; FE chỉ dùng `newTask`. Lookup hiện kiểm chưa delete và group, thiếu terminal guard.
- **Giải pháp và tác động.** Dùng lại POST Assignment, giữ XOR request và một effective assignment. Hiện “Lần trước đã từ chối” và “Chưa phân công” độc lập. Nút giao lại mở form chọn assignee từ thành viên hiện tại, cập nhật status hiệu lực và history sau commit. Chặn COMPLETED/CANCELLED trong cùng transaction với permission/unique, flow reassign cũ được giữ nguyên, push event đúng người. “Để sau” là đóng form, Task còn trong Group. Giữ reason bắt buộc theo V8/demo, đề xuất bỏ chữ “tùy chọn” trong v1.0.
- **Kiểm thử và chốt.** AC-05/E2E-04/18. Giữ taskId + mô tả/links, một record mới, hai create đồng thời, actor chuyển quyền/rời nhóm, không đưa DECLINED vào Engine, history vẫn có lần trước. Chốt OP-05/07/14. Giao lại sau DECLINED có thể làm trước reassign sau REVOKED có thời lượng đã thực hiện.

### IMP-06 — Hủy Task hoặc thu hồi Assignment

- **Giá trị và baseline.** Hai action tương ứng bỏ việc và thay người. Đã có revoke PENDING/ACCEPTED của current Leader, FE có xác nhận, giữ respondedAt. Chưa có hủy Group Task cũng như reason/actor/cause, hiện user có thể thấy lịch cũ sau revoke.
- **Giải pháp và tác động.** Giữ revoke API tương thích hoặc đổi có kế hoạch client cũ khi đưa reason bắt buộc. Action cancel theo Task và version, TODO/IN_PROGRESS → CANCELLED, terminate lần giao PENDING/ACCEPTED trong cùng giao dịch. Revoke chỉ terminate lần giao, giữ Task để giao lại. Lưu reason, revokedAt/By, terminal cause và snapshot tối thiểu, đồng bộ lịch và thông báo thuộc transaction. Ưu tiên giữ source query theo `taskId`/`assignee`, dùng shared orchestration qua interface. UI giải thích hệ quả hai nút, không chờ assignee xác nhận.
- **Kiểm thử và chốt.** AC-06/E2E-07/08/18. Whitespace reason, scope role, completed task, revoke lặp, cancel vs complete, reassign vs status, rollback metadata/slot/Notification. Nếu complete commit trước, theo policy đề xuất lần giao COMPLETED không còn thao tác thu hồi tạo một kết quả mâu thuẫn. Cần chốt OP-04/05/06/07/08 và D18 cùng mục 7; phát hành cùng cleanup.

### IMP-07 — Đồng bộ Calendar khi mất hiệu lực

- **Giá trị và baseline.** Giải phóng giờ khỏi công việc không còn thuộc người nhận. Eligibility D18 đã có khi đọc, calendar/busy và remaining vẫn lấy committed session. Enum CANCELLED được dùng cho proposal cũ, chưa có cleanup committed theo lifecycle.
- **Giải pháp và tác động.** Dùng Scheduler application API trong cùng transaction cho Complete/Cancel/Delete/Revoke/Leave/Remove liên quan. Tìm scope user+task+lần giao, giữ COMPLETED, xử lý future/in-progress/past theo OP-04, invalidate toàn proposal PROPOSED chứa Task và tăng version. Không dời Task khác. Calendar xác định busy theo phiên còn hiệu lực và đảm bảo lịch sử theo mục 8. Authz confirmed owner và service mutation không công khai detail lịch của member. Cùng áp dụng với cá nhân khi eligibility mất.
- **Kiểm thử và chốt.** AC-07/E2E-06/07/08/11/17. Boundary tại now, không có phiên, task khác/assignee khác, batch nhiều task, fail atomic, concurrent Confirm vs lifecycle hai thứ tự, lần giao cũ khi tái gia nhập. Lát phức tạp nhất về concurrency. Chốt OP-04/05/12/13 và thay đổi D18 trước schema/lock design.

### IMP-08 — Bảo toàn dữ liệu đã thực hiện

- **Giá trị và baseline.** Lịch sử đáng tin cậy và giải nghĩa thời lượng. Soft delete giữ Task/FK, V10 có enum COMPLETED, source chưa có action đánh dấu Session đã thực hiện. Session lưu task+user+proposal nhưng thiếu assignmentId. `actualDurationMinutes` không xác định ai đã làm hoặc thuộc lần giao nào.
- **Giải pháp và tác động.** Giữ các Session COMPLETED/đã qua theo chính sách, dùng nullable provenance theo Assignment với invariant task+user, lưu event/snapshot kết thúc. Bổ sung capability nhỏ do chủ lịch xác nhận một Session đã thực hiện, nếu TV1 chọn tính năng tạo dữ liệu thật để đạt AC-08; chỉ hỗ trợ trường hợp đã kết thúc, đúng scope, idempotent, không chuyển theo Task status hoặc theo đồng hồ. Tách estimated, scheduled, completed-session duration và actual measured/manual. Schema migration không suy diễn lịch legacy, phân loại “không có thông tin”.
- **Kiểm thử và chốt.** AC-08/E2E-06/07/17, đổi tên/reassign cùng hoặc khác người/soft delete, tổng 60 phút phiên hoàn thành của người cũ không gán sang người mới, kiểm owner/time/status, legacy nullable. Chốt cách ghi Session COMPLETED, retention, remaining và OP-04/05/12 trước WP-3; History không thể bù dữ liệu thiếu sau này.

### IMP-09 — Xem công việc chung trong Group

- **Giá trị và baseline.** Thành viên nhìn tiến độ chung và công việc chưa giao. `GET /assignments?groupId` là panel Leader, dùng assignments chứ không trả task chưa giao. `TaskApi.groupTaskIds` và membership guard tái dùng được.
- **Giải pháp và tác động.** Thêm list/detail Task-centric có pagination, active assignment tóm tắt, assignee displayName/id tối thiểu, title/description/status/deadline/priority/duration và links. Suy overdue thay vì thêm enum. Tách query projected read model khỏi DTO Leader có decline/revoke reason. FE Group Tasks dùng card/row và state riêng, read-only cho người không có quyền mutate. D15 tiếp tục giới hạn personal endpoints, Scheduler chỉ lấy accepted eligible đúng người.
- **Kiểm thử và chốt.** AC-09/E2E-03/05/15/17. C đọc task B nhưng task không vào inbox/Engine của C, D/Invitee bị chặn, B rời nhóm mất quyền ngay, không leak Task cá nhân, filter và paging group lớn. Giá trị cao với ít thay đổi Engine. Ghép IMP-03/14 và hợp đồng IMP-10 trước khi mở UI.

### IMP-10 — Quyền truy cập và quyền thao tác

- **Giá trị và baseline.** Giữ tự chủ lịch cá nhân và trust khi mở các API mới. Security JWT, `SecurityUtils`, group scoped role, assignment ownership và D15–18 là nền. Active check chưa đều, create/revoke check-then-write có cửa sổ O12a, quyền lịch sử/notification chưa có.
- **Giải pháp và tác động.** Sửa active/existence ở lớp JWT nhất quán với legacy token version, rồi áp matrix mục 7 cho list/detail/count/mutation/deep link. GroupId được derive từ Task/Assignment đã đọc, membership và role được kiểm trong transaction nhạy cảm. Scope riêng cho lịch sử cá nhân sau leave và kiểm link ở thời điểm mở. Áp DTO tối thiểu; BUSY tổng hợp giữ nguyên. UI dùng Server trả 401/403/404 và refetch/clear, không xoáy vào role ở client.
- **Kiểm thử và chốt.** AC-10/E2E-15/17/18. Role cross-group, forged resource relationship, missing/deactivated user, leader transfer giữa check/write, read/count cross-user, route state token switch, task/calendar/title/links sau revoke và leave. Security gate chung, thêm test khi từng API mới ra mắt.

### IMP-11 — Thông báo task đã giao thay đổi

- **Giá trị và baseline.** Assignee không bỏ lỡ thay đổi deadline/nội dung, PENDING thấy hợp đồng mới trước khi nhận. Hiện thiếu edit Group Task, dispatch notification thật và impact hook. Dùng Task.version, write mapping và Notification service đề xuất.
- **Giải pháp và tác động.** Normalize trước diff, patch có version, viết đúng một event cho lần lưu có thay đổi, gửi đúng assignee PENDING/ACCEPTED còn quyền. Gửi tên trường và dữ liệu ngoài phạm vi nhạy cảm ở mức tối thiểu. Deadline/duration/priority ánh xạ sang impact, nội dung/links không chạy engine. PENDING mở lại detail hiện hành khi refetch. Priority đổi có thể hiện CTA khi có lợi, giữ lịch đang hợp lệ. Kiểm history snapshot không bị thay bản cũ.
- **Kiểm thử và chốt.** AC-11/E2E-09/11/19. No-op, nhiều field, stale, rollback, chỉ đúng người nhận, membership mất ngay trước update, PENDING version drift, priority không sinh conflict. Chốt OP-10 thay đổi nghĩa vụ lớn và cách tiếp nhận bản mới; nghiệm thu tích hợp WP-2/5.

### IMP-12 — Kiểm tra ảnh hưởng đến lịch

- **Giá trị và baseline.** Giải thích biến động lịch theo nguyên nhân. Reuse `ConstraintValidator`, busy windows, FixedEvent warning và dữ liệu Task/assignment; hiện cảnh báo chủ yếu tại fixed event write hoặc edit/confirm, thiếu recheck khi các nguồn khác đổi.
- **Giải pháp và tác động.** Dùng cùng primitive cho protected vs candidate. Đánh giá việc mất eligibility bằng IMP-07, vi phạm HC thật bằng IMP-31, lịch hợp lệ nhưng có ordinal ưu tiên/thời lượng chưa xếp qua CTA. Khi kiểm committed phải loại chính Session khỏi tập busy và tránh trừ hai lần duration, HC-05 áp lịch mới hoặc chưa bắt đầu theo ngữ cảnh. Cập nhật affected set trước khi invalidate proposal cần review. Availability delete/update, FixedEvent create/update/delete và timezone cần cùng chính sách snapshot. Chưa cần lấy lịch của người khác vào UI.
- **Kiểm thử và chốt.** AC-12/E2E-09/11/14/20. Deadline sớm/muộn/null, duration tăng/giảm, priority-only, no availability, DST, khoảng sát nhau, overlap self và lịch sử, lỗi validator không báo hợp lệ. Code `ConstraintValidator` có thể tái sử dụng với input/case phù hợp, tránh clone luật. Khóa OP-04/13 và BR-07 trước khi làm.

### IMP-14 — Reference Links của Task

- **Giá trị và baseline.** Người nhận mở tài liệu trước khi nhận, Leader giữ resources khi giao lại. Hiện có description text; chưa có entity/API liên kết.
- **Giải pháp và tác động.** Collection có thứ tự theo Task, label nullable, write trong cùng versioned Task mutation. Bảng nhỏ FK Task phù hợp nếu muốn cập nhật theo từng link và truy vết thứ tự. Mảng structured trong cột là phương án ít join nếu luôn cập nhật cả tập, nhưng validation/constraints khó hơn; text description không đáp ứng cần label/edit riêng. Validate URL tuyệt đối http/https có host, từ chối userinfo và scheme ngoài danh sách. React links hiển thị đích, mở tab mới với `rel="noopener noreferrer"`, server không fetch. Quyền xem đi theo Task, history tối thiểu sau rời Group bỏ link/live content.
- **Kiểm thử và chốt.** AC-14/E2E-03/19. Không link, hai link hợp lệ, URL invalid/quá dài/quá số lượng, lỗi theo hàng, stale update/rollback, XSS text, read role, reassignment giữ links và phát IMP-11. Chốt OP-08. Vừa phải khi làm cùng IMP-03/09.

### IMP-17 — Lịch sử công việc và phân công

- **Giá trị và baseline.** Giữ timeline ai nhận/từ chối/thực hiện và vì sao kết thúc. Assignment có created/responded/updated + declineReason; list hiện lấy Task hiện hành và loại row sau leave/soft-delete, không biết lần hoàn thành trước reopen. Session lịch sử thiếu provenance.
- **Giải pháp và tác động.** Lưu snapshot/event tối thiểu theo sự kiện đầu/kết thúc, complete/reopen nếu cần để tái tạo timeline. Giữ actor, cause, task/group name tại thời điểm chốt và timestamps. Chọn dữ liệu legacy có căn cứ để đọc, còn lại hiển thị “Không có dữ liệu”. Endpoint personal history scope owner/assignee và Leader history theo group/task; không dùng query active để đọc lịch sử và không mở Task hiện hành sau mất quyền. UI read-only, paging theo thời gian+ID, thêm History cạnh accepted workflow hoặc My Tasks theo OP điều hướng. Trường thời lượng ở mục 7.
- **Kiểm thử và chốt.** AC-17/E2E-04/06/07/15/17. Nhiều lần assignment cùng task, complete rồi reopen, reason theo vai, rời nhóm/calendar title, soft delete, legacy thiếu date, thứ tự ổn định, không đếm PENDING thành giờ làm. Thu metadata đồng thời lifecycle, làm query/UI sau khi contract ổn định.

### IMP-18 — Thông báo sắp đến hạn

- **Giá trị và baseline.** Nhắc trước khi trễ mà người dùng không cần kiểm tra nhóm. Dashboard hiện đếm cửa sổ 24h, V3 có `DEADLINE_REMINDER`, không có job hoặc recipient resolution chung cho deadline.
- **Giải pháp và tác động.** Một job định kỳ dùng `Clock`, query ứng viên có deadline, chưa terminal/delete, lấy owner cá nhân hoặc assignee ACCEPTED còn active. Revalidate trạng thái/phiên deadline/người nhận trong transaction khi insert, deadline generation chỉ tăng khi deadline đổi. Event key xác định recipient + task + assignment + deadline revision + type. Chỉ gần hạn khi `0 < deadline-now ≤ ngưỡng`, đề xuất 24 giờ và cadence 10 phút trong khoảng yêu cầu. Job re-run/multi-instance dựa unique DB, query giới hạn batch, dùng retry kỳ tiếp theo.
- **Kiểm thử và chốt.** AC-18/E2E-12/13, 23h/25h và exact boundary, deadline null/đổi/đổi lại giờ cũ, accept trong cửa sổ, cùng user giao lần mới, revoke/complete giữa scan và insert, restart/duplicate. Cùng IMP-30, sau Notification và eligibility, OP-03.

### IMP-20 — Group Dashboard cơ bản

- **Giá trị và baseline.** Leader và Member nhìn tiến độ, phân bổ đang chờ, việc chưa giao; dữ liệu không hàm ý năng suất. Backend dashboard hiện là cá nhân, tái dùng lối aggregate theo taskId, clock, UI cards/bảng/empty/error.
- **Giải pháp và tác động.** Aggregate theo scope active membership, một row Task và tối đa một projection Assignment hiệu lực, không join session lịch sử. Total task chưa delete gồm CANCELLED riêng, tỷ lệ Completed/(TODO+IN_PROGRESS+COMPLETED), overdue/chưa giao/chờ là tập con. Member hiện tại hiển thị pending, active accepted, ước tính tổng cho việc đang làm và completion theo actor đã ghi. Người rời không thuộc tải hiện tại, task hoàn thành vẫn đếm nhóm. Dùng một snapshot truy vấn hoặc transaction đọc nhất quán, có refresh sau mutation.
- **Kiểm thử và chốt.** AC-20/E2E-06/15/16. 5 task đúng tỷ lệ 25%, một task 3 lần giao chỉ đếm một, data Group khác/PII/lịch riêng không xuất hiện, group rỗng, former member, completed actor legacy chưa rõ. Chốt OP-11 và contract Task/read model. Làm sau IMP-09 và producer metadata, FE cards có thể chuẩn bị song song.

### IMP-21 — Đề xuất lập lịch lại khi thay đổi

- **Giá trị và baseline.** User thấy đề xuất đổi giờ và có quyền quyết định. Generate hiện bảo toàn committed sessions, chỉ draft mới cho remaining; có preview và confirm nhưng chưa có replacement scope/diff.
- **Giải pháp và tác động.** Xây theo hai lát ở mục 7. Lát đầu CTA Generate xếp phần còn thiếu, giữ committed hợp lệ, giải phóng phiên mất hiệu lực qua IMP-07. Lát hoàn chỉnh chọn ít phiên tương lai bị ảnh hưởng, exclude replacement IDs khỏi busy và duration khi preview, lưu base session/version/mapping before-after cùng proposal, kiểm lại khi confirm và atomic cancel phiên cũ + ghi phiên mới. Không tự replace draft còn mở từ background. Giữ COMMITTED/COMPLETED bất biến ngoài hành động được xác nhận và hủy mất hiệu lực đã chốt.
- **Kiểm thử và chốt.** AC-21/E2E-05/08/10/11/20. Diff trước confirm, decline giữ lịch cũ, stale inputs/old session tới giờ bắt đầu, fixed event, no availability, thiếu thời gian, ownership, rerun và rollback. Phức tạp XL cho đủ AC. OP-09/13 và acceptance cho nguyên tắc toàn lô trước khi code. Lát đầu chỉ là mốc, không là DONE IMP-21.

### IMP-30 — Thông báo Task quá hạn

- **Giá trị và baseline.** Người thực hiện thấy việc trễ ngay cả khi không mở Task. Badge/đếm hiện suy từ deadline/status, V3 đã có TASK_OVERDUE nhưng chưa có durable event.
- **Giải pháp và tác động.** Cùng pipeline IMP-18 với điều kiện `deadline < now`, skip terminal/delete/PENDING/REVOKED và assignee mất quyền, catch-up cho Task vẫn quá hạn. Badge truy vấn trạng thái hiện hành, độc lập với job. Quy định exact deadline không nhận near/overdue cho đến sau mốc theo contract đề xuất. Dời deadline về tương lai bỏ badge, notification cũ giữ ở dạng lịch sử. Chốt chống spam lịch sử quá hạn khi bật job lần đầu.
- **Kiểm thử và chốt.** AC-30/E2E-12/13, timezone/Clock, downtime/restart batch, nhiều worker, vượt đúng mốc, deadline đổi, status/revoke race, user chưa bao giờ có assignment đủ điều kiện. Không lưu OVERDUE làm Task state. Ghép IMP-18 và recipient policy.

### IMP-31 — Thông báo xung đột lịch

- **Giá trị và baseline.** Chủ lịch biết sự cố sau khi nguồn dữ liệu đổi, dùng CTA đúng phiên. Repo có `SCHEDULE_CONFLICT`, `SESSION_AFFECTED` và detailed HTTP conflicts nhưng chưa quản lý vòng đời conflict.
- **Giải pháp và tác động.** Dựa classifier IMP-12, persist occurrence active/resolved theo owner/session/reason và định danh lần phát sinh. Unique bảo vệ active trùng. Khi tồn tại lần đầu, tạo Notification cùng transaction với cảnh báo. Khi xung đột thật hết, resolve; tái phát tạo occurrence mới. Read/unread tách lịch sử conflict. Khi mở link kiểm owner và trạng thái hiện tại; nếu đã hết hiển thị resolved; không phát event durable cho lỗi nhập chưa lưu, slot thiếu hoặc loss eligibility đã tự xử lý. Toast có thể đi cùng banner theo quyền.
- **Kiểm thử và chốt.** AC-31/E2E-14/20. Thêm/xóa FixedEvent, rút availability, sửa deadline, dedupe/reappear, read không resolve, Leader/outsider không nhận dữ liệu lịch, rollback khi validator lỗi. Cần Notification foundation và IMP-12, không phụ thuộc hoàn tất IMP-21 để hiện bản ghi đầu tiên.


## 5. Feasibility Summary Matrix

**Cách đọc.** VERY HIGH = mở rộng đoạn có sẵn, HIGH = rõ đường đi với stack hiện tại, MEDIUM = cần chốt nghiệp vụ hoặc giao dịch liên module, LOW = thay đổi rộng/thiếu bằng chứng, BLOCKED = chưa chọn được biên nghiệp vụ để nghiệm thu. Độ khó XS là thay đổi cô lập, S một lát nhỏ, M một nhóm code+test, L đi qua contract và nhiều thành phần, XL có concurrency/migration hoặc nhiều lát. LOW/MEDIUM/HIGH/CRITICAL là nguy cơ hồi quy theo phạm vi và hậu quả. Tin cậy HIGH dựa trên mã/contract rõ, MEDIUM còn lựa chọn, LOW phụ thuộc môi trường hoặc chính sách chưa biết.

Công sức là **điểm tương đối**, không phải nhân-ngày. Một điểm tương ứng thao tác nhỏ trong một module. Dev/QA gồm review, viết test và kiểm hồi quy, chưa cộng thời gian chờ quyết định. Min là khả năng đạt nghiệp vụ bằng phương án đơn giản, gồm mọi AC bắt buộc sau khi được chốt. Full là mức áp nguyên v1.0, kể cả hành vi đang mở. Cột Kiến trúc đánh giá đường rộng hơn. Không cộng cơ học các điểm vì các lát dùng chung migration, DTO và test. Business fit, user value và demo dùng C cao, V vừa, T thấp.

| IMP | Hiện trạng | Fit/User/Demo | Min / Full | Tái sử dụng | Độ khó | Dev / QA | Rủi ro / Tin cậy | Dependency → gói | Nếu thay đổi kiến trúc đáng kể |
|---|---|---|---|---|---|---|---|---|---|
| 01 | N | C/C/C | HIGH / HIGH | Group/Auth/Dialog cao | L | 5–8 / 3–5 | HIGH / MEDIUM | 02,10 → WP-2 | LOW nếu thêm email identity workflow |
| 02 | F | C/C/C | HIGH / HIGH | V3/enum trung bình | L | 5–8 / 3–5 | HIGH / HIGH | FIX-02 → WP-1 | LOW với broker/realtime, giá trị tăng thấp |
| 03 | P | C/C/C | VERY HIGH / HIGH | Task/form cao | S–M | 2–4 / 1–2 | MEDIUM / HIGH | 09,10,11 → WP-2/5 | MEDIUM nếu tạo model form riêng |
| 04 | P | C/C/C | HIGH / MEDIUM | D17/FE-3 cao | M | 3–5 / 3–5 | HIGH / MEDIUM | 02,07,08 → WP-4 | LOW nếu đồng bộ bất đồng bộ đa kho |
| 05 | P | C/C/C | VERY HIGH / HIGH | V8/POST cao | M | 2–5 / 2–3 | MEDIUM / HIGH | 02,09,10,17 → WP-4 | LOW nếu chuyển sang multi-assignee |
| 06 | P | C/C/C | HIGH / MEDIUM | Revoke/V8 cao | L | 5–8 / 4–6 | HIGH / MEDIUM | 02,07,08,10,17 → WP-4 | LOW với orchestration phân tán |
| 07 | P | C/C/C | HIGH / MEDIUM | V10/eligibility vừa | XL | 8–13 / 6–10 | CRITICAL / MEDIUM | FIX-03/06,08 → WP-3/4 | LOW với eventual consistency hoặc lịch ngoài |
| 08 | P | C/C/C | HIGH / MEDIUM | V8/V10 vừa | L | 5–8 / 4–6 | HIGH / MEDIUM | OP-04/05/12,17 → WP-3/4 | LOW nếu thêm time tracking/audit đầy đủ |
| 09 | F | C/C/C | VERY HIGH / HIGH | Task/member/UI cao | M | 3–5 / 2–3 | HIGH / HIGH | 10 → WP-2 | LOW nếu tạo workspace ACL mới |
| 10 | P | C/C/V | HIGH / MEDIUM | Auth/scope cao | L | 5–8 / 4–7 | CRITICAL / HIGH | FIX-01/02 → WP-0 xuyên các gói | LOW nếu thay auth/RBAC toàn hệ thống |
| 11 | F | C/C/C | HIGH / HIGH | Task version/event vừa | M | 3–5 / 2–4 | HIGH / MEDIUM | 02,03,09,12 → WP-5 | LOW nếu audit mọi chỉnh sửa |
| 12 | P | C/C/C | HIGH / MEDIUM | HC/Calendar cao | L | 5–8 / 4–6 | HIGH / MEDIUM | FIX-03,07 → WP-5 | LOW nếu viết lại engine hoặc tách bộ validator |
| 14 | N | C/C/V | VERY HIGH / HIGH | CRUD/validation vừa | M | 2–4 / 2–3 | MEDIUM / HIGH | 03,09,10,11 → WP-2/5 | LOW nếu upload/crawl URL |
| 17 | F | C/C/C | HIGH / MEDIUM | V8/FK vừa | L | 5–8 / 4–6 | HIGH / MEDIUM | 08,10,04–06 → WP-3/6 | LOW nếu event sourcing toàn hệ thống |
| 18 | F | C/C/V | HIGH / HIGH | V3/Clock vừa | M | 3–5 / 3–5 | MEDIUM / MEDIUM | 02,10, eligibility → WP-6 | LOW nếu timing đa kênh theo user |
| 20 | F | C/C/C | HIGH / HIGH | Dashboard/cards cao | M | 3–5 / 2–4 | MEDIUM / HIGH | 09,10,08 → WP-6 | LOW nếu phân tích năng suất/hệ BI |
| 21 | F | C/C/C | MEDIUM / MEDIUM | Engine/Proposal cao | XL | 8–15 / 6–10 | CRITICAL / MEDIUM | 07,12,31, FIX-03/05/06 → WP-7 | LOW nếu solver mới/tự tối ưu mọi lịch |
| 30 | F | C/C/V | HIGH / HIGH | Job 18/badge cao | S–M | 2–4 / 2–3 | MEDIUM / HIGH | 02,18,10 → WP-6 | LOW nếu thay toàn bộ model deadline |
| 31 | F | C/C/C | HIGH / MEDIUM | ConflictCode/V3 vừa | L | 4–7 / 3–5 | HIGH / MEDIUM | 02,12 → WP-5 | LOW nếu event pipeline đa dịch vụ |

IMP-21 hiện **BLOCKED để code replacement** tới khi có transaction invariant và quyết định OP-04/05/09/13. Mức MEDIUM là sau khi gỡ các điều kiện tiên quyết.

## 6. Stabilization & Technical Prerequisites

| FIX | Phát hiện xác minh lại | Severity / Phân loại | IMP | Hướng xử lý và kiểm chứng |
|---|---|---|---|---|
| FIX-01 | [AuthServiceImpl](../../Code/backend/src/main/java/group16/webapp/modules/auth/service/impl/AuthServiceImpl.java#L82) giữ password hash lần đầu của email chưa verify. [Verify](../../Code/backend/src/main/java/group16/webapp/modules/auth/service/impl/EmailVerificationServiceImpl.java#L103) chỉ kích hoạt. [Suy luận] Chủ hộp thư có thể kích hoạt credential chưa tự đặt. | HIGH / FIX_FIRST trước đăng ký công khai | 01,10 | Gắn verify với việc chủ hộp thư đặt mật khẩu atomically, tái dùng proof mailbox của reset. Giữ 202 trung lập, TTL, single use và token version. Test auth và mail giả lập. |
| FIX-02 | [TokenVersionValidator](../../Code/backend/src/main/java/group16/webapp/modules/auth/service/TokenVersionValidator.java#L30) không chặn thiếu/inactive user khi kiểm tv. [TaskController](../../Code/backend/src/main/java/group16/webapp/modules/task/controller/TaskController.java#L46) và [SecurityUtils](../../Code/backend/src/main/java/group16/webapp/common/util/SecurityUtils.java#L16) lấy userId từ JWT. | HIGH / BLOCKER security gate | 01,02,09,10,17,20 | Fail closed với user thiếu/inactive, giữ legacy active token tv=0 theo contract. Test token đã vô hiệu hóa, thiếu user, version mismatch và active legacy. |
| FIX-03 | [ScheduleService](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L315) khóa proposal rồi đọc nguồn. [D17/D18](../../Code/backend/CLAUDE.md#L28) ghi giới hạn race. O12a chấp nhận check-then-write create/revoke. [Suy luận] Các writer có thể đổi dữ liệu sau lần đọc tương ứng. | HIGH / BLOCKER lifecycle và reschedule | 04,05,06,07,10,12,21,31 | Chốt transaction và lock order tại mục 7. Test hai thứ tự commit trên Pg với module thật, timeout/deadlock/rollback. Gộp effort WP-3/4. |
| FIX-04 | [GET Calendar](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/CalendarService.java#L42) trả timezone/fixedEvents, [FE](../../Code/frontend/src/features/schedule/api/scheduleApi.ts#L62) chỉ giữ sessions. [Grid](../../Code/frontend/src/features/schedule/components/CalendarGrid.tsx#L151) và [form giao việc](../../Code/frontend/src/features/assignments/api/assignmentsApi.ts#L206) dùng giờ máy. | HIGH / FIX_FIRST luồng demo | 03,07,12,21,31 | Render Fixed/Proposed/Confirmed và tách khoảng qua ngày theo zone tài khoản. Test ONCE/WEEKLY, zone khác máy, DST và boundary. |
| FIX-05 | [FE](../../Code/frontend/src/features/schedule/api/scheduleApi.ts#L327) Confirm/Delete/Discard chưa tự refresh khi stale. Edit reload nhưng [form](../../Code/frontend/src/features/schedule/components/EditSessionModal.tsx#L24) giữ giờ ban đầu với version mới. [GET/edit/delete BE](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L181) mất unscheduled. | HIGH / FIX_FIRST stale, FIX_WITH_FEATURE unscheduled | 07,12,21,31 | Bind version lúc mở, hiển thị diff/refresh và reapply có chủ đích. Thống nhất unscheduled snapshot hoặc recompute có nguồn, bảo toàn qua GET và edit/delete. Current proposal lookup theo owner là API cần review. |
| FIX-06 | [Calendar](../../Code/backend/src/main/java/group16/webapp/modules/availability/service/CalendarService.java#L51) giữ committed theo user, [D18](../../Code/backend/src/main/java/group16/webapp/modules/assignment/service/impl/AssignmentServiceImpl.java#L218) chỉ lọc khi đọc. Phiên future và V8 active row có thể tồn tại sau kết thúc. | HIGH / FIX_WITH_FEATURE | 04,06,07,08,17 | Cleanup đúng assignment, quyền lịch sử và legacy trong WP-4, test cùng FIX-03. |
| FIX-07 | [Settings](../../Code/frontend/src/features/auth/components/SettingsPage.tsx#L207) nói planning hours giới hạn engine, [checklist](../e2e/demo-flows.md) nói giao với Availability, BR-07 mô tả khung hiển thị. [Engine input](../../Code/backend/src/main/java/group16/webapp/modules/schedule/service/ScheduleService.java#L118) lấy Availability. [Modal](../../Code/frontend/src/features/schedule/components/GenerateScheduleModal.tsx#L39) nhập ID, invalid hết → undefined → xếp tất cả. | MEDIUM / PARALLEL | 09,12,21 | Chốt theo BR-07, dùng khung mặc định hiển thị. Lỗi lọc phải báo, không rơi về tất cả. Chọn theo tên từ nguồn eligible, giữ D14. |
| FIX-08 | [Group header](../../Code/frontend/src/features/groups/components/GroupInfoCard.tsx#L9) chỉ đọc, PUT có. [Nhãn rảnh](../../Code/frontend/src/features/groups/availability.ts#L129) chỉ dựa không busy. [Deadline filter](../../Code/backend/src/main/java/group16/webapp/modules/task/service/TaskService.java#L83) exclusive. Lịch có header riêng, dialog thiếu focus. `/overview` ẩn. | LOW–MEDIUM / PARALLEL hoặc DEFER polish | 03,09,10,20,31 | Tên bận/rảnh, deadline end, dialog và semantic style sửa khi chạm. Edit Group, hiện Dashboard menu là quick wins nếu TV1 đưa vào WP-2/6. Giữ FE-3. |
| FIX-09 | [E2E readiness](../e2e/demo-flows.md) cũ, bảng kết quả trống. [README](../../README.md) trỏ tên CI cũ, ghi H2 dev mặc định dù Flyway migration cho Pg. | HIGH / FIX_FIRST evidence gate | Tất cả | Reconcile theo SHA, chạy sáu baseline UI trên Pg khi có thẩm quyền phù hợp, kiểm môi trường/SMTP/Gemini. Ghi source SHA/run id/attempt. |
| FIX-10 | [Tasks timezone](../../Code/frontend/src/features/tasks/taskTime.ts#L1), [token subscription](../../Code/frontend/src/features/tasks/components/TasksPage.tsx#L148) đã merge ở 999d536. | LOW / RESOLVED theo mã | 03,10,12 | Tái dùng implementation. Runtime regression còn trong mục 16. |

| Nhóm FIX | Fit/User/Demo | Khả thi Min/Full | Tái sử dụng, độ khó | Dev/QA, rủi ro/tin cậy | Phụ thuộc/tác động |
|---|---|---|---|---|---|
| FIX-01/02 Auth | C/C/V | HIGH/HIGH | BCrypt/validator/tables cao, L | 4–7 / 4–6, HIGH/HIGH | Auth/DB hoặc DTO proof, legacy, thay Auth stack LOW |
| FIX-03/06 lịch và lifecycle | C/C/C | HIGH/MEDIUM | V10/version/guards vừa, XL | Trong WP-3/4, CRITICAL/MEDIUM | Pg, API status, history, lịch, rewrite engine LOW |
| FIX-04/05 lịch FE + proposal read | C/C/C | HIGH/HIGH | zoned-time/state cao, M–L | 4–8 / 3–5, HIGH/HIGH | FE + API snapshot/GET, unscheduled gộp WP-7, rewrite UI LOW |
| FIX-07/08 UX và filters | C/C/V | VERY HIGH/HIGH | components cao, S–M | 2–5 / 1–3, LOW/HIGH | FE/BR-07, rewrite LOW |
| FIX-09 baseline/release | C/V/C | HIGH/HIGH | Checklist/CI cao, M | 1–3 / 3–6, HIGH/MEDIUM | Pg fixture, FE, SMTP/Gemini, đổi infra không giải quyết gap evidence |
| FIX-10 đã merge | C/C/V | VERY HIGH/VERY HIGH | code hiện hành, XS | hồi quy, LOW/HIGH | account zone/token và dialog |

## 7. Business Rules & Requirements Review

### 7.1 Quyền và trạng thái

| Hành vi | Leader đúng Group | Assignee còn ACTIVE | Member khác ACTIVE | Invitee / outsider / former |
|---|---|---|---|---|
| Xem Group Tasks + link hiện hành | Có | Có nếu là member | Có, read-only | Không; invitee chỉ có DTO lời mời |
| Tạo/sửa/giao/hủy/thu hồi | Có, kiểm role/version/state trong transaction | Chỉ nếu đồng thời có role Leader | Không | Không |
| Phản hồi mời/giao | Chỉ lời mời hoặc assignment của mình nếu đủ điều kiện | Assignment chính mình PENDING, lời mời của mình | Lời mời của mình | Invitee chỉ phản hồi lời mời của mình; former không tác động assignment |
| Tiến độ | Nếu là assignee theo D17; reopen Leader là OP-06 | Baseline D17 free moves; v1.1 đề xuất giới hạn hoàn thành/mở lại | Không | Không |
| Lý do và History | Lịch sử giao đúng Group và cá nhân | Chỉ phần của mình, reason được phép | Không xem reason/history người khác | Former chỉ snapshot cá nhân tối thiểu, không resolve live links |
| Group Dashboard | Có | Có | Có | Không |
| Notification và lịch cá nhân | Chỉ của mình | Chỉ của mình | Chỉ của mình | Chỉ tài nguyên cá nhân còn quyền, kiểm lại khi mở |

D16 giữ một ACTIVE LEADER và successor. D15 giữ `/tasks` thuần cá nhân. D17 đã có assignee status; v1.0 thay reopen/transition phải tuyên bố rõ. D18 cho ACCEPTED hiện lại sau tái gia nhập. Nếu giữ read-time trong P0 thì ngày rời vẫn phải cắt future schedule và V8 có thể chặn giao người khác. Khuyến nghị kết thúc Assignment bằng cause `MEMBERSHIP_ENDED` trong lần leave/remove và yêu cầu giao mới nếu member trở lại, kèm xử lý legacy có phê duyệt. Điều chỉnh này cần quyết định thay phần tương ứng của D18.

**Độc lập trạng thái.** Cancel làm Task terminal và kết thúc lần giao có hiệu lực. Revoke giữ Task để giao lại, status IN_PROGRESS và sự kiện trước đó phải truy vết được. COMPLETED Task có thể reopen nếu quyền được duyệt, không phục hồi phiên cũ. Session PROPOSED là nháp, CONFIRMED là slot đã giữ, COMPLETED có bằng chứng ghi nhận, CANCELLED đã mất hiệu lực. Task COMPLETE, thời gian qua và người dùng đọc thông báo không đổi trạng thái Session. Overdue được suy ra.

**Thời lượng và lịch sử.** Estimated là dự tính Task/lần giao. Scheduled là thời gian đã dành chỗ. Completed-session duration chỉ cộng phiên COMPLETED có provenance và đã ghi nhận. Actual chỉ từ giá trị người dùng ghi hoặc time tracking có căn cứ. Khuyến nghị lưu estimate/baseline còn lại của lần giao mới, trừ COMMITTED thuộc chính lần đó. Cùng user chưa đủ để biết một Session thuộc lần mới. Snapshot/event lưu tên/state/actor trước khi rename/reopen/terminal. Một Task hoàn thành rồi reopen không thành hai Task trong dashboard hiện hành.

### 7.2 Scheduling consistency và đồng thời

| Tình huống | Invariant cần đạt |
|---|---|
| Task mất hiệu lực | Mutation, terminal metadata, hủy future đúng scope, invalidate nháp, Notification và History commit cùng transaction. Future `start >= eventAt`. Active `start < eventAt < end` theo OP-04. Past `end <= eventAt` giữ như lịch sử chưa hoàn thành. Giữ COMPLETED. |
| Task còn hiệu lực, lịch đổi ý nghĩa | Deadline/duration/availability/fixed event/zone tạo conflict thật nếu HC vi phạm, resolve khi hết. Priority hoặc duration tăng khi lịch vẫn hợp lệ chỉ thay ứng viên/CTA. Không tự dời. |
| Confirm vs Revoke/Complete/Cancel/Delete/Leave/Remove | Mutation thắng → proposal stale hoặc revalidation từ chối. Confirm thắng → mutation hủy đúng phiên mới của instance vừa kết thúc, ghi history và notification một lần. Cả hai thứ tự giữ đúng lịch cuối. |
| Confirm vs Availability/FixedEvent/zone | Writer thắng → Confirm kiểm nguồn mới và từ chối khi vi phạm. Confirm thắng → writer cập nhật nguồn và phát hiện conflict theo policy. Giờ của phiên chốt giữ tới lúc user giải quyết. |
| Reassign vs status/transfer | Lock/recheck task version, assignment active, group authority, membership. Lần giao cũ không sửa lần mới. Pg unique V8 là hàng rào cuối. |
| Nhiều thiết bị/reschedule | Proposal + replacement versions được kiểm khi ghi, commit hoặc rollback cả lô. Job không ghi đè draft. Người dùng được báo khi Generate chủ động thay draft hiện hành. |

**Giao dịch đề nghị review trong WP-3.** Serialization scope theo owner lịch, bao phủ cả writer đổi eligibility, Task và nguồn Calendar, phối hợp proposal row/version. Mutation nhiều owner khóa theo thứ tự ID xác định, đọc lại đối tượng và tập owner sau khóa. Nếu tập thay đổi, retry có giới hạn hoặc 409 trước ghi. Chọn thứ tự khóa tổng thể tương thích D17 (assignment → group → task) và D16 (group trước membership). Nếu đặt guard lịch trước các khóa này thì mọi command chạm nhiều scope phải lấy guard trước, kể cả leave/remove và đổi timezone. Confirm có thể khóa guard lịch + proposal rồi đọc input, với điều kiện tất cả writer liên quan cùng tuân thủ. Phương án dùng revision scope vẫn cần atomic compare/update DB và mọi writer cập nhật revision. Một lần đọc revision cuối không loại hết race.

Dùng application service và public `api/`. Engine nhận input thuần, Notification persist không gọi ngược domain service. Tránh vòng Group → Assignment → Schedule → Group bằng tách điều phối use case khỏi các service gốc. Giữ transaction ngắn, không gọi SMTP/Gemini trong transaction. Test hai thứ tự trên Pg thật, retry/rollback và index V8/V10. [Kiến trúc module](../../Code/backend/README.md) · [Pg Assignment](../../Code/backend/src/test/java/group16/webapp/modules/assignment/AssignmentTaskStatusPgTests.java#L95) · [Pg Schedule](../../Code/backend/src/test/java/group16/webapp/modules/schedule/service/ScheduleServiceConcurrencyPgTests.java#L220)

### 7.3 Adaptive rescheduling

| Tiêu chí | A — CTA và Generate phần thiếu | B — Thay chọn lọc phiên chốt khi Confirm |
|---|---|---|
| Giá trị | Tận dụng slot giải phóng, thêm việc mới và thử horizon. | Sửa xung đột deadline/duration/FixedEvent với ít xáo trộn. |
| AC | Task mới, lịch cũ giữ đến confirm, từ chối giữ lịch, quá hạn/thiếu giờ, quyền và revalidation nếu có FIX-03. | Thêm before/after khi chuyển/hủy phiên, replacement atomic, có thể resolve conflict và đạt E2E-10. |
| GAP | Generate coi committed là busy và đã trừ remaining, không sửa phiên xung đột đang giữ chỗ, thiếu preview replacement. A chưa đủ IMP-21. | Cần chốt movable, policy một proposal active, stale detection và decline. |
| Engine / DB | Tái dùng Generate, slot/validator, schema từ 07/08/12. | Chuẩn bị protected set và selected old versions, lưu mapping/diff. Exclude đúng phiên thay khỏi busy và remaining, giữ phiên không đổi. |
| Confirm | Giữ transaction hiện tại cộng FIX-03. | So base versions/eligibility, cancel đúng phiên cũ rồi ghi/confirm phiên mới atomically. Giữ COMPLETED và đã bắt đầu. |
| Chi phí | M sau cleanup, demo rõ. | XL, hồi quy cao, giá trị cao nếu giới hạn scope. |

**Khuyến nghị.** Dùng A làm mốc tích hợp rồi hoàn thành B với ít phiên tương lai bị ảnh hưởng và lấy input mới khi user yêu cầu. Ưu tiên giữ lịch không liên quan, hiển thị diff/lý do. Khi Confirm, nếu phiên thay đã bắt đầu, quyền thay đổi hoặc delta lỗi, trả stale/conflict và giữ lịch. Chọn input hợp lý để hỗ trợ soft constraint giữ lịch, tái sử dụng earliest-fit.

### 7.4 Notification và tác vụ định kỳ

| Event | Người nhận / đích mở | Dữ liệu và dedupe |
|---|---|---|
| GROUP_INVITED, GROUP_INVITE_REVOKED | Invitee → lời mời hoặc đã thu hồi | Invite + transition, Group metadata tối thiểu. |
| GROUP_INVITE_ACCEPTED, GROUP_INVITE_DECLINED | Leader/người mời còn quyền → invite list | Chốt recipient sau transfer, scope role lúc ghi. |
| TASK_ASSIGNED, ASSIGNMENT_ACCEPTED, ASSIGNMENT_DECLINED | Assignee → detail; Leader → history cho phản hồi | Mỗi transition một bản ghi. Reason chỉ đọc qua detail có quyền. |
| ASSIGNMENT_REVOKED, TASK_CANCELLED, TASK_COMPLETED | Assignee bị ảnh hưởng hoặc Leader với COMPLETE → history/detail | Cancel có thể gộp revoke trong cùng thông báo. Reopen/complete lần mới tạo event mới. |
| TASK_UPDATED, TASK_REOPENED | PENDING/ACCEPTED phù hợp → detail | No-op không event. Field names/snapshot tối thiểu, kiểm link khi mở. |
| DEADLINE_REMINDER, TASK_OVERDUE | Owner hoặc assignee hợp lệ → My Tasks | Một job, key theo loại/recipient/task/assignment/deadline revision, batch paging và dùng unique để retry an toàn. |
| SCHEDULE_CONFLICT, SCHEDULE_AFFECTED, RESCHEDULE_PROPOSAL | Chỉ chủ lịch → occurrence hoặc proposal | Resolve/recur độc lập readAt. Có thể dùng `SCHEDULE_PROPOSAL_READY`. Lỗi nhập chưa lưu và thiếu slot không tạo conflict durable. |

Ghi cùng transaction hoặc job transaction idempotent. Nếu tách asynchronous sau này, chỉ phát sau commit và cần durable retry/outbox. Dùng cùng service cho chuông, trang, badge. Pool SMTP tách riêng. Refetch badges khi mở/focus hoặc theo polling nhẹ.

### 7.5 Điều hướng và riêng tư

| Phương án | UX và chi phí |
|---|---|
| Chỉ Nhóm → Việc được giao | Đúng FE-3, chi phí thấp, khó tìm từ My Tasks. |
| Giữ FE-3 + lối tắt My Tasks và History | Khuyến nghị. Tái dùng store, link rõ loại việc, giảm tác động filter/route. |
| Tab Group Tasks trong My Tasks | Phù hợp nếu người dùng thường vào My Tasks, có thể render component dùng chung. Chi phí state/empty/filter/route, cần điều chỉnh FE-3. |
| Gộp personal và nhóm thành một list | Khác quyền/pagination/version, ảnh hưởng D15, hồi quy cao. |

Dashboard dùng công thức IMP-20, không đưa lịch/busy/raw reason hoặc PII ngoài quyền vào aggregate. Lưới BUSY tổng hợp được giữ, sửa nhãn để tránh hiểu nhầm “rảnh đã khai báo”. Link tham khảo đọc theo quyền Group Task, quyền mở web ngoài do dịch vụ ngoài quyết định.

## 8. Technical Impact Analysis

| Thành phần | Thay đổi cần thiết | Ràng buộc và dữ liệu cũ |
|---|---|---|
| DB/migration | Migration thêm type/eventKey, invitation, links, terminal/history metadata, nullable provenance, conflict occurrence và proposal replacement theo lát. | TV1 cấp số, thử Pg sạch/legacy, không sửa V1–15, không suy diễn actor/status/duration. Kiểm duplicate, role, index và invariant user/task/assignment. |
| Backend | Task-centric read/write, orchestration lifecycle, Notification writer và job. | Một transaction cho cập nhật xuyên module, xác định winner đồng thời, scope resource từ BE. Ghi metadata ngay từ lần đầu. |
| API | Capability invitation/notification/group task/history/dashboard/impact/reschedule, reuse status/revoke/generate/confirm theo version. | Giữ envelope thực tế. Snapshot/test/types theo TV1. Thay semantics route hiện có cần rollout BE/FE và thông báo rõ. |
| Frontend | Group Task detail/form, Inbox/Notification, History/Dashboard, Calendar conflict/diff. | GroupDialog/locale/timezone/error/state token+epoch, 403/stale và responsive. Giữ FE-3, thêm link. |
| Security | Active JWT và proof email, resource-level authorization, current deep link guard, DTO projection. | Former chỉ snapshot, Leader không thấy lịch riêng. URL validation và scope cache. |
| Engine | Giữ earliest-fit. Chuẩn bị eligibility, remaining, protected/replacement đúng. Tái dùng HC kiểm occurrence. | D14 giữ nguyên. HC-09 thêm ngoại lệ có chủ đích cho replacement được Confirm và cleanup mất hiệu lực. Test parity. |
| Notification | Persist/polling, key ổn định, reminder batch và conflict active/resolved. | Không remote calls trong transaction; recheck time/revision/eligibility, paging/index. |
| History | Lần giao, session provenance, event actor/cause và snapshot tối thiểu. | Legacy thiếu dữ liệu hiển thị unknown. Không resolve title mới cho former hoặc suy giờ làm. |
| Testing | Unit rules/clock, Controller integration, Pg thật, FE contract/state, E2E matrix. | Cố định clock, timezone, legacy data, concurrency barriers, retry, hồi quy permission/account switching và NFR đo được. |

## 9. Dependency Graph

Mũi tên là điều kiện tích hợp để nghiệm thu. UI có thể chuẩn bị bằng DTO đã chốt; điều này không phải gate nghiệp vụ.

```mermaid
flowchart TD
  F["FIX-01/02/03/04/05/07/08/09 · baseline và quyết định"]
  AUTH["IMP-10 · quyền"]
  NOT["IMP-02 · Notification"]
  INV["IMP-01 · Invitation"]
  TASK["IMP-03/09/14 · Group Task"]
  HD["IMP-08/17 · metadata"]
  LIFE["IMP-04/05/06/07 + FIX-06 · lifecycle"]
  IMPACT["IMP-11/12 · impact và update"]
  CONF["IMP-31 · xung đột"]
  HIST["IMP-17 · query/UI"]
  JOB["IMP-18/30 · deadline job"]
  DASH["IMP-20 · dashboard"]
  RES["IMP-21 · reschedule"]
  END["Kiểm thử tích hợp"]
  F --> AUTH
  AUTH --> NOT
  NOT --> INV
  AUTH --> INV
  AUTH --> TASK
  F --> HD
  HD --> LIFE
  TASK --> LIFE
  AUTH --> LIFE
  NOT --> LIFE
  TASK --> IMPACT
  LIFE --> IMPACT
  NOT --> IMPACT
  IMPACT --> CONF
  NOT --> CONF
  HD --> HIST
  LIFE --> HIST
  NOT --> JOB
  LIFE --> JOB
  TASK --> DASH
  HD --> DASH
  LIFE --> DASH
  F --> RES
  LIFE --> RES
  CONF --> RES
  INV --> END
  HIST --> END
  JOB --> END
  DASH --> END
  RES --> END
```

- **Critical path:** quyết định lifecycle + FIX-03 → quyền/Task/Assignment/metadata → cleanup → impact/conflict → replacement → E2E. Notification là nhánh đi song song nhưng phải sẵn trước khi producer đạt AC.
- **Gỡ vòng phụ thuộc.** IMP-07 nhận scope mất eligibility, IMP-12 phân loại, IMP-31 nhận kết quả và persist. Data history chốt trước IMP-08/04/06, query/UI IMP-17 sau. IMP-03/14 làm CRUD/detail trước, update notification qua gate IMP-11. IMP-31 không cần chờ toàn IMP-21 để hiển thị cảnh báo.
- **Song song.** Notification UI theo contract, Group Task detail/links, QA fixture và FIX-04/05. Review chung role DTO, legacy data và lock order. FIX-10 đưa vào hồi quy.


## 10. Prioritized Implementation Roadmap

| Thứ tự | Work Package | IMP/FIX | Lý do ưu tiên | Dependency | Có thể song song | Đầu ra demo |
|---|---|---|---|---|---|---|
| 0 | WP-0 Baseline, xác thực, ổn định lịch | IMP-10, FIX-01/02/04/05/07/08/09/10 | Giảm lỗi đang có và xác lập evidence gate | Chốt phần ưu tiên trước demo và quyền Auth | Thiết kế WP-1/2/3 | 6 luồng cũ qua Pg/browser, FixedEvent/zone/stale đúng |
| 1 | WP-1 Notification nền | IMP-02/10 | Một nguồn chung cho nhiều producer | FIX-02, type/event key/DTO | WP-2 Task, WP-3 metadata | Chuông/badge/read/list, sự kiện mẫu runtime từ một action đã tích hợp |
| 2 | WP-2 Group Invitation và Task detail | IMP-01/03/09/10/14 | Hai vertical slice user thấy ngay, phần lớn tái dùng module hiện có | 01 cần WP-1 để đủ AC; Task cần scoped API | WP-1 và WP-3 | Mời có consent, mở Group Task và links trước phản hồi |
| 3 | WP-3 Contract lifecycle, provenance và locking | IMP-07/08/10/17, FIX-03/06 | Phần dễ gây mất dữ liệu và regression nếu để cuối | Quyết định state/duration/cutover | UI WP-2, PG fixtures | Migrations additive, lock order và test hai hướng commit trên module thật |
| 4 | WP-4 Lifecycle và Calendar | IMP-04/05/06/07/08/17 | Hoàn thành vòng giao → thực hiện → kết thúc nhất quán | WP-1/2/3, OP-04/05/06/07/12 | Chuẩn bị WP-6 read UI | Giao lại cùng Task, complete/cancel/revoke, future slot được giải phóng, history giữ |
| 5 | WP-5 Update, impact và conflict | IMP-03/11/12/14/31 | Bảo đảm lịch chỉ đổi đúng quyền, nguyên nhân rõ | WP-1/2, nguồn và transaction WP-3/4 | WP-6 query/UI | Sửa deadline/FixedEvent tạo cảnh báo đúng owner, không dời lịch tự động |
| 6 | WP-6 History, deadline, Group Dashboard | IMP-17/18/20/30 | Đọc/nhắc dựa trên dữ liệu hợp lệ đã ghi | WP-1,2,3/4 theo lát, chính sách nhắc hạn | WP-5/7 UI | History có scope, reminders không trùng, thống kê đúng Task/assignee |
| 7 | WP-7 Reschedule và nghiệm thu P0 | IMP-21, FIX-05 phần proposal | Rủi ro lớn nhất, cần input/guard thật | WP-3/4/5, fix lịch FE | Các lát WP-6 và QA | Generate phần thiếu, sau đó preview diff và Confirm replacement atomic |

**Quick wins.** Render FixedEvent đang có, dùng account timezone đã có utility, refresh stale các action lịch, đổi nhãn khoảng bận và bộ lọc, nối lối tắt My Tasks, tận dụng description/estimatedDuration và POST `taskId`. Hiện Dashboard trong menu hoặc edit Group làm độc lập nếu TV1 ưu tiên. Giao lại sau decline ít rủi ro hơn giao lại sau đã thực hiện, nhưng vẫn cần guard/notification và AC liên quan trước tuyên bố hoàn tất IMP-05.

**Mốc ổn định.** M0 ổn định sáu luồng đã có. M1 Notification + consent + đọc việc nhóm có quyền, không phát hành mutation lifecycle dở dang. M2 lifecycle xuyên lịch, lịch sử nguồn và group task terminal rõ ràng. M3 cảnh báo + reminder/dashboard/history, preview CTA cơ bản nếu cần demo. M4 replacement có diff, toàn bộ AC/đo rollback/migration. Nếu thiếu thời gian trước 03/12 thì báo mốc cuối thực sự đạt và các IMP còn mở, giữ phân loại P0 cho toàn bộ kế hoạch cải tiến.

**Phối hợp bốn luồng.** (1) Auth/API/DB và quyết định scope/contract. (2) Group Task, Assignment, Invitation và các UI task. (3) Schedule/Calendar/impact/reschedule. (4) Notification/job/History/Dashboard cùng xác minh integration và E2E. Cả bốn chia review chéo theo file và quyền, không gán cá nhân. WP-3/4 cần người sở hữu Group/Assignment/Schedule cùng review lock/migration. Tổ chức contract trước và thin slice qua DB → BE → API → FE → test. Dùng dữ liệu test có bốn actor A/B/C/D trước khi kết nối production-like.

## 11. Detailed Work Packages

**Tiêu chuẩn chung cho mỗi WP.** Chốt OP liên quan, phạm vi PR và API; migration trên Pg sạch và dữ liệu cũ nếu có; cập nhật OpenAPI/generated types theo TV1; test unit/integration/Pg/FE tương ứng; lỗi 403/409/rollback có bằng chứng; E2E AC liên quan với SHA; không regression sáu luồng hiện có; docs trace/FR/BR/ERD theo thay đổi. Rollout theo DB additive → BE tương thích → FE → bật luồng mới. Nếu lỗi khi triển khai, giữ schema tương thích app cũ, rollback feature theo kế hoạch đã review, không xóa lịch sử để undo.

| Gói | Phạm vi DB/BE/FE và phần tái dùng | Ngoài phạm vi, rủi ro và giảm thiểu | AC/DoD và đầu ra |
|---|---|---|---|
| WP-0 | Auth guard và verify, reuse token/reset, có thể dùng lại token tables. FE lịch đọc đúng calendar response, dùng zoned-time và sửa stale flow. Doc readiness theo SHA. Tách công việc auth, calendar và evidence; baseline test fixtures trước tích hợp. | Ngoài WP gồm bulk auth rewrite và thay engine. Rủi ro legacy token/link, timezone/DST, UI mất draft. Giữ old user/contract theo policy, hai thiết bị có version và form diff. | FIX-01/02 proof, FIX-04/05 và FIX-09. Verify inline + task/calendar quyền nhất quán, 6 baseline E2E, UI 360px/keyboard. |
| WP-1 | V3 additive event key/type/index; `NotificationApi` persist + recipient query/mark và adapter cho producer. FE chuông/list/empty/loading/error/retry, stores account-scoped. Tái dùng enum/API client/dialog. Chuẩn bị UI theo contract song song. | Ngoài WP gồm SMTP/push/WebSocket. Rủi ro duplicate và deep link leak, tránh bằng unique key, same transaction và server permission. Producer thật để test slice. | AC-02, test dedupe/rollback, read-many/cross-user. Demo user nhận một item và unread đồng bộ khi reload. |
| WP-2a | DB Invitation + partial unique. BE tạo/list/revoke/accept/decline, tái dùng Group service/lock, giữ D16. FE form mời + inbox metadata tối thiểu và notif CTA. | Ngoài WP gồm tài khoản chưa đăng ký/SMTP lời mời/expiration nếu TV1 giữ đề xuất. Rủi ro direct-add bypass, expose pending data, role transfer. Rollout thay public direct add đồng bộ, kiểm gate và concurrency. | AC-01/E2E-01/02/18, legacy membership giữ. Demo khác quyền trước và sau Accept. |
| WP-2b | Group Task list/detail/create và versioned write capability. DB description reuse, link table nếu duyệt. BE projected DTO, FE Group Tasks + modal detail trước accept, dùng form cũ và deep link. Có thể viết cùng WP-2a, thống nhất permission. | Ngoài WP gồm Kanban, upload, preview ngoài, audit toàn bộ. Chưa bật sửa có ảnh hưởng khi chưa nối WP-5. Rủi ro private reason/URL; test scope và URL. | AC-03/09/14 phần đọc/tạo, AC-10 cho endpoints mới. Các AC update có thông báo nghiệm thu với WP-5. Demo Task chưa giao và người khác đọc được nhưng không sửa/schedule. |
| WP-3 | Additive provenance, lifecycle metadata/snapshots, command/query contracts, Pg lock order + guards. Reuse version V8/V10, D16/D17. Chuẩn bị test mod changes và legacy null. Lát infra có thể merge khi tương thích hành vi cũ và có gate. | Ngoài WP gồm xoá lịch cũ, trừ giờ tự động, rewrite engine. Rủi ro deadlock/cycle/legacy backfill; review deterministic lock acquisition, tập owner và commands. Lấy metadata từ lúc transition phát hành. | Proof Pg hai thứ tự, snapshot invariants, không resolve wrong assignment. Fixture completed và null provenance; chuẩn bị AC-07/08/17, chưa ghi DONE. |
| WP-4 | Group/Assignment/Task command Complete/Revoke/Cancel/Reassign/Leave, calendar invalidate, notification và history atomic. DB dùng WP-3; bổ sung action ghi Session COMPLETED theo OP. FE reason/actions riêng, refresh My Tasks/Calendar/Group Tasks, reuse FE-3 và submit guards. | Ngoài WP gồm time tracking, tự dời lịch, refactor toàn bộ module. Rủi ro ghost reservations/chồng Assignment; kiểm synchronized scope, terminal policy và giới hạn snapshots. | AC-04/05/06/07/08, E2E-04/06/07/08/11/17/18, demo slot trống + dữ liệu vẫn truy vết. Không rollout hủy hoặc thu hồi P0 trước cleanup. |
| WP-5 | Extend Task update/links normalized diff, shared impact qua validator, occurrence persistence và event producer. FE conflict banner/CTA/links owner, stale handling. FixedEvent/Availability/profile integration theo contract. Tái dùng ConflictCode và form. | Ngoài WP gồm replacement và notification mỗi lần nhập sai. Rủi ro cảnh báo giả hoặc lộ lịch cho Leader; exclude self, snapshot inputs, exact before/after và scope. | AC-11/12/31, kèm AC-03/14 update. E2E-09/11/14/19. Demo xung đột tồn tại, read độc lập, resolve và tái phát. |
| WP-6a | History query theo snapshot và timeline. Group dashboard aggregate Task/effective Assignment và attribution của event, reuse cards và paging. DB index theo query nếu cần. | Ngoài WP gồm analytics năng suất, role riêng tư tùy task. Rủi ro đếm trùng, snapshot leak, ambiguity legacy; fixture lặp và quyền test. | AC-17/20, E2E-15/16/17. Demo former chỉ history của mình và nhóm thấy tổng đúng sau reassign. |
| WP-6b | Job near/overdue dùng shared eligibility/Clock/Notification, index deadline nếu đo cần, FE link/label/badge. Có thể làm song song WP-6a. | Ngoài WP gồm tùy biến nhiều mốc theo cá nhân và đa kênh. Rủi ro job chạy nhiều lần, nhắc nhầm sau revoke, notification dồn. Recheck khi ghi, dedupe DB, batch ổn định. | AC-18/30, E2E-12/13, exact boundaries/restart/writers, demo hai loại event đúng một lần cho mỗi phiên deadline. |
| WP-7 | 7a CTA + generate phần thiếu. 7b persist replacement plan với base sessions/version, confirm all-or-none, protected inputs, FE diff và stale. Sửa unscheduled persistence hoặc derived output nhất quán. Cập nhật artifacts và đo từ M4. | Ngoài WP gồm optimizer mới, move lịch đã bắt đầu, auto-confirm, AI planning. Rủi ro cắt nhầm phiên/remaining/stale; key replacement owner & provenance, conflict atomic và diff trước confirm. | AC-21, E2E-05/10/11/20, legacy/first proposal/other devices, rollback. A là mốc riêng. Chỉ B với test đủ mới hoàn thành IMP-21. |

QA trong phase tích hợp dùng tập A Leader Group G, B/C member, D outsider/Leader Group H. Invite scope, before/after group membership; Task PENDING/ACCEPTED/terminal; Pg concurrency với cố định Clock và barrier sau lock thích hợp; resolver link scoped; Account zone khác browser; e2e notification badge nhiều thiết bị; mobile và bàn phím. Bộ AC-01…31 theo danh mục 19 và E2E-01…20 của v1.0 giữ nguyên trừ thay đổi được duyệt tại mục 14–15.

## 12. Proposed GitHub Issues & PR Strategy

Tên bên trái là **tiêu đề Issue đề xuất**, ID bên cạnh là tham chiếu kế hoạch. Số Issue và mã PW sau khi người thật tạo, không phải ID hiện hữu. Mỗi dòng gồm mục tiêu/việc kỹ thuật, phạm vi độc lập, dependency, đầu ra và test. Dùng cùng AC/DoD và ngoài phạm vi tương ứng ở mục 11. Cột Track đề nghị theo tiêu chí workflow nếu quy trình kích hoạt.

| Thứ tự / Issue đề xuất | IMP/FIX · module · Track · độ khó/rủi ro | Scope, dependency và điều kiện chấp nhận |
|---|---|---|
| 0a — Enforce active-account authentication | 10, FIX-02 · Auth/Security · A · M/HIGH | Guard JWT và token legacy, scope task/schedule/profile. Test validator/Controller, chỉ người hợp lệ đi tiếp. Độc lập với 0b, rebase nếu sửa cùng fixtures. |
| 0b — Bind initial credential to email proof | 10, FIX-01 · Auth/FE · A · L/HIGH | Verify/credential flow, migration nếu cần, route và email copy, compatible pending states. Test proof/rollback/202/single use và Mailpit tại QA. |
| 0c — Render Calendar inputs and recover stale proposal | FIX-04/05/07 · Schedule/FE · A · M/HIGH | Consume fixedEvents, account zone, stale refresh và bind version, reject lọc sai; chia FE timezone/render và stale nếu conflict. PG API contract giữ nguyên trừ proposal capability riêng. Test FE state + baseline 3.3/3.4/3.11. |
| 0d — Reconcile baseline and capture demo evidence | FIX-08/09/10 · QA/docs · B với docs, A nếu CI đổi · S/MEDIUM | Checklist đúng SHA, env Pg cô lập, link status, baseline test. Không gộp change CI tùy tiện. |
| 1 — Persist recipient-scoped in-app notifications | 02/10 · Notification · A · L/HIGH | V3 additive, persist/key/read APIs, bells/list. Sau 0a; BE contract/FE consumer tách nếu staging. Test auth/dedupe/rollback và unread. |
| 2a — Invite accounts and grant membership on acceptance | 01/10 · Group/Auth/FE · A · L/HIGH | Invitation transaction + D16/notification, remove direct-add path ở rollout; sau 1 để hoàn thành. AC-01 và two-actor tests. |
| 2b — Expose authorized Group Task list and detail | 03/09/10 · Task/Group/FE · A · M/HIGH | Projection/paging, create chưa giao và detail; guard cross-group, assignee thấy detail, task cá nhân không đổi. |
| 2c — Add ordered reference links to Group Tasks | 14/03 · Task/FE · A · M/MEDIUM | Additive links, validation/role/form read+write, sau 2b, AC-14 create/read. Update notifications ở 5b. |
| 3a — Capture lifecycle provenance and terminal history | 08/17 · DB/Task/Assignment/Schedule · A · L/HIGH | Nullable assignment/session metadata, model terminal actor/reason, migrate legacy sạch, sau OP-04/05/12; không chuyển status production data theo suy đoán. |
| 3b — Serialize Confirm and eligibility-changing writes | 07/10/FIX-03 · Schedule/Group/Assignment/Availability · A · XL/CRITICAL | Document/review order, Pg two-order tests có module thật, no-op code paths giữ invariant. Sau contract 3a/decisions, song song UI. |
| 4a — Complete, cancel or revoke with Calendar cleanup | 04/06/07/08/FIX-06 · Lifecycle/Schedule/FE · A · XL/CRITICAL | Chia nội bộ theo Complete và Cancel/Revoke/Leave khi có shared tx trước. Event/metadata/session complete/cleanup/notify đúng scope; sau 1/3a/3b. AC-04/06/07/08 và E2E-18 cho concurrency. |
| 4b — Reassign existing task without rewriting history | 05/17 · Assignment/Task/FE · A · M/HIGH | Reuse POST taskId, role/terminal guard/unique, preserve old rows/links, reset remaining được chốt. Sau 2b và 3b, hoàn chỉnh sau 4a đối với revoke. |
| 5a — Detect and resolve persisted schedule conflicts | 12/31 · Schedule/Calendar/Notification · A · L/HIGH | Classifier, occurrence, owner/private notification, rollback and resolve; sau 1/3/4a. Test reappear, fixed/availability edits và no self-conflict. |
| 5b — Edit assigned tasks and notify affected members | 03/11/14 · Group Task/Notification/FE · A · M/HIGH | Version patch/diff, changed field notifications, impact 5a cho deadline/duration, no-op test. Sau 1/2b/2c/5a ở rollout. |
| 6a — Show personal and Group assignment history | 17 · History/Task/Assignment/FE · A · L/HIGH | Read-only timeline/paging scoped query, former/soft-delete/reopen; sau 3a/4, test permissions. |
| 6b — Send deduplicated deadline reminders | 18/30 · Notification/Task · A · M/HIGH | Một job near/overdue, clock, DB key, recheck race; sau 1/4, test restart, reconcile. Không tùy biến channel. |
| 6c — Add scoped Group progress dashboard | 20 · Dashboard/Group/FE · A · M/MEDIUM | Aggregate by taskId, current member and completion attribution, after 2b/3a/4. AC-20, no-leak/empty/dedup. |
| 7a — Offer owner-triggered scheduling for affected work | 21 phần A · Schedule/FE · A · M/HIGH | CTA và Generate trên snapshot mới, hiện lý do thiếu thời gian, không overwrite âm thầm; sau 4/5. Mốc A, chưa đủ AC. |
| 7b — Confirm a versioned Schedule replacement proposal | 21 phần B · Schedule/DB/FE · A · XL/CRITICAL | Diff, exclude movable đúng, atomic replacement, stale/historical cases; sau 7a/3b/5a. AC-21 và E2E-10/11. |
| 7c — Verify P0 on a stable release candidate | 19 IMP/FIX-09 · Integration/QA · A · L/HIGH | Kiểm thử ứng viên phát hành theo SHA, migration/release tests, complete E2E-01…20 và regression baseline. Sau các lát, gom bằng chứng, không gộp tính năng mới. |

**Ranh giới PR.** Track A cho DB/API/security/scheduling/module integration. Ghép 18/30 vào một job, 03/09 read projection chung, 12/31 dùng classifier + occurrence. Không merge rename/reformat toàn module cùng feature. Chia auth proof/validator, nền notification/producer, permission read/write, metadata/implementation lifecycle và CTA/replace. Giữ các commit độc lập chạy được và rollout không mở behavior sai giữa hai PR. TV1 điều phối numbering migration và duyệt contract cùng consumer trước snapshot. Theo Git Flow dùng `feature/...`, `fix/...`, `test/...`, `docs/...` từ `develop`; PR Conventional Commits và ma trận review. Khi workflow được kích hoạt, dùng WBS → PW ID, plan revision/Track, peer/Codex theo quy trình, CI trên đúng head/base và thao tác người thật theo vai trò. [Git Flow](05_GIT_PR_PLAN.md) · [Workflow](../ai/WORKFLOW.md) · [Task template](../ai/templates/TASK_TEMPLATE.md)

**Điểm dễ xung đột.** `AssignmentServiceImpl` (04/05/06/07/10/11), `GroupServiceImpl` (invite/leave), `ScheduleService` và `ConstraintValidator` (03/05/07/12/21), `TaskService/TaskApi` (03/09/11/20), `router.tsx` và `nav.ts`, OpenAPI snapshot và schema generated. Mỗi file nhạy cảm có một tích hợp owner khi lên kế hoạch; reviewers đại diện cả producer và consumer. Migration cấp số theo thứ tự merge. Contract-first cho FE song song, review role/query dù có mock. Đóng WP khi xác minh đã ghép, không suy từ trạng thái Issue/PR.

## 13. Risk Register

| Risk | Rủi ro | IMP/FIX | Ảnh hưởng / khả năng | Giảm thiểu |
|---|---|---|---|---|
| R-01 | Confirm phiên đã chốt của task mất hiệu lực | 04/06/07/12/21, FIX-03 | CRITICAL / cao trong phát triển tích hợp | Chốt owner lock/revision + consistent writer, Pg two-order và rollback, publish cùng lifecycle. |
| R-02 | Khe hở đăng ký hoặc JWT tài khoản đã tắt | 01/10, FIX-01/02 | HIGH / phụ thuộc môi trường public | Proof-before-credential activation và fail-closed, regression legacy, gate trước mở user thật. |
| R-03 | Deadlock khi thêm lock giữa Group, Assign và Schedule | 07/10/21 | CRITICAL / vừa | Global order, sorted multi-user, recheck set, tests với timeout và cả lock wait. |
| R-04 | Backfill gán sai phiên/actor, mất lịch sử | 08/17/20 | HIGH / cao nếu suy diễn | Nullable provenance, snapshot sự kiện kể từ cutover, fixture legacy, review loại bằng chứng. |
| R-05 | Lộ dữ liệu task, calendar hoặc reason qua DTO/links | 01/02/09/10/14/17/20/31 | HIGH / vừa | Projection theo vai, resource guards cho count/single paths, test former/outsider/cross-group. |
| R-06 | Notify trùng, chưa commit hoặc nhắc sai assignee cũ | 02/04/11/18/30/31 | HIGH / vừa | Atomic persist, unique key, recheck deadline/reset/version, idempotency và tests. |
| R-07 | Thiếu giờ do remaining trừ sai hoặc lịch mới xóa lịch khác | 05/07/08/12/21 | CRITICAL / vừa | Lần giao/slot replacement sở hữu rõ, proof theo IDs/versions, scope giới hạn và preserve all other sessions. |
| R-08 | Mất consent vì API cũ thêm trực tiếp, bỏ lỡ pending | 01/10 | HIGH / vừa | Rà mọi entry point, rollout BE/FE đồng bộ, pending legacy không giả lập, UI có fallback inbox. |
| R-09 | FE stale dữ liệu hoặc sai timezone/DST | 03/07/12/18/21/31, FIX-04/05 | HIGH / cao | Account zone utility, bind version và scope state, kiểm accessibility/mobile, cross-tab refresh. |
| R-10 | Dashboard double count hoặc hiển thị giả về năng suất | 20/17 | MEDIUM / vừa | Aggregate theo Task, effective projection, completion attribution, fixture 5 Task và 3 Assign. |
| R-11 | Widget/backend chưa tương thích do đổi contract hoặc migration | Tất cả, FIX-09 | HIGH / vừa | TV1 cấp số/snapshot, compatibility migration fixtures, generated types, review head/base. |
| R-12 | Phạm vi P0 mới vượt năng lực trước deadline | Tất cả | HIGH / cao nếu dồn một release | Milestone M0–M4, bảo vệ 6 luồng, đánh giá capacity thật, không khai báo hoàn thành dựa tên PR. |
| R-13 | Lệch NFR do group fan-out, job / history unbounded | 09/12/17/18/20/30 | MEDIUM / vừa | Paging, batch và index theo truy vấn, measured EXPLAIN/bench trên fixture, giữ lock ngắn. |


## 14. Requirements v1.1 Proposed Changes

Mục tiêu của 19 IMP giữ ở P0. Cột cuối cho biết thay đổi nào cần TV1 xác nhận trước khi lập trình. Biên soạn dưới đây là đề xuất cho v1.1. Tài liệu v1.0 vẫn là nguồn đối chiếu.

| IMP | Mục/BR/AC hiện tại | Vấn đề | Đề xuất v1.1 | Lý do và ảnh hưởng | Cần phê duyệt |
|---|---|---|---|---|---|
| 01 | mục 4, AC-01 | Repo add-member trực tiếp, ownership lời mời sau transfer chưa rõ | UPDATE. Nêu cắt đường bypass, chỉ account đủ điều kiện, policy transfer/revoke, lỗi accept lặp và dữ liệu cũ | Tác động API/BE/FE migration, D16 giữ | Có, OP-02/14 và transfer |
| 02 | mục 4, mục 5.1–5.2 | V3 đã có readAt/type, thiếu key; v1.0 giả định envelope khác | UPDATE/SIMPLIFY. Reuse V3, eventKey theo người nhận và sự kiện, same DB transaction, polling, reuse envelope, stale link fallback | Giảm infra và đa nguồn, mở rộng schema có kiểm | Có, event types và contract |
| 03 | mục 4/AC-03 | Form tạo đã có description/duration, Knowledge dùng giới hạn khác | UPDATE. Ghi đúng gap về read/detail/edit. Giữ title 255, duration dương, optional deadline theo repo, làm rõ description null/trim/newline | Tái dùng schema, tránh regression personal/AI | Có cho giới hạn mới |
| 04 | mục 3.3/AC-04 | D17 hiện assignee reopen tự do; v1.0 thêm Leader reopen và Completion metadata | NEED_DECISION/EXTEND. Ghi transition và quyền, history, rõ hoàn thành Task không hoàn thành Session | Đổi semantics D17 có phê duyệt, giữ FE-3 và retry | Có, OP-04/06/12 |
| 05 | AC-05 | “Có thể nhập lý do” trái V8 và demo. Repo đã hỗ trợ taskId | UPDATE. Lý do decline bắt buộc, guard terminal/role/duplicate. Giữ Task ID, liên kết, record cũ và no-assignment state | Tái dùng FE/API, tránh migration nới V8 ngoài ý muốn | Xác nhận wording và OP-05/14, không hỏi lại BR-04 |
| 06 | AC-06 | Cancel/Revoke độc lập, thiếu winner khi Complete tới trước; reason breaking | CLARIFY/UPDATE. Chốt scope terminal, trạng thái lần giao, reason, metadata và kế hoạch client cũ | Hợp đồng write + lịch và history nhất quán | Có, OP-04/05/06/07/08 |
| 07 | mục 3.3/AC-07 | D18 cho assignment cũ hiện lại; policy past/ongoing và đề xuất hỗn hợp chưa chốt | EXTEND/NEED_DECISION. Vô hiệu cả proposal; bảng future/active/past/completed, hai thứ tự đồng thời, cancel membership-ended nếu chốt | Thay D18 có chủ đích, DB/Calendar/privacy | Có, OP-04/05/13 và thay D18 |
| 08 | AC-08 | Enum COMPLETED chưa có action ghi, legacy không rõ assignment | EXTEND. Nguồn bằng chứng COMPLETED, provenance theo assignment, nhãn duration, test same-user retry và không backfill giả | Cần state/permission mới nhỏ để ứng dụng tự tạo AC data | Có, OP-05/12 và action complete |
| 09 | AC-09 | Leader assignment list không thay Group Task, quyền read-only khác nhau | KEEP/CLARIFY. List/detail của member, reason ngoài scope, D15/FE-3 và không schedule Task người khác | Mở read projection và user journey | Có với contract, giữ D15/FE-3 |
| 10 | mục 4/AC-10 | Thiếu active JWT chung, quyền giữa check/write, fallback after leave | EXTEND. Matrix mục 7 cho list/detail/count/mutation/link, role/ownership trong transaction, data tối thiểu | Cần regression security cho mỗi IMP | Có, auth/matrix và visibility |
| 11 | AC-11 | Thay đổi lớn và pending đã đọc bản cũ chưa rõ | CLARIFY. Normalize/diff, one event, re-read detail theo version, trigger validate chỉ field liên quan | Tránh spam, không tăng thao tác không cần | Có, OP-10 |
| 12 | mục 4/AC-12 | Knowledge SLOT/minimum chưa dùng, kiểm HC-05 cho lịch sử sai ngữ cảnh, self-overlap | UPDATE. HC hiện hành, exclude self, priority/duration thiếu không tự tạo conflict, ưu tiên identity của affected session | Tái dùng validator, phân loại giúp user hiểu | Có, BR-07/OP-13 |
| 14 | mục 4/AC-14 | Chưa có schema hoặc giới hạn chốt | KEEP/CLARIFY. Ordered links theo Task, http(s) absolute, no userinfo/server fetch, validate cạnh quyền, an toàn mở tab | Migration additive, giữ links qua reassign, notify khi đổi | Có, OP-08/schema |
| 17 | AC-17 | Snapshot/attribution thay đổi, quyền former | EXTEND. Legacy unknown, retained reason scoped, snapshots/terminal events theo lần giao; route after leave tách | Cần thu metadata ngay từ rollout | Có, OP-07/12 |
| 18 | AC-18 | “Phiên deadline” chưa định danh, cadence và exact boundary | CLARIFY. Revision chỉ khi deadline đổi, key có assignment và type, Clock/grace policy, recheck khi ghi | Job bền trước retry/restart, timezone chuẩn | Có, OP-03 |
| 20 | AC-20 | “Số đã hoàn thành theo member” cần actor, historical unknown | KEEP/EXTEND. Công thức tổng và tỷ lệ mẫu, owner attribution từ completion, tải ước tính là active Task | Không cộng trùng, bảo vệ privacy | Có, OP-11 |
| 21 | mục 4/AC-21/E2E-10 | V1.0 vừa nói Generate vừa nói replace phiên protected. A thiếu diff/replace | CLARIFY/EXTEND. 2 mốc A/B, B là đích; movable explicit + version, replace atomic, no job override, lý do unscheduled durable | Giữ engine, boundary HC-09 sửa có chủ đích | Có, OP-09/13 |
| 30 | AC-30 | Catch-up khi downtime và dữ liệu trước cutover chưa rõ | CLARIFY. Shared job IMP-18, overdue là derived badge, policy backlog và đổi deadline | Dedupe không mất lịch sử, tránh mở app thấy hàng loạt thông báo | Có, OP-03 |
| 31 | AC-31 | Warning tạm và active/resolved chưa phân biệt, recurrence | EXTEND. Occurrence durable cho conflict thật, key active, resolve/recur, chỉ chủ lịch; sửa form chưa submit không event | Dedupe đúng và deep link phù hợp | Có, OP-13 |

**Chỉnh chung.** mục 2 Dependency biểu thị phối hợp, thay vòng logic bằng mục 9. mục 5.2 nêu `/api/v1`, `success/code/message/data/timestamp`, `data.conflicts` và validation fields trong `data`. mục 5.3 thêm invariant Pg và chính sách role transfer/cutover. mục 6–7 tách mốc có thể demo, AC với concurrency hai thứ tự, lifecycle Session COMPLETED có nguồn, permission sau tái gia nhập/revoke, limit kiểm bằng fixture. mục 8 link quyết định hiện có và không gắn trạng thái đã chốt cho đề xuất mới.

## 15. Open Decisions

Đánh số đầy đủ để đối chiếu v1.0. “Chốt trước” là gate của gói phụ thuộc. P0-OP-01 đã có điều kiện kỹ thuật và quyết định repo BR-04. Những OP khác có thể có một phần được bảo toàn theo D16/D17/D18 nhưng chưa được dùng để suy ra phần còn mở.

| Mã | Vấn đề và baseline | Phương án, so sánh và khuyến nghị | Tác động và chốt trước |
|---|---|---|---|
| P0-OP-01 | Một hay nhiều assignee. [V8](../../Code/backend/src/main/resources/db/migration/V8__create_task_assignments_table.sql#L35) và BR-04 unique active theo task. | **Đã có baseline. Giữ một PENDING/ACCEPTED.** Nhiều người đòi đổi constraints, duration, dashboard, revoke và quyền. Không mở lại quyết định nếu phạm vi vẫn như v1.0. | Chuyển câu hỏi thành invariant. Decision mới chỉ nếu nhóm muốn đổi sản phẩm. |
| P0-OP-02 | Email lookup và membership activate có sẵn. Invite tồn tại, hết hạn, transfer chưa có. | Chỉ tài khoản hiện hữu active và đã xác minh theo Auth, mời in-app, không hết hạn tự động, Leader thu hồi, unique pending/rate. Expiry thêm job/state; invite ngoài app thêm delivery/identity. Ưu tiên invalidate khi người mời mất thẩm quyền nếu nhóm muốn mọi action pending gắn current Leader. | UX ít thao tác, không cấp quyền sớm. Chốt trước schema/contract 2a, gồm xử lý pending khi transfer. |
| P0-OP-03 | Dashboard 24h là chỉ số cá nhân, không có job. | 24h, cadence đề xuất 10 phút, near `0<delta≤24h`, overdue `deadline<now`; cutover backlog có cửa sổ/giới hạn rõ. Event-driven only khó cover mốc qua hạn, nhiều config cá nhân tăng test. | Chốt trước job WP-6b. Giữ Clock/UTC cho điều kiện, account timezone cho nhãn. |
| P0-OP-04 | V10 enum, lịch chốt được bảo vệ, chưa cleanup. | Future → CANCELLED, ongoing → mất hiệu lực và giữ mốc gốc/cause, past giữ CONFIRMED lịch sử chưa thực hiện; giữ COMPLETED. Giữ ongoing đến hết dễ hiểu hơn nhưng còn chặn slot. Không tự chuyển COMPLETED. | Bất đồng về ongoing và history cần chốt trước WP-3/4, test exact boundary. |
| P0-OP-05 | Remaining theo user/task, thiếu lần giao. | Leader nhập/xác nhận baseline còn lại và trạng thái mới TODO khi giao lại sau revoke có tiến độ. Có thể dùng estimate gốc làm default rõ ràng. Dùng budget per-assignment. Tự trừ giờ cũ rẻ nhưng sai nghịch lý cùng task/người mới. | Chốt trước schema provenance/remaining và reassign. B có lịch sử, C nhìn phần phải làm. |
| P0-OP-06 | D17 assignee ACTIVE/ACCEPTED đổi tự do 3 status, Leader chưa có status path. | Giữ assignee hoàn thành, không cho Leader hoàn thành thay theo mặc định. Leader reopen có reason và event nếu assignment hợp lệ. Giữ free reopen của assignee giảm friction nhưng cần quy tắc event mới. | Chốt trước WP-4, ghi rõ có bỏ quyền reopen hiện tại hay không, migration API/FE nếu có. |
| P0-OP-07 | V8 decline reason bắt buộc. D18 ẩn list khi leave. | Giữ decline bắt buộc, thêm reason revoke/cancel, chỉ Leader hiện tại và người gắn lần giao xem. Former xem snapshot cá nhân, không xem description/links mới. Public reason đơn giản hóa UI nhưng lộ thông tin không cần. | Chốt field-level DTO, key/link và retention trước WP-3/6. |
| P0-OP-08 | Repo title 255, không có max description/reason/url theo v1.0. | Giữ validation hiện hành cho title/duration/deadline. Đề xuất description 5.000, reason 1.000, tối đa 10 links, 2.048 chars/URL, label 120. Chuẩn hóa đơn vị ký tự BE/FE, báo lỗi từng field. Không truncate legacy. | Chốt trước contract write WP-2/4, Unicode và legacy tests. |
| P0-OP-09 | Một active draft, Generate có thể thay bản trước, chưa reschedule. | Auto detect + CTA. User yêu cầu draft mới, hỏi rõ nếu thay draft đang active. Auto-create có thể làm mất work-in-progress. A rồi B, không tự confirm. | Chốt trước thiết kế WP-5/7. Ảnh hưởng proposal discovery và old/new snapshots. |
| P0-OP-10 | Không có edit Group Task, chưa có `assignment` ack revision. | Giữ ACCEPTED cho sửa thông thường, notify/recheck. Với PENDING, refresh nội dung và yêu cầu người dùng đọc bản mới khi version đổi. Thay người dùng revoke/reassign. Nếu thay nghĩa vụ lớn cần accept lại, chốt điều kiện/action riêng trước khi mở khả năng đó. | Chốt trước rollout WP-5. Balance ít thao tác với consent, update version và policy nháp. |
| P0-OP-11 | Personal dashboard đếm taskId và completed/total, chưa Group. | Group tổng gồm CANCELLED riêng, ratio loại CANCELLED, 0 denominator có nhãn; workloads chỉ active. Completion theo actor lúc event. Ẩn/chú thích attribution unknown, không đổi contract personal tỷ lệ. | Chốt trước WP-6a, test mẫu 25% và multi-assignment. |
| P0-OP-12 | Assignment timestamps có, thiếu current/terminal history và Session assignmentId. | Snapshot tối thiểu ở kết thúc + event complete/reopen khi cần. Legacy chỉ phục hồi có chứng cứ, phần thiếu ghi unknown. Log all changes chi phí cao; suy từ updatedAt sai. | Chốt trước WP-3, thiết kế read later. |
| P0-OP-13 | Confirm revalidation và 1 PROPOSED/user, chưa occurrence. | Khi mất eligibility hủy toàn batch bị ảnh hưởng. Nguồn đổi nhưng còn hợp lệ giữ, bản không hợp lệ đánh stale và revalidate lúc confirm. Resolve occurrence khi conflict thật hết, tái phát mới. Partial apply có nguy cơ user chốt một phần ngoài mong đợi. | Chốt trước WP-3/5/7. Giữ HC-09 với ngoại lệ đã thỏa thuận. |
| P0-OP-14 | V8 cho assignment mới sau DECLINED mặc định, invite chưa có. | Cho Leader mời/giao lại có chủ đích sau DECLINED/REVOKED, không pending trùng, có cooldown/rate nếu cần. Cấm vĩnh viễn dễ gây bí khi đã thống nhất lại. | Chốt định lượng chống spam trước WP-2a/4b; giữ lịch sử lần cũ. |

**Quyết định bổ sung có tác động đến AC.**

- **Membership cutover.** Chọn supersede read-time resurrection của D18 hay giữ lần giao hiện hành. Khuyến nghị terminate ở leave/remove, không tự khôi phục, cần chính sách cho row cũ đang chiếm V8. Chốt trước WP-3.
- **Ghi nhận Session COMPLETED.** Chọn action nhỏ có owner và thời điểm hoàn thành hợp lệ, hoặc cung cấp nguồn dữ liệu thực khác. Nếu chỉ dựa enum/test fixture, chưa có hành trình sản phẩm tạo được AC-08. Chốt quyền có thể ghi nhận sau khi Task/Assignment kết thúc và thời điểm trạng thái được khóa.
- **Planning hours.** Khuyến nghị BR-07 dùng cho hiển thị, đổi checklist/copy. Giới hạn engine nếu thực sự là mục tiêu mới cần test cả Generate/Edit/Confirm, thay BR. Chốt trước FIX-07.
- **Lối vào My Tasks và thông báo.** Giữ FE-3, thêm link và History; xác nhận semantics unread/read-all, copy không chứa lý do nhạy cảm. Chốt trước WP-1/6.
- **Phạm vi release hiện tại.** Xác nhận mốc nào được nhắm tới trước 03/12 và người có quyền chạy/ghi bằng chứng. Phân biệt v1.0 P0 mới với WBS P1 cũ ND-01; việc ưu tiên sản phẩm đã xác nhận không tự thay đổi release gate.

## 16. Verification Report

| Kiểm | Đã thực hiện | Kết quả và giới hạn |
|---|---|---|
| Git baseline | `git --no-optional-locks status --porcelain=v1 --branch`, `git rev-parse HEAD origin/develop`, `git for-each-ref`, `git log` và `git ls-tree` đọc local | SHA `fe2668658f2c78096b0599b6a59b876fa5f35270`, working tree ban đầu sạch. Ref local chỉ phản ánh lần cập nhật trước của workspace. |
| Audit tài liệu | `Get-Content -Encoding UTF8` cho P0 v1.0 toàn bộ, yêu cầu dán, quy định và tài liệu repo. Trích văn bản thiết kế Word chỉ đọc bằng Python `-B` + ZIP/XML, xem ERD local. | Đã đối chiếu 19 IMP, AC, 14 OP, thiết kế HC/BR, migrations, OpenAPI, demo và decision logs. Knowledge/Handover được v1.0 viện dẫn không có trong danh mục repo đã kiểm. |
| Source / contract | `rg`, `rg --files`, `Get-Content` để nối Controller–Service–repo/DTO và FE. Đếm methods trong OpenAPI bằng Python `-B`. | 33 path/47 operation, V1–V15, auth/role/status/eligibility/read-path/gap theo mục 2–6. Interleaving và hệ quả bảo mật được suy luận từ mã, chưa chạy tái hiện. |
| Backend build/H2/Pg | NOT_RUN | Quy định PlanWise yêu cầu chỉ đọc, các lệnh tạo build/cache và Pg containers chưa chạy. Repo `PROJECT_STATE.md` ghi một lần cũ `e8af5e9` 630 H2 và 201 Pg, không phải kết quả trên HEAD. Test source có logic hiện hành; chạy đúng SHA sau khi được giao môi trường cô lập. |
| FE lint/typecheck/build/check | NOT_RUN | CI định nghĩa lint/build, local scripts `check:api-client`, `check:theme`. Không mượn kết quả cũ làm chứng cứ. IDE Problems không có nguồn kiểm trực tiếp. |
| Browser/E2E/SMTP/Gemini | NOT_RUN | Không tác động dịch vụ đang chạy hay cơ sở dữ liệu người dùng. Chưa kiểm browser, SMTP/Gmail/Mailpit, LLM live, performance, accessibility hoặc NFR. Bảng lần chạy E2E hiện trong repo trống. |
| GitHub / môi trường | UNVERIFIED | Không fetch/mạng, không kiểm issue/PR status, branch rules, deploy, prod schema/data, activation A1–A8. Dẫn PR số chỉ từ Git log hoặc bảng evidence đã được ghi. |
| Phạm vi ghi | Một bản báo cáo mới trong `docs/plan/` theo yêu cầu | Không sửa P0 v1.0, code, migration, API snapshot, checklist, environment hay chỉ dẫn repo. Không tạo Issue/PR/commit. |

**Kiểm thử đề xuất cho phiên thực thi.** Người được giao sử dụng JDK/Node theo repo, xác nhận working tree/head và DB test tách biệt. Chạy `gradlew.bat build`, `gradlew.bat pgTest` từ backend trên Windows hoặc wrapper tương đương. Frontend dùng `npm ci`, `npm run lint`, `npm run build`, scripts `check:api-client` và `check:theme`. Mỗi test phải ghi SHA, giả lập clock/env dùng, kết quả và dữ liệu legacy ở fixture. Kiểm SMTP/Gemini bằng môi trường có quyền, log trạng thái và loại lỗi mà không lộ thông tin nhạy cảm. Mọi E2E ghi từng bước và run riêng. Kiểm riêng NFR theo mục tiêu đã công bố, không gắn PASS trước khi có số đo. [Source test Engine](../../Code/backend/src/test/java/group16/webapp/modules/schedule/engine/SchedulingEngineTest.java) · [Source contract tests](../../Code/backend/src/test/java/group16/webapp/config/OpenApiContractTests.java) · [CI](../../.github/workflows/ci.yml) · [Kịch bản E2E](../e2e/demo-flows.md) · [Bằng chứng cũ](../PROJECT_STATE.md#L64)

## 17. Final Recommendation

1. **Nền tảng đủ.** Phát triển tiếp trong stack hiện có, dùng Task/Assignment độc lập và engine xác định.
2. **Chưa có IMP DONE.** IMP-03/04/05/06/10/12 gần nhất về code đã có, nhưng mỗi mục còn AC liên module hoặc chưa có kết quả xác minh.
3. **Có thể chuẩn bị sớm.** FIX-04/05, contract Notification, DTO read-only Group Task, dữ liệu test Pg và UX lối vào My Tasks. Triển khai thực hiện sau phê duyệt gói tương ứng.
4. **Tái sử dụng tốt nhất.** 03 description, 04 status/version D17 và FE-3, 05 POST taskId/V8, 06 revoke, 12 HC/FixedEvent, 20 Dashboard và 21 Engine/Proposal.
5. **Thiếu nền tảng.** Notification bền vững, Invitation, provenance/History, atomic lifecycle-to-schedule, deadline job và lịch thay thế có diff.
6. **Rủi ro cao nhất.** 07/08/21, cùng quyền 10 qua lifecycle. Lỗi chính ở lock order, state/provenance và remaining, chưa có lý do viết lại engine.
7. **Sửa trước.** FIX-02 là gate bảo mật, FIX-01 trước đăng ký công khai, FIX-04/05 và evidence FIX-09 trước demo, FIX-03/06 trước release mutation lifecycle.
8. **Làm chung.** 03/09/14, 04/06/07/08 và metadata 17, 11/12/31, 18/30. WP-2a dùng kết quả Notification nhưng không phụ thuộc replacement.
9. **Cần làm rõ tính thực tế.** Đo giờ làm khi chưa có nguồn dữ liệu, tự dời nhiều phiên và tự tạo draft thay người dùng làm tăng rủi ro. Chốt A/B thay scope rộng và giữ chủ lịch quyết định.
10. **Phương án đơn giản.** Invite in-app nội bộ, persist notification cùng transaction và polling, timeline sự kiện tối thiểu, links riêng có validation, reschedule bằng subset rõ. Phương án A là mốc, B cần để đáp ứng đầy đủ.
11. **Cập nhật v1.1.** Giữ BR-04/D15/D16/FE-3, làm rõ thay đổi D17/D18/HC-09, code contract thực tế, reason bắt buộc, timezone/BR-07, state/session/version/legacy theo mục 14.
12. **Thứ tự.** WP-0 song song chuẩn bị WP-1/2/3 → WP-4 → WP-5 và WP-6 → WP-7 → QA trên RC. Mốc M0–M4 để báo tiến độ.
13. **Bước ngay sau audit.** TV1 chốt phạm vi RC và các OP của WP-0/1/2/3, mở gói xác minh baseline với quyền phù hợp và review transaction design bằng kịch bản Pg. Một gói auth và một gói calendar FE có thể tiến hành song song sau duyệt.
14. **Điểm cần xác nhận.** Ưu tiên OP-02/04/05/06/07/08/09/12/13, kết thúc Assignment khi rời nhóm, nguồn Session COMPLETED và planning hours. OP-03/10/11/14 đặt gate cho gói phụ thuộc, OP-01 đã có bằng chứng và giữ.
