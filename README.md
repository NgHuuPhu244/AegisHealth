# EHR infra

1. `cp .env.example .env` và đổi mật khẩu.
2. Đặt mã nguồn Laravel vào thư mục `app/` (cần có `public/index.php`).
3. `docker compose up -d`
4. Schema trong `docker/mysql/init/01-schema.sql` tự chạy lần đầu khởi tạo volume.
   Làm lại từ đầu: `docker compose down -v && docker compose up -d`.
5. Truy cập: http://localhost:8080

Lưu ý: image `php:8.3-fpm` gốc chưa có `pdo_mysql`/composer. Khi có mã nguồn Laravel,
thêm Dockerfile cài `docker-php-ext-install pdo_mysql` và composer.
