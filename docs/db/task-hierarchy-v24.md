# Runbook: V24 task hierarchy (PR-T02) — backup gate R0–R7

Người chạy: TV1, trước khi merge `develop` → `main` có chứa V24 (deploy tự động: push `main` → image `:latest` → EC2 restart → Flyway chạy V24 khi app khởi động). File này chỉ có placeholder `<...>`; **không ghi id, mật khẩu, host hay dữ liệu thật vào repo**. File backup để **ngoài repo**.

V24 (`V24__task_hierarchy.sql`, thiết kế v4, TV1 2026-12-09):
- Thêm cột `tasks.parent_task_id BIGINT NULL` + FK `fk_tasks_parent` (NO ACTION, không cascade) + CHECK `ck_tasks_parent_not_self` + index `idx_tasks_parent` (mọi dòng có cha, kể cả đã xóa mềm, để kiểm tra FK cũng dùng được).
- Thay CHECK `ck_assignment_history_event_type`: thêm `TASK_BECAME_PARENT` (Q14), giữ nguyên 10 giá trị cũ.
- `SET LOCAL lock_timeout = '5s'`: nếu không lấy được lock trên `tasks`/`assignment_history` trong 5 s, migration lỗi và rollback sạch (Flyway chạy cả file trong một transaction), app không lên. Không làm hỏng dữ liệu.
- Mọi task hiện có thành task gốc (`parent_task_id = NULL`). Không backfill, không đổi dữ liệu cũ.

## Điều kiện merge vào `main`

Chỉ merge khi **R1–R5 đều đạt** và **backup R1 được tạo không quá 60 phút trước lúc merge** (X = 60, TV1 2026-12-09). Quá 60 phút → làm lại R1–R3 trước khi merge.

## Các bước

| Bước | Việc | Xong khi |
|---|---|---|
| R0 | Báo trong Software Group thời điểm deploy; CI của PR release xanh (`test`, `pg`, `gitflow-check`). Ghi lại commit SHA sẽ merge | Có thông báo + SHA |
| R1 | Backup DB production bằng `pg_dump -Fc` trên một snapshot đã export, đếm số dòng 6 bảng trên **cùng snapshot** đó (R1 bên dưới); ghi giờ bắt đầu/kết thúc | File `.dump` khác rỗng, `pg_dump` exit 0, có bảng đếm của snapshot |
| R2 | `pg_restore --list <file>` | Liệt kê được, có `TABLE DATA` của các bảng chính |
| R3 | Restore vào DB tạm `<scratch_db>` và so số dòng (R3 bên dưới) | `pg_restore` exit 0 (không lỗi nào) **và** số dòng 6 bảng trên `<scratch_db>` **bằng đúng** bảng đếm của R1 |
| R4 | Diễn tập: chạy jar/image bản release trỏ vào `<scratch_db>` với `APP_REMINDERS_ENABLED=false` (không để job nhắc hạn ghi thông báo vào bản sao; buổi diễn tập chỉ áp Flyway V24), rồi chạy R6 trên `<scratch_db>` | App lên; `flyway_schema_history` có V24 `success = true`; kiểm tra R6 đạt |
| R5 | Ngay trước merge: đóng các phiên psql có ghi dữ liệu vào production; không có job thủ công nào đang chạy; gắn tag cho image đang chạy trên EC2 để còn đường rollback app (R5 bên dưới) | Không còn phiên ghi ngoài app; `docker images` trên EC2 có tag `planwise-api:pre-v1.1.0` |
| R6 | Merge → deploy. Sau khi app lên: chạy các truy vấn R6 trên production | Như R4 |
| R7 | Ghi kết quả (giờ backup, giờ merge, kết quả R2–R6, không có dữ liệu thật) vào `docs/PROJECT_STATE.md`. Xóa `<scratch_db>`; giữ file backup ngoài repo tối thiểu tới release kế tiếp | Có ghi nhận |

