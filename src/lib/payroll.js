// 💰 급여 계산 — 화면(직원·원장님)과 확정 스냅샷이 모두 이 함수 하나로 계산한다.
//   프리랜서: 옛 salary.hssup.co.kr 과 같은 공식 (지원금 공제 없음, 점판 20%). 원천세만 신고서처럼 3% + 0.3% 로 나눠 10원 미만을 버린다.
//   정규직: 4대보험은 공단 방식(신고한 보수월액, 입사·퇴사 달 규칙), 소득세는 국세청 간이세액표 값을 그대로 쓴다.
//   계산 규칙을 바꾸면 CALC_VERSION 을 올린다. 확정된 달은 확정할 때의 결과(result)를 그대로 보여준다.
import { INCOME_TAX_ROWS, INCOME_TAX_AT_10M } from './incomeTaxTable.js';

export const CALC_VERSION = 2;

export const DEFAULT_TIERS = [
  { threshold: 0, rate: 30 },
  { threshold: 5000000, rate: 40 },
  { threshold: 10000000, rate: 50 },
];

export const DEFAULT_SERVICES = [
  '속눈썹펌', '속눈썹연장', '볼륨브로우', '눈썹정리', '아이라인', '엠브', '눈썹', '입술', '헤어라인', '브로우',
  '리터치', '컬러핏', '틴팅', '언더펌', '수분', '리얼엠보', '리커버브로우', '브로우틴팅', '미인점', 'SMP',
];
export const DEFAULT_ROUTES = ['인스타광고', '인스타검색', '네이버블로그', '네이버검색', '지인소개', '제휴업체', '외부배너', '기타'];
export const PAY_METHODS = ['이체', '카드', '현금'];
export const COST_CATEGORIES = ['재료비', '임대료', '광고비', '공과금', '세무, 노무 수수료', '소모품', '기타'];
export const REVENUE_CATEGORIES = ['교육', '재료', '정부지원금', '기타'];
export const RESIGN_REASONS = ['자진 퇴사', '계약 만료', '권고사직', '해고', '기타'];
// 프리랜서 계약 종료 사유 (근로자식 표현인 퇴사, 권고사직, 해고를 쓰지 않는다)
export const CONTRACT_END_REASONS = ['계약 만료', '합의 종료', '계약 해지', '기타'];
export const RESIGN_CHECKLIST = [
  { key: 'final_pay', label: '마지막 달 급여 정산' },
  { key: 'insurance_loss', label: '4대보험 자격상실 신고 (정규직, 퇴사 다음 달 15일까지)' },
  { key: 'severance_paid', label: '퇴직금 지급 (퇴사 후 14일 이내)' },
  { key: 'documents', label: '경력증명서, 원천징수영수증 등 서류 전달' },
  { key: 'account_unlinked', label: '앱 계정 급여 연결 해제' },
];
export const DOC_KINDS = ['근로계약서', '용역계약서', '통장사본', '자격증', '보건증', '기타'];
export const COMPANY_DOC_KINDS = ['세무사 급여대장', '4대보험 고지서', '원천세 신고서', '백업', '기타'];

// 휴가, 근무 기록 종류. paid: 급여에서 빼지 않는 날 / count: 연차에서 빠지는 일수 비율
export const LEAVE_KINDS = {
  annual: { label: '연차', paid: true, count: 1 },
  half: { label: '반차', paid: true, count: 0.5 },
  family: { label: '경조사', paid: true, count: 0 },
  sick: { label: '병가', paid: false, count: 0 },
  unpaid: { label: '무급휴가', paid: false, count: 0 },
  absence: { label: '결근', paid: false, count: 0, ownerOnly: true },
  overtime: { label: '추가근무', paid: true, count: 0, hours: true },
  other: { label: '기타', paid: true, count: 0 },
  lunch: { label: '점심연장', paid: true, count: 0, lunch: true },   // 복지: 한 달에 4번 점심시간 1시간 30분 (근무일수, 급여에 영향 없음)
};
// 결재 (휴가, 점심연장 말고 나머지): 원장님이 승인하면 끝. 지출 결의는 승인할 때 업무비로 바로 넣을 수 있다.
export const APPROVAL_KINDS = {
  expense: { label: '지출 결의', amount: true },
  purchase: { label: '구매 요청', amount: true },
  general: { label: '일반 품의', amount: false },
  trip: { label: '출장', amount: 'optional', trip: true },   // 기간, 출장지, 예상 비용(선택)
};
export const APPROVAL_STATUS = { pending: '결재 대기', approved: '승인', rejected: '반려', canceled: '취소' };
export const DEFAULT_LUNCH = { per_month: 4, minutes: 90 };
// 이번 달(달력 기준) 점심연장 사용 횟수: 승인 + 대기
export const lunchUsed = (leaves, month) => leaves.filter(l => l.kind === 'lunch' && l.status !== 'rejected' && l.start_date?.startsWith(month)).length;
export const LEAVE_STATUS = { pending: '승인 대기', approved: '승인', rejected: '반려' };

