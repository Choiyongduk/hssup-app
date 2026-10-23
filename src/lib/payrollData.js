// 💰 급여 — Supabase 읽기, 알림, 명세서 인쇄 (화면 파일에서 분리)
import { supabase } from './supabase';
import { toast } from './toast';
import { notifyUsers } from './notifications';
import { DEFAULT_TIERS, DEFAULT_SERVICES, DEFAULT_ROUTES, DEFAULT_INSURANCE, TYPE_LABEL, won, monthLabel, periodLabel } from './payroll';

// Supabase 는 한 번에 1000줄까지만 준다. 시술 내역은 금방 넘으니 나눠서 다 받는다.
export async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

export const normalizeSettings = (d) => ({
  tiers: d?.tiers?.length ? d.tiers.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 })) : DEFAULT_TIERS,
  product_rate: Number(d?.product_rate ?? 20),
  freelancer_tax_rate: Number(d?.freelancer_tax_rate ?? 3.3),
  services: d?.services?.length ? d.services : DEFAULT_SERVICES,
  routes: d?.routes?.length ? d.routes : DEFAULT_ROUTES,
  insurance: { ...DEFAULT_INSURANCE, ...(d?.insurance || {}) },
});

export async function loadSettings() {
  const { data } = await supabase.from('payroll_settings').select('*').eq('id', 1).maybeSingle();
  return normalizeSettings(data);
}

export async function fetchMonth(employeeId, month) {
  const [m, en, ex] = await Promise.all([
    supabase.from('payroll_months').select('*').eq('employee_id', employeeId).eq('month', month).maybeSingle(),
    supabase.from('payroll_entries').select('*').eq('employee_id', employeeId).eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id'),
    supabase.from('payroll_extras').select('*').eq('employee_id', employeeId).eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id'),
  ]);
  const err = m.error || en.error || ex.error;
  if (err) throw err;
  return { monthRow: m.data || null, entries: en.data || [], extras: ex.data || [] };
}

export async function notifyOwner(title, body) {
  // 직원 계정은 profiles 를 직접 못 읽는다 (본인 + 운영진만). 공개 뷰로 원장님을 찾는다.
  const { data } = await supabase.from('public_profiles').select('id').eq('role', 'admin');
  if (data?.length) await notifyUsers({ title, body, url: '/salary', userIds: data.map(a => a.id) });
}

// 명세서를 새 창으로 띄워 인쇄 (PDF 저장도 여기서). 앱 화면은 고정 레이아웃이라 바로 인쇄하면 잘린다.
export function printPayslip(employee, result, month) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = (kind, sign) => result.lines.filter(l => l.kind === kind)
    .map(l => `<tr><td>${esc(l.label)}</td><td class="r">${sign}${won(l.amount)}</td></tr>`).join('');
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(employee.name)} ${monthLabel(month)} 급여 명세서</title>
<style>body{font-family:Pretendard,'Malgun Gothic',sans-serif;max-width:640px;margin:32px auto;color:#111;padding:0 16px}
h1{font-size:20px;margin:0}p{color:#555;margin:4px 0 20px}table{width:100%;border-collapse:collapse;margin-bottom:16px}
th,td{padding:8px 6px;border-bottom:1px solid #ddd;font-size:14px;text-align:left}.r{text-align:right}th{background:#f5f2ee}
.net{font-size:22px;font-weight:800;text-align:right;margin-top:12px}.note{font-size:12px;color:#666}</style></head><body>
<h1>HSSUP ${monthLabel(month)} 급여 명세서</h1><p>${esc(employee.name)}${employee.title ? ' (' + esc(employee.title) + ')' : ''} / ${TYPE_LABEL[employee.employment_type]}<br>급여 기간 ${periodLabel(month)}</p>
<table><tr><th>지급 항목</th><th class="r">금액</th></tr>${rows('pay', '')}<tr><th>세전 합계</th><th class="r">${won(result.gross)}</th></tr></table>
<table><tr><th>공제 항목</th><th class="r">금액</th></tr>${rows('deduct', '-')}</table>
${result.lines.some(l => l.kind === 'plus') ? `<table><tr><th>더하는 금액</th><th class="r">금액</th></tr>${rows('plus', '+')}</table>` : ''}
<div class="net">실수령액 ${won(result.net)}</div>
${(result.notes || []).map(n => `<p class="note">${esc(n)}</p>`).join('')}
<script>window.onload=function(){window.print()}</script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('팝업이 막혀 있습니다. 브라우저에서 팝업을 허용해주세요');
  w.document.write(html);
  w.document.close();
}