### R1: backup trên snapshot đã export
Terminal A (psql vào production), giữ transaction mở cho tới khi `pg_dump` xong:
```sql
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT pg_export_snapshot();   -- ghi lại <snapshot_id>; lệnh đầu tiên nên chính là snapshot của transaction
-- chạy truy vấn đếm (R3) ngay trong transaction này, lưu kết quả ra ngoài repo
```
Terminal B:
```bash
pg_dump -Fc --snapshot='<snapshot_id>' -h <host> -p <port> -U <user> -d <db> -f '<ngoài-repo>/planwise_pre_v24_<yyyymmdd_hhmm>.dump'
```
File `-Fc` vẫn giữ thông tin owner (`pg_dump` bỏ qua `--no-owner` với định dạng archive); khi restore, kể cả restore thật để khôi phục, luôn chạy `pg_restore --no-owner` như ở R3. Khi `pg_dump` exit 0: `COMMIT;` ở terminal A. Bảng đếm và file dump cùng thấy một trạng thái dữ liệu, nên ghi mới của người dùng trong lúc backup không làm lệch R3.
Mật khẩu qua `PGPASSWORD`/`.pgpass` trên máy chạy lệnh; không ghi vào lịch sử shell hay repo.

### R2: kiểm tra file
```bash
pg_restore --list '<file>' | grep -E "TABLE DATA public (users|tasks|task_assignments|assignment_history|schedule_sessions|schedule_proposals) "
```

### R3: restore thử và so số dòng
```bash
createdb -h <scratch_host> -U <user> <scratch_db>
pg_restore --no-owner --no-acl --exit-on-error -h <scratch_host> -U <user> -d <scratch_db> '<file>'; echo "exit=$?"   # phải là 0
```
Truy vấn đếm (chạy trong transaction R1 trên production, và trên `<scratch_db>` sau restore); hai kết quả phải giống hệt nhau, sai khác dù 1 dòng = R3 không đạt:
```sql
SELECT 'users' t, count(*) FROM users
UNION ALL SELECT 'tasks', count(*) FROM tasks
UNION ALL SELECT 'task_assignments', count(*) FROM task_assignments
UNION ALL SELECT 'assignment_history', count(*) FROM assignment_history
UNION ALL SELECT 'schedule_sessions', count(*) FROM schedule_sessions
UNION ALL SELECT 'schedule_proposals', count(*) FROM schedule_proposals;
```

### R5: giữ image cũ để rollback app

Workflow deploy (`.github/workflows/deploy-backend.yml`) kéo `:latest` mới rồi chạy `docker image prune -f`: image cũ mất tag nên bị xóa, và rollback app không còn image để chạy lại. Image có tag riêng không bị `prune -f` xóa. Trên EC2, trước khi merge:

```bash
sudo docker inspect --format '{{.Image}}' planwise-api        # image id đang chạy, ghi lại ngoài repo
sudo docker tag <image_id> planwise-api:pre-v1.1.0
sudo docker images planwise-api                               # có dòng pre-v1.1.0
```

Rollback app = chạy lại container `planwise-api` như bước `docker run` của workflow (cùng `--env-file`, cổng, `--restart always`) nhưng với image `planwise-api:pre-v1.1.0`. Push `main` tiếp theo sẽ deploy `:latest` đè lên. Xóa tag này sau release kế tiếp.

### R6: kiểm tra sau migration (chỉ đọc)
```sql
SELECT version, success FROM flyway_schema_history WHERE version = '24';
SELECT conname FROM pg_constraint
 WHERE conname IN ('fk_tasks_parent', 'ck_tasks_parent_not_self', 'ck_assignment_history_event_type');
SELECT indexname FROM pg_indexes WHERE indexname = 'idx_tasks_parent';
SELECT count(*) AS non_root FROM tasks WHERE parent_task_id IS NOT NULL;  -- ngay sau deploy: 0
```

