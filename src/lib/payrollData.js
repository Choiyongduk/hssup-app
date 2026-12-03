// 💰 급여 — Supabase 읽기, 파일, 알림, 인쇄(명세서, 증명서), 엑셀(CSV), 백업 (화면 파일에서 분리)
import { supabase } from './supabase';
import { toast } from './toast';
import { notifyUsers } from './notifications';
import { compressImage } from './images';
import {
  DEFAULT_TIERS, DEFAULT_SERVICES, DEFAULT_ROUTES, DEFAULT_INSURANCE, TYPE_LABEL, LEAVE_KINDS,
  won, monthLabel, periodLabel, payPeriod, employeeNo, todayStr, addDays, termsFor,
} from './payroll';

export const PAYROLL_BUCKET = 'payroll-files';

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

// 회사 정보 기본값 (설정에서 비워져 있으면 이 값을 쓴다)
const DEFAULT_COMPANY = { name: '히썹 아카데미', owner: '박민희', biz_no: '876-03-02463', phone: '010-7643-4551', address: '대전광역시 서구 둔산남로9번길 45, 401호' };

export const normalizeSettings = (d) => ({
  tiers: d?.tiers?.length ? d.tiers.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 })) : DEFAULT_TIERS,
  product_rate: Number(d?.product_rate ?? 20),
  freelancer_tax_rate: Number(d?.freelancer_tax_rate ?? 3.3),
  services: d?.services?.length ? d.services : DEFAULT_SERVICES,
  routes: d?.routes?.length ? d.routes : DEFAULT_ROUTES,
  insurance: { ...DEFAULT_INSURANCE, ...(d?.insurance || {}) },
  savedInsurance: d?.insurance || {},
  company: { ...DEFAULT_COMPANY, ...Object.fromEntries(Object.entries(d?.company || {}).filter(([, v]) => v)) },
  policy: { prorate_freelancer: true, annual_leave: false, overtime_rate: 1, customer_years: 3, ...(d?.policy || {}) },
});

export async function loadSettings() {
  const { data } = await supabase.from('payroll_settings').select('*').eq('id', 1).maybeSingle();
  return normalizeSettings(data);
}

// 급여 기간과 겹치는 휴가 (시작일이 기간 앞 한 달 안쪽인 것까지 받아서 겹치는 것만 남긴다)
export async function fetchLeaves({ employeeId, start, end }) {
  let q = supabase.from('payroll_leaves').select('*').lte('start_date', end).gte('start_date', addDays(start, -40)).order('start_date');
  if (employeeId) q = q.eq('employee_id', employeeId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).filter(l => (l.end_date || l.start_date) >= start);
}

export async function fetchMonth(employeeId, month) {
  const p = payPeriod(month);
  const [m, en, ex, lv] = await Promise.all([
    supabase.from('payroll_months').select('*').eq('employee_id', employeeId).eq('month', month).maybeSingle(),
    supabase.from('payroll_entries').select('*').eq('employee_id', employeeId).eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id'),
    supabase.from('payroll_extras').select('*').eq('employee_id', employeeId).eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id'),
    fetchLeaves({ employeeId, start: p.start, end: p.end }).catch(() => []),
  ]);
  const err = m.error || en.error || ex.error;
  if (err) throw err;
  return { monthRow: m.data || null, entries: en.data || [], extras: ex.data || [], leaves: lv };
}

export async function notifyOwner(title, body) {
  // 직원 계정은 profiles 를 직접 못 읽는다 (본인 + 운영진만). 공개 뷰로 원장님을 찾는다.
  const { data } = await supabase.from('public_profiles').select('id').eq('role', 'admin');
  if (data?.length) await notifyUsers({ title, body, url: '/salary', userIds: data.map(a => a.id) });
}

