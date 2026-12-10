<div align="center">

# 🗓️ PlanWise AI

**Quản lý công việc và xếp lịch thông minh**

*Nhập task, khai báo thời gian rảnh — PlanWise đề xuất lịch làm việc hợp lý, bạn vẫn là người quyết định.*

<br>

[![CI](https://img.shields.io/github/actions/workflow/status/uth-software-team/PlanWise/ci.yml?branch=develop&label=CI&logo=githubactions&logoColor=white&style=for-the-badge)](https://github.com/uth-software-team/PlanWise/actions/workflows/ci.yml)
![Status](https://img.shields.io/badge/status-in%20development-F59E0B?style=for-the-badge)

![Java](https://img.shields.io/badge/Java-25-ED8B00?style=flat-square&logo=openjdk&logoColor=white)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1-6DB33F?style=flat-square&logo=springboot&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)

[Tổng quan](#-tổng-quan) •
[Kiến trúc](#-kiến-trúc) •
[Công nghệ](#-công-nghệ) •
[Bắt đầu nhanh](#-bắt-đầu-nhanh) •
[Kiểm tra](#-kiểm-tra-dự-án) •
[Đóng góp](#-đóng-góp) •
[Tài liệu](#-tài-liệu)

</div>

---

> [!NOTE]
> Dự án môn **Công nghệ Phần mềm** — Nhóm 16. Đang trong quá trình phát triển; danh sách module bên dưới mô tả phạm vi sản phẩm, không có nghĩa mọi phần đã hoàn tất hoặc được phát hành.

## ✨ Tổng quan

PlanWise kết hợp **quản lý task**, **lập kế hoạch thời gian rảnh** và **xếp lịch thông minh** trong một ứng dụng web responsive. Người dùng quản lý công việc, khai báo lịch rảnh và sự kiện cố định, sau đó xem và điều chỉnh các phiên làm việc được đề xuất.

| | Module | Mô tả |
|:-:|---|---|
| 🔐 | **Tài khoản & hồ sơ** | Đăng ký, đăng nhập, xác minh email, quản lý thông tin cá nhân |
| ✅ | **Quản lý công việc** | Theo dõi task, mức ưu tiên, thời lượng ước tính và deadline |
| 🕒 | **Lịch cá nhân** | Khung giờ rảnh, sự kiện cố định, xem lịch làm việc |
| 🧠 | **Xếp lịch thông minh** | Đề xuất lịch dựa trên ưu tiên, deadline và khoảng thời gian khả dụng |
| 👥 | **Cộng tác nhóm** | Quản lý nhóm, giao việc, theo dõi phản hồi nhiệm vụ |
| 🤖 | **Trợ lý AI** | Nhập task bằng ngôn ngữ tự nhiên — người dùng kiểm tra và quyết định nội dung |
| 🔔 | **Thông báo & dashboard** | Nhắc việc và tổng quan tiến độ |

## 🏗️ Kiến trúc

```mermaid
flowchart LR
    U([👤 Người dùng]) --> FE["⚛️ React + Vite<br/>Tailwind CSS"]
    FE -- "REST /api/v1" --> BE
    subgraph BE["🍃 Spring Boot — Modular Monolith"]
        direction TB
        C[Controller] --> S[Service] --> R[Repository]
    end
    BE --> DB[("🐘 PostgreSQL 16")]
    BE -. "gợi ý task" .-> AI["✨ Gemini API"]
```

Backend theo **Package by Feature**: mỗi module phân tầng Controller → Service → Repository để tách biệt xử lý HTTP, nghiệp vụ và truy cập dữ liệu. AI chỉ hỗ trợ gợi ý, không tự quyết định lịch.

## 🧰 Công nghệ

| Thành phần | Công nghệ |
|---|---|
| **Backend** | Java 25, Spring Boot 4.1, Gradle Wrapper |
| **API & dữ liệu** | Spring MVC, Spring Data JPA, Spring Security, Bean Validation |
| **Cơ sở dữ liệu** | PostgreSQL 16; H2 cho môi trường phát triển và test phù hợp |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS 4 |
| **API docs** | OpenAPI, Swagger UI |

## 🚀 Bắt đầu nhanh

### Yêu cầu

- ☕ Java 25
- 🟢 Node.js theo [`Code/frontend/.nvmrc`](Code/frontend/.nvmrc), npm theo [`Code/frontend/package.json`](Code/frontend/package.json)
- 🐳 Docker Compose v2 *(tuỳ chọn — để chạy PostgreSQL cục bộ)*

### 1. Tải mã nguồn và thiết lập backend

```bash
git clone https://github.com/uth-software-team/PlanWise.git
cd PlanWise
bash scripts/install-hooks.sh   # chạy 1 lần: bật Git hooks kiểm tra Git Flow
./scripts/setup-dev.sh
```

Script kiểm tra môi trường, tạo file cấu hình backend từ mẫu (tự sinh `JWT_SECRET`) và kiểm tra build. Nếu không có `.env`, backend dùng H2 in-memory để thử nhanh. Để bật PostgreSQL bằng Docker Compose:

```bash
./scripts/setup-dev.sh --docker
```

> [!WARNING]
> Không commit file `.env` hay secret thật. Chỉ commit `.env.example` với giá trị mẫu.

### 2. Chạy backend

```bash
cd Code/backend
./gradlew bootRun
```

API có context path `/api`; endpoint hiện tại nằm dưới `/api/v1`. Swagger UI: <http://localhost:8080/api/swagger-ui.html>.

### 3. Chạy frontend

Mở terminal khác tại thư mục gốc dự án:

```bash
cd Code/frontend
npm ci
npm run dev
```

Vite dev server proxy các request `/api` đến backend tại `http://localhost:8080`. Xem [README backend](Code/backend/README.md) để biết thêm về cấu hình môi trường, PostgreSQL, API và test.

<details>
<summary><b>🪟 Người dùng Windows</b></summary>

<br>

Chạy các script `.sh` bằng **Git Bash** hoặc **WSL**. Gradle dùng `gradlew.bat` (hoặc `./gradlew` trong Git Bash). `docker compose` chạy trực tiếp được trên PowerShell.

</details>

## 🧪 Kiểm tra dự án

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

CI trên Pull Request chạy kiểm tra Git Flow, build/test backend, test PostgreSQL và lint/build frontend — xem [GitHub Actions workflow](.github/workflows/ci.yml).

## 📁 Cấu trúc repository

```text
PlanWise/
├── Code/
│   ├── backend/       # Spring Boot REST API
│   └── frontend/      # React web application
├── docs/
│   ├── api/           # OpenAPI contract và hướng dẫn API
│   └── plan/          # Roadmap và tài liệu kế hoạch
├── scripts/           # Thiết lập môi trường và Git hooks
└── README.md
```

## 🤝 Đóng góp

Thay đổi được thực hiện trên nhánh theo quy ước dự án và gửi Pull Request vào nhánh đích phù hợp. CI kiểm tra tên nhánh, commit message, file nhạy cảm, backend và frontend.

```text
feature/<module>-<desc>   fix/<desc>   test/<desc>   docs/<desc>
```

Commit theo **Conventional Commits** bằng tiếng Anh, ví dụ `feat(schedule): add conflict check on confirm`. Xem [quy trình AI và Git](docs/ai/WORKFLOW.md) và [quy tắc phát triển](CLAUDE.md) trước khi đóng góp.

## 📚 Tài liệu

- 📘 [Hướng dẫn backend](Code/backend/README.md)
- 🔌 [Tài liệu API](docs/api/README.md)
- 🗺️ [Kế hoạch và roadmap](docs/plan/README.md)
- 🔀 [Quy trình AI và Git](docs/ai/WORKFLOW.md)

---

<div align="center">

**PlanWise AI** · Nhóm 16 · Môn Công nghệ Phần mềm

</div>
