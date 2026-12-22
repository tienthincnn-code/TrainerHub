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

    console.log('FRAME host:', dump.host);
    console.log('loggedIn(region tabs):', dump.loggedIn, '| bodyHas duan:', dump.bodyHas.duan, 'sis:', dump.bodyHas.sis);
    console.log('TAB:', JSON.stringify(dump.tabs));
    console.log('GLOBAL dữ liệu (name -> keys):');
    for (const [nm, keys] of Object.entries(dump.cands)) console.log(`  ${nm}: ${Array.isArray(keys) ? keys.join(',') : keys}`);
    const kw = ['duAn', 'duan', '15-31', '15–31', 'shopInShop', 'shop_in_shop', 'theoShop', 'duAnTet', 'Shop in shop'];
    const hits = rpc.filter(t => kw.some(k => t.includes(k)));
    console.log(`RPC: ${rpc.length}, có khóa dự án/shop: ${hits.length}`);
    for (const h of hits.slice(0, 2)) console.log('  hit:', kw.filter(k => h.includes(k)).join(','), 'len', h.length, 'head', h.slice(0, 120).replace(/\s+/g, ' '));
    console.log(dump.loggedIn ? 'ĐĂNG NHẬP KHU VỰC OK — đã thấy tab vùng.' : 'CHƯA thấy tab vùng — cần xem lại luồng/creds.');
  } finally { await b.close(); }
}

run().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