// ── 파일 (비공개 저장소) ──────────────────────────────
const extOf = (file) => (file.name?.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
const uid = () => (crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

// folder 예) receipts/3, docs/3, company/2026-10, costs/2026-10, backup/2026-10
export async function uploadPayrollFile(folder, file, { compress = true } = {}) {
  const body = compress && file.type?.startsWith('image/') ? await compressImage(file, 1600, 0.85) : file;
  const ext = body === file ? extOf(file) : 'jpg';
  const path = `${folder}/${uid()}.${ext}`;
  const { error } = await supabase.storage.from(PAYROLL_BUCKET).upload(path, body, { contentType: body.type || file.type || 'application/octet-stream', upsert: false });
  if (error) throw error;
  return { path, mime: body.type || file.type, size: body.size || file.size };
}

export async function openPayrollFile(path) {
  const w = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(PAYROLL_BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) {
    w?.close();
    return toast('파일을 열지 못했습니다: ' + (error?.message || ''));
  }
  if (w) w.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

export async function removePayrollFile(path) {
  if (path) await supabase.storage.from(PAYROLL_BUCKET).remove([path]);
}

// ── 인쇄 (새 창. 앱 화면은 고정 레이아웃이라 바로 인쇄하면 잘린다) ──
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PRINT_CSS = `body{font-family:Pretendard,'Malgun Gothic',sans-serif;max-width:680px;margin:32px auto;color:#111;padding:0 16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:20px 0 6px}p{color:#444;margin:4px 0}table{width:100%;border-collapse:collapse;margin:8px 0 16px}
th,td{padding:7px 6px;border-bottom:1px solid #ddd;font-size:13px;text-align:left;vertical-align:top}.r{text-align:right;white-space:nowrap}th{background:#f5f2ee}
.calc{display:block;font-size:11px;color:#777;margin-top:2px}.net{font-size:22px;font-weight:800;text-align:right;margin-top:12px}.note{font-size:11px;color:#666}
.meta td{border:none;padding:2px 6px;font-size:13px}.cert{font-size:15px;line-height:2}.stamp{margin-top:48px;text-align:right;font-size:15px}
@media print{body{margin:12mm auto}}`;

function openPrint(title, body) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>${body}
<script>window.onload=function(){window.print()}</script></body></html>`;
  // 보던 화면 위에서 바로 인쇄한다 (새 창으로 열면 인쇄를 취소하고 돌아왔을 때 보던 화면이 처음으로 돌아갔다)
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  // 인쇄 창이 닫힌 뒤 지운다 (휴대폰 브라우저는 print() 가 바로 돌아오므로 afterprint 를 기다리고, 못 받으면 1분 뒤)
  let removed = false;
  const remove = () => { if (!removed) { removed = true; frame.remove(); } };
  const cleanup = () => {
    frame.contentWindow?.addEventListener('afterprint', () => setTimeout(remove, 500));
    setTimeout(remove, 60000);
  };
  try {
    const doc = frame.contentWindow.document;
    doc.open();
    doc.write(html.replace('<script>window.onload=function(){window.print()}</script>', ''));
    doc.close();
    const go = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } finally {
        cleanup();
      }
    };
    // 글꼴·표가 그려진 다음 인쇄
    if (doc.readyState === 'complete') setTimeout(go, 50); else frame.onload = () => setTimeout(go, 50);
  } catch {
    frame.remove();
    // 인쇄 틀을 못 쓰는 브라우저면 예전처럼 새 창으로
    const w = window.open('', '_blank');
    if (!w) return toast('팝업이 막혀 있습니다. 브라우저에서 팝업을 허용해주세요');
    w.document.write(html);
    w.document.close();
  }
}

// 임금명세서 (근로기준법 제48조 제2항): 식별 정보, 지급일, 항목별 금액과 계산 방법, 공제 내역과 합계, 근로일수와 시간
export function printPayslip(employee, result, month, monthRow = null, company = {}) {
  const regular = employee.employment_type === 'regular';
  const rows = (kind, sign) => result.lines.filter(l => l.kind === kind)
    .map(l => `<tr><td>${esc(l.label)}${l.calc ? `<span class="calc">${esc(l.calc)}</span>` : ''}</td><td class="r">${sign}${won(l.amount)}</td></tr>`).join('');
  const deductTotal = result.lines.filter(l => l.kind === 'deduct').reduce((s, l) => s + l.amount, 0);
  const att = result.attendance;
  const payDay = monthRow?.paid_at || result.payDay || payPeriod(month).payDay;
  const t = termsFor(employee);
  const body = `<h1>${esc(company.name || 'HSSUP')} ${monthLabel(month)} ${t.slip}</h1>
<table class="meta"><tr><td>성명</td><td>${esc(employee.name)}${employee.title ? ` (${esc(employee.title)})` : ''}</td><td>${regular ? '사원번호' : '관리번호'}</td><td>${employeeNo(employee)}</td></tr>
<tr><td>${regular ? '고용 형태' : '계약 형태'}</td><td>${TYPE_LABEL[employee.employment_type]}</td><td>${employee.birth_date ? '생년월일' : ''}</td><td>${esc(employee.birth_date || '')}</td></tr>
<tr><td>${t.period}</td><td>${esc(periodLabel(month).split(',')[0])}</td><td>지급일</td><td>${esc(payDay)}</td></tr>
${regular && att ? `<tr><td>근로일수</td><td>${att.workedDays}일 / 소정 ${att.scheduled}일</td><td>근로시간</td><td>${att.workHours}시간${att.overtimeHours ? ` (추가근무 ${att.overtimeHours}시간)` : ''}</td></tr>` : ''}</table>
<h2>지급</h2><table><tr><th>항목 (계산 방법)</th><th class="r">금액</th></tr>${rows('pay', '')}<tr><th>지급 합계</th><th class="r">${won(result.gross)}</th></tr></table>
<h2>공제</h2><table><tr><th>항목 (계산 방법)</th><th class="r">금액</th></tr>${rows('deduct', '-')}<tr><th>공제 합계</th><th class="r">-${won(deductTotal)}</th></tr></table>
${result.lines.some(l => l.kind === 'plus') ? `<h2>더하는 금액</h2><table>${rows('plus', '+')}</table>` : ''}
<div class="net">실수령액 ${won(result.net)}</div>
${(result.notes || []).map(n => `<p class="note">${esc(n)}</p>`).join('')}
${regular ? '<p class="note">이 명세서는 근로기준법 제48조 제2항에 따른 임금명세서입니다.</p>' : ''}`;
  openPrint(`${employee.name} ${monthLabel(month)} ${t.slip}`, body);
}

const companyBlock = (c) => `<div class="stamp">${esc(todayStr().replace(/-/g, '. '))}<br><br>${esc(c.name || 'HSSUP')}<br>${c.address ? esc(c.address) + '<br>' : ''}${c.biz_no ? '사업자등록번호 ' + esc(c.biz_no) + '<br>' : ''}대표 ${esc(c.owner || '')} (인)</div>`;

// 재직증명서 / 경력증명서
export function printCertificate(kind, employee, company = {}, purpose = '') {
  const career = kind === 'career';
  const freelancer = employee.employment_type === 'freelancer';
  // 프리랜서는 재직, 경력 증명이 아니라 용역 계약, 수행 확인 (근로자식 표현을 남기지 않는다)
  const title = freelancer ? (career ? '용역 수행 확인서' : '용역 계약 확인서') : (career ? '경력증명서' : '재직증명서');
  const until = career ? (employee.resign_date || todayStr()) : '현재';
  const body = `<h1 style="text-align:center;font-size:26px;margin:24px 0 32px">${title}</h1>
<table><tr><th>성명</th><td>${esc(employee.name)}</td><th>생년월일</th><td>${esc(employee.birth_date || '')}</td></tr>
<tr><th>${freelancer ? '계약처' : '소속'}</th><td>${esc(company.name || 'HSSUP')}</td><th>${freelancer ? '분야' : '직위'}</th><td>${esc(employee.title || '')}</td></tr>
<tr><th>${freelancer ? '용역 내용' : '담당 업무'}</th><td colspan="3">${esc(employee.job_desc || employee.title || '')}</td></tr>
<tr><th>${freelancer ? (career ? '계약 기간' : '계약 시작일') : (career ? '근무 기간' : '입사일')}</th><td colspan="3">${esc(employee.hire_date || '')}${career ? ` ~ ${esc(until)}` : ' ~ 현재'}</td></tr>
<tr><th>용도</th><td colspan="3">${esc(purpose || '제출용')}</td></tr></table>
<p class="cert">위 사람은 ${freelancer
    ? (career ? '위 기간 동안 당사와 용역 계약을 맺고 용역을 수행하였음을' : '현재 당사와 용역 계약을 맺고 있음을')
    : (career ? '위 기간 동안 당사에서 근무하였음을' : '현재 당사에 재직 중임을')} ${freelancer ? '확인합니다' : '증명합니다'}.</p>${companyBlock(company)}`;
  openPrint(`${employee.name} ${title}`, body);
}

// 연간 지급 내역 (프리랜서 종합소득세, 직원 확인용) — 확정된 달만
export function printAnnualStatement(employee, year, months, company = {}) {
  const list = months.filter(m => m.result && m.month.startsWith(String(year))).sort((a, b) => a.month.localeCompare(b.month));
  const regular = employee.employment_type === 'regular';
  const sum = (k) => list.reduce((s, m) => s + (Number(m.result[k]) || 0), 0);
  const taxOf = (r) => (regular ? (r.deductions?.income_tax || 0) : (r.incomeTax ?? Math.round((r.tax || 0) / 1.1)));
  const localOf = (r) => (regular ? (r.deductions?.local_tax || 0) : (r.localTax ?? (r.tax || 0) - Math.round((r.tax || 0) / 1.1)));
  const rows = list.map(m => `<tr><td>${monthLabel(m.month)}</td><td class="r">${won(m.result.gross)}</td><td class="r">${won(taxOf(m.result))}</td><td class="r">${won(localOf(m.result))}</td><td class="r">${won(m.result.net)}</td></tr>`).join('');
  const body = `<h1>${year}년 ${regular ? '급여' : '사업소득'} 지급 내역</h1>
<p>${esc(employee.name)} / ${TYPE_LABEL[employee.employment_type]} / ${esc(company.name || 'HSSUP')}</p>
<table><tr><th>달</th><th class="r">지급액(세전)</th><th class="r">소득세</th><th class="r">지방소득세</th><th class="r">실수령</th></tr>${rows}
<tr><th>합계</th><th class="r">${won(sum('gross'))}</th><th class="r">${won(list.reduce((s, m) => s + taxOf(m.result), 0))}</th><th class="r">${won(list.reduce((s, m) => s + localOf(m.result), 0))}</th><th class="r">${won(sum('net'))}</th></tr></table>
<p class="note">확정된 달만 들어 있습니다. 공식 원천징수영수증은 세무사 사무실에서 발급합니다.</p>`;
  openPrint(`${employee.name} ${year}년 지급 내역`, body);
}

// ── 엑셀(CSV) ─────────────────────────────────────────
const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = (head, rows) => '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\n');
export function downloadCsv(filename, head, rows) {
  const blob = new Blob([toCsv(head, rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const lineAmt = (r, label) => r.lines?.find(l => l.label.startsWith(label))?.amount || 0;

// 월 급여대장 (세무사 전달용): rows = [{ emp, result, monthRow }]
export function exportPayrollRegister(month, rows) {
  const head = ['사원번호', '성명', '고용형태', '직급', '종사업무', '급여기간', '지급일', '근로일수', '근로시간',
    '기본급/지원금', '식대(비과세)', '인센티브', '점판수당', '성과급/보너스', '업무비', '지급합계(세전)', '비과세', '과세',
    '국민연금', '건강보험', '장기요양', '고용보험', '소득세', '지방소득세', '기타공제', '공제합계', '실수령'];
  const body = rows.map(({ emp, result: r, monthRow }) => {
    const reg = r.type === 'regular';
    const d = r.deductions || {};
    const deductTotal = (r.lines || []).filter(l => l.kind === 'deduct').reduce((s, l) => s + l.amount, 0);
    return [employeeNo(emp), emp.name, TYPE_LABEL[emp.employment_type], emp.title || '', emp.job_desc || '', periodLabel(month).split(',')[0], monthRow?.paid_at || r.payDay || payPeriod(month).payDay,
      r.attendance?.workedDays ?? '', r.attendance?.workHours ?? '',
      r.basePay, r.meal || 0, r.incentive || 0, r.productBonus || 0, r.bonus || 0, r.expense || 0, r.gross, r.mealFree || 0, r.taxable,
      reg ? d.pension : '', reg ? d.health : '', reg ? d.care : '', reg ? d.employment : '',
      reg ? d.income_tax : (r.incomeTax ?? lineAmt(r, '사업소득세')), reg ? d.local_tax : (r.localTax ?? lineAmt(r, '지방소득세')),
      r.deduction || 0, deductTotal, r.net];
  });
  downloadCsv(`HSSUP_급여대장_${month}.csv`, head, body);
}

// 사업소득 지급명세 (프리랜서, 원천세 신고, 간이지급명세서 자료)
export function exportFreelancerStatement(month, rows) {
  const head = ['성명', '지급일', '지급액(세전)', '소득세(3%)', '지방소득세(0.3%)', '원천징수 합계', '실지급액'];
  const body = rows.filter(r => r.result.type === 'freelancer').map(({ emp, result: r, monthRow }) => {
    const it = r.incomeTax ?? lineAmt(r, '사업소득세'), lt = r.localTax ?? lineAmt(r, '지방소득세');
    return [emp.name, monthRow?.paid_at || r.payDay || payPeriod(month).payDay, r.gross, it, lt, it + lt, r.gross - it - lt];
  });
  downloadCsv(`HSSUP_사업소득지급명세_${month}.csv`, head, body);
}

// 연간 임금대장 (3년 보존): items = [{ emp, month, result }]
export function exportAnnualLedger(year, items) {
  const head = ['사원번호', '성명', '생년월일', '입사일', '종사업무', '달', '근로일수', '근로시간', '추가근무시간', '기본급/지원금', '수당 등', '지급합계', '공제합계', '실수령'];
  const body = items.sort((a, b) => a.emp.id - b.emp.id || a.month.localeCompare(b.month)).map(({ emp, month, result: r }) => {
    const deductTotal = (r.lines || []).filter(l => l.kind === 'deduct').reduce((s, l) => s + l.amount, 0);
    return [employeeNo(emp), emp.name, emp.birth_date || '', emp.hire_date || '', emp.job_desc || emp.title || '', month,
      r.attendance?.workedDays ?? '', r.attendance?.workHours ?? '', r.attendance?.overtimeHours ?? '',
      r.basePay, r.gross - r.basePay, r.gross, deductTotal, r.net];
  });
  downloadCsv(`HSSUP_임금대장_${year}.csv`, head, body);
}

export function entriesCsvRows(entries) {
  return entries.map(e => [e.date, e.customer, e.service, e.pay_method, e.visit_type, e.sales, e.discount, e.discount_note, e.product, e.product_name, e.route, e.keyword,
    e.pay_method === '현금' ? (e.cash_handed ? '전달' : '미전달') : '', e.pay_method === '현금' ? (e.cash_receipt ? '발행' : '') : '']);
}
export const ENTRY_CSV_HEAD = ['날짜', '고객', '시술', '결제', '신/재', '시술금액', '할인', '할인내용', '점판', '점판제품', '방문경로', '키워드', '현금 전달', '현금영수증'];

// ── 백업 ──────────────────────────────────────────────
// 확정할 때 그 달 내역을 비공개 저장소에 엑셀(CSV)로 남긴다
export async function backupMonth(emp, month, entries, extras, result, userId) {
  const lines = (result.lines || []).map(l => [l.kind === 'deduct' ? '공제' : l.kind === 'plus' ? '더함' : '지급', l.label, l.amount, l.calc || '']);
  const csv = toCsv(['구분', '항목', '금액', '계산 방법'], [...lines, ['', '실수령', result.net, ''], ['', '', '', ''], ...[ENTRY_CSV_HEAD], ...entriesCsvRows(entries),
    ['', '', '', ''], ['업무비, 보너스, 공제'], ...extras.map(x => [x.kind, x.date || '', x.description || '', x.amount])]);
  const file = new File([csv], `${month}_${emp.name}.csv`, { type: 'text/csv' });
  const up = await uploadPayrollFile(`backup/${month}`, file, { compress: false });
  await supabase.from('payroll_documents').insert({ employee_id: null, kind: '백업', title: `${monthLabel(month)} ${emp.name} 확정 백업`, path: up.path, mime: 'text/csv', size: up.size, month, shared: false, uploaded_by: userId });
}

// 급여 데이터 전체 (JSON) — 원장님 PC에 내려받고 비공개 저장소에도 한 부 남긴다
export async function fullBackup(userId) {
  const tables = ['payroll_employees', 'payroll_employee_private', 'payroll_months', 'payroll_entries', 'payroll_extras', 'payroll_costs', 'payroll_recurring_costs',
    'payroll_revenues', 'payroll_resignations', 'payroll_leaves', 'payroll_approvals', 'payroll_documents', 'payroll_settings'];
  const out = { exported_at: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    const key = t === 'payroll_employee_private' ? 'employee_id' : 'id';
    out.tables[t] = await fetchAll(() => supabase.from(t).select('*').order(key, { ascending: true }));
  }
  const json = JSON.stringify(out);
  const name = `HSSUP_급여백업_${todayStr()}.json`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = name;
  a.click();
  const up = await uploadPayrollFile(`backup/full`, new File([json], name, { type: 'application/json' }), { compress: false });
  await supabase.from('payroll_documents').insert({ employee_id: null, kind: '백업', title: `전체 백업 ${todayStr()}`, path: up.path, mime: 'application/json', size: up.size, shared: false, uploaded_by: userId });
  return Object.fromEntries(Object.entries(out.tables).map(([k, v]) => [k, v.length]));
}

export const leaveLabel = (l) => `${LEAVE_KINDS[l.kind]?.label || l.kind} ${l.start_date}${l.end_date && l.end_date !== l.start_date ? ` ~ ${l.end_date}` : ''}${l.hours ? ` (${l.hours}시간)` : ''}`;

// ── 결재 서명 (본인 것만 읽고 쓴다. 결재 문서에는 그 순간의 서명을 따로 남긴다) ──
export async function loadMySignature(userId) {
  const { data } = await supabase.from('payroll_signatures').select('image').eq('user_id', userId).maybeSingle();
  return data?.image || null;
}
export async function saveMySignature(userId, image) {
  const { error } = await supabase.from('payroll_signatures').upsert({ user_id: userId, image, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// 결재 문서 인쇄. doc = { no, kindLabel, title, rows: [[항목, 값]], requester, requestedAt, requestSignature, approver, decidedAt, decidedSignature, status, note }
export function printApprovalDoc(doc, company = {}) {
  const sig = (img, name) => (img ? `<img src="${img}" style="height:44px;max-width:120px;object-fit:contain">` : `<span style="font-size:15px">${esc(name || '')}</span>`);
  const stamp = doc.status === 'approved' ? '승인' : doc.status === 'rejected' ? '반려' : doc.status === 'canceled' ? '취소' : '결재 대기';
  const body = `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px">
<div><h1>${esc(doc.kindLabel)}</h1><p>${esc(company.name || 'HSSUP')} / 문서번호 ${esc(doc.no)}</p></div>
<table style="width:auto;min-width:240px;text-align:center"><tr><th style="text-align:center">기안</th><th style="text-align:center">결재</th></tr>
<tr><td style="height:56px;text-align:center">${sig(doc.requestSignature, doc.requester)}</td><td style="text-align:center">${doc.status === 'pending' ? '' : sig(doc.decidedSignature, doc.approver)}</td></tr>
<tr><td style="text-align:center;font-size:11px">${esc(doc.requester)}<br>${esc((doc.requestedAt || '').slice(0, 10))}</td><td style="text-align:center;font-size:11px">${esc(doc.approver || '원장')}<br>${esc((doc.decidedAt || '').slice(0, 10))} ${stamp}</td></tr></table></div>
<table><tr><th style="width:110px">제목</th><td>${esc(doc.title)}</td></tr>
${doc.rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}
${doc.note ? `<tr><th>결재 의견</th><td>${esc(doc.note)}</td></tr>` : ''}</table>`;
  openPrint(`${doc.kindLabel} ${doc.title}`, body);
}