Các truy vấn toàn vẹn (dùng sau khi các PR T03+ đã cho tạo task con; mỗi truy vấn mong đợi 0 dòng):
```sql
-- (I1) task con còn sống của task cha đã xóa
SELECT c.id, c.parent_task_id FROM tasks c JOIN tasks p ON p.id = c.parent_task_id
 WHERE c.deleted_at IS NULL AND p.deleted_at IS NOT NULL;

-- (I2) task cha (có con còn sống) vẫn còn phiên CONFIRMED chưa kết thúc (Q5)
SELECT s.task_id, count(*) FROM schedule_sessions s
 WHERE s.status = 'CONFIRMED' AND s.end_at > now()
   AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_task_id = s.task_id AND c.deleted_at IS NULL)
 GROUP BY s.task_id;

-- (I3) task cha COMPLETED nhưng còn con đủ điều kiện (không CANCELLED) chưa COMPLETED
SELECT p.id FROM tasks p
 WHERE p.status = 'COMPLETED' AND p.deleted_at IS NULL
   AND EXISTS (SELECT 1 FROM tasks c WHERE c.parent_task_id = p.id AND c.deleted_at IS NULL
                AND c.status NOT IN ('COMPLETED', 'CANCELLED'));
```

## Khi có lỗi

- **Không sửa `V24__task_hierarchy.sql`** sau khi nó đã chạy ở bất kỳ DB nào (checksum Flyway). Sửa bằng migration mới (V25+), số do TV1 cấp.
- **Không chạy `flyway repair`** khi chưa phân tích nguyên nhân và chưa có TV1 đồng ý.
- V24 lỗi ở R4 (scratch): không merge; ghi lỗi, mở việc sửa.
- V24 lỗi ở R6 (production; vd. `lock_timeout`): transaction đã rollback, schema giữ như V23, app không lên. Chuyển lại image trước (`planwise-api:pre-v1.1.0`, R5) (rollback app), kiểm tra `flyway_schema_history` không có dòng V24 thất bại, tìm phiên giữ lock (`pg_stat_activity`, `pg_locks`), rồi deploy lại.
- Dữ liệu sai sau deploy: chỉ restore backup R1 khi TV1 quyết định (mất mọi ghi mới từ lúc backup).

## Rollback

- Ưu tiên **rollback app** (image trước V24: `planwise-api:pre-v1.1.0` từ R5), **chỉ khi** `SELECT count(*) FROM tasks WHERE parent_task_id IS NOT NULL;` = 0 **và** `SELECT count(*) FROM assignment_history WHERE event_type = 'TASK_BECAME_PARENT';` = 0 (một task con đã chuyển về gốc vẫn để lại dòng lịch sử này, mà app/FE cũ không có nhãn để hiển thị). Khi đã có task con (sau T03+), code cũ không biết cây task: nó có thể xóa mềm task cha còn con sống (hỏng I1) hoặc hoàn thành task cha còn con chưa xong (hỏng I3), nên rollback app khi đó do TV1 quyết định. Code cũ không biết cột `parent_task_id`; cột nullable, không default bắt buộc, nên app cũ vẫn ghi `tasks` được, và `ddl-auto=validate` không lỗi vì cột thừa. Flyway của app cũ thấy V24 đã áp (bản cũ hơn DB): cần kiểm tra `spring.flyway.*` cho phép (mặc định `ignore-migration-patterns` bỏ qua future migration) trước khi dựa vào đường này — xác minh ở R4 nếu TV1 muốn có phương án này.
- Gỡ schema: chỉ bằng **V25** (`DROP COLUMN parent_task_id`, khôi phục CHECK 10 giá trị) và chỉ khi TV1 duyệt, **sau khi** export `(id, parent_task_id)` của các task có cha ra CSV ngoài repo, và sau khi xử lý các dòng `assignment_history` có `event_type = 'TASK_BECAME_PARENT'` (CHECK cũ sẽ từ chối chúng).