// 2026년 기준. 근로자 몫 %(사업주도 같은 비율을 낸다. 고용보험만 사업주가 더 낸다)
export const DEFAULT_INSURANCE = {
  pension: 4.75,               // 국민연금 (2026년 9.5%의 절반)
  health: 3.595,               // 건강보험 (2026년 7.19%의 절반)
  care_of_health: 13.14,       // 장기요양 = 건강보험료의 13.14%
  employment: 0.9,             // 고용보험 근로자
  employer_employment_extra: 0.25, // 고용안정, 직업능력개발 (150인 미만, 사업주만)
  industrial: 0.7,             // 산재보험 (업종별로 다름, 사업주만)
  meal_nontax_max: 200000,     // 식대 비과세 한도
  min_wage_hourly: 10320,      // 2026년 최저임금
  min_wage_hours: 209,         // 주 40시간 월 환산
};

// 국민연금 기준소득월액 상한, 하한은 매년 7월에 바뀐다. 설정에 직접 넣은 값이 있으면 그 값을 쓴다.
const PENSION_LIMITS = [
  { from: '2025-07', min: 400000, max: 6370000 },
  { from: '2026-07', min: 410000, max: 6590000 },
];
export function pensionLimits(month, ins = {}) {
  let cur = PENSION_LIMITS[0];
  PENSION_LIMITS.forEach(p => { if (month >= p.from) cur = p; });
  return { min: Number(ins.pension_min) || cur.min, max: Number(ins.pension_max) || cur.max };
}

// 간이세액표 자녀 세액공제 (8세 이상 20세 이하 자녀). 지급일 기준으로 고른다.
const CHILD_CREDIT = [
  { from: '2024-02-29', one: 12500, two: 29160, extra: 25000 },
  { from: '2026-03-01', one: 20830, two: 45830, extra: 33330 },
];
export function childCredit(children, payDay) {
  const n = Math.max(0, Math.round(Number(children) || 0));
  if (!n) return 0;
  let c = CHILD_CREDIT[0];
  CHILD_CREDIT.forEach(x => { if (payDay >= x.from) c = x; });
  return n === 1 ? c.one : c.two + c.extra * (n - 2);
}

export const STATUS_LABEL = {
  draft: { label: '작성 중', tone: 'muted' },
  submitted: { label: '제출됨', tone: 'primary' },
  confirmed: { label: '확정', tone: 'ink' },
  paid: { label: '지급 완료', tone: 'ink' },
};
export const monthStatus = (row) => (row?.status === 'confirmed' && row?.paid_at ? 'paid' : row?.status || 'draft');

export const TYPE_LABEL = { freelancer: '프리랜서', regular: '정규직' };

// ── 용어 ──────────────────────────────────────────────
//   프리랜서는 근로자가 아니다. 급여, 입사, 퇴사, 수습, 재직 같은 근로자식 표현이 기록으로 남으면
//   나중에 근로자성 다툼(퇴직금, 4대보험)에서 불리할 수 있어서, 프리랜서 화면과 문서는 정산, 계약 용어를 쓴다.
const FREELANCER_TERMS = {
  pay: '정산', slip: '정산 내역서', expected: '예상 정산', net: '정산 금액', period: '정산 기간',
  start: '계약 시작일', end: '계약 종료일', leave: '계약 종료', leaveAction: '계약 종료', rejoin: '재계약',
  trial: '시범 기간', trialRate: '정산율', base: '기본 수수료', worked: '계약', member: '프리랜서',
  endReasons: CONTRACT_END_REASONS,
};
const EMPLOYEE_TERMS = {
  pay: '급여', slip: '임금명세서', expected: '예상 급여', net: '실수령액', period: '급여 기간',
  start: '입사일', end: '퇴사일', leave: '퇴사', leaveAction: '퇴사 처리', rejoin: '재입사',
  trial: '수습', trialRate: '지급률', base: '기본급', worked: '재직', member: '직원',
  endReasons: RESIGN_REASONS,
};
export const termsFor = (emp) => (emp?.employment_type === 'freelancer' ? FREELANCER_TERMS : EMPLOYEE_TERMS);
export const employeeNo = (emp) => (emp?.id ? `HS-${String(emp.id).padStart(4, '0')}` : '');

export const won = (n) => '₩' + Math.round(n || 0).toLocaleString('ko-KR');
export const man = (n) => Math.round((n || 0) / 10000).toLocaleString('ko-KR') + '만';
const nf = (n) => Math.round(n || 0).toLocaleString('ko-KR');
const pct = (r) => `${Math.round(r * 1000) / 10}%`;
// 10원 미만 버림. 3,000,000 × 3.595% 가 107,849.999... 로 나오는 소수 오차를 먼저 지운다.
const floor10 = (n) => Math.floor(Math.round((n || 0) * 100) / 1000) * 10;

