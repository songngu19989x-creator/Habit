# Habit Tracker

Ứng dụng web theo dõi thói quen, dùng React + TypeScript + Vite ở giao diện và Node.js + SQLite ở máy chủ. Mỗi tài khoản có hồ sơ, thói quen và lịch sử riêng; việc tạo và bỏ check-in được máy chủ kiểm tra theo múi giờ của hồ sơ.

## Chạy trên máy cá nhân

Yêu cầu Node.js 22.13 trở lên (khuyến nghị Node.js LTS hiện hành).

```powershell
npm install
npm run dev
```

Mở `http://localhost:5173`. Vite phục vụ giao diện và chuyển tiếp `/api` đến máy chủ tại `http://localhost:3000`. Cơ sở dữ liệu được tạo tự động ở `data/habit-tracker.sqlite`; có thể đổi vị trí bằng `SQLITE_DB_PATH`.

Để chạy bản build:

```powershell
npm run build
npm start
```

Máy chủ phục vụ cả API lẫn giao diện đã build tại `http://localhost:3000`.

## Tài khoản và email

Đăng ký và đăng nhập bằng email/mật khẩu hoạt động ngay ở chế độ local. Mật khẩu được băm bằng scrypt; cookie phiên là HttpOnly và dữ liệu được phân tách theo tài khoản.

Để bật xác nhận email và đặt lại mật khẩu qua email, sao chép `.env.example` thành `.env`, cấu hình SMTP rồi đặt `AUTH_REQUIRE_EMAIL_VERIFICATION=true`. Cấu hình `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `APP_BASE_URL`. Chỉ bật xác nhận email khi máy chủ gửi email đã được cấu hình.

## SQLite và sao lưu local

- Migration SQLite có phiên bản nằm trong `database/migrations/`; máy chủ tự áp dụng migration chưa chạy khi khởi động.
- Sao lưu khi ứng dụng đã dừng bằng cách sao chép tệp `data/habit-tracker.sqlite` sang nơi an toàn. SQLite ở chế độ WAL; không chỉ sao chép tệp khi máy chủ đang chạy vì có thể còn dữ liệu trong các tệp WAL.
- Xóa tài khoản khỏi bảng `users` sẽ xóa hồ sơ, phiên, thói quen và các lần hoàn thành liên quan nhờ khóa ngoại cascade.
- SQLite chỉ dùng cho môi trường local. Deployment Cloudflare dùng Worker + D1; dữ liệu trong SQLite local không tự được sao chép sang D1.

## Triển khai Cloudflare tự động

GitHub Actions chạy `npm test` và `npm run build` cho mỗi pull request vào `main`. Mỗi lần push lên `main` (và khi chạy thủ công workflow), Actions áp dụng migration D1 rồi deploy Worker cùng frontend tĩnh lên Cloudflare.

Thiết lập một lần:

1. Tạo D1 database tên `habit-tracker` trong Cloudflare, rồi thay `REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID` trong `wrangler.jsonc` bằng database ID của nó.
2. Tạo Cloudflare API token theo preset **Edit Cloudflare Workers**, bổ sung quyền **D1: Edit**, và giới hạn token vào account cần deploy.
3. Thêm GitHub Actions secrets `CLOUDFLARE_API_TOKEN` và `CLOUDFLARE_ACCOUNT_ID` vào repository.
4. Nếu dùng domain riêng, đặt biến `APP_BASE_URL` trong `wrangler.jsonc` bằng origin production, ví dụ `https://habit.example.com`.
5. Đẩy code lên nhánh `main`. Theo dõi **Actions** để kiểm tra test/build và deployment. Workflow báo lỗi cấu hình rõ ràng cho đến khi hoàn thành các bước trên.

Mặc định đăng ký không yêu cầu xác nhận email. Để bật xác nhận và đặt lại mật khẩu, thêm secret `RESEND_API_KEY` cho Worker bằng Cloudflare Dashboard hoặc `npx wrangler secret put RESEND_API_KEY`; đặt biến `EMAIL_FROM` và `EMAIL_VERIFICATION_REQUIRED=true` trong `wrangler.jsonc`. Email được gửi qua Resend API. Dùng domain đã xác minh với Resend; không đưa API key vào repository.

Worker dùng PBKDF2 để băm mật khẩu trong runtime Cloudflare; cơ sở dữ liệu D1 mới được tạo bởi migration. Không nhập thẳng bản SQLite local hiện tại vào D1 vì password hash và dữ liệu cần quy trình chuyển đổi riêng.

## Kiểm tra

```powershell
npm test
npm run build
```
