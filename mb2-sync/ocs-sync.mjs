// Đồng bộ Dự án OCS (kênh TikTok nhân viên) vùng MB2 vào Supabase.
//   - mb2_ocs:          KPI + chi phí theo (month, area)  [chiHoTro]
//   - mb2_ocs_progress: tiến độ thực thi / cần xử lý theo (month, area)  [nhomCanThiep]
// Nguồn: web app OCS (Apps Script, exec công khai, KHÔNG đăng nhập). Playwright headless mở trang,
// chờ app nạp xong rồi đọc thẳng object DATA (tháng đang chạy) trong iframe sandbox.
// Chạy bởi GitHub Actions. Không in dữ liệu cá nhân ra log.
//
// Chạy 6:00 và 23:50 giờ VN. Lần 23:50 ngày cuối tháng = chốt số liệu tháng (sang tháng mới
// dòng tháng cũ giữ nguyên). mb2_ocs & mb2_ocs_progress upsert theo (month, area).
import { chromium } from 'playwright';

const OCS_URL = process.env.OCS_URL
  || 'https://script.google.com/macros/s/AKfycbyLdKCckJADnUt4SE2UttegbEuDgoznBKujTgFs-fT4448q-DtjSZi5sd0uc1pREp9V/exec';
const MODE = process.env.MODE || 'daily';
const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };
const AREAS = ['QUẢNG NINH', 'HÀ NỘI', 'VINH', 'THANH HÓA']; // 4 khu vực MB2
const n = v => (v === null || v === undefined ? 0 : Number(v) || 0);

async function scrape() {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const pg = await (await b.newContext()).newPage();
    await pg.goto(OCS_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    // Chờ object DATA (tháng đang chạy) có mặt trong iframe sandbox
    let fr = null, data = null;
    for (let i = 0; i < 35 && !data; i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) {
        const d = await f.evaluate(() => {
          const g = (n) => { try { return eval(n); } catch (e) { return undefined; } };
          let D = null; for (const nm of ['DATA', 'DATA_HIEN_HANH', 'D']) { const v = g(nm); if (v && v.chiHoTro && v.nhomCanThiep) { D = v; break; } }
          if (!D) return null;
          const mb2 = o => (o && o.theoMien ? o.theoMien.find(x => x.nhan === 'MB2') : null);
          const areasOf = o => (o && o.theoKhuVuc ? o.theoKhuVuc.filter(x => x.mien === 'MB2') : []);
          return { ky: D.kyXem, kpiTot: mb2(D.chiHoTro), kpiAreas: areasOf(D.chiHoTro), progTot: mb2(D.nhomCanThiep), progAreas: areasOf(D.nhomCanThiep) };
        }).catch(() => null);
        if (d) { fr = f; data = d; break; }
      }
    }
    if (!data) throw new Error('Không đọc được dữ liệu OCS (object DATA chưa sẵn sàng)');
    return data;
  } finally { await b.close(); }
}

async function upsert(SB_URL, SB_KEY, table, rows) {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=month,area`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows.map(r => ({ ...r, updated_at: new Date().toISOString() }))),
  });
  if (!res.ok) throw new Error(`Supabase ${table} lỗi ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

async function main() {
  const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
  const SB_KEY = need('SUPABASE_SECRET_KEY');
  const d = await scrape();
  const month = d.ky;
  if (!month) throw new Error('Không nhận diện được kỳ (tháng)');

  // KPI -> mb2_ocs
  const kpi = [];
  if (d.kpiTot) kpi.push({ month, area: 'MB2', dat_kpi: n(d.kpiTot.datKpi), du_moc: n(d.kpiTot.duMoc), ho_tro: n(d.kpiTot.tienHoTro), vinh_danh: n(d.kpiTot.vinhDanhTien), tong_chi: n(d.kpiTot.tongChi) });
  for (const a of AREAS) { const r = d.kpiAreas.find(x => x.nhan === a); if (r) kpi.push({ month, area: a, dat_kpi: n(r.datKpi), du_moc: n(r.duMoc), ho_tro: n(r.tienHoTro), vinh_danh: n(r.vinhDanhTien), tong_chi: n(r.tongChi) }); }

  // Tiến độ -> mb2_ocs_progress
  const prog = [];
  const pr = (area, r) => ({ month, area, tong_nv: n(r.tong), dang_tot: n(r.dangTot), can_xu_ly: n(r.canCanThiep), dao_tao_nd: n(r.daoTaoNoiDung), nang_chat_luong: n(r.nangChatLuong), kich_hoat: n(r.kichHoat), don_doc: n(r.donDoc), chua_ro: n(r.chuaRo) });
  if (d.progTot) prog.push(pr('MB2', d.progTot));
  for (const a of AREAS) { const r = d.progAreas.find(x => x.nhan === a); if (r) prog.push(pr(a, r)); }

  console.log(`OCS ${month} (${MODE}): KPI ${kpi.length} dòng (MB2 đạt ${d.kpiTot && d.kpiTot.datKpi}), tiến độ ${prog.length} dòng (MB2 cần xử lý ${d.progTot && d.progTot.canCanThiep}).`);
  if (!kpi.length) throw new Error('Không trích được KPI nào');
  await upsert(SB_URL, SB_KEY, 'mb2_ocs', kpi);
  let progOk = 0;
  if (prog.length) {
    try { await upsert(SB_URL, SB_KEY, 'mb2_ocs_progress', prog); progOk = prog.length; }
    catch (e) { console.log('CẢNH BÁO: chưa ghi được tiến độ (bảng mb2_ocs_progress có thể chưa tạo): ' + e.message); }
  }
  console.log(`Đã ghi mb2_ocs (${kpi.length}) + mb2_ocs_progress (${progOk}) cho kỳ ${month}.`);
}

main().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
