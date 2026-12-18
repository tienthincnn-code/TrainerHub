# mb2-data-sync
Đồng bộ dữ liệu hằng ngày (6:00 sáng) từ các hệ thống nguồn vào Supabase cho Dashboard Trainer Hub MB2.

Secrets cần khai báo ở Settings → Secrets and variables → Actions:
- `SUPABASE_URL` – https://vznmndhevporybwsgznn.supabase.co
- `SUPABASE_SECRET_KEY` – secret key của Supabase (Project Settings → API Keys)
- `OTRAINING_USERNAME`, `OTRAINING_PASSWORD` – tài khoản otraining.io.vn

Chạy tay: tab Actions → "Dong bo du lieu MB2" → Run workflow.
