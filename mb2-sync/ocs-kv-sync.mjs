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

    // chờ vùng nạp xong: tab "Dự án" hoặc "Shop in shop" xuất hiện, hoặc global dữ liệu vùng
    let region = null;
    for (let i = 0; i < 30 && !region; i++) {
      await pg.waitForTimeout(2000);
      region = await fr.evaluate(() => {
        const g = (k) => { try { return eval(k); } catch (e) { return undefined; } };
        // gom các global là object lớn, tìm object chứa dữ liệu vùng
        const names = Object.getOwnPropertyNames(window);
        const cands = {};
        for (const nm of names) {
          let v; try { v = window[nm]; } catch (e) { continue; }
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            const keys = Object.keys(v);
            if (keys.length >= 3) cands[nm] = keys.slice(0, 60);
          }
        }
        // phát hiện đăng nhập thành công: có tab text "Dự án" / "Shop in shop"
        const tabs = [...document.querySelectorAll('.tab, button, [role=tab]')].map(e => (e.textContent || '').trim()).filter(Boolean);
        const loggedIn = tabs.some(t => /Dự án|Shop in shop|Năng lực PG|Tổng quan khu vực/i.test(t));
        const errTxt = (document.body.innerText.match(/sai|không đúng|thất bại|lỗi đăng nhập/i) || [])[0] || '';
        return loggedIn || Object.keys(cands).length ? { loggedIn, tabs: tabs.slice(0, 20), cands, errTxt } : null;
      }).catch(() => null);
      if (region && region.loggedIn) break;
    }
    if (!region) throw new Error('Không nạp được dữ liệu vùng sau đăng nhập');
    if (region.errTxt) throw new Error('Đăng nhập khu vực có thể lỗi: ' + region.errTxt);

    // In cấu trúc để chốt cách trích (lần đầu). Không in giá trị dữ liệu cá nhân.
    console.log('TAB vùng:', JSON.stringify(region.tabs));
    console.log('GLOBAL objects (name -> keys):');
    for (const [nm, keys] of Object.entries(region.cands)) console.log(`  ${nm}: ${keys.join(',')}`);
    // soi RPC: liệt kê các khóa cấp cao xuất hiện, lọc liên quan dự án/shop
    const kw = ['duAn', 'duan', '15-31', '15–31', 'shopInShop', 'shop_in_shop', 'shopInshop', 'sis', 'theoShop', 'duAnTet'];
    const hits = rpc.filter(t => kw.some(k => t.includes(k)));
    console.log(`RPC bắt được: ${rpc.length}, có khóa dự án/shop: ${hits.length}`);
    for (const h of hits.slice(0, 3)) {
      const found = kw.filter(k => h.includes(k));
      console.log('  RPC hit keys:', found.join(','), ' len=', h.length);
    }

    // TODO sau khi biết cấu trúc: trích MB2 cho 'duan' & 'sis' rồi upsert mb2_ocs_tabs.
    // Tạm thời chưa ghi để tránh ghi rác; chỉ xác nhận đăng nhập + lộ cấu trúc.
    console.log('ĐĂNG NHẬP KHU VỰC OK. Chờ chốt cấu trúc 2 tab để thêm phần trích + ghi.');
  } finally { await b.close(); }
}

run().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
