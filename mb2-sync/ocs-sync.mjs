// Đồng bộ KPI Dự án OCS (kênh TikTok nhân viên) vùng MB2 vào Supabase (bảng mb2_ocs).
// Nguồn: web app OCS (Apps Script, công khai). Dữ liệu tải qua trình duyệt headless (Playwright)
// vì số liệu được nạp bằng google.script.run sau khi trang render.
// Chạy bởi GitHub Actions. Không in dữ liệu cá nhân ra log.
//
// Chạy 2 lần/ngày (6:00 và 23:50 giờ VN). Mỗi lần đọc số liệu tháng đang chạy và ghi đè
// vào mb2_ocs theo (month,area). Lần chạy 23:50 ngày cuối tháng chính là lúc "chốt" số liệu:
// sau khi sang tháng mới, dòng của tháng cũ giữ nguyên giá trị cuối cùng đã ghi.
import { chromium } from 'playwright';

const OCS_URL = process.env.OCS_URL
  || 'https://script.google.com/macros/s/AKfycbyLdKCckJADnUt4SE2UttegbEuDgoznBKujTgFs-fT4448q-DtjSZi5sd0uc1pREp9V/exec';
const MODE = process.env.MODE || 'daily';
const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };

const AREAS = ['QUẢNG NINH', 'HÀ NỘI', 'VINH', 'THANH HÓA']; // 4 khu vực MB2
const toInt = s => { const m = String(s || '').replace(/[^\d]/g, ''); return m ? parseInt(m, 10) : 0; };

async function scrape() {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const pg = await (await b.newContext()).newPage();
    await pg.goto(OCS_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    // Chờ bảng "Chi phí KPI" render trong iframe sandbox
    let fr = null;
    for (let i = 0; i < 35 && !fr; i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) {
        const ok = await f.evaluate(() => {
          const t = document.body ? document.body.innerText : '';
          return /›MB2/.test(t) && /Đủ mốc/.test(t) && /Vinh danh/.test(t);
        }).catch(() => false);
        if (ok) { fr = f; break; }
      }
    }
    if (!fr) throw new Error('Không thấy bảng chi phí KPI OCS (trang chưa nạp xong)');

    const data = await fr.evaluate(async () => {
      const tables = [...document.querySelectorAll('table')];
      const tbl = tables.find(t => /Đủ mốc/.test(t.textContent) && /Vinh danh/.test(t.textContent) && /Đạt KPI/.test(t.textContent));
      if (!tbl) return { err: 'no cost table' };
      const cells = r => [...r.querySelectorAll('td,th')].map(c => c.textContent.trim());
      const norm = t => String(t || '').replace(/^›/, '').trim();
      const rowOf = name => [...tbl.querySelectorAll('tr')].find(r => { const c = cells(r); return c.length >= 6 && norm(c[0]) === name; });
      const read = r => { const c = cells(r); return { dat: c[1], du: c[2], ho: c[3], vd: c[4], tong: c[5] }; };
      const body = document.body.innerText;
      const mm = (body.match(/kỳ\s*(20\d\d-\d\d)/) || [])[1] || (body.match(/tháng\s*(20\d\d-\d\d)/i) || [])[1] || null;
      const mb2 = rowOf('MB2');
      const total = mb2 ? read(mb2) : null;
      if (mb2) { (mb2.querySelector('td') || mb2).click(); await new Promise(r => setTimeout(r, 2500)); }
      const areas = {};
      ['QUẢNG NINH', 'HÀ NỘI', 'VINH', 'THANH HÓA'].forEach(a => {
        const r = rowOf(a); if (r) { const c = cells(r); areas[a] = { dat: c[1], du: c[2], ho: c[3], vd: c[4], tong: c[5] }; }
      });
      return { mm, total, areas };
    });
    return data;
  } finally { await b.close(); }
}

async function main() {
  const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
  const SB_KEY = need('SUPABASE_SECRET_KEY');

  const d = await scrape();
  if (d.err) throw new Error(d.err);
  const month = d.mm;
  if (!month) throw new Error('Không nhận diện được tháng (kỳ) từ trang OCS');

  const rows = [];
  if (d.total) rows.push({ month, area: 'MB2', dat_kpi: toInt(d.total.dat), du_moc: toInt(d.total.du), ho_tro: toInt(d.total.ho), vinh_danh: toInt(d.total.vd), tong_chi: toInt(d.total.tong) });
  for (const a of AREAS) { const v = d.areas[a]; if (v) rows.push({ month, area: a, dat_kpi: toInt(v.dat), du_moc: toInt(v.du), ho_tro: toInt(v.ho), vinh_danh: toInt(v.vd), tong_chi: toInt(v.tong) }); }
  if (!rows.length) throw new Error('Không trích được dòng dữ liệu nào');
  console.log(`OCS ${month} (${MODE}): ${rows.length} dòng`, rows.map(r => `${r.area}=${r.dat_kpi}`).join(', '));

  const res = await fetch(`${SB_URL}/rest/v1/mb2_ocs?on_conflict=month,area`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows.map(r => ({ ...r, updated_at: new Date().toISOString() }))),
  });
  if (!res.ok) throw new Error(`Supabase lỗi HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  console.log(`Đã ghi ${rows.length} dòng vào mb2_ocs cho kỳ ${month}.`);
}

main().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
