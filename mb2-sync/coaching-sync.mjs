// Đồng bộ KPI Coaching Trainer MB2 vào Supabase (bảng mb2_kpi_coaching).
// Nguồn: app "OPPO Training KPI" (Apps Script, có ĐĂNG NHẬP RIÊNG). Playwright headless tự đăng nhập
// bằng secret COACHING_USERNAME / COACHING_PASSWORD rồi gọi RPC getKpiFinalExportV25 lấy KPI cuối kỳ.
// Chạy bởi GitHub Actions. Không in dữ liệu cá nhân ra log.
//
// Người đăng nhập là Trainer Leader MB2 -> dữ liệu export đã chỉ gồm MB2.
// PERIOD mặc định = tháng hiện tại (giờ VN, dạng YYYY-MM); có thể ép qua env PERIOD.
import { chromium } from 'playwright';

const COACH_URL = process.env.COACH_URL
  || 'https://script.google.com/macros/s/AKfycbzwcwKGCoFcDqkJkY7AsqZovFNL7xf6uG-FfgNJAIkPXTMIjDSYI7xj2UvudB547ffy/exec';
const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };

function vnMonth() {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function vnDate() {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
const numOrNull = v => (v === null || v === undefined || v === '' ? null : Number(v));

async function fetchKpi(period, user, pass) {
  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const pg = await (await b.newContext()).newPage();
    await pg.goto(COACH_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    // Tìm iframe sandbox chứa app (có ô đăng nhập)
    let fr = null;
    for (let i = 0; i < 30 && !fr; i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) {
        const has = await f.evaluate(() => !!document.getElementById('loginUser') || !!window.localStorage.getItem('OPPO_KPI_UNIFIED_TOKEN')).catch(() => false);
        if (has) { fr = f; break; }
      }
    }
    if (!fr) throw new Error('Không thấy khung app Coaching');

    // Đăng nhập nếu chưa có token
    const hasToken = await fr.evaluate(() => !!window.localStorage.getItem('OPPO_KPI_UNIFIED_TOKEN')).catch(() => false);
    if (!hasToken) {
      await fr.fill('#loginUser', user);
      await fr.fill('#loginPass', pass);
      await fr.press('#loginPass', 'Enter');
      // chờ token xuất hiện
      let ok = false;
      for (let i = 0; i < 30 && !ok; i++) {
        await pg.waitForTimeout(2000);
        ok = await fr.evaluate(() => !!window.localStorage.getItem('OPPO_KPI_UNIFIED_TOKEN')).catch(() => false);
      }
      if (!ok) throw new Error('Đăng nhập Coaching thất bại (sai tài khoản/mật khẩu hoặc có xác thực thêm)');
    }

    // DÒ: liệt kê các hàm google.script.run app dùng (tìm nguồn realtime thay cho export)
    if (process.env.COACH_DISCOVER) {
      const fns = await fr.evaluate(() => {
        const src = [...document.scripts].map(s => s.textContent || '').join('\n') + document.documentElement.innerHTML;
        const set = new Set(); let m;
        const re = /\.run(?:\.[a-zA-Z]+\([^)]*\))*\.([a-zA-Z0-9_]+)\s*\(/g;
        while ((m = re.exec(src))) set.add(m[1]);
        const re2 = /\b(get[A-Za-z0-9_]*(?:Kpi|Dashboard|Realtime|Live|Coaching)[A-Za-z0-9_]*)\b/g;
        while ((m = re2.exec(src))) set.add(m[1]);
        return [...set].slice(0, 80);
      }).catch(e => ['ERR ' + e.message]);
      console.log('COACH RPC fns:', JSON.stringify(fns));
    }
    if (process.env.COACH_PROBE) {
      const cands = (process.env.COACH_PROBE || '').split(',').filter(Boolean);
      const period = process.env.PERIOD || `${new Date(Date.now() + 7 * 3600e3).getUTCFullYear()}-${String(new Date(Date.now() + 7 * 3600e3).getUTCMonth() + 1).padStart(2, '0')}`;
      for (const fn of cands) {
        const r = await fr.evaluate(async (a) => {
          const tok = window.localStorage.getItem('OPPO_KPI_UNIFIED_TOKEN');
          const tryCall = callArgs => new Promise((res, rej) => { try { window.google.script.run.withSuccessHandler(res).withFailureHandler(e => rej(new Error(e && e.message || String(e))))[a.fn](...callArgs); } catch (e) { rej(e); } });
          for (const args of [[tok, a.period], [tok], [tok, a.period, 'MB2']]) {
            try {
              const d = await tryCall(args);
              const row0 = (Array.isArray(d) ? d[0] : d && d.rows && d.rows[0]) || null;
              const numOnly = o => o ? Object.fromEntries(Object.entries(o).filter(([k, v]) => typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?%?$/.test(v)))) : null;
              return { argN: args.length, len: Array.isArray(d) ? d.length : (d && d.rows ? d.rows.length : null), summary: d && d.summary && typeof d.summary === 'object' ? numOnly(d.summary) : null, row0num: numOnly(row0), rowKeys: row0 ? Object.keys(row0).slice(0, 40) : null };
            }
            catch (e) { if (!/argument|param|undefined is not|length/i.test(e.message)) return { err: e.message.slice(0, 80) }; }
          }
          return { err: 'all arg-combos failed' };
        }, { fn, period }).catch(e => ({ err: e.message.slice(0, 80) }));
        console.log(`PROBE ${fn}:`, JSON.stringify(r));
      }
    }

    // Gọi RPC KPI REALTIME (số app hiển thị trên màn hình, KHÔNG phải nút "Xuất dữ liệu" cuối kỳ).
    // getKpiDashboard trả KPI đang chạy theo engine realtime (v48), gồm rows theo trainer + summary.
    const out = await fr.evaluate(async (p) => {
      const tok = window.localStorage.getItem('OPPO_KPI_UNIFIED_TOKEN');
      const call = () => new Promise((resolve, reject) => {
        google.script.run.withSuccessHandler(resolve).withFailureHandler(e => reject(new Error(e && e.message || String(e))))
          .getKpiDashboard(tok, p);
      });
      try { const d = await call(); return { ok: true, rows: (d && d.rows) || [], summaryAvg: d && d.summary ? d.summary.avgRate : null, regions: [...new Set(((d && d.rows) || []).map(r => r.region))] }; }
      catch (e) { return { ok: false, err: e.message }; }
    }, period);
    if (!out.ok) throw new Error('RPC getKpiDashboard lỗi: ' + out.err);
    return out;
  } finally { await b.close(); }
}

