// 💰 급여 계산 규칙 검사 — `npm test` (node 내장 테스트)
//   계산을 고칠 때마다 옛 사이트와 같은 결과, 수습, 일할, 4대보험 입사 달, 간이세액표가 깨지지 않았는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcPay, payPeriod, payMonthOf, insuranceRule, incomeTaxByTable, childCredit, pensionLimits,
  attendanceSummary, annualLeaveStatus, severanceCalc, remapLegacyMonths, cashSummary, addMonthsToDate, leaveDayCount,
} from './payroll.js';
import { INCOME_TAX_ROWS } from './incomeTaxTable.js';

const settings = {};
const deduct = (r, label) => r.lines.find(l => l.label.startsWith(label))?.amount;

// 옛 salary.hssup.co.kr 공식 (세금만 3.3% 한 번에 반올림)
function oldNet(base, sales, prod, disc, exp, bonus) {
  const ib = sales - disc;
  const ir = ib >= 1e7 ? 0.5 : ib >= 5e6 ? 0.4 : 0.3;
  const ti = ib * ir + prod * 0.2;
  return Math.round(base + ti - (base + ti) * 0.033 + exp + bonus);
}

test('급여 기간은 전달 28일 ~ 이번 달 27일, 말일 지급', () => {
  assert.deepEqual(payPeriod('2026-10'), { start: '2026-09-28', end: '2026-10-27', days: 30, payDay: '2026-10-31' });
  assert.deepEqual(payPeriod('2026-03'), { start: '2026-02-28', end: '2026-03-27', days: 28, payDay: '2026-03-31' });
  assert.equal(payPeriod('2027-01').start, '2026-12-28');
  assert.equal(payMonthOf('2026-10-27'), '2026-10');
  assert.equal(payMonthOf('2026-10-28'), '2026-11');
  assert.equal(payMonthOf('2026-12-30'), '2027-01');
});

test('프리랜서: 옛 사이트와 같은 결과 (원천세 3% + 0.3% 절사 차이만 허용)', () => {
  const emp = { employment_type: 'freelancer', base_pay: 1800000, incentive_type: 'tier' };
  for (const [s, p, d, e, b] of [[3200000, 0, 0, 0, 0], [6100000, 150000, 200000, 35000, 100000], [12500000, 0, 500000, 0, 0], [4321987, 33333, 12345, 0, 0]]) {
    const r = calcPay({ employee: emp, month: '2026-10', entries: [{ sales: s, product: p, discount: d }], extras: [{ kind: 'expense', amount: e }, { kind: 'bonus', amount: b }], settings });
    assert.ok(Math.abs(r.net - oldNet(1800000, s, p, d, e, b)) <= 20, `${s}: ${r.net} vs ${oldNet(1800000, s, p, d, e, b)}`);
    assert.equal(r.incomeTax % 10, 0);
    assert.equal(r.localTax, Math.floor(r.incomeTax / 100) * 10);
  }
  const r = calcPay({ employee: emp, month: '2026-10', entries: [{ sales: 3200000 }], settings });
  assert.equal(r.incomeTax, 82800);   // 2,760,000 × 3%
  assert.equal(r.localTax, 8280);
});

test('프리랜서 퇴사 달: 일할 계산 (설정에서 끌 수 있음)', () => {
  const hwang = { employment_type: 'freelancer', base_pay: 1800000, incentive_type: 'tier', resign_date: '2026-10-15' };
  assert.equal(calcPay({ employee: hwang, month: '2026-10', settings }).basePay, 1080000);   // 18일 / 30일
  assert.equal(calcPay({ employee: hwang, month: '2026-10', settings: { policy: { prorate_freelancer: false } } }).basePay, 1800000);
});

test('간이세액표: 표 값, 자녀 공제, 80/120%, 1천만 원 초과 공식', () => {
  assert.equal(incomeTaxByTable(769999, 1), 0);
  assert.equal(incomeTaxByTable(3000000, 1), 74350);
  assert.equal(incomeTaxByTable(3000000, 2), 56850);
  assert.equal(incomeTaxByTable(1260000, 1), 3910);
  assert.equal(incomeTaxByTable(3000000, 1, 1, 100, '2026-10-31'), 74350 - 20830);
  assert.equal(incomeTaxByTable(3000000, 1, 1, 100, '2026-02-28'), 74350 - 12500);
  assert.equal(incomeTaxByTable(3000000, 1, 0, 80), 59480);
  assert.equal(incomeTaxByTable(3000000, 1, 0, 120), 89220);
  assert.equal(incomeTaxByTable(10000000, 1), 1507400);
  assert.equal(incomeTaxByTable(12000000, 1), 1507400 + 686000 + 25000);
  assert.equal(childCredit(3, '2026-10-31'), 45830 + 33330);
  // 가족 12명 이상: 11명 세액 - (10명 - 11명 세액) × 초과 인원, 0원 아래로는 안 내려간다
  assert.equal(incomeTaxByTable(3000000, 12), 0);
  const row = INCOME_TAX_ROWS.find(r => r[0] === 9380);
  assert.equal(incomeTaxByTable(9385000, 12), row[12] - (row[11] - row[12]));
});

