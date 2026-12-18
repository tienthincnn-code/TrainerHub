// Đồng bộ dữ liệu Truyền thông / A2O / Find Master vùng MB2 từ otraining.io.vn vào Supabase.
// Chạy bởi GitHub Actions. Mọi thông tin đăng nhập lấy từ biến môi trường (GitHub Secrets).
// Không in dữ liệu cá nhân ra log.
const OT = 'https://otraining.io.vn';
const VUNG = process.env.VUNG || 'MB2';
const need = k => { const v = process.env[k]; if (!v) throw new Error(`Thiếu secret ${k}`); return v; };
const SB_URL = need('SUPABASE_URL').replace(/\/$/, '');
const SB_KEY = need('SUPABASE_SECRET_KEY');

let cookie = '', bearer = '';
async function otLogin() {
  const r = await fetch(`${OT}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: need('OTRAINING_USERNAME'), password: need('OTRAINING_PASSWORD') }),
  });
  const set = r.headers.getSetCookie?.() || [];
  cookie = set.map(c => c.split(';')[0]).join('; ');
  let body = {}; try { body = await r.json(); } catch {}
  bearer = body.token || body.accessToken || body.access_token || body.data?.token || '';
  if (!r.ok || body.success === false) throw new Error(`Đăng nhập otraining thất bại (HTTP ${r.status}): ${body.message || ''}`);
}
async function ot(path) {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const r = await fetch(OT + path, { headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`${path.split('?')[0]} lỗi HTTP ${r.status}: ${j.message || ''}`);
  return j;
}
async function upsert(table, rows, conflict) {
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${conflict}`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
    if (!r.ok) throw new Error(`Ghi ${table} lỗi ${r.status}: ${await r.text()}`);
  }
}
async function log(ok, rows, message) {
  await fetch(`${SB_URL}/rest/v1/mb2_sync_log`, {
    method: 'POST', headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'otraining', ok, rows, message: String(message).slice(0, 500) }),
  }).catch(() => {});
}
const n = v => (v === null || v === undefined || v === '' ? null : Number(v));
const now = new Date().toISOString();

async function main() {
  await otLogin();
  let total = 0;

  // 1) Trainer + khu vực của vùng
  const f = await ot('/api/manager/filter-options?source=local');
  const areas = (f.areasByVung?.[VUNG] || []).map(a => a.toUpperCase());
  const trainers = (f.trainers || []).filter(t => areas.includes(String(t.area).toUpperCase()))
    .map(t => ({ name: t.full_name, area: String(t.area).toUpperCase(), employee_code: t.employee_code ?? null, otraining_id: t.id ?? null, updated_at: now }));
  await upsert('mb2_trainers', trainers, 'name'); total += trainers.length;

  // 2) Chiến dịch & chương trình truyền thông
  const c = await ot('/api/media-dashboard/campaigns');
  const programs = [];
  for (const [key, list] of Object.entries(c)) {
    if (!Array.isArray(list)) continue;
    const type = key.replace(/_campaigns$/, '');
    for (const camp of list) for (const p of camp.programs || []) programs.push({
      campaign_type: type, campaign_id: camp.id, campaign_name: camp.name, program_id: p.id, program_name: p.name,
      platform: p.platform, start_date: p.start_date, end_date: p.end_date, is_active: !!p.is_active, updated_at: now,
    });
  }
  await upsert('mb2_media_programs', programs, 'campaign_type,program_id'); total += programs.length;

  // 3) Kết quả theo khu vực và theo nhân sự, chỉ các chương trình kết thúc trong 120 ngày gần đây
  const since = Date.now() - 120 * 864e5;
  for (const p of programs.filter(p => !p.end_date || Date.parse(p.end_date) >= since)) {
    const q = `campaignType=${p.campaign_type}&campaignId=${p.campaign_id}&programId=${p.program_id}&vung=${VUNG}&area=`;
    const rb = await ot(`/api/media-dashboard/region-breakdown?${q}`);
    const arows = (rb.breakdown || []).map(b => ({
      campaign_type: p.campaign_type, program_id: p.program_id, area: b.label, total_staff: n(b.total_staff), target: n(b.target),
      completed: n(b.completed), total_posts: n(b.total_posts), completion_pct: n(b.completion_pct), updated_at: now,
    }));
    if (arows.length) await upsert('mb2_media_area', arows, 'campaign_type,program_id,area');
    total += arows.length;

    const srows = [];
    for (let page = 1; page <= 50; page++) {
      const e = await ot(`/api/media-dashboard/employees?${q}&search=&page=${page}&limit=200`);
      const list = e.employees || [];
      for (const s of list) {
        const pr = (s.programs || []).find(x => x.program_id === p.program_id) || {};
        const sum = k => (pr.links || []).reduce((a, l) => a + (Number(l[k]) || 0), 0);
        srows.push({
          campaign_type: p.campaign_type, program_id: p.program_id, user_id: s.user_id, full_name: s.full_name,
          employee_code: s.employee_code, area: s.area, submitted: n(pr.submitted), approved: n(pr.approved), target: n(pr.target),
          completion_pct: n(pr.completion_pct), views: sum('view_count'), likes: sum('reaction_count'), comments: sum('comment_count'),
          shares: sum('share_count'), updated_at: now,
        });
      }
      if (list.length < 200) break;
    }
    if (srows.length) await upsert('mb2_media_staff', srows, 'campaign_type,program_id,user_id');
    total += srows.length;
  }
  await log(true, total, `OK: ${trainers.length} trainer, ${programs.length} chương trình`);
  console.log(`Xong: ${total} dòng`);
}
main().catch(async e => { console.error(e.message); await log(false, 0, e.message); process.exit(1); });
