// Đồng bộ 2 tab CHỈ CÓ ở trang khu vực OCS (?kv=1, cần đăng nhập tài khoản miền):
//   - Dự án 15–31/12  -> mb2_ocs_tabs (tab='duan')
//   - Shop in shop     -> mb2_ocs_tabs (tab='sis')
// Đăng nhập bằng tài khoản miền MB2 (kvpU/kvpP), bấm kvpDn, rồi đọc dữ liệu vùng.
// Cần secrets: OCS_KV_USERNAME, OCS_KV_PASSWORD (+ SUPABASE_URL, SUPABASE_SECRET_KEY).
// Lần chạy đầu in CẤU TRÚC (khóa) ra log để chốt cách trích; không in dữ liệu cá nhân.
import { chromium } from 'playwright';

const OCS_KV_URL = process.env.OCS_KV_URL
  || 'https://script.google.com/macros/s/AKfycbyLdKCckJADnUt4SE2UttegbEuDgoznBKujTgFs-fT4448q-DtjSZi5sd0uc1pREp9V/exec?kv=1';
const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };
const n = v => (v === null || v === undefined ? 0 : Number(v) || 0);

// Tách object dữ liệu vùng từ các response op.exec (Apps Script): bỏ tiền tố )]}',
// JSON.parse mảng, rồi tìm chuỗi lồng nào parse ra object có 'ky' và ('duAn' hoặc 'shopInShop').
function parseRegion(rpcList) {
  for (const raw of rpcList) {
    if (!raw || !raw.includes('duAn')) continue;
    let txt = raw.replace(/^\)\]\}'/, '');
    const i = txt.indexOf('['); if (i < 0) continue;
    let arr; try { arr = JSON.parse(txt.slice(i)); } catch (e) { continue; }
    let found = null;
    const tryObj = s => { // parse chuỗi JSON lồng tối đa 3 lớp cho tới khi ra object
      let v = s;
      for (let k = 0; k < 3 && typeof v === 'string'; k++) { try { v = JSON.parse(v); } catch (e) { return null; } }
      return (v && typeof v === 'object' && !Array.isArray(v) && (v.duAn || v.shopInShop || v.ky)) ? v : null;
    };
    (function walk(x) {
      if (found) return;
      if (typeof x === 'string') { if (x.length > 100 && x.includes('duAn')) { const o = tryObj(x); if (o) found = o; } }
      else if (Array.isArray(x)) x.forEach(walk);
    })(arr);
    if (found) return found;
  }
  return null;
}