test('국민연금 기준소득월액 상한, 하한은 7월에 바뀐다', () => {
  assert.deepEqual(pensionLimits('2026-06'), { min: 400000, max: 6370000 });
  assert.deepEqual(pensionLimits('2026-07'), { min: 410000, max: 6590000 });
  assert.deepEqual(pensionLimits('2026-10', { pension_min: 420000 }), { min: 420000, max: 6590000 });
});

test('4대보험: 입사한 달은 국민연금, 건강보험 없음 (1일 입사, 첫 달 납부 희망은 예외)', () => {
  assert.deepEqual(insuranceRule({ hire_date: '2026-10-14' }, '2026-10'), { pension: false, health: false, employment: true, hiredThisMonth: true });
  assert.equal(insuranceRule({ hire_date: '2026-10-14' }, '2026-11').health, true);
  assert.equal(insuranceRule({ hire_date: '2026-10-01' }, '2026-10').health, true);
  assert.equal(insuranceRule({ hire_date: '2026-10-14', pension_first_month: true }, '2026-10').pension, true);
  assert.equal(insuranceRule({ hire_date: '2025-01-02', resign_date: '2026-11-15' }, '2026-11').health, true);
  assert.equal(insuranceRule({ hire_date: '2025-01-02', resign_date: '2026-11-15' }, '2026-12').employment, false);
});

test('정규직 임규영님: 10월 입사 달, 수습 90%, 보수월액 300만 원 신고', () => {
  const lim = { employment_type: 'regular', base_pay: 3000000, incentive_type: 'none', dependents: 1, hire_date: '2026-10-14', probation_end: addMonthsToDate('2026-10-14', 3), probation_rate: 90, insured_wage: 3000000 };
  assert.equal(lim.probation_end, '2027-01-13');
  const oct = calcPay({ employee: lim, month: '2026-10', settings });
  assert.equal(oct.basePay, 1260000);   // 3,000,000 × 14일 × 90% / 30일
  assert.deepEqual([oct.deductions.pension, oct.deductions.health, oct.deductions.care], [0, 0, 0]);
  assert.equal(oct.deductions.employment, 11340);
  assert.equal(oct.deductions.income_tax, 3910);
  assert.equal(oct.deductions.local_tax, 390);
  assert.equal(oct.net, 1260000 - 11340 - 3910 - 390);

  const nov = calcPay({ employee: lim, month: '2026-11', settings });
  assert.equal(nov.basePay, 2700000);
  assert.equal(nov.deductions.pension, 142500);   // 보수월액 기준 (실제 270만 원이 아니라 신고한 300만 원)
  assert.equal(nov.deductions.health, 107850);
  assert.equal(nov.deductions.care, 14170);
  assert.equal(nov.deductions.employment, 24300); // 고용보험은 실제 받은 급여 기준
  assert.equal(calcPay({ employee: lim, month: '2027-01', settings }).basePay, 2835484);
  assert.equal(calcPay({ employee: lim, month: '2027-02', settings }).basePay, 3000000);
});

test('확정값(세무사, 고지서)을 넣으면 그 값을 쓴다', () => {
  const emp = { employment_type: 'regular', base_pay: 3000000, incentive_type: 'none', hire_date: '2025-01-01' };
  const r = calcPay({ employee: emp, month: '2026-11', settings, override: { pension: 100000, income_tax: 50000 } });
  assert.equal(r.deductions.pension, 100000);
  assert.equal(r.deductions.income_tax, 50000);
  assert.deepEqual(r.overridden.sort(), ['income_tax', 'pension']);
  assert.equal(deduct(r, '국민연금'), 100000);
});

test('근무, 휴가 요약과 결근 공제 제안', () => {
  const emp = { employment_type: 'regular', base_pay: 2090000, hire_date: '2025-01-01', work_days: [1, 2, 3, 4, 5], daily_hours: 8 };
  const leaves = [
    { kind: 'annual', status: 'approved', start_date: '2026-11-02', end_date: '2026-11-03' },   // 월, 화
    { kind: 'absence', status: 'approved', start_date: '2026-11-04' },
    { kind: 'half', status: 'approved', start_date: '2026-11-05' },
    { kind: 'overtime', status: 'approved', start_date: '2026-11-06', hours: 3 },
    { kind: 'annual', status: 'pending', start_date: '2026-11-09' },
  ];
  const a = attendanceSummary(emp, '2026-11', leaves);   // 10/28 ~ 11/27 평일 23일
  assert.equal(a.scheduled, 23);
  assert.equal(a.leaveDays, 3.5);
  assert.equal(a.unpaidDays, 1);
  assert.equal(a.overtimeHours, 3);
  assert.equal(a.workedDays, 19.5);
  const r = calcPay({ employee: emp, month: '2026-11', settings, leaves });
  assert.equal(r.attendance.suggest.absence, 80000);   // 2,090,000 / 209 × 8시간 × 1일
  assert.equal(leaveDayCount(emp, { kind: 'annual', start_date: '2026-11-06', end_date: '2026-11-09' }), 2);   // 금, (주말), 월
});

