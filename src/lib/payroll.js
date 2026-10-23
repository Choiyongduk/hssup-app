// 💰 급여 계산 — 화면(직원·원장님)과 확정 스냅샷이 모두 이 함수 하나로 계산한다.
//   프리랜서 계산은 옛 salary.hssup.co.kr 과 똑같다 (지원금 공제 없음, 점판 20%, 3.3%를 반올림 한 번).
//   정규직 4대보험 요율은 2026년 기준값이고, 원장님이 설정에서 고칠 수 있다.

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
export const COST_CATEGORIES = ['재료비', '임대료', '광고비', '공과금', '기타'];
export const RESIGN_REASONS = ['자진 퇴사', '계약 만료', '권고사직', '해고', '기타'];
export const RESIGN_CHECKLIST = [
  { key: 'final_pay', label: '마지막 달 급여 정산' },
  { key: 'insurance_loss', label: '4대보험 자격상실 신고 (정규직, 퇴사 다음 달 15일까지)' },
  { key: 'severance_paid', label: '퇴직금 지급 (퇴사 후 14일 이내)' },
  { key: 'documents', label: '경력증명서, 원천징수영수증 등 서류 전달' },
  { key: 'account_unlinked', label: '앱 계정 급여 연결 해제' },
];

// 2026년 기준. 근로자 몫 %(사업주도 같은 비율을 낸다. 고용보험만 사업주가 더 낸다)
export const DEFAULT_INSURANCE = {
  pension: 4.75,               // 국민연금 (2026년 9.5%의 절반)
  pension_min: 400000,         // 국민연금 기준소득월액 하한
  pension_max: 6370000,        // 국민연금 기준소득월액 상한
  health: 3.595,               // 건강보험 (2026년 7.19%의 절반)
  care_of_health: 13.14,       // 장기요양 = 건강보험료의 13.14%
  employment: 0.9,             // 고용보험 근로자
  employer_employment_extra: 0.25, // 고용안정·직업능력개발 (150인 미만, 사업주만)
  industrial: 0.7,             // 산재보험 (업종별로 다름, 사업주만)
  meal_nontax_max: 200000,     // 식대 비과세 한도
  min_wage_hourly: 10320,      // 2026년 최저임금
  min_wage_hours: 209,         // 주 40시간 월 환산
};

export const STATUS_LABEL = {
  draft: { label: '작성 중', tone: 'muted' },
  submitted: { label: '제출됨', tone: 'primary' },
  confirmed: { label: '확정', tone: 'ink' },
};

export const TYPE_LABEL = { freelancer: '프리랜서', regular: '정규직' };

export const won = (n) => '₩' + Math.round(n || 0).toLocaleString('ko-KR');
export const man = (n) => Math.round((n || 0) / 10000).toLocaleString('ko-KR') + '만';
const floor10 = (n) => Math.floor((n || 0) / 10) * 10;

// ── 날짜 ──────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export const shiftMonth = (month, diff) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + diff, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const monthLabel = (month) => { const [y, m] = month.split('-'); return `${y}년 ${Number(m)}월`; };
export const daysInMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };

// ── 급여 기간 ─────────────────────────────────────────
//   히썹은 전달 28일 ~ 이번 달 27일을 '이번 달 급여'로 계산하고, 이번 달 말일에 준다.
//   예) 10월 급여 = 9/28 ~ 10/27, 10/31 지급
export const PAY_PERIOD_START_DAY = 28;
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
// 직원: 지금 입력하는 급여 달 / 원장님: 아직 지급일이 안 지난 달 (10/29 이면 10월 급여를 확정할 때)
export const currentPayMonth = () => payMonthOf(todayStr());
export const lastMonths = (count, from = thisMonth()) => Array.from({ length: count }, (_, i) => shiftMonth(from, -(count - 1 - i)));
const toDate = (s) => (s ? new Date(s + 'T00:00:00') : null);
export function todayStr() { return ymd(new Date()); }
export const addMonthsToDate = (dateStr, months) => {
  const d = toDate(dateStr);
  if (!d) return '';
  const end = new Date(d.getFullYear(), d.getMonth() + months, d.getDate() - 1);
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
};
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000) + 1;

// 급여 기간 중 재직한 날 / 수습이었던 날 (달력 기준 일수)
export function workDays(emp, month) {
  const period = payPeriod(month);
  const total = period.days;
  let worked = 0, probation = 0;
  const hire = toDate(emp.hire_date), resign = toDate(emp.resign_date), probEnd = toDate(emp.probation_end);
  const first = toDate(period.start);
  for (let i = 0; i < total; i++) {
    const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
    if (hire && d < hire) continue;
    if (resign && d > resign) continue;
    worked++;
    if (probEnd && d <= probEnd) probation++;
  }
  return { total, worked, probation };
}