async function main() {
  const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
  const SB_KEY = need('SUPABASE_SECRET_KEY');
  const user = need('COACHING_USERNAME');
  const pass = need('COACHING_PASSWORD');
  const period = process.env.PERIOD || vnMonth();
  const snap = vnDate();

  const { rows, regions, summaryAvg } = await fetchKpi(period, user, pass);
  console.log(`Coaching ${period} (realtime): ${rows.length} trainer; KPI TB app = ${summaryAvg}%; miền: ${JSON.stringify(regions)}`);
  if (!rows.length) { console.log('Chưa có dữ liệu KPI realtime cho kỳ này -> bỏ qua.'); return; }

  const recs = rows.map(r => ({
    period, snap_date: snap,
    username: r.trainerUsername || null,
    trainer: r.trainerName || null,
    region: 'MB2',
    area: r.area || null,
    new_actual: numOrNull(r.newActual), new_target: numOrNull(r.newTarget), new_rate: numOrNull(r.newRate),
    zero_actual: numOrNull(r.zeroActual), zero_target: numOrNull(r.zeroTarget), zero_rate: numOrNull(r.zeroRate),
    avg_rate: numOrNull(r.avgRate),
    status: r.status || null,
    trainer_confirm: r.trainerConfirmedAt || null,
    leader_close: r.leaderClosedAt || null,
    imported_at: new Date().toISOString(), imported_by: 'auto',
  }));

  // Idempotent theo (period, snap_date): xoá snapshot hôm nay rồi chèn lại (giữ snapshot các ngày trước để dashboard so delta).
  const delUrl = `${SB_URL}/rest/v1/mb2_kpi_coaching?period=eq.${encodeURIComponent(period)}&snap_date=eq.${snap}`;
  const delRes = await fetch(delUrl, { method: 'DELETE', headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Prefer: 'return=minimal' } });
  if (!delRes.ok) throw new Error(`Supabase DELETE lỗi ${delRes.status}: ${(await delRes.text()).slice(0, 200)}`);

  const insRes = await fetch(`${SB_URL}/rest/v1/mb2_kpi_coaching`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(recs),
  });
  if (!insRes.ok) throw new Error(`Supabase INSERT lỗi ${insRes.status}: ${(await insRes.text()).slice(0, 300)}`);
  console.log(`Đã ghi ${recs.length} dòng vào mb2_kpi_coaching (kỳ ${period}, snap ${snap}).`);
}

main().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