// ── 날짜 ──────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toDate = (s) => (s ? new Date(s + 'T00:00:00') : null);
export function todayStr() { return ymd(new Date()); }
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export const shiftMonth = (month, diff) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + diff, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const monthLabel = (month) => { const [y, m] = month.split('-'); return `${y}년 ${Number(m)}월`; };
export const daysInMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };
export const lastMonths = (count, from = thisMonth()) => Array.from({ length: count }, (_, i) => shiftMonth(from, -(count - 1 - i)));
export const addMonthsToDate = (dateStr, months) => {
  const d = toDate(dateStr);
  if (!d) return '';
  return ymd(new Date(d.getFullYear(), d.getMonth() + months, d.getDate() - 1));
};
export const addDays = (dateStr, days) => { const d = toDate(dateStr); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)); };
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000) + 1;
export const dDay = (dateStr, from = todayStr()) => Math.round((toDate(dateStr) - toDate(from)) / 86400000);
function eachDate(start, end, fn) {
  const s = toDate(start), e = toDate(end);
  for (let d = new Date(s); d <= e; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) fn(ymd(d), d.getDay());
}

// ── 급여 기간 ─────────────────────────────────────────
//   히썹은 전달 28일 ~ 이번 달 27일을 '이번 달 급여'로 계산하고, 이번 달 말일에 준다.
//   예) 10월 급여 = 9/28 ~ 10/27, 10/31 지급
export const PAY_PERIOD_START_DAY = 28;
export function payPeriod(month) {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(y, m - 2, PAY_PERIOD_START_DAY);
  const end = new Date(y, m - 1, PAY_PERIOD_START_DAY - 1);
  return { start: ymd(start), end: ymd(end), days: Math.round((end - start) / 86400000) + 1, payDay: ymd(new Date(y, m, 0)) };
}
// 이 날짜가 들어가는 급여 달 (28일부터는 다음 달 급여)
export const payMonthOf = (dateStr) => {
  const d = toDate(dateStr);
  const n = d.getDate() >= PAY_PERIOD_START_DAY ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : d;
  return `${n.getFullYear()}-${pad(n.getMonth() + 1)}`;
};
export const inPeriod = (dateStr, month) => { const p = payPeriod(month); return !!dateStr && dateStr >= p.start && dateStr <= p.end; };
const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8))}`;
export const periodLabel = (month) => { const p = payPeriod(month); return `${md(p.start)} ~ ${md(p.end)}, ${md(p.payDay)} 지급`; };
// 직원: 지금 입력하는 급여 달 (28일부터는 다음 달)
export const currentPayMonth = () => payMonthOf(todayStr());

// 급여 기간 중 재직한 날 / 수습이었던 날 (달력 기준 일수)
export function workDays(emp, month) {
  const period = payPeriod(month);
  let worked = 0, probation = 0;
  eachDate(period.start, period.end, (ds) => {
    if (emp.hire_date && ds < emp.hire_date) return;
    if (emp.resign_date && ds > emp.resign_date) return;
    worked++;
    if (emp.probation_end && ds <= emp.probation_end) probation++;
  });
  return { total: period.days, worked, probation };
}

// 지원금, 기본급에 곱하는 비율 + 인센티브에 곱하는 수습 비율
function payFactors(emp, month, prorate = true) {
  const w = workDays(emp, month);
  const worked = prorate ? w.worked : w.total;
  const probation = Math.min(w.probation, worked);
  const rate = (Number(emp.probation_rate ?? 100) || 0) / 100;
  const baseFactor = w.total ? (worked - probation + probation * rate) / w.total : 1;
  const incFactor = emp.probation_scope === 'all' && worked ? (worked - probation + probation * rate) / worked : 1;
  return { total: w.total, worked, probation, rate, baseFactor, incFactor };
}

// 명세서에 적는 계산 방법 (임금명세서 기재 사항)
function baseCalcText(full, f, trial = '수습') {
  if (!full || (f.worked === f.total && !f.probation)) return '';
  const normal = f.worked - f.probation;
  if (f.probation === f.total) return `${nf(full)} × ${trial} ${pct(f.rate)}`;
  if (f.probation && normal) return `${nf(full)} × (${trial} ${f.probation}일 × ${pct(f.rate)} + ${normal}일) / ${f.total}일`;
  if (f.probation) return `${nf(full)} × ${trial} ${f.probation}일 × ${pct(f.rate)} / ${f.total}일`;
  return `${nf(full)} × ${f.worked}일 / ${f.total}일`;
}

export function incentiveInfo(incBase, emp, settings) {
  if (emp.incentive_type === 'none') return { rate: 0, label: '없음' };
  if (emp.incentive_type === 'custom' && emp.incentive_rate != null && emp.incentive_rate !== '') {
    return { rate: Number(emp.incentive_rate) / 100, label: `${Number(emp.incentive_rate)}% 고정` };
  }
  const tiers = (settings?.tiers?.length ? settings.tiers : DEFAULT_TIERS).slice().sort((a, b) => a.threshold - b.threshold);
  let chosen = tiers[0];
  tiers.forEach(t => { if (incBase >= (t.threshold || 0)) chosen = t; });
  const next = tiers.find(t => t.threshold > incBase);
  return { rate: (chosen.rate || 0) / 100, label: `${chosen.rate}%`, next: next ? { ...next, need: next.threshold - incBase } : null };
}

export const sumBy = (rows, key) => (rows || []).reduce((s, r) => s + (Number(r[key]) || 0), 0);
const extrasOf = (extras, kind) => sumBy((extras || []).filter(x => x.kind === kind), 'amount');

// ── 근로소득 간이세액표 ───────────────────────────────
//   monthlyTaxable: 비과세(식대 등)를 뺀 월 급여 / family: 공제대상가족 수(본인 포함) / children: 8~20세 자녀 수
//   ratio: 근로자가 고른 원천징수 비율 80, 100, 120
function findRow(thousand) {
  let lo = 0, hi = INCOME_TAX_ROWS.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, r = INCOME_TAX_ROWS[mid];
    if (thousand < r[0]) hi = mid - 1;
    else if (thousand >= r[1]) lo = mid + 1;
    else return r;
  }
  return null;
}
export function incomeTaxByTable(monthlyTaxable, family = 1, children = 0, ratio = 100, payDay = todayStr()) {
  const pay = Math.max(0, Number(monthlyTaxable) || 0);
  const n = Math.max(1, Math.round(Number(family) || 1));
  const pick = (vals) => (n <= 11 ? vals[n - 1] : Math.max(0, vals[10] - (vals[9] - vals[10]) * (n - 11)));
  let tax;
  if (pay < 770000) tax = 0;
  else if (pay <= 10000000) {
    const row = findRow(pay / 1000);
    tax = row ? pick(row.slice(2)) : pick(INCOME_TAX_AT_10M);
  } else {
    const base = pick(INCOME_TAX_AT_10M);
    const over = (x) => pay - x;
    if (pay <= 14e6) tax = base + over(10e6) * 0.98 * 0.35 + 25000;
    else if (pay <= 28e6) tax = base + 1397000 + over(14e6) * 0.98 * 0.38;
    else if (pay <= 30e6) tax = base + 6610600 + over(28e6) * 0.98 * 0.40;
    else if (pay <= 45e6) tax = base + 7394600 + over(30e6) * 0.40;
    else if (pay <= 87e6) tax = base + 13394600 + over(45e6) * 0.42;
    else tax = base + 31034600 + over(87e6) * 0.45;
    tax = floor10(tax);
  }
  tax = Math.max(0, tax - childCredit(children, payDay));
  return floor10(tax * (Number(ratio) || 100) / 100);
}

// ── 4대보험 부과 여부 ─────────────────────────────────
//   급여 달과 같은 달력 달의 보험료를 뗀다 (10월 급여 → 10월분).
//   국민연금, 건강보험: 1일 입사가 아니면 입사한 달은 안 붙는다 (국민연금은 본인이 원하면 첫 달부터).
//   퇴사한 날이 속한 달까지는 붙는다. 고용보험은 실제 받은 급여로 매달 붙는다.
export function insuranceRule(emp, month) {
  const start = `${month}-01`, end = `${month}-${pad(daysInMonth(month))}`;
  const hiredThisMonth = !!emp.hire_date && emp.hire_date >= start && emp.hire_date <= end;
  const firstDay = hiredThisMonth && emp.hire_date.endsWith('-01');
  const employed = (!emp.hire_date || emp.hire_date <= end) && (!emp.resign_date || emp.resign_date >= start);
  return {
    pension: employed && (!hiredThisMonth || firstDay || !!emp.pension_first_month),
    health: employed && (!hiredThisMonth || firstDay),
    employment: employed,
    hiredThisMonth,
  };
}

// ── 근무, 휴가 요약 (임금명세서의 근로일수, 근로시간) ─
export const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];
export function scheduledDates(emp, start, end) {
  const days = new Set((emp.work_days?.length ? emp.work_days : DEFAULT_WORK_DAYS).map(Number));
  const out = [];
  eachDate(start, end, (ds, dow) => {
    if (emp.hire_date && ds < emp.hire_date) return;
    if (emp.resign_date && ds > emp.resign_date) return;
    if (days.has(dow)) out.push(ds);
  });
  return out;
}
// 휴가 신청 하나가 연차 몇 일인지 (근무 요일만 센다)
export function leaveDayCount(emp, leave) {
  const k = LEAVE_KINDS[leave.kind];
  if (!k || k.hours || k.lunch) return 0;
  const n = scheduledDates(emp, leave.start_date, leave.end_date || leave.start_date).length;
  return leave.kind === 'half' ? n * 0.5 : n;
}
export function attendanceSummary(emp, month, leaves = []) {
  const p = payPeriod(month);
  const dates = scheduledDates(emp, p.start, p.end);
  const hours = Number(emp.daily_hours) || 8;
  const byKind = {};
  let leaveDays = 0, unpaidDays = 0, overtimeHours = 0;
  leaves.filter(l => l.status === 'approved').forEach(l => {
    const k = LEAVE_KINDS[l.kind] || LEAVE_KINDS.other;
    if (k.lunch) return;
    if (k.hours) {
      if (inPeriod(l.start_date, month)) overtimeHours += Number(l.hours) || 0;
      return;
    }
    const n = dates.filter(ds => ds >= l.start_date && ds <= (l.end_date || l.start_date)).length * (l.kind === 'half' ? 0.5 : 1);
    if (!n) return;
    byKind[l.kind] = (byKind[l.kind] || 0) + n;
    leaveDays += n;
    if (!(l.paid ?? k.paid)) unpaidDays += n;
  });
  const workedDays = Math.max(0, dates.length - leaveDays);
  return { scheduled: dates.length, workedDays, workHours: workedDays * hours + overtimeHours, leaveDays, unpaidDays, overtimeHours, byKind, dailyHours: hours };
}

// ── 연차 (입사일 기준) ────────────────────────────────
//   1년 미만: 한 달 개근마다 1일 (최대 11일) / 1년 이상: 15일 + 2년마다 1일 (최대 25일)
//   5인 미만 사업장은 법적 의무가 아니라서 설정에서 켰을 때만 보여준다.
export function annualLeaveStatus(emp, leaves = [], asOf = todayStr()) {
  if (!emp?.hire_date || asOf < emp.hire_date) return null;
  const hire = toDate(emp.hire_date), now = toDate(asOf);
  let years = now.getFullYear() - hire.getFullYear();
  if (now.getMonth() < hire.getMonth() || (now.getMonth() === hire.getMonth() && now.getDate() < hire.getDate())) years--;
  const anniv = (k) => ymd(new Date(hire.getFullYear() + k, hire.getMonth(), hire.getDate()));
  let granted, start, end;
  if (years < 1) {
    let months = (now.getFullYear() - hire.getFullYear()) * 12 + now.getMonth() - hire.getMonth();
    if (now.getDate() < hire.getDate()) months--;
    granted = Math.max(0, Math.min(11, months));
    start = emp.hire_date; end = addDays(anniv(1), -1);
  } else {
    granted = Math.min(25, 15 + Math.floor((years - 1) / 2));
    start = anniv(years); end = addDays(anniv(years + 1), -1);
  }
  const used = leaves
    .filter(l => l.status === 'approved' && (LEAVE_KINDS[l.kind]?.count || 0) > 0 && l.start_date >= start && l.start_date <= end)
    .reduce((s, l) => s + (Number(l.days) || leaveDayCount(emp, l)), 0);
  return { years, granted, used, remaining: granted - used, start, end };
}

// ── 한 달 급여 계산 ────────────────────────────────────
//   lines: 명세서 줄 (kind: pay 지급 / deduct 공제 / plus 실수령에 더함), calc 는 계산 방법
//   gross: 세전 지급액, net: 실수령, employerCost: 원장님이 실제로 쓰는 돈 (사업주 4대보험, 퇴직금 적립 포함)
export function calcPay({ employee, month, entries = [], extras = [], settings = {}, override = null, leaves = [] }) {
  const emp = employee || {};
  const ins = { ...DEFAULT_INSURANCE, ...(settings.insurance || {}) };
  const policy = settings.policy || {};
  const regular = emp.employment_type === 'regular';
  const period = payPeriod(month);
  const f = payFactors(emp, month, regular || policy.prorate_freelancer !== false);
  const fullBase = Number(emp.base_pay) || 0;
  const basePay = Math.round(fullBase * f.baseFactor);
  const expense = extrasOf(extras, 'expense');
  const bonus = extrasOf(extras, 'bonus');
  const deduction = extrasOf(extras, 'deduction');
  const sales = sumBy(entries, 'sales'), product = sumBy(entries, 'product'), discount = sumBy(entries, 'discount');
  const incBase = sales - discount;
  const inc = incentiveInfo(incBase, emp, settings);
  const t = termsFor(emp);
  const incCalc = (rateLabel) => `(매출 ${nf(sales)}${discount ? ` - 할인 ${nf(discount)}` : ''}) × ${rateLabel}${f.incFactor < 1 ? ` × ${t.trial} 반영 ${pct(f.incFactor)}` : ''}`;
  const lines = [];
  const notes = [`${t.period} ${periodLabel(month)}`];
  if (f.worked < f.total) notes.push(`${t.period} 중 ${t.worked} ${f.worked}일 / ${f.total}일 (일할 계산)`);
  if (f.probation > 0) notes.push(`${t.trial} ${f.probation}일, ${t.trialRate} ${Math.round(f.rate * 100)}%${emp.probation_scope === 'all' ? ' (인센티브 포함)' : ''}`);
  const common = { version: CALC_VERSION, month, period, payDay: period.payDay, sales, product, discount, incBase, basePay, bonus, expense, deduction, factors: f };

  if (regular) {
    const mealFull = Number(emp.meal_allowance) || 0;
    const meal = Math.round(mealFull * (f.total ? f.worked / f.total : 0));
    const mealFree = Math.min(meal, ins.meal_nontax_max);
    const incentive = emp.incentive_type === 'none' || !entries.length ? 0 : Math.round(Math.max(0, incBase * inc.rate) * f.incFactor);
    const gross = basePay + meal + bonus + incentive;
    const taxable = gross - mealFree;
    const rule = insuranceRule(emp, month);
    const insured = Number(emp.insured_wage) > 0 ? Number(emp.insured_wage) : taxable;
    const limits = pensionLimits(month, ins);
    const pensionBase = Math.min(Math.max(insured, limits.min), limits.max);
    const auto = {
      pension: rule.pension && insured > 0 ? floor10(pensionBase * ins.pension / 100) : 0,
      health: rule.health ? floor10(insured * ins.health / 100) : 0,
      employment: rule.employment ? floor10(taxable * ins.employment / 100) : 0,
    };
    auto.care = floor10(auto.health * ins.care_of_health / 100);
    auto.income_tax = incomeTaxByTable(taxable, emp.dependents, emp.children, emp.tax_rate_choice, period.payDay);
    auto.local_tax = floor10(auto.income_tax * 0.1);
    const has = (k) => override && override[k] !== undefined && override[k] !== null && override[k] !== '';
    const pick = (k) => (has(k) ? Number(override[k]) : auto[k]);
    const d = { pension: pick('pension'), health: pick('health'), care: pick('care'), employment: pick('employment'), income_tax: pick('income_tax'), local_tax: pick('local_tax') };
    const totalDeduct = d.pension + d.health + d.care + d.employment + d.income_tax + d.local_tax + deduction;
    const net = gross - totalDeduct + expense;
    const employerIns = d.pension + d.health + d.care + floor10(taxable * (ins.employment + ins.employer_employment_extra) / 100) + floor10(taxable * ins.industrial / 100);
    const severanceAccrual = Math.round(gross / 12);
    const att = attendanceSummary(emp, month, leaves);
    const hourly = (fullBase + mealFull) / ins.min_wage_hours;   // 통상시급 (월 209시간)
    att.suggest = {
      absence: Math.round(hourly * att.dailyHours * att.unpaidDays),
      overtime: Math.round(hourly * att.overtimeHours * (Number(policy.overtime_rate) || 1)),
    };
    const insuredLabel = Number(emp.insured_wage) > 0 ? '보수월액' : '과세 급여';
    const skip = '입사한 달이라 부과하지 않음';
    const fixed = (k) => (has(k) ? '세무사, 고지서 확정값' : null);

    lines.push({ kind: 'pay', label: '기본급', amount: basePay, calc: baseCalcText(fullBase, f) });
    if (meal) lines.push({ kind: 'pay', label: '식대 (비과세)', amount: meal, calc: meal !== mealFull ? `${nf(mealFull)} × ${f.worked}일 / ${f.total}일` : '' });
    if (incentive) lines.push({ kind: 'pay', label: '매출 인센티브', amount: incentive, calc: incCalc(inc.label) });
    if (bonus) lines.push({ kind: 'pay', label: '성과급, 수당', amount: bonus, calc: '' });
    lines.push({ kind: 'deduct', label: '국민연금', amount: d.pension, calc: fixed('pension') || (rule.pension ? `${insuredLabel} ${nf(pensionBase)} × ${ins.pension}%` : skip) });
    lines.push({ kind: 'deduct', label: '건강보험', amount: d.health, calc: fixed('health') || (rule.health ? `${insuredLabel} ${nf(insured)} × ${ins.health}%` : skip) });
    lines.push({ kind: 'deduct', label: '장기요양보험', amount: d.care, calc: fixed('care') || (rule.health ? `건강보험료 × ${ins.care_of_health}%` : skip) });
    lines.push({ kind: 'deduct', label: '고용보험', amount: d.employment, calc: fixed('employment') || `과세 급여 ${nf(taxable)} × ${ins.employment}%` });
    lines.push({ kind: 'deduct', label: '소득세', amount: d.income_tax, calc: fixed('income_tax') || `간이세액표 (과세 ${nf(taxable)}, 가족 ${Math.max(1, Number(emp.dependents) || 1)}명${Number(emp.children) ? `, 자녀 ${emp.children}명` : ''}${Number(emp.tax_rate_choice) && Number(emp.tax_rate_choice) !== 100 ? `, ${emp.tax_rate_choice}%` : ''})` });
    lines.push({ kind: 'deduct', label: '지방소득세', amount: d.local_tax, calc: fixed('local_tax') || '소득세 × 10%' });
    if (deduction) lines.push({ kind: 'deduct', label: '기타 공제', amount: deduction, calc: '' });
    if (expense) lines.push({ kind: 'plus', label: '업무비 정산', amount: expense, calc: '' });

    if (rule.hiredThisMonth && !(rule.pension && rule.health)) notes.push('입사한 달이라 국민연금, 건강보험은 다음 달부터 붙습니다 (1일 입사 제외)');
    const minWage = ins.min_wage_hourly * ins.min_wage_hours;
    if (fullBase && fullBase + Math.max(0, mealFull - ins.meal_nontax_max) < minWage) notes.push(`기본급이 최저임금 월 환산(${won(minWage)})보다 적습니다`);
    if (f.probation > 0 && f.rate < 0.9) notes.push('정규직 수습 감액은 최저임금의 90%까지만 허용됩니다');

    return {
      ...common, type: 'regular', lines, notes, incentiveInfo: inc, deductions: d, autoDeductions: auto, insurance: rule,
      overridden: Object.keys(d).filter(has), incentive, meal, mealFree,
      gross, taxable, totalDeduct, net, employerIns, severanceAccrual, attendance: att,
      employerCost: gross + employerIns + severanceAccrual + expense - deduction,
    };
  }

  // 프리랜서
  const incentive = Math.round(Math.max(0, incBase * inc.rate) * f.incFactor);
  const productRate = Number(settings.product_rate ?? 20);
  const productBonus = Math.round(product * (productRate / 100) * f.incFactor);
  const taxable = basePay + incentive + productBonus;
  const taxRate = Number(settings.freelancer_tax_rate ?? 3.3);
  const incomeRate = Math.round(taxRate / 1.1 * 1000) / 1000;   // 3.3% → 소득세 3%
  const incomeTax = floor10(taxable * incomeRate / 100);
  const localTax = floor10(incomeTax * 0.1);
  const tax = incomeTax + localTax;
  const net = taxable - tax + expense + bonus - deduction;

  lines.push({ kind: 'pay', label: t.base, amount: basePay, calc: baseCalcText(fullBase, f, t.trial) });
  lines.push({ kind: 'pay', label: `시술 인센티브 (${inc.label})`, amount: incentive, calc: incentive ? incCalc(inc.label) : '' });
  if (productBonus) lines.push({ kind: 'pay', label: `점판 수당 (${productRate}%)`, amount: productBonus, calc: `${nf(product)} × ${productRate}%` });
  lines.push({ kind: 'deduct', label: `사업소득세 (${Math.round(incomeRate * 100) / 100}%)`, amount: incomeTax, calc: `${nf(taxable)} × ${Math.round(incomeRate * 100) / 100}%` });
  lines.push({ kind: 'deduct', label: '지방소득세', amount: localTax, calc: '사업소득세 × 10%' });
  if (deduction) lines.push({ kind: 'deduct', label: '기타 공제', amount: deduction, calc: '' });
  if (expense) lines.push({ kind: 'plus', label: '업무비 정산', amount: expense, calc: '' });
  if (bonus) lines.push({ kind: 'plus', label: '추가 보너스', amount: bonus, calc: '' });

  return {
    ...common, type: 'freelancer', lines, notes, incentiveInfo: inc, incentive, productBonus,
    gross: taxable, taxable, incomeTax, localTax, tax, totalDeduct: tax + deduction, net,
    employerIns: 0, severanceAccrual: 0,
    employerCost: taxable + expense + bonus - deduction,
  };
}

// ── 원장님 확인 필요 표시 ─────────────────────────────
//   현금 비중이 높은 곳이라 현금 결제 자체는 표시하지 않는다 (현금은 cashSummary 에서 따로 본다).
export function entryFlags(entry, all = []) {
  const flags = [];
  const sales = Number(entry.sales) || 0, discount = Number(entry.discount) || 0;
  if (discount >= 100000 || (sales > 0 && discount / sales >= 0.3)) flags.push('할인 큼');
  if (!entry.customer || !entry.service) flags.push('빈 칸');
  if (entry.date && entry.created_at && !entry.legacy) {
    const late = (new Date(entry.created_at) - new Date(entry.date + 'T23:59:59')) / 86400000;
    if (late > 7) flags.push(`${Math.floor(late)}일 늦게 입력`);
  }
  const dup = all.filter(x => x.id !== entry.id && x.date === entry.date && x.customer && x.customer === entry.customer && x.service === entry.service && Number(x.sales) === sales);
  if (dup.length) flags.push('중복 의심');
  return flags;
}

export const entryTotal = (e) => (Number(e.sales) || 0) + (Number(e.product) || 0) - (Number(e.discount) || 0);

// 현금 결제: 원장님께 전달했는지, 10만 원 이상은 현금영수증을 끊었는지
export function cashSummary(entries) {
  const cash = entries.filter(e => e.pay_method === '현금');
  const total = cash.reduce((s, e) => s + entryTotal(e), 0);
  const handed = cash.filter(e => e.cash_handed).reduce((s, e) => s + entryTotal(e), 0);
  const notHanded = cash.filter(e => !e.cash_handed);
  const receiptMissing = cash.filter(e => entryTotal(e) >= 100000 && e.cash_receipt !== true);
  return { count: cash.length, total, handed, notHanded, receiptMissing };
}

// 묶어서 합계 (시술별, 경로별, 결제수단별)
export function groupSum(entries, key) {
  const map = new Map();
  entries.forEach(e => {
    const k = e[key] || '(미입력)';
    const cur = map.get(k) || { key: k, count: 0, sales: 0 };
    cur.count += 1;
    cur.sales += entryTotal(e);
    map.set(k, cur);
  });
  return [...map.values()].sort((a, b) => b.sales - a.sales);
}

// ── 퇴직금 (법정 평균임금 방식) ───────────────────────
//   평균임금 = 퇴직 전 3개월 임금총액 ÷ 그 기간 일수. 통상임금(일급)보다 적으면 통상임금을 쓴다.
//   퇴직금 = 1일 평균임금 × 30일 × 재직일수 / 365. 정규직, 1년 이상만.
//   confirmed: [{ month, result }] 확정된 달 (최근 달이 먼저)
export function severanceCalc(emp, resignDate, confirmed = [], ins = DEFAULT_INSURANCE) {
  const days = emp?.hire_date && resignDate ? daysBetween(emp.hire_date, resignDate) : 0;
  const eligible = emp?.employment_type === 'regular' && days >= 365;
  const recent = confirmed.filter(c => c.result).slice(0, 3);
  const wages = recent.reduce((s, c) => s + (Number(c.result.gross) || 0), 0);
  const periodDays = recent.reduce((s, c) => s + payPeriod(c.month).days, 0);
  const avgDaily = periodDays ? wages / periodDays : 0;
  const ordinaryDaily = ((Number(emp?.base_pay) || 0) + (Number(emp?.meal_allowance) || 0)) / (ins.min_wage_hours || 209) * 8;
  const daily = Math.max(avgDaily, ordinaryDaily);
  const amount = eligible ? Math.round(daily * 30 * days / 365) : 0;
  const text = eligible
    ? `1일 ${daily === avgDaily ? '평균임금' : '통상임금'} ${nf(daily)} × 30일 × ${days}일 / 365 (기준: ${recent.map(c => c.month).join(', ') || '확정된 달 없음'})`
    : '근속 1년 미만이거나 정규직이 아니라 퇴직금 대상이 아닙니다';
  return { days, eligible, avgDaily, ordinaryDaily, daily, amount, basis: recent.map(c => c.month), text, payBy: resignDate ? addDays(resignDate, 14) : null };
}

// ── 옛 salary.hssup.co.kr (Firestore) 데이터 읽기 ──────
export const LEGACY_DOC_URL = 'https://firestore.googleapis.com/v1/projects/hssup-salary/databases/(default)/documents/hssup/salary_data';
// 이 달부터는 옛 사이트 내역을 날짜에 맞는 급여 기간(28일 ~ 27일)으로 다시 나눈다. 그 전 달은 옛 사이트 그대로(달력 기준).
export const LEGACY_REMAP_FROM = '2026-10';

function fromFirestore(v) {
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFirestore);
  if ('mapValue' in v) return fromFirestoreFields(v.mapValue.fields || {});
  return null;
}
export function fromFirestoreFields(fields) {
  return Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, fromFirestore(v)]));
}

// 옛 사이트의 달별 묶음을 급여 기간으로 다시 나눈다 (날짜 없는 줄은 원래 달에 둔다)
export function remapLegacyMonths(months, from = LEGACY_REMAP_FROM) {
  const out = new Map();
  const bucket = (month) => {
    if (!out.has(month)) out.set(month, { month, goal: null, entries: [], extras: [], services: null });
    return out.get(month);
  };
  months.forEach(m => {
    const own = bucket(m.month);
    if (m.goal) own.goal = m.goal;
    if (m.services) own.services = m.services;
    // 이미 지난(옛 방식) 달로 가는 줄은 원래 달에 남긴다. 그 달은 확정돼 있어서 옮기면 빠진다.
    const target = (row) => {
      if (m.month < from || !row.date) return m.month;
      const pm = payMonthOf(row.date);
      return pm >= from ? pm : m.month;
    };
    m.entries.forEach(e => bucket(target(e)).entries.push(e));
    m.extras.forEach(x => bucket(target(x)).extras.push(x));
  });
  return [...out.values()].filter(m => m.entries.length || m.extras.length || m.goal).sort((a, b) => a.month.localeCompare(b.month));
}

// 옛 데이터 → 새 표 모양. 비밀번호는 읽지도 옮기지도 않는다.
export function parseLegacy(data) {
  const accounts = (Array.isArray(data._accounts) ? data._accounts : []).filter(a => a && !a.isAdmin && a.key);
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const staff = accounts.map(a => ({
    legacy_key: a.key,
    name: a.key,
    title: a.title || null,
    base_pay: Number(a.base) || 0,
    incentive_type: a.incentiveType === 'custom' ? 'custom' : 'tier',
    incentive_rate: a.incentiveType === 'custom' && a.incentiveRate != null ? Number(a.incentiveRate) : null,
    months: remapLegacyMonths(Object.entries(data[a.key] || {})
      .filter(([m]) => /^\d{4}-\d{2}$/.test(m))
      .map(([month, d]) => ({
        month,
        goal: Number(d?.goal) || null,
        entries: (d?.rows || []).map(r => ({
          date: isDate(r.date) ? r.date : null,
          customer: r.name || null, pay_method: r.pay || null, visit_type: r.type || null, service: r.service || null,
          sales: Number(r.sales) || 0, product_name: r.productName || null, product: Number(r.product) || 0,
          discount_note: r.discountNote || null, discount: Number(r.discount) || 0, route: r.route || null, keyword: r.keyword || null,
        })).filter(r => r.sales || r.product || r.discount || r.customer || r.service),
        extras: [
          ...(d?.expRows || []).map(r => ({ kind: 'expense', date: isDate(r.date) ? r.date : null, description: r.desc || null, amount: Number(r.amount) || 0 })),
          ...(d?.bonusRows || []).map(r => ({ kind: 'bonus', date: isDate(r.date) ? r.date : null, description: r.desc || null, amount: Number(r.amount) || 0 })),
        ].filter(x => x.amount || x.description),
        services: Array.isArray(d?.services) ? d.services.map(s => s?.name || s).filter(Boolean) : null,
      }))),
  }));
  const tiers = Array.isArray(data._tierSettings) && data._tierSettings.length
    ? data._tierSettings.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 }))
    : null;
  return { staff, tiers };
}