test('연차: 1년 미만은 개근 달마다 1일, 1년 이상은 15일', () => {
  const emp = { hire_date: '2026-10-14', work_days: [1, 2, 3, 4, 5] };
  assert.equal(annualLeaveStatus(emp, [], '2027-01-20').granted, 3);
  const old = { hire_date: '2025-01-10' };
  const s = annualLeaveStatus(old, [{ kind: 'annual', status: 'approved', start_date: '2026-03-02', days: 2 }], '2026-10-23');
  assert.deepEqual([s.granted, s.used, s.remaining, s.start, s.end], [15, 2, 13, '2026-01-10', '2027-01-09']);
  assert.equal(annualLeaveStatus({ hire_date: '2022-01-10' }, [], '2026-10-23').granted, 16);   // 4년차
});

test('퇴직금: 평균임금 방식, 1년 미만은 대상 아님', () => {
  const emp = { employment_type: 'regular', base_pay: 3000000, hire_date: '2025-01-01' };
  const months = ['2026-12', '2026-11', '2026-10'].map(m => ({ month: m, result: { gross: 3000000 } }));
  const s = severanceCalc(emp, '2026-12-31', months);
  assert.equal(s.eligible, true);
  assert.equal(s.days, 730);
  const daily = Math.max(9000000 / (30 + 31 + 30), 3000000 / 209 * 8);
  assert.equal(s.amount, Math.round(daily * 30 * 730 / 365));
  assert.equal(s.payBy, '2027-01-14');
  assert.equal(severanceCalc({ ...emp, hire_date: '2026-06-01' }, '2026-12-31', months).eligible, false);
});

test('옛 사이트 내역을 급여 기간으로 다시 나누기 (10월부터, 이미 지난 달로는 안 보냄)', () => {
  const months = [
    { month: '2026-09', goal: null, entries: [{ date: '2026-09-29', sales: 1 }], extras: [] },
    { month: '2026-10', goal: 5000000, entries: [{ date: '2026-10-05', sales: 2 }, { date: '2026-10-29', sales: 3 }, { date: '2026-09-25', sales: 4 }, { date: null, sales: 5 }], extras: [{ kind: 'expense', date: '2026-10-28', amount: 6 }] },
  ];
  const out = Object.fromEntries(remapLegacyMonths(months).map(m => [m.month, m]));
  assert.deepEqual(out['2026-09'].entries.map(e => e.sales), [1]);
  assert.deepEqual(out['2026-10'].entries.map(e => e.sales), [2, 4, 5]);
  assert.deepEqual(out['2026-11'].entries.map(e => e.sales), [3]);
  assert.deepEqual(out['2026-11'].extras.map(e => e.amount), [6]);
  assert.equal(out['2026-10'].goal, 5000000);
});

test('현금 수납: 전달 여부, 10만 원 이상 현금영수증', () => {
  const s = cashSummary([
    { pay_method: '현금', sales: 150000, cash_handed: true, cash_receipt: true },
    { pay_method: '현금', sales: 120000 },
    { pay_method: '현금', sales: 50000, discount: 0 },
    { pay_method: '카드', sales: 300000 },
  ]);
  assert.equal(s.count, 3);
  assert.equal(s.total, 320000);
  assert.equal(s.handed, 150000);
  assert.equal(s.notHanded.length, 2);
  assert.equal(s.receiptMissing.length, 1);
});

test('점심연장: 근무일수에 영향 없고, 이번 달 사용 횟수를 센다', async () => {
  const { lunchUsed } = await import('./payroll.js');
  const emp = { employment_type: 'regular', base_pay: 2090000, hire_date: '2025-01-01', work_days: [1, 2, 3, 4, 5] };
  const leaves = [
    { kind: 'lunch', status: 'approved', start_date: '2026-11-02' },
    { kind: 'lunch', status: 'pending', start_date: '2026-11-03' },
    { kind: 'lunch', status: 'rejected', start_date: '2026-11-04' },
    { kind: 'lunch', status: 'approved', start_date: '2026-10-30' },
  ];
  assert.equal(attendanceSummary(emp, '2026-11', leaves).leaveDays, 0);
  assert.equal(leaveDayCount(emp, leaves[0]), 0);
  assert.equal(lunchUsed(leaves, '2026-11'), 2);
});
