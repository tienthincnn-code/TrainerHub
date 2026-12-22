// Tạo tài khoản đăng nhập (Supabase Auth) cho các trainer có trong bảng mb2_access (role='trainer').
// - KHÔNG đặt mật khẩu do người vận hành chọn: mỗi tài khoản được tạo với mật khẩu ngẫu nhiên
//   (sinh bằng crypto, KHÔNG in ra, KHÔNG lưu). Trainer tự đặt mật khẩu qua nút
//   "Quên mật khẩu / lần đầu đăng nhập" trên dashboard -> Supabase gửi email đặt mật khẩu cho CHÍNH họ.
// - KHÔNG gửi email mời từ script này.
// - KHÔNG in email/tên ra log (chỉ in số lượng), để không lộ dữ liệu cá nhân.
// Chạy bởi GitHub Actions (workflow_dispatch). Cần secret SUPABASE_URL, SUPABASE_SECRET_KEY.
import { randomBytes } from 'crypto';

const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };
const SB_URL = need('SUPABASE_URL').replace(/\/+$/, '');
const KEY = need('SUPABASE_SECRET_KEY');
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

async function listTrainers() {
  const r = await fetch(`${SB_URL}/rest/v1/mb2_access?select=email,role&role=eq.trainer`, { headers: H });
  if (!r.ok) throw new Error(`Đọc mb2_access lỗi ${r.status}: ${await r.text()}`);
  return (await r.json()).map(x => (x.email || '').trim().toLowerCase()).filter(Boolean);
}

// Có thể đã có user? GET admin/users?page lọc theo email không hỗ trợ trực tiếp -> thử tạo, nếu đã tồn tại thì bỏ qua.
async function createUser(email) {
  const password = randomBytes(24).toString('base64url'); // ngẫu nhiên, không lưu
  const body = { email, password, email_confirm: true };
  const r = await fetch(`${SB_URL}/auth/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  if (r.ok) return 'created';
  const txt = await r.text();
  if (r.status === 422 || /already.*regist|exists|been registered/i.test(txt)) return 'exists';
  throw new Error(`Tạo user lỗi ${r.status}: ${txt.slice(0, 200)}`);
}

(async () => {
  const emails = await listTrainers();
  console.log(`Có ${emails.length} trainer trong mb2_access.`);
  let created = 0, exists = 0, failed = 0;
  for (const e of emails) {
    try { const s = await createUser(e); s === 'created' ? created++ : exists++; }
    catch (err) { failed++; console.log(`  (một tài khoản) lỗi: ${err.message}`); }
  }
  console.log(`Xong: tạo mới ${created}, đã có sẵn ${exists}, lỗi ${failed}.`);
  console.log('Trainer đặt mật khẩu lần đầu bằng nút "Quên mật khẩu / lần đầu đăng nhập" trên dashboard.');
  if (failed) process.exit(1);
})().catch(e => { console.error(e.message); process.exit(1); });
