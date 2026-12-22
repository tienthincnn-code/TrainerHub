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

    console.log('FRAME host:', dump.host);
    console.log('loggedIn(region tabs):', dump.loggedIn, '| bodyHas duan:', dump.bodyHas.duan, 'sis:', dump.bodyHas.sis);
    console.log('TAB:', JSON.stringify(dump.tabs));
    console.log('GLOBAL dữ liệu (name -> keys):');
    for (const [nm, keys] of Object.entries(dump.cands)) console.log(`  ${nm}: ${Array.isArray(keys) ? keys.join(',') : keys}`);
    // Phân tích RPC op.exec (JSON lồng 2 lớp) để lộ cấu trúc vùng
    const region = parseRegion(rpc);
    if (region) {
      console.log('REGION keys:', Object.keys(region).join(','));
      for (const k of Object.keys(region)) {
        const v = region[k];
        if (v && typeof v === 'object' && /duAn|duan|shop|sis|15/i.test(k)) {
          console.log(`  >> ${k}:`, Array.isArray(v) ? ('[array ' + v.length + '] e0=' + JSON.stringify(v[0]).slice(0, 300)) : JSON.stringify(v).slice(0, 500));
        }
      }
      // DUMP chi tiết để chốt cách gộp (không in tên/tài khoản cá nhân)
      if (region.duAn && region.duAn.kv) {
        const areas = Object.keys(region.duAn.kv);
        console.log('duAn.kv areas:', areas.join(','));
        const a0 = region.duAn.kv[areas[0]];
        console.log('duAn.kv[0].so pg keys:', a0.so && a0.so.pg ? Object.keys(a0.so.pg).join(',') : '(none)');
        console.log('duAn.kv[0].so tr keys:', a0.so && a0.so.tr ? Object.keys(a0.so.tr).join(',') : '(none)');
        console.log('duAn.kv[0] top keys:', Object.keys(a0).join(','));
      }
      if (region.sis) {
        console.log('sis top keys:', Object.keys(region.sis).join(','));
        const sh = region.sis.shops || [];
        console.log('sis shops count:', sh.length);
        if (sh[0]) { const {pg, ...meta} = sh[0]; console.log('sis shop meta keys:', Object.keys(meta).join(','), '| pg[0] keys:', pg && pg[0] ? Object.keys(pg[0]).join(',') : '(none)'); }
        const byKv = {}; for (const s of sh) { const k = s.kv || '?'; (byKv[k] = byKv[k] || { shops: 0, pg: 0 }); byKv[k].shops++; byKv[k].pg += (s.pg || []).length; }
        console.log('sis theo kv:', JSON.stringify(byKv));
        const nhoms = [...new Set(sh.map(s => s.nhom))]; console.log('sis nhom:', nhoms.join(','));
      }
    } else {
      console.log('CHƯA parse được region từ RPC.');
    }
    console.log(dump.loggedIn ? 'ĐĂNG NHẬP KHU VỰC OK — đã thấy tab vùng.' : 'CHƯA thấy tab vùng.');
  } finally { await b.close(); }
}

run().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