// 이 달 지원금·기본급에 곱하는 비율 + 인센티브에 곱하는 수습 비율
function payFactors(emp, month) {
  const { total, worked, probation } = workDays(emp, month);
  const rate = (Number(emp.probation_rate ?? 100) || 0) / 100;
  const baseFactor = total ? (worked - probation + probation * rate) / total : 1;
  const incFactor = emp.probation_scope === 'all' && worked ? (worked - probation + probation * rate) / worked : 1;
  return { total, worked, probation, rate, baseFactor, incFactor };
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

// ── 근로소득 간이세액 (대략) ──────────────────────────
//   간이세액표가 나온 계산식을 그대로 따라간 추정치다. 자녀 세액공제 등은 빠져 있어서
//   실제 표와 몇 천~몇 만 원 차이가 날 수 있다. 확정값은 세무사 급여대장 숫자를 넣는다.
export function estimateIncomeTax(monthlyTaxable, dependents = 1, monthlyPension = 0) {
  const T = monthlyTaxable * 12;
  if (T <= 0) return 0;
  let ded;
  if (T <= 5e6) ded = T * 0.7;
  else if (T <= 15e6) ded = 3.5e6 + (T - 5e6) * 0.4;
  else if (T <= 45e6) ded = 7.5e6 + (T - 15e6) * 0.15;
  else if (T <= 100e6) ded = 12e6 + (T - 45e6) * 0.05;
  else ded = Math.min(20e6, 14.75e6 + (T - 100e6) * 0.02);
  const n = Math.max(1, Number(dependents) || 1);
  const [basis, r1, r2, r3] = n === 1 ? [3.1e6, 0.04, 0.015, 0.005] : n === 2 ? [3.6e6, 0.04, 0.02, 0.01] : [5e6, 0.07, 0.05, 0.03];
  let special;
  if (T <= 30e6) special = basis + T * r1;
  else if (T <= 45e6) special = basis + T * r1 - (T - 30e6) * 0.05;
  else if (T <= 70e6) special = basis + T * r2;
  else if (T <= 120e6) special = basis + T * r3;
  else special = 0;
  const base = Math.max(0, T - ded - 1.5e6 * n - monthlyPension * 12 - Math.max(0, special));
  const brackets = [[14e6, 0.06, 0], [50e6, 0.15, 0.84e6], [88e6, 0.24, 6.24e6], [150e6, 0.35, 15.36e6], [300e6, 0.38, 37.06e6], [500e6, 0.40, 94.06e6], [1e9, 0.42, 174.06e6], [Infinity, 0.45, 384.06e6]];
  let tax = 0, prev = 0;
  for (const [limit, rate, acc] of brackets) {
    if (base <= limit) { tax = acc + (base - prev) * rate; break; }
    prev = limit;
  }
  let credit = tax <= 1.3e6 ? tax * 0.55 : 715000 + (tax - 1.3e6) * 0.3;
  let cap;
  if (T <= 33e6) cap = 740000;
  else if (T <= 70e6) cap = Math.max(660000, 740000 - (T - 33e6) * 0.008);
  else if (T <= 120e6) cap = Math.max(500000, 660000 - (T - 70e6) * 0.5);
  else cap = Math.max(200000, 500000 - (T - 120e6) * 0.5);
  credit = Math.min(credit, cap);
  return floor10(Math.max(0, tax - credit) / 12);
}

// ── 한 달 급여 계산 ────────────────────────────────────
//   lines: 명세서 줄 (kind: pay 지급 / deduct 공제 / plus 실수령에 더함 / info 참고)
//   gross: 세전 지급액, net: 실수령, employerCost: 원장님이 실제로 쓰는 돈 (사업주 4대보험·퇴직금 적립 포함)
export function calcPay({ employee, month, entries = [], extras = [], settings = {}, override = null }) {
  const emp = employee || {};
  const ins = { ...DEFAULT_INSURANCE, ...(settings.insurance || {}) };
  const f = payFactors(emp, month);
  const basePay = Math.round((Number(emp.base_pay) || 0) * f.baseFactor);
  const expense = extrasOf(extras, 'expense');
  const bonus = extrasOf(extras, 'bonus');
  const deduction = extrasOf(extras, 'deduction');
  const sales = sumBy(entries, 'sales'), product = sumBy(entries, 'product'), discount = sumBy(entries, 'discount');
  const incBase = sales - discount;
  const lines = [];
  const notes = [];

  notes.push(`급여 기간 ${periodLabel(month)}`);
  if (f.worked < f.total) notes.push(`급여 기간 중 재직 ${f.worked}일 / ${f.total}일 (일할 계산)`);
  if (f.probation > 0) notes.push(`수습 ${f.probation}일, 지급률 ${Math.round(f.rate * 100)}%${emp.probation_scope === 'all' ? ' (인센티브 포함)' : ''}`);

  if (emp.employment_type === 'regular') {
    const meal = Math.round((Number(emp.meal_allowance) || 0) * (f.worked / f.total || 0));
    const mealFree = Math.min(meal, ins.meal_nontax_max);
    const incentive = emp.incentive_type === 'none' || !entries.length ? 0 : Math.round(Math.max(0, incBase * incentiveInfo(incBase, emp, settings).rate) * f.incFactor);
    const gross = basePay + meal + bonus + incentive;
    const taxable = gross - mealFree;
    const pensionBase = Math.min(Math.max(taxable, ins.pension_min), ins.pension_max);
    const auto = {
      pension: taxable > 0 ? floor10(pensionBase * ins.pension / 100) : 0,
      health: floor10(taxable * ins.health / 100),
      employment: floor10(taxable * ins.employment / 100),
    };
    auto.care = floor10(auto.health * ins.care_of_health / 100);
    auto.income_tax = estimateIncomeTax(taxable, emp.dependents, auto.pension);
    auto.local_tax = floor10(auto.income_tax * 0.1);
    const pick = (k) => (override && override[k] !== undefined && override[k] !== null && override[k] !== '' ? Number(override[k]) : auto[k]);
    const d = { pension: pick('pension'), health: pick('health'), care: pick('care'), employment: pick('employment'), income_tax: pick('income_tax'), local_tax: pick('local_tax') };
    const totalDeduct = d.pension + d.health + d.care + d.employment + d.income_tax + d.local_tax;
    const net = gross - totalDeduct + expense - deduction;
    const employerIns = d.pension + d.health + d.care + floor10(taxable * (ins.employment + ins.employer_employment_extra) / 100) + floor10(taxable * ins.industrial / 100);
    const severanceAccrual = Math.round(gross / 12);
    const estimated = !override || ['income_tax'].some(k => override[k] === undefined || override[k] === null || override[k] === '');

    lines.push({ kind: 'pay', label: '기본급', amount: basePay });
    if (meal) lines.push({ kind: 'pay', label: '식대 (비과세)', amount: meal });
    if (incentive) lines.push({ kind: 'pay', label: '매출 인센티브', amount: incentive });
    if (bonus) lines.push({ kind: 'pay', label: '성과급, 수당', amount: bonus });
    lines.push({ kind: 'deduct', label: '국민연금', amount: d.pension });
    lines.push({ kind: 'deduct', label: '건강보험', amount: d.health });
    lines.push({ kind: 'deduct', label: '장기요양보험', amount: d.care });
    lines.push({ kind: 'deduct', label: '고용보험', amount: d.employment });
    lines.push({ kind: 'deduct', label: estimated ? '소득세 (예상)' : '소득세', amount: d.income_tax });
    lines.push({ kind: 'deduct', label: '지방소득세', amount: d.local_tax });
    if (deduction) lines.push({ kind: 'deduct', label: '기타 공제', amount: deduction });
    if (expense) lines.push({ kind: 'plus', label: '업무비 정산', amount: expense });

    const minWage = ins.min_wage_hourly * ins.min_wage_hours;
    const fullBase = Number(emp.base_pay) || 0;
    if (fullBase && fullBase + Math.max(0, (Number(emp.meal_allowance) || 0) - ins.meal_nontax_max) < minWage) {
      notes.push(`기본급이 최저임금 월 환산(${won(minWage)})보다 적습니다`);
    }
    if (f.probation > 0 && f.rate < 0.9) notes.push('정규직 수습 감액은 최저임금의 90%까지만 허용됩니다');

    return {
      type: 'regular', month, lines, notes, deductions: d, autoDeductions: auto, estimated,
      sales, product, discount, incBase, basePay, incentive, bonus, expense, deduction,
      gross, taxable, totalDeduct, net, employerIns, severanceAccrual,
      employerCost: gross + employerIns + severanceAccrual + expense - deduction,
      factors: f,
    };
  }

  // 프리랜서
  const inc = incentiveInfo(incBase, emp, settings);
  const incentive = Math.round(Math.max(0, incBase * inc.rate) * f.incFactor);
  const productBonus = Math.round(product * (Number(settings.product_rate ?? 20) / 100) * f.incFactor);
  const taxable = basePay + incentive + productBonus;
  const taxRate = Number(settings.freelancer_tax_rate ?? 3.3);
  const tax = Math.round(taxable * taxRate / 100);
  const net = taxable - tax + expense + bonus - deduction;

  lines.push({ kind: 'pay', label: '지원금', amount: basePay });
  lines.push({ kind: 'pay', label: `시술 인센티브 (${inc.label})`, amount: incentive });
  if (productBonus) lines.push({ kind: 'pay', label: `점판 수당 (${Number(settings.product_rate ?? 20)}%)`, amount: productBonus });
  lines.push({ kind: 'deduct', label: `사업소득세 (${taxRate}%)`, amount: tax });
  if (deduction) lines.push({ kind: 'deduct', label: '기타 공제', amount: deduction });
  if (expense) lines.push({ kind: 'plus', label: '업무비 정산', amount: expense });
  if (bonus) lines.push({ kind: 'plus', label: '추가 보너스', amount: bonus });

  return {
    type: 'freelancer', month, lines, notes, incentiveInfo: inc,
    sales, product, discount, incBase, basePay, incentive, productBonus, bonus, expense, deduction,
    gross: taxable, taxable, tax, totalDeduct: tax + deduction, net,
    employerIns: 0, severanceAccrual: 0,
    employerCost: taxable + expense + bonus - deduction,
    factors: f,
  };
}

// ── 원장님 확인 필요 표시 ─────────────────────────────
//   현금 비중이 높은 곳이라 현금 결제는 표시하지 않는다.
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

// 묶어서 합계 (시술별·경로별·결제수단별)
export function groupSum(entries, key) {
  const map = new Map();
  entries.forEach(e => {
    const k = e[key] || '(미입력)';
    const cur = map.get(k) || { key: k, count: 0, sales: 0 };
    cur.count += 1;
    cur.sales += (Number(e.sales) || 0) - (Number(e.discount) || 0) + (Number(e.product) || 0);
    map.set(k, cur);
  });
  return [...map.values()].sort((a, b) => b.sales - a.sales);
}

// 퇴직금 예상: 최근 3개월 세전 평균 × 근속연수 (정규직, 1년 이상)
export function estimateSeverance(recentGross, hireDate, resignDate) {
  if (!hireDate || !resignDate) return { days: 0, eligible: false, amount: 0 };
  const days = daysBetween(hireDate, resignDate);
  const eligible = days >= 365;
  const avg = recentGross.length ? recentGross.reduce((s, x) => s + x, 0) / recentGross.length : 0;
  return { days, eligible, amount: eligible ? Math.round(avg * days / 365) : 0 };
}

// ── 옛 salary.hssup.co.kr (Firestore) 데이터 읽기 ──────
export const LEGACY_DOC_URL = 'https://firestore.googleapis.com/v1/projects/hssup-salary/databases/(default)/documents/hssup/salary_data';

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

// 옛 데이터 → 새 표 모양. 비밀번호는 읽지도 옮기지도 않는다.
export function parseLegacy(data) {
  const accounts = (Array.isArray(data._accounts) ? data._accounts : []).filter(a => a && !a.isAdmin && a.key);
  const staff = accounts.map(a => ({
    legacy_key: a.key,
    name: a.key,
    title: a.title || null,
    base_pay: Number(a.base) || 0,
    incentive_type: a.incentiveType === 'custom' ? 'custom' : 'tier',
    incentive_rate: a.incentiveType === 'custom' && a.incentiveRate != null ? Number(a.incentiveRate) : null,
    months: Object.entries(data[a.key] || {})
      .filter(([m]) => /^\d{4}-\d{2}$/.test(m))
      .map(([month, d]) => ({
        month,
        goal: Number(d?.goal) || null,
        entries: (d?.rows || []).map(r => ({
          date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : null,
          customer: r.name || null, pay_method: r.pay || null, visit_type: r.type || null, service: r.service || null,
          sales: Number(r.sales) || 0, product_name: r.productName || null, product: Number(r.product) || 0,
          discount_note: r.discountNote || null, discount: Number(r.discount) || 0, route: r.route || null, keyword: r.keyword || null,
        })).filter(r => r.sales || r.product || r.discount || r.customer || r.service),
        extras: [
          ...(d?.expRows || []).map(r => ({ kind: 'expense', date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : null, description: r.desc || null, amount: Number(r.amount) || 0 })),
          ...(d?.bonusRows || []).map(r => ({ kind: 'bonus', date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : null, description: r.desc || null, amount: Number(r.amount) || 0 })),
        ].filter(x => x.amount || x.description),
        services: Array.isArray(d?.services) ? d.services.map(s => s?.name || s).filter(Boolean) : null,
      }))
      .sort((x, y) => x.month.localeCompare(y.month)),
  }));
  const tiers = Array.isArray(data._tierSettings) && data._tierSettings.length
    ? data._tierSettings.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 }))
    : null;
  return { staff, tiers };
}
