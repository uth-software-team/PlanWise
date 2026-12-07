# PlanWise AI — Quản lý công việc và xếp lịch thông minh

**PlanWise AI** là ứng dụng web hỗ trợ quản lý công việc cá nhân, theo dõi thời hạn và sắp xếp lịch làm việc dựa trên thời gian rảnh. Dự án hướng đến trải nghiệm lập kế hoạch rõ ràng, có thể điều chỉnh, đồng thời hỗ trợ cộng tác nhóm và trợ lý AI.

> Dự án môn Công nghệ Phần mềm — Nhóm 16. Đang trong quá trình phát triển.

## Tổng quan

PlanWise kết hợp **task management**, **availability planning** và **smart scheduling** trong một ứng dụng responsive. Người dùng có thể quản lý công việc, khai báo lịch rảnh và sự kiện cố định, sau đó xem và điều chỉnh các phiên làm việc được đề xuất.

Các module mục tiêu gồm:

- **Tài khoản và hồ sơ:** đăng ký, đăng nhập, xác minh email và quản lý thông tin cá nhân.
- **Quản lý công việc:** theo dõi task, mức ưu tiên, thời lượng ước tính và deadline.
- **Lịch cá nhân:** thiết lập thời gian rảnh, sự kiện cố định và xem lịch làm việc.
- **Xếp lịch thông minh:** tạo đề xuất lịch dựa trên mức ưu tiên, deadline và các khoảng thời gian khả dụng.
- **Cộng tác nhóm:** quản lý nhóm, giao việc và theo dõi phản hồi nhiệm vụ.
- **Trợ lý AI:** hỗ trợ nhập task bằng ngôn ngữ tự nhiên; người dùng vẫn kiểm tra và quyết định nội dung.

> Danh sách trên mô tả phạm vi sản phẩm; không có nghĩa mọi module đã hoàn tất hoặc được phát hành.

## Công nghệ

| Thành phần | Công nghệ |
|---|---|
| Backend | Java 25, Spring Boot 4.1, Gradle Wrapper |
| API và dữ liệu | Spring MVC, Spring Data JPA, Spring Security, Bean Validation |
| Cơ sở dữ liệu | PostgreSQL 16; H2 cho môi trường phát triển và test phù hợp |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4 |
| API documentation | OpenAPI, Swagger UI |

Backend được tổ chức theo **Modular Monolith** và **Package by Feature**; mỗi module phân tầng để tách biệt xử lý HTTP, nghiệp vụ và truy cập dữ liệu. Frontend là ứng dụng React responsive, giao tiếp với backend qua REST API.

## Bắt đầu nhanh

### Yêu cầu

- Java 25
- Node.js phiên bản ghi trong [`Code/frontend/.nvmrc`](Code/frontend/.nvmrc) và npm phiên bản khai báo trong [`Code/frontend/package.json`](Code/frontend/package.json)
- Docker Compose v2 nếu muốn chạy PostgreSQL cục bộ

### 1. Tải mã nguồn và thiết lập backend

```bash
git clone https://github.com/uth-software-team/PlanWise.git
cd PlanWise
./scripts/setup-dev.sh
```

Script kiểm tra môi trường, thiết lập file cấu hình backend từ mẫu và kiểm tra build. Để bật PostgreSQL bằng Docker Compose:

```bash
./scripts/setup-dev.sh --docker
```

### 2. Chạy backend

```bash
cd Code/backend
./gradlew bootRun
```

API có context path `/api`; endpoint phiên bản hiện tại nằm dưới `/api/v1`. Swagger UI mặc định: <http://localhost:8080/api/swagger-ui.html>.

### 3. Chạy frontend

Mở terminal khác tại thư mục gốc dự án:

```bash
cd Code/frontend
npm ci
npm run dev
```

Vite dev server proxy các request `/api` đến backend tại `http://localhost:8080`. Xem [README backend](Code/backend/README.md) để biết thêm về cấu hình môi trường, PostgreSQL, API và test.

## Kiểm tra dự án

Các lệnh thường dùng:

```bash
# Backend: build và test mặc định
cd Code/backend
./gradlew build

# Backend: test PostgreSQL bằng Testcontainers (cần Docker)
./gradlew pgTest

# Frontend: lint và build
cd ../frontend
npm run lint
npm run build
```

CI trên Pull Request chạy kiểm tra Git Flow, build/test backend, test PostgreSQL và lint/build frontend. Xem cấu hình tại [GitHub Actions workflow](.github/workflows/ci.yml).

## Cấu trúc repository

```text
PlanWise/
├── Code/
│   ├── backend/       # Spring Boot REST API
│   └── frontend/      # React web application
├── docs/
│   ├── api/           # OpenAPI contract và hướng dẫn API
│   └── plan/          # Roadmap và tài liệu kế hoạch
├── scripts/           # Hỗ trợ thiết lập môi trường và Git hooks
└── README.md
```

## Đóng góp

Các thay đổi được thực hiện trên nhánh theo quy ước dự án và gửi Pull Request vào nhánh đích phù hợp. CI kiểm tra tên nhánh, commit message, file nhạy cảm, backend và frontend. Xem [quy trình AI và Git của dự án](docs/ai/WORKFLOW.md) cùng [quy tắc phát triển](CLAUDE.md) trước khi đóng góp.

## Tài liệu

- [Hướng dẫn backend](Code/backend/README.md)
- [Tài liệu API](docs/api/README.md)
- [Kế hoạch và roadmap](docs/plan/README.md)
- [Quy trình AI và Git](docs/ai/WORKFLOW.md)