async function run() {
  const USER = need('OCS_KV_USERNAME');
  const PASS = need('OCS_KV_PASSWORD');
  const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
  const SB_KEY = need('SUPABASE_SECRET_KEY');

  const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const pg = await (await b.newContext()).newPage();
    // bắt mọi response POST để soi RPC vùng (tab Dự án / Shop in shop)
    const rpc = [];
    pg.on('response', async r => {
      try { if (r.request().method() !== 'POST') return; const t = await r.text().catch(() => ''); if (t && t.length < 500000) rpc.push(t); } catch (e) {}
    });
    await pg.goto(OCS_KV_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });

    // tìm frame có form đăng nhập khu vực (kvpU)
    let fr = null;
    for (let i = 0; i < 30 && !fr; i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) { if (await f.evaluate(() => !!document.getElementById('kvpU')).catch(() => false)) { fr = f; break; } }
    }
    if (!fr) throw new Error('Không thấy form đăng nhập khu vực (kvpU)');

    await fr.fill('#kvpU', USER);
    await fr.fill('#kvpP', PASS);
    await fr.click('#kvpDn');

    // Sau đăng nhập sandbox có thể nạp lại thành frame MỚI → quét TẤT CẢ frame.
    await pg.waitForTimeout(12000);
    let dump = null;
    for (let i = 0; i < 20 && !(dump && dump.loggedIn); i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) {
        const d = await f.evaluate(() => {
          const tabs = [...document.querySelectorAll('.tab,button,[role=tab]')].map(e => (e.textContent || '').trim()).filter(Boolean);
          const loggedIn = tabs.some(t => /Dự án|Shop in shop|Năng lực PG|Tổng quan khu vực/i.test(t));
          // tìm global object dữ liệu vùng (đệ quy nông)
          const g = (k) => { try { return eval(k); } catch (e) { return undefined; } };
          const cands = {};
          for (const nm of ['DATA', 'DATA_NHUNG', 'DATA_KV', 'DATA_VUNG', 'D', 'APP', 'STATE', 'duAn', 'shopInShop']) {
            const v = g(nm);
            if (v && typeof v === 'object') cands[nm] = Array.isArray(v) ? '[array ' + v.length + ']' : Object.keys(v).slice(0, 70);
          }
          const body = (document.body.innerText || '');
          const err = (body.match(/sai mật khẩu|sai tài khoản|không đúng|thất bại|đăng nhập không/i) || [])[0] || '';
          return { host: location.host.slice(0, 50), tabs: tabs.slice(0, 20), loggedIn, cands, err, bodyHas: { duan: /Dự án 15|Dự án/i.test(body), sis: /Shop in shop/i.test(body) } };
        }).catch(() => null);
        if (d && (d.loggedIn || Object.keys(d.cands).length || d.bodyHas.duan || d.bodyHas.sis)) { dump = d; if (d.loggedIn) break; }
      }
    }
    if (!dump) throw new Error('Không quét được frame nào sau đăng nhập');
    if (dump.err) throw new Error('Đăng nhập khu vực lỗi: ' + dump.err);

    if (!dump.loggedIn) console.log('CẢNH BÁO: chưa thấy tab vùng rõ ràng, vẫn thử đọc dữ liệu.');

    const region = parseRegion(rpc);
    if (!region) throw new Error('Không đọc được dữ liệu vùng (duAn/sis) sau đăng nhập');
    const month = region.ky;
    if (!month) throw new Error('Không nhận diện được kỳ');
    const now = new Date().toISOString();
    const CODE2NAME = { VINH: 'VINH', HANOI: 'HÀ NỘI', QUANGNINH: 'QUẢNG NINH', THANHHOA: 'THANH HÓA' };

    // Dự án 15–31/12: duAn.kv.*.so là số TỔNG HỢP (không có dữ liệu cá nhân)
    let duanData = null;
    if (region.duAn) {
      const d = region.duAn;
      const areas = Object.entries(d.kv || {}).map(([code, o]) => ({ area: CODE2NAME[code] || o.ten || code, pg: (o.so && o.so.pg) || null, tr: (o.so && o.so.tr) || null }));
      duanData = { meta: { ten: d.ten, tu: d.tu, den: d.den, soNgay: n(d.soNgay), daQua: n(d.daQua), target: d.target || null, tuyen: d.tuyen || [] }, areas };
    }

    // Shop in shop: CHỈ gộp theo khu vực (và nhóm), TUYỆT ĐỐI không lưu tên/tài khoản cá nhân
    let sisData = null;
    if (region.sis && Array.isArray(region.sis.shops)) {
      const FLD = ['v', 'oppo', 'views', 'like', 'cmt', 'share', 'dat', 'cho'];
      const blank = area => ({ area, shops: 0, pg: 0, ...Object.fromEntries(FLD.map(f => [f, 0])) });
      const byKv = {}, tot = blank('MB2');
      for (const s of region.sis.shops) {
        const k = s.kv || '?'; const a = byKv[k] || (byKv[k] = blank(k));
        a.shops++; tot.shops++;
        for (const p of (s.pg || [])) { a.pg++; tot.pg++; for (const f of FLD) { a[f] += n(p[f]); tot[f] += n(p[f]); } }
      }
      sisData = { totals: tot, areas: Object.values(byKv), nhom: [...new Set(region.sis.shops.map(s => s.nhom))].filter(Boolean) };
    }

    const tabs = [];
    if (duanData) tabs.push({ month, tab: 'duan', data: duanData, updated_at: now });
    if (sisData) tabs.push({ month, tab: 'sis', data: sisData, updated_at: now });
    if (!tabs.length) throw new Error('Không trích được tab duan/sis');
    await upsert(SB_URL, SB_KEY, 'mb2_ocs_tabs', 'month,tab', tabs);
    console.log(`OCS khu vực ${month}: duan ${duanData ? duanData.areas.length + ' khu vực' : '-'}, sis ${sisData ? sisData.totals.shops + ' shop/' + sisData.totals.pg + ' PG' : '-'}. Đã ghi ${tabs.length} tab vào mb2_ocs_tabs.`);
  } finally { await b.close(); }
}

async function upsert(SB_URL, SB_KEY, table, conflict, rows) {
  const res = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${conflict}`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`Supabase ${table} lỗi ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

run().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
