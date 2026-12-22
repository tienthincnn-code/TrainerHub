// Đồng bộ Dự án OCS (kênh TikTok nhân viên) vùng MB2 vào Supabase.
//   - mb2_ocs:          KPI + chi phí theo (month, area)  [chiHoTro]
//   - mb2_ocs_progress: tiến độ thực thi / cần xử lý theo (month, area)  [nhomCanThiep]
//   - mb2_ocs_tabs:     dữ liệu từng tab của trang khu vực theo (month, tab) dạng JSON
//                       tab = tongquan | hieuqua | nangluc | sellout
// Nguồn: web app OCS (Apps Script, exec công khai, KHÔNG đăng nhập). Playwright headless mở trang,
// chờ app nạp xong rồi đọc thẳng object DATA (tháng đang chạy) trong iframe sandbox; dữ liệu
// Sell-out (theoSP) bắt qua response mạng vì không nằm trong DATA.
// Chạy bởi GitHub Actions. Không in dữ liệu cá nhân ra log (chỉ số liệu tổng hợp).
//
// Chạy 6:00 và 23:50 giờ VN. Lần 23:50 ngày cuối tháng = chốt số liệu tháng.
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
    const ctx = await b.newContext();
    const pg = await ctx.newPage();
    // Bắt dữ liệu Sell-out (theoSP) qua response mạng — không nằm trong object DATA
    let theoSP = null;
    pg.on('response', async r => {
      try {
        if (r.request().method() !== 'POST') return;
        const t = await r.text().catch(() => '');
        if (!t.includes('theoSP')) return;
        const i = t.indexOf('['); if (i < 0) return;
        const a = JSON.parse(t.slice(i));
        (function w(x) {
          if (theoSP) return;
          if (typeof x === 'string' && x.includes('"theoSP"')) { try { const o = JSON.parse(x); if (o.theoSP) theoSP = o.theoSP; } catch (e) {} }
          else if (Array.isArray(x)) x.forEach(w);
        })(a);
      } catch (e) {}
    });

    await pg.goto(OCS_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    // Chờ object DATA (tháng đang chạy) có mặt trong iframe sandbox
    let data = null;
    for (let i = 0; i < 35 && !data; i++) {
      await pg.waitForTimeout(2000);
      for (const f of pg.frames()) {
        const d = await f.evaluate(() => {
          const g = (n) => { try { return eval(n); } catch (e) { return undefined; } };
          let D = null; for (const nm of ['DATA', 'DATA_HIEN_HANH', 'D']) { const v = g(nm); if (v && v.chiHoTro && v.nhomCanThiep) { D = v; break; } }
          if (!D) return null;
          const mien = o => (o && o.theoMien ? o.theoMien.find(x => x.nhan === 'MB2') : null);
          const areasOf = o => (o && o.theoKhuVuc ? o.theoKhuVuc.filter(x => x.mien === 'MB2') : []);
          const cbMien = sec => {
            const tm = D.canhBaoKhongCoVideo && D.canhBaoKhongCoVideo[sec] && D.canhBaoKhongCoVideo[sec].theoMien;
            const r = tm ? tm.find(x => x.mien === 'MB2' || x.nhan === 'MB2') : null;
            return r ? r.soLuong : 0;
          };
          const mct = (D.theoMienChiTiet || []).find(x => x.nhan === 'MB2');
          return {
            ky: D.kyXem,
            // KPI + tiến độ (cột riêng)
            kpiTot: mien(D.chiHoTro), kpiAreas: areasOf(D.chiHoTro),
            progTot: mien(D.nhomCanThiep), progAreas: areasOf(D.nhomCanThiep),
            // Tab Tổng quan khu vực
            doPhuMien: D.doPhu ? D.doPhu.theoMien.find(x => x.nhan === 'MB2') : null,
            doPhuAreas: D.doPhu ? (D.doPhu.theoKhuVuc || []).filter(x => x.mien === 'MB2').map(x => ({ nhan: x.nhan, tyLePhuPct: x.tyLePhuPct, coKenhPG: x.coKenhPG, dangLam: x.dangLam })) : [],
            chuaDangKy: cbMien('chuaDangTrongKy'),
            chuaTungDang: cbMien('chuaTungDang'),
            doiSoat: D.doiSoatNoiBo ? { soPhep: D.doiSoatNoiBo.soPhep, soDat: D.doiSoatNoiBo.soDat, dat: D.doiSoatNoiBo.dat } : null,
            // Tab Hiệu quả nội dung
            hieuTot: (D.theoMien || []).find(x => x.nhan === 'MB2'),
            hieuAreas: mct ? (mct.khuVuc || []).map(x => ({ nhan: x.nhan, views: x.views, likes: x.likes, comments: x.comments, shares: x.shares, video: x.video, soKenh: x.soKenh, tuongTacPct: x.tuongTacPct, coVideo: x.coVideoThangNay })) : [],
            tuongTacNguoi: D.tuongTacNguoi || null,
            // Tab Năng lực PG
            bacFollower: (D.bacFollowerTheoMien && D.bacFollowerTheoMien.MB2) || null,
            trangThaiKenh: D.theoTrangThaiKenh || null,
          };
        }).catch(() => null);
        if (d) { data = d; break; }
      }
    }
    if (!data) throw new Error('Không đọc được dữ liệu OCS (object DATA chưa sẵn sàng)');
    // theoSP (Sell-out) đến qua response mạng, có thể sau khi DATA sẵn sàng — chờ thêm tối đa ~20s
    for (let i = 0; i < 10 && !theoSP; i++) await pg.waitForTimeout(2000);
    // Sell-out: lọc MB2 từ theoSP.reno17
    let sellout = null;
    if (theoSP && theoSP.reno17) {
      const r = theoSP.reno17;
      const mb2 = (r.theoMien || []).find(x => x.nhan === 'MB2') || null;
      const areas = (r.theoKhuVuc || []).filter(x => x.mien === 'MB2').map(x => ({ nhan: x.nhan, nguoi: x.nguoi, video: x.video, views: x.views, tuongTac: x.tuongTac, tuongTacPct: x.tuongTacPct }));
      sellout = { tot: mb2, areas };
    }
    data.sellout = sellout;
    return data;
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

async function main() {
  const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
  const SB_KEY = need('SUPABASE_SECRET_KEY');
  const d = await scrape();
  const month = d.ky;
  if (!month) throw new Error('Không nhận diện được kỳ (tháng)');
  const now = new Date().toISOString();

  // KPI -> mb2_ocs
  const kpi = [];
  if (d.kpiTot) kpi.push({ month, area: 'MB2', dat_kpi: n(d.kpiTot.datKpi), du_moc: n(d.kpiTot.duMoc), ho_tro: n(d.kpiTot.tienHoTro), vinh_danh: n(d.kpiTot.vinhDanhTien), tong_chi: n(d.kpiTot.tongChi), updated_at: now });
  for (const a of AREAS) { const r = d.kpiAreas.find(x => x.nhan === a); if (r) kpi.push({ month, area: a, dat_kpi: n(r.datKpi), du_moc: n(r.duMoc), ho_tro: n(r.tienHoTro), vinh_danh: n(r.vinhDanhTien), tong_chi: n(r.tongChi), updated_at: now }); }

  // Tiến độ -> mb2_ocs_progress
  const prog = [];
  const pr = (area, r) => ({ month, area, tong_nv: n(r.tong), dang_tot: n(r.dangTot), can_xu_ly: n(r.canCanThiep), dao_tao_nd: n(r.daoTaoNoiDung), nang_chat_luong: n(r.nangChatLuong), kich_hoat: n(r.kichHoat), don_doc: n(r.donDoc), chua_ro: n(r.chuaRo), updated_at: now });
  if (d.progTot) prog.push(pr('MB2', d.progTot));
  for (const a of AREAS) { const r = d.progAreas.find(x => x.nhan === a); if (r) prog.push(pr(a, r)); }

  // Từng tab -> mb2_ocs_tabs (JSON)
  const tabs = [];
  const putTab = (tab, payload) => tabs.push({ month, tab, data: payload, updated_at: now });
  putTab('tongquan', {
    phu: d.doPhuMien ? { coKenh: n(d.doPhuMien.coKenh), coKenhPG: n(d.doPhuMien.coKenhPG), chuaCoKenh: n(d.doPhuMien.chuaCoKenh), dangLam: n(d.doPhuMien.dangLam), tyLePhuPct: d.doPhuMien.tyLePhuPct } : null,
    phuAreas: d.doPhuAreas,
    chuaDangKy: n(d.chuaDangKy), chuaTungDang: n(d.chuaTungDang),
    doiSoat: d.doiSoat,
  });
  putTab('hieuqua', {
    tot: d.hieuTot ? { views: n(d.hieuTot.views), likes: n(d.hieuTot.likes), comments: n(d.hieuTot.comments), shares: n(d.hieuTot.shares), tuongTac: n(d.hieuTot.tuongTac), video: n(d.hieuTot.video), follower: n(d.hieuTot.follower), soKenh: n(d.hieuTot.soKenh), tuongTacPct: d.hieuTot.tuongTacPct, coVideo: n(d.hieuTot.coVideoThangNay) } : null,
    areas: d.hieuAreas,
    phanBoTuongTac: d.tuongTacNguoi,
  });
  putTab('nangluc', { bacFollower: d.bacFollower, trangThaiKenh: d.trangThaiKenh });
  putTab('sellout', d.sellout || { tot: null, areas: [] });

  console.log(`OCS ${month} (${MODE}): KPI ${kpi.length}, tiến độ ${prog.length}, tabs ${tabs.length} (sell-out ${d.sellout && d.sellout.tot ? 'có' : 'chưa'}).`);
  if (!kpi.length) throw new Error('Không trích được KPI nào');
  await upsert(SB_URL, SB_KEY, 'mb2_ocs', 'month,area', kpi);
  let progOk = 0, tabsOk = 0;
  if (prog.length) {
    try { await upsert(SB_URL, SB_KEY, 'mb2_ocs_progress', 'month,area', prog); progOk = prog.length; }
    catch (e) { console.log('CẢNH BÁO: chưa ghi được tiến độ: ' + e.message); }
  }
  try { await upsert(SB_URL, SB_KEY, 'mb2_ocs_tabs', 'month,tab', tabs); tabsOk = tabs.length; }
  catch (e) { console.log('CẢNH BÁO: chưa ghi được tabs (bảng mb2_ocs_tabs có thể chưa tạo): ' + e.message); }
  console.log(`Đã ghi mb2_ocs (${kpi.length}) + mb2_ocs_progress (${progOk}) + mb2_ocs_tabs (${tabsOk}) kỳ ${month}.`);
}

main().catch(e => { console.error('THẤT BẠI:', e.message); process.exit(1); });
