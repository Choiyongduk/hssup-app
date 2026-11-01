import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { notifyUsers } from '../lib/notifications';
import { PageIntro } from '../components/common';
import {
  COST_CATEGORIES, REVENUE_CATEGORIES, RESIGN_CHECKLIST, TYPE_LABEL, termsFor, DEFAULT_INSURANCE, LEGACY_DOC_URL, LEGACY_REMAP_FROM,
  won, man, thisMonth, shiftMonth, monthLabel, payPeriod, payMonthOf, periodLabel, lastMonths, todayStr, addMonthsToDate, daysBetween, dDay,
  calcPay, entryFlags, entryTotal, groupSum, sumBy, severanceCalc, fromFirestoreFields, parseLegacy, monthStatus, cashSummary,
  pensionLimits, employeeNo, DEFAULT_WORK_DAYS,
} from '../lib/payroll';
import {
  fetchAll, fetchLeaves, loadSettings, normalizeSettings, printPayslip, downloadCsv, ENTRY_CSV_HEAD, entriesCsvRows,
  exportPayrollRegister, exportFreelancerStatement, exportAnnualLedger, backupMonth, fullBackup, uploadPayrollFile, openPayrollFile,
} from '../lib/payrollData';
import {
  Card, SectionTitle, StatusBadge, MonthNav, Btn, Chips, Field, MoneyInput, Loading, FilePick, Check2,
  PayslipCard, EntryForm, EntryList, ExtrasEditor, inputCls, inputStyle,
} from '../components/payrollUi';
import { LeaveAdmin, DocumentsAdmin, CertificateMenu } from './payrollHr';
import { ApprovalInbox } from './payrollApproval';
import { PdfImportPanel } from './payrollPdf';
import { InventoryPanel } from './payrollInventory';
import { loadInventoryCost, summarizeCost } from '../lib/inventory';
import { INVENTORY_ON } from '../lib/features';
import { ChevronLeft, Plus, Trash2, Pencil, Printer, Check, RotateCcw, Undo2, Search, Download, Link2, Unlink, FileText, Paperclip, Wallet, Upload } from 'lucide-react';

// =============================================================
// 💰 AdminPayroll — 급여 관리 (원장님 전용)
// =============================================================
const TABS = [
  { id: 'overview', label: '이번 달 현황', short: '현황' },
  { id: 'pnl', label: '손익표', short: '손익' },
  ...(INVENTORY_ON ? [{ id: 'stock', label: '재고, 원가', short: '재고' }] : []),
  { id: 'staff', label: '직원 관리', short: '직원' },
  { id: 'leave', label: '결재, 근무', short: '결재' },
  { id: 'docs', label: '서류함', short: '서류' },
  { id: 'audit', label: '수정 기록', short: '기록' },
  { id: 'settings', label: '설정', short: '설정' },
  { id: 'import', label: '기존 데이터 가져오기', short: '가져오기' },
];

// 그 급여 기간(전달 28일 ~ 27일)에 재직했거나 그 달 기록이 있는 직원
const inMonth = (emp, month, hasData) => {
  const p = payPeriod(month);
  return hasData || ((!emp.hire_date || emp.hire_date <= p.end) && (emp.status === 'active' || (emp.resign_date && emp.resign_date >= p.start)));
};

async function loadMonthAll(month) {
  const p = payPeriod(month);
  const [emps, months, entries, extras, leaves] = await Promise.all([
    supabase.from('payroll_employees').select('*').order('id'),
    supabase.from('payroll_months').select('*').eq('month', month),
    fetchAll(() => supabase.from('payroll_entries').select('*').eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id')),
    fetchAll(() => supabase.from('payroll_extras').select('*').eq('month', month).order('id')),
    fetchLeaves({ start: p.start, end: p.end }).catch(() => []),
  ]);
  if (emps.error) throw emps.error;
  if (months.error) throw months.error;
  return { employees: emps.data || [], months: months.data || [], entries, extras, leaves };
}

function buildRows(all, month, settings) {
  return all.employees.map(emp => {
    const monthRow = all.months.find(m => m.employee_id === emp.id) || null;
    const entries = all.entries.filter(e => e.employee_id === emp.id);
    const extras = all.extras.filter(x => x.employee_id === emp.id);
    const leaves = all.leaves.filter(l => l.employee_id === emp.id);
    const result = monthRow?.status === 'confirmed' && monthRow.result
      ? monthRow.result
      : calcPay({ employee: emp, month, entries, extras, settings, override: monthRow?.tax_override, leaves });
    const flags = entries.filter(e => entryFlags(e, entries).length).length;
    return { emp, monthRow, entries, extras, leaves, result, flags, status: monthStatus(monthRow) };
  }).filter(r => !r.emp.payroll_excluded && inMonth(r.emp, month, r.entries.length || r.extras.length || r.monthRow));
}

// 주문(앱 결제) 날짜를 한국 날짜로
const kstDate = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const kstRange = (start, end) => [`${start}T00:00:00+09:00`, `${end}T23:59:59.999+09:00`];

export function AdminPayroll({ user }) {
  const [tab, setTab] = useState('overview');
  const [month, setMonth] = useState(thisMonth());
  const [settings, setSettings] = useState(null);

  useEffect(() => { loadSettings().then(setSettings); }, []);

  return (
    <>
      <PageIntro ko="급여 관리" en="Payroll" />
      <div className="px-5 pb-10" style={{ wordBreak: 'keep-all' }}>
        {/* 휴대폰: 5칸 두 줄로 탭이 다 보이게 / PC: 한 줄 */}
        <div className="grid grid-cols-5 gap-1.5 md:flex md:flex-wrap">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} className="px-1 md:px-3.5 py-2 rounded-xl md:rounded-full font-heading text-xs whitespace-nowrap transition-all"
              style={{ background: tab === t.id ? COLORS.ink : COLORS.cardElev, color: tab === t.id ? COLORS.white : COLORS.stone }}>
              <span className="md:hidden">{t.short}</span><span className="hidden md:inline">{t.label}</span>
            </button>
          ))}
        </div>
        {!settings ? <Loading /> : (
          <div className="mt-4">
            {tab === 'overview' && <Overview user={user} month={month} setMonth={setMonth} settings={settings} />}
            {tab === 'pnl' && <ProfitLoss month={month} setMonth={setMonth} settings={settings} />}
            {tab === 'stock' && <InventoryPanel month={month} setMonth={setMonth} />}
            {tab === 'staff' && <StaffManager user={user} settings={settings} />}
            {tab === 'leave' && <><ApprovalInbox user={user} settings={settings} /><LeaveAdmin user={user} settings={settings} /></>}
            {tab === 'docs' && <DocumentsAdmin user={user} />}
            {tab === 'audit' && <AuditLog />}
            {tab === 'settings' && <SettingsEditor user={user} settings={settings} onSaved={setSettings} />}
            {tab === 'import' && <LegacyImport user={user} settings={settings} onSettings={setSettings} />}
          </div>
        )}
      </div>
    </>
  );
}

// =============================================================
// 이번 달 현황 → 직원 세부내역
// =============================================================
function Kpi({ label, value, sub, dark }) {
  return (
    <div className="rounded-2xl p-3 md:p-4" style={{ background: dark ? COLORS.ink : COLORS.card, border: `1px solid ${COLORS.light}` }}>
      <p className="font-body text-[11px]" style={{ color: dark ? 'rgba(255,255,255,0.7)' : COLORS.stone }}>{label}</p>
      <p className="font-display text-lg md:text-xl mt-1" style={{ color: dark ? COLORS.white : COLORS.ink }}>{value}</p>
      {sub && <p className="font-body text-[10px] mt-0.5" style={{ color: dark ? 'rgba(255,255,255,0.6)' : COLORS.muted }}>{sub}</p>}
    </div>
  );
}
const pctText = (a, b) => (b ? `${Math.round(a / b * 1000) / 10}%` : '-');

function Overview({ user, month, setMonth, settings }) {
  const [all, setAll] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [pdf, setPdf] = useState(false);
  const [lastYear, setLastYear] = useState(null);
  const [moreKpi, setMoreKpi] = useState(false);

  const reload = useCallback(() => {
    loadMonthAll(month).then(setAll).catch(e => toast('불러오기 실패: ' + e.message));
  }, [month]);
  useEffect(() => { setAll(null); reload(); }, [reload]);
  useEffect(() => {
    supabase.from('payroll_months').select('result').eq('month', shiftMonth(month, -12)).eq('status', 'confirmed')
      .then(({ data }) => setLastYear((data || []).filter(d => d.result).reduce((s, d) => s + (d.result.sales || 0) - (d.result.discount || 0) + (d.result.product || 0), 0)));
  }, [month]);

  const rows = useMemo(() => (all ? buildRows(all, month, settings) : []), [all, month, settings]);
  const open = rows.find(r => r.emp.id === openId);

  if (open) {
    return <EmployeeMonthDetail key={open.emp.id + month} user={user} row={open} month={month} settings={settings} onBack={() => setOpenId(null)} onChanged={reload} />;
  }

  const results = rows.map(r => r.result);
  const sales = sumBy(results, 'sales'), discount = sumBy(results, 'discount'), product = sumBy(results, 'product');
  const revenue = sales - discount + product;
  const labor = sumBy(results, 'employerCost');
  const entries = all?.entries || [];
  const visits = entries.filter(e => e.visit_type);
  const p = payPeriod(month);
  const inProgress = todayStr() >= p.start && todayStr() <= p.end;
  const elapsed = inProgress ? daysBetween(p.start, todayStr()) : p.days;
  const confirmed = rows.filter(r => r.status === 'confirmed' || r.status === 'paid').length;
  const paid = rows.filter(r => r.status === 'paid').length;
  const submitted = rows.filter(r => r.status === 'submitted').length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-heading text-base">{monthLabel(month)} 급여 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{periodLabel(month)}</span></p>
        <MonthNav month={month} onChange={setMonth} />
      </div>
      {!all ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
            <Kpi label="실매출 (할인 뺌, 점판 포함)" value={man(revenue)} sub={won(revenue)} />
            <Kpi label="인건비" value={man(labor)} sub={`매출의 ${pctText(labor, revenue)} / 사업주 4대보험, 퇴직금 적립 포함`} />
            <Kpi label="매출 - 인건비" value={man(revenue - labor)} sub="학원 비용은 손익표에서" dark />
            <Kpi label="진행" value={`확정 ${confirmed} / ${rows.length}`} sub={`지급 ${paid}명${submitted ? `, 제출 대기 ${submitted}명` : ''}`} />
          </div>
          <button onClick={() => setMoreKpi(v => !v)} className="md:hidden w-full mt-2 font-body text-xs py-1.5" style={{ color: COLORS.stone }}>{moreKpi ? '지표 접기' : '객단가, 할인율, 재방문율 더 보기'}</button>
          <div className={`${moreKpi ? 'grid' : 'hidden'} md:grid grid-cols-2 md:grid-cols-4 gap-2 mt-2`}>
            <Kpi label="객단가" value={entries.length ? man(revenue / entries.length) : '-'} sub={`시술 ${entries.length}건`} />
            <Kpi label="할인율" value={pctText(discount, sales)} sub={`할인 ${won(discount)}`} />
            <Kpi label="재방문율" value={pctText(visits.filter(e => e.visit_type === '재').length, visits.length)} sub={`신규 ${visits.filter(e => e.visit_type === '신').length}명`} />
            {inProgress
              ? <Kpi label="월말 예상 매출" value={man(revenue / Math.max(1, elapsed) * p.days)} sub={`${elapsed}일 / ${p.days}일 지난 속도로`} />
              : <Kpi label="작년 같은 달 대비" value={lastYear ? pctText(revenue - lastYear, lastYear) : '-'} sub={lastYear ? `작년 ${man(lastYear)}` : '작년 확정 기록 없음'} />}
          </div>

          <div className="flex flex-wrap gap-2 mt-3">
            <Btn small tone="soft" onClick={() => setPdf(v => !v)}><Upload size={12} /> PDF로 확정값 넣기</Btn>
            <Btn small tone="soft" onClick={() => exportPayrollRegister(month, rows)}><Download size={12} /> 급여대장 엑셀 (세무사용)</Btn>
            {rows.some(r => r.result.type === 'freelancer') && <Btn small tone="soft" onClick={() => exportFreelancerStatement(month, rows)}><Download size={12} /> 사업소득 지급명세</Btn>}
          </div>
          {pdf && <div className="mt-3"><PdfImportPanel month={month} rows={rows} user={user} onApplied={() => { setPdf(false); reload(); }} onClose={() => setPdf(false)} /></div>}

          <SectionTitle>직원별</SectionTitle>
          <div className="space-y-2">
            {rows.map(r => (
              <button key={r.emp.id} onClick={() => setOpenId(r.emp.id)} className="w-full text-left rounded-2xl p-4 transition-transform active:scale-[0.99]"
                style={{ background: COLORS.card, border: `1px solid ${r.status === 'submitted' ? COLORS.primary : COLORS.light}` }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-heading text-sm truncate">{r.emp.name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{r.emp.title || ''} / {TYPE_LABEL[r.emp.employment_type]}{r.emp.status === 'resigned' ? ' / 퇴사' : ''}</span></p>
                    <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
                      {r.emp.employment_type === 'freelancer' || r.entries.length ? `매출 ${won(r.result.sales)} / 시술 ${r.entries.length}건 / ` : ''}실수령 {won(r.result.net)}
                    </p>
                    {r.flags > 0 && <p className="font-body text-[11px] mt-0.5" style={{ color: '#D35400' }}>확인 필요 {r.flags}건</p>}
                    {r.emp.employment_type === 'regular' && r.status !== 'paid' && r.status !== 'confirmed' && !r.monthRow?.tax_override && (
                      <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.muted }}>4대보험, 세금은 앱 계산값 (확정값 미입력)</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <StatusBadge status={r.status} />
                    <p className="font-mono text-xs mt-1.5" style={{ color: COLORS.stone }}>인건비 {man(r.result.employerCost)}</p>
                  </div>
                </div>
              </button>
            ))}
            {!rows.length && <p className="font-body text-sm text-center py-8" style={{ color: COLORS.muted }}>이 달에 해당하는 직원이 없습니다. 직원 관리에서 추가해주세요.</p>}
          </div>
        </>
      )}
    </>
  );
}

function Breakdown({ title, items, total }) {
  return (
    <Card>
      <p className="font-heading text-sm mb-2">{title}</p>
      {items.slice(0, 8).map(g => (
        <div key={g.key} className="py-1">
          <div className="flex justify-between font-body text-xs">
            <span>{g.key} <span style={{ color: COLORS.muted }}>{g.count}건</span></span>
            <span className="font-mono">{won(g.sales)}</span>
          </div>
          <div className="h-1.5 rounded-full mt-1" style={{ background: COLORS.cardElev }}>
            <div className="h-full rounded-full" style={{ width: `${total ? Math.max(2, g.sales / total * 100) : 0}%`, background: COLORS.primary }} />
          </div>
        </div>
      ))}
      {!items.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>없음</p>}
    </Card>
  );
}

// 급여 기간(전달 28일 ~ 27일) 달력
function DailyCalendar({ month, entries }) {
  const p = payPeriod(month);
  const start = new Date(p.start + 'T00:00:00');
  const dates = Array.from({ length: p.days }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const byDay = {};
  entries.forEach(e => { if (e.date) byDay[e.date] = (byDay[e.date] || 0) + entryTotal(e); });
  const max = Math.max(1, ...Object.values(byDay));
  return (
    <Card>
      <p className="font-heading text-sm mb-2">일별 매출</p>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['일', '월', '화', '수', '목', '금', '토'].map(d => <p key={d} className="font-body text-[10px]" style={{ color: COLORS.muted }}>{d}</p>)}
        {Array.from({ length: start.getDay() }, (_, i) => <div key={'b' + i} />)}
        {dates.map((d, i) => {
          const v = byDay[key(d)] || 0;
          const strong = v / max > 0.6;
          return (
            <div key={i} className="rounded-lg py-1.5" style={{ background: v ? `rgba(255,69,0,${0.12 + 0.6 * v / max})` : COLORS.cardElev }}>
              <p className="font-body text-[10px]" style={{ color: strong ? COLORS.white : COLORS.stone }}>{d.getDate() === 1 || i === 0 ? `${d.getMonth() + 1}/${d.getDate()}` : d.getDate()}</p>
              <p className="font-mono text-[9px] leading-tight" style={{ color: strong ? COLORS.white : COLORS.ink }}>{v ? Math.round(v / 10000) : ''}</p>
            </div>
          );
        })}
      </div>
      <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>숫자는 만원 단위입니다.</p>
    </Card>
  );
}

const OVERRIDE_FIELDS = [
  ['pension', '국민연금'], ['health', '건강보험'], ['care', '장기요양'], ['employment', '고용보험'], ['income_tax', '소득세'], ['local_tax', '지방소득세'],
];

function TaxOverride({ result, monthRow, editable, onSave }) {
  const [f, setF] = useState(() => ({ ...(monthRow?.tax_override || {}) }));
  return (
    <Card>
      <p className="font-heading text-sm">4대보험, 세금 확정값</p>
      <p className="font-body text-[11px] mt-1 mb-3" style={{ color: COLORS.stone }}>세무사 급여대장이나 4대보험 고지서 숫자를 넣으면 그 값으로 확정합니다. 비워두면 회색 앱 계산값(보수월액, 간이세액표 기준)을 씁니다. 현황 화면의 PDF로 확정값 넣기로 한 번에 넣을 수도 있습니다.</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        {OVERRIDE_FIELDS.map(([k, label]) => (
          <Field key={k} label={label}>
            <input type="number" inputMode="numeric" disabled={!editable} value={f[k] ?? ''} placeholder={String(result.autoDeductions?.[k] ?? 0)}
              onChange={e => setF(x => ({ ...x, [k]: e.target.value === '' ? '' : Number(e.target.value) }))}
              className={inputCls + ' text-right'} style={inputStyle} />
          </Field>
        ))}
      </div>
      {editable && (
        <div className="flex justify-end gap-2 mt-3">
          <Btn small tone="soft" onClick={() => { setF({}); onSave(null); }}>비우기</Btn>
          <Btn small tone="ink" onClick={() => {
            const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== null && v !== undefined));
            onSave(Object.keys(clean).length ? clean : null);
          }}>저장</Btn>
        </div>
      )}
    </Card>
  );
}

const PAID_METHODS = ['계좌이체', '현금', '기타'];

function PaidPanel({ month, monthRow, onSave }) {
  const [f, setF] = useState({ paid_at: todayStr() < payPeriod(month).payDay ? payPeriod(month).payDay : todayStr(), paid_method: '계좌이체', paid_note: '' });
  if (monthRow?.paid_at) {
    return (
      <Card>
        <p className="font-heading text-sm flex items-center gap-1.5"><Wallet size={14} /> 지급 완료 {monthRow.paid_at}</p>
        <p className="font-body text-[11px] mt-1" style={{ color: COLORS.stone }}>{monthRow.paid_method || ''}{monthRow.paid_note ? ` / ${monthRow.paid_note}` : ''}</p>
        <Btn small tone="soft" className="mt-2" onClick={() => onSave({ paid_at: null, paid_method: null, paid_note: null })}>지급 취소</Btn>
      </Card>
    );
  }
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm flex items-center gap-1.5"><Wallet size={14} /> 지급 처리</p>
      <div className="grid grid-cols-2 gap-2 mt-2">
        <Field label="지급일"><input type="date" value={f.paid_at} onChange={e => setF(x => ({ ...x, paid_at: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
        <Field label="방법"><Chips options={PAID_METHODS} value={f.paid_method} onChange={v => setF(x => ({ ...x, paid_method: v || '계좌이체' }))} /></Field>
        <Field label="메모" className="col-span-2"><input value={f.paid_note} onChange={e => setF(x => ({ ...x, paid_note: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
      </div>
      <Btn small tone="primary" className="w-full mt-2" onClick={() => onSave({ paid_at: f.paid_at, paid_method: f.paid_method, paid_note: f.paid_note.trim() || null })}><Check size={13} /> 지급 완료로 표시</Btn>
    </Card>
  );
}

function EmployeeMonthDetail({ user, row, month, settings, onBack, onChanged }) {
  const { emp, monthRow, entries, extras, leaves, result, status } = row;
  const t = termsFor(emp);
  const editable = (monthRow?.status || 'draft') !== 'confirmed';
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [svc, setSvc] = useState('');
  const [pay, setPay] = useState('');
  const [onlyFlags, setOnlyFlags] = useState(false);
  const [returnNote, setReturnNote] = useState(null);
  const [view, setView] = useState('summary');
  const vis = (v) => `${view === v ? '' : 'hidden'} md:block`;

  const flagged = entries.filter(e => entryFlags(e, entries).length);
  const shown = entries.filter(e =>
    (!q || [e.customer, e.service, e.keyword, e.discount_note, e.product_name].some(v => (v || '').includes(q)))
    && (!svc || e.service === svc) && (!pay || e.pay_method === pay) && (!onlyFlags || flagged.includes(e)));
  const totalForBars = entries.reduce((s, e) => s + entryTotal(e), 0);
  const cash = cashSummary(entries);
  const att = result.attendance;

  const saveMonth = async (patch) => {
    const req = monthRow
      ? supabase.from('payroll_months').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', monthRow.id)
      : supabase.from('payroll_months').insert({ employee_id: emp.id, month, ...patch });
    const { error } = await req;
    if (error) { toast('저장 실패: ' + error.message); return false; }
    onChanged();
    return true;
  };

  const confirmMonth = async () => {
    if (!(await confirmDialog(`${emp.name} ${monthLabel(month)} ${t.pay}을 ${t.net} ${won(result.net)}으로 확정합니다. 확정하면 내역이 잠기고 ${t.slip}가 열립니다.`, { confirmText: '확정' }))) return;
    const fresh = calcPay({ employee: emp, month, entries, extras, settings, override: monthRow?.tax_override, leaves });
    if (await saveMonth({ status: 'confirmed', confirmed_at: new Date().toISOString(), confirmed_by: user.id, result: fresh, return_note: null })) {
      toast('확정했습니다');
      if (emp.user_id) notifyUsers({ title: t.slip, body: `${monthLabel(month)} ${t.pay}이 확정됐습니다. ${t.net} ${won(fresh.net)}`, url: '/salary', userIds: emp.user_id });
      backupMonth(emp, month, entries, extras, fresh, user.id).catch(e => toast('백업을 남기지 못했습니다: ' + e.message));
    }
  };
  const unconfirm = async () => {
    if (!(await confirmDialog(`확정을 취소하고 제출 상태로 되돌립니다. ${t.slip}는 다시 ${t.expected}으로 바뀌고, 지급 기록도 지워집니다.`))) return;
    if (await saveMonth({ status: 'submitted', confirmed_at: null, confirmed_by: null, result: null, paid_at: null, paid_method: null, paid_note: null })) toast('확정을 취소했습니다');
  };
  const sendBack = async () => {
    const note = returnNote?.trim() || '내용을 다시 확인해주세요.';
    if (await saveMonth({ status: 'draft', return_note: note })) {
      toast('돌려보냈습니다');
      setReturnNote(null);
      if (emp.user_id) notifyUsers({ title: `${t.pay} 다시 확인`, body: `원장님이 ${monthLabel(month)} ${t.pay}을 돌려보냈습니다: ${note}`, url: '/salary', userIds: emp.user_id });
    }
  };
  const markPaid = async (patch) => {
    if (await saveMonth(patch)) {
      if (patch.paid_at) {
        toast('지급 완료로 표시했습니다');
        if (emp.user_id) notifyUsers({ title: `${t.pay} 지급`, body: `${monthLabel(month)} ${t.pay} ${won(result.net)}이 지급됐습니다.`, url: '/salary', userIds: emp.user_id });
      }
    }
  };

  const saveEntry = async (values) => {
    setSaving(true);
    const req = editing?.id
      ? supabase.from('payroll_entries').update({ ...values, updated_at: new Date().toISOString() }).eq('id', editing.id)
      : supabase.from('payroll_entries').insert({ ...values, employee_id: emp.id, month, created_by: user.id });
    const { error } = await req;
    setSaving(false);
    if (error) { toast('저장 실패: ' + error.message); return false; }
    setEditing(null);
    onChanged();
    return true;
  };
  const deleteEntry = async (e) => {
    if (!(await confirmDialog(`${e.customer || ''} ${e.service || ''} ${won(e.sales)} 내역을 삭제할까요? 수정 기록에는 남습니다.`))) return;
    const { error } = await supabase.from('payroll_entries').delete().eq('id', e.id);
    if (error) return toast('삭제 실패: ' + error.message);
    onChanged();
  };
  const toggleCash = async (e) => {
    const { error } = await supabase.from('payroll_entries').update({ cash_handed: !e.cash_handed, updated_at: new Date().toISOString() }).eq('id', e.id);
    if (error) return toast('저장 실패: ' + error.message);
    onChanged();
  };
  const handAllCash = async () => {
    const ids = cash.notHanded.map(e => e.id);
    if (!ids.length || !(await confirmDialog(`현금 ${ids.length}건 ${won(cash.total - cash.handed)}을 전달받은 것으로 표시합니다.`))) return;
    const { error } = await supabase.from('payroll_entries').update({ cash_handed: true, updated_at: new Date().toISOString() }).in('id', ids);
    if (error) return toast('저장 실패: ' + error.message);
    onChanged();
  };
  const addExtra = async (x) => {
    const { error } = await supabase.from('payroll_extras').insert({ ...x, employee_id: emp.id, month, created_by: user.id });
    if (error) { toast('저장 실패: ' + error.message); return false; }
    onChanged();
  };
  const deleteExtra = async (x) => {
    if (!(await confirmDialog(`${x.description || '이 항목'} ${won(x.amount)} 을 삭제할까요?`))) return;
    const { error } = await supabase.from('payroll_extras').delete().eq('id', x.id);
    if (error) return toast('삭제 실패: ' + error.message);
    onChanged();
  };

  return (
    <>
      <button onClick={onBack} className="flex items-center gap-1 font-body text-xs mb-3" style={{ color: COLORS.stone }}><ChevronLeft size={14} /> 목록</button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-heading text-lg">{emp.name} <span className="font-body text-xs" style={{ color: COLORS.muted }}>{emp.title || ''} / {TYPE_LABEL[emp.employment_type]} / {employeeNo(emp)}</span></p>
          <p className="font-body text-xs" style={{ color: COLORS.stone }}>{monthLabel(month)} <StatusBadge status={status} /></p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!editable ? (
            <>
              <Btn small tone="soft" onClick={() => printPayslip(emp, result, month, monthRow, settings.company)}><Printer size={13} /> {t.slip}</Btn>
              <Btn small tone="soft" onClick={unconfirm}><Undo2 size={13} /> 확정 취소</Btn>
            </>
          ) : (
            <>
              {monthRow?.status === 'submitted' && <Btn small tone="soft" onClick={() => setReturnNote('')}><RotateCcw size={13} /> 돌려보내기</Btn>}
              <Btn small tone="primary" onClick={confirmMonth}><Check size={13} /> 확정</Btn>
            </>
          )}
        </div>
      </div>

      {returnNote !== null && (
        <Card className="mt-3" style={{ border: `1px solid ${COLORS.primary}` }}>
          <Field label="직원에게 남길 말">
            <textarea value={returnNote} onChange={e => setReturnNote(e.target.value)} rows={2} placeholder="예) 15일 고객 할인 금액 다시 확인해주세요" className={inputCls} style={inputStyle} />
          </Field>
          <div className="flex justify-end gap-2 mt-2">
            <Btn small tone="soft" onClick={() => setReturnNote(null)}>취소</Btn>
            <Btn small tone="ink" onClick={sendBack}>돌려보내기</Btn>
          </div>
        </Card>
      )}

      {/* 휴대폰에서는 한 번에 한 묶음만 (PC는 전부) */}
      <div className="md:hidden grid grid-cols-3 gap-1 mt-4 p-1 rounded-xl" style={{ background: COLORS.cardElev }}>
        {[['summary', '급여 요약'], ['entries', `내역 ${entries.length}건`], ['analysis', '분석']].map(([id, label]) => (
          <button key={id} onClick={() => setView(id)} className="py-2 rounded-lg font-heading text-xs"
            style={{ background: view === id ? COLORS.card : 'transparent', color: view === id ? COLORS.ink : COLORS.stone }}>{label}</button>
        ))}
      </div>
      <div className="flex flex-col md:grid md:grid-cols-[1fr_340px] md:gap-6 mt-4">
        <div className="min-w-0 space-y-3">
          {entries.length > 0 && (
            <div className={`${vis('analysis')} space-y-3`}>
              <div className="grid md:grid-cols-2 gap-3">
                <Breakdown title="시술별" items={groupSum(entries, 'service')} total={totalForBars} />
                <Breakdown title="방문 경로별" items={groupSum(entries, 'route')} total={totalForBars} />
                <Breakdown title="결제 수단별" items={groupSum(entries, 'pay_method')} total={totalForBars} />
                <Breakdown title="신규 / 재방문" items={groupSum(entries, 'visit_type')} total={totalForBars} />
              </div>
              <DailyCalendar month={month} entries={entries} />
            </div>
          )}
          {view === 'analysis' && !entries.length && <p className="md:hidden font-body text-sm text-center py-8" style={{ color: COLORS.muted }}>분석할 시술 내역이 없습니다</p>}

          {cash.count > 0 && (
            <Card className={vis('summary')}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-heading text-sm">현금 수납</p>
                {editable && cash.notHanded.length > 0 && <Btn small tone="soft" onClick={handAllCash}>남은 현금 모두 전달 확인</Btn>}
              </div>
              <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>
                현금 {cash.count}건 {won(cash.total)} / 전달 완료 {won(cash.handed)} / 남은 {cash.notHanded.length}건 {won(cash.total - cash.handed)}
              </p>
              {cash.receiptMissing.length > 0 && (
                <p className="font-body text-[11px] mt-1" style={{ color: '#D35400' }}>
                  10만 원 이상 현금 중 현금영수증 표시가 없는 건: {cash.receiptMissing.map(e => `${e.date?.slice(5)} ${e.customer || ''} ${won(entryTotal(e))}`).join(', ')}
                </p>
              )}
            </Card>
          )}

          {emp.employment_type === 'regular' && att && (
            <Card className={vis('summary')}>
              <p className="font-heading text-sm">근무 요약</p>
              <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>
                소정 {att.scheduled}일 중 근무 {att.workedDays}일, 근로시간 {att.workHours}시간{att.leaveDays ? `, 휴가 ${att.leaveDays}일` : ''}{att.unpaidDays ? ` (무급 ${att.unpaidDays}일)` : ''}{att.overtimeHours ? `, 추가근무 ${att.overtimeHours}시간` : ''}
              </p>
              {editable && (att.suggest.absence > 0 || att.suggest.overtime > 0) && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {att.suggest.absence > 0 && !extras.some(x => x.kind === 'deduction' && x.description?.startsWith('무급')) && (
                    <Btn small tone="soft" onClick={() => addExtra({ kind: 'deduction', description: `무급 ${att.unpaidDays}일 (통상시급 × ${att.dailyHours}시간)`, amount: att.suggest.absence })}>무급 {att.unpaidDays}일 공제 {won(att.suggest.absence)} 넣기</Btn>
                  )}
                  {att.suggest.overtime > 0 && !extras.some(x => x.kind === 'bonus' && x.description?.startsWith('추가근무')) && (
                    <Btn small tone="soft" onClick={() => addExtra({ kind: 'bonus', description: `추가근무 ${att.overtimeHours}시간`, amount: att.suggest.overtime })}>추가근무 수당 {won(att.suggest.overtime)} 넣기</Btn>
                  )}
                </div>
              )}
              <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>휴가, 결근, 추가근무는 근무, 휴가 탭에서 기록합니다. 공제와 수당은 제안이라 원장님이 넣을 때만 반영됩니다.</p>
            </Card>
          )}

          {(emp.employment_type === 'freelancer' || entries.length > 0) && (
            <div className={vis('entries')}>
              <SectionTitle right={
                <div className="flex gap-1.5">
                  {entries.length > 0 && <Btn small tone="soft" onClick={() => downloadCsv(`HSSUP_${emp.name}_${month}.csv`, ENTRY_CSV_HEAD, entriesCsvRows(entries))}><Download size={13} /> 엑셀</Btn>}
                  {editable && !editing && <Btn small tone="primary" onClick={() => setEditing({})}><Plus size={13} /> 추가</Btn>}
                </div>
              }>시술 내역 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{shown.length} / {entries.length}건</span></SectionTitle>
              {entries.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-2">
                  <div className="relative flex-1 min-w-[140px]">
                    <Search size={13} className="absolute left-3 top-3" style={{ color: COLORS.muted }} />
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="고객, 시술, 키워드 검색" className={inputCls + ' pl-8'} style={inputStyle} />
                  </div>
                  <select value={svc} onChange={e => setSvc(e.target.value)} className="rounded-xl px-3 py-2 font-body text-xs" style={inputStyle}>
                    <option value="">시술 전체</option>
                    {[...new Set(entries.map(e => e.service).filter(Boolean))].map(s => <option key={s}>{s}</option>)}
                  </select>
                  <select value={pay} onChange={e => setPay(e.target.value)} className="rounded-xl px-3 py-2 font-body text-xs" style={inputStyle}>
                    <option value="">결제 전체</option>
                    {['이체', '카드', '현금'].map(s => <option key={s}>{s}</option>)}
                  </select>
                  {flagged.length > 0 && (
                    <button onClick={() => setOnlyFlags(v => !v)} className="rounded-xl px-3 py-2 font-body text-xs"
                      style={{ background: onlyFlags ? '#D35400' : '#FFF0E3', color: onlyFlags ? COLORS.white : '#D35400' }}>확인 필요 {flagged.length}건</button>
                  )}
                </div>
              )}
              {editing && (
                <div className="mb-3">
                  <EntryForm key={editing.id || 'new'} initial={editing.id ? editing : null} month={month} settings={settings}
                    draftKey={`payroll_entry_owner_${emp.id}_${month}`} saving={saving} onSave={saveEntry} onCancel={() => setEditing(null)} />
                </div>
              )}
              <EntryList entries={shown} editable={editable} onEdit={setEditing} onDelete={deleteEntry} showFlags editingId={editing?.id} onToggleCash={editable ? toggleCash : null} />
            </div>
          )}

          <div className={vis('entries')}>
          <ExtrasEditor kind="expense" items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} receiptFolder={`receipts/${emp.id}`} />
          <ExtrasEditor kind="bonus" title={emp.employment_type === 'regular' ? '성과급, 수당' : '추가 보너스'} items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
          <ExtrasEditor kind="deduction" items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
          </div>
        </div>

        <div className={`${vis('summary')} order-first md:order-none mb-3 md:mb-0 space-y-3 md:sticky md:top-4 md:self-start`}>
          <PayslipCard employee={emp} result={result} month={month} status={status} monthRow={monthRow} showViewed />
          {!editable && <PaidPanel key={monthRow?.paid_at || 'unpaid'} month={month} monthRow={monthRow} onSave={markPaid} />}
          <Card>
            <p className="font-heading text-sm mb-1">원장님 부담</p>
            <div className="font-body text-xs space-y-1" style={{ color: COLORS.stone }}>
              <div className="flex justify-between"><span>세전 지급액</span><span className="font-mono">{won(result.gross)}</span></div>
              {result.employerIns > 0 && <div className="flex justify-between"><span>사업주 4대보험</span><span className="font-mono">{won(result.employerIns)}</span></div>}
              {result.severanceAccrual > 0 && <div className="flex justify-between"><span>퇴직금 적립 (월 1/12)</span><span className="font-mono">{won(result.severanceAccrual)}</span></div>}
              {(result.expense > 0 || result.bonus > 0) && result.type === 'freelancer' && <div className="flex justify-between"><span>업무비, 보너스</span><span className="font-mono">{won(result.expense + result.bonus)}</span></div>}
              {result.expense > 0 && result.type === 'regular' && <div className="flex justify-between"><span>업무비</span><span className="font-mono">{won(result.expense)}</span></div>}
              <div className="flex justify-between font-heading pt-1 border-t" style={{ color: COLORS.ink, borderColor: COLORS.light }}><span>인건비 합계</span><span className="font-mono">{won(result.employerCost)}</span></div>
            </div>
          </Card>
          {emp.employment_type === 'regular' && (
            <TaxOverride key={(monthRow?.id || 'none') + JSON.stringify(monthRow?.tax_override || {})} result={result} monthRow={monthRow} editable={editable} onSave={(v) => saveMonth({ tax_override: v })} />
          )}
          {monthRow?.submitted_at && <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>제출 {new Date(monthRow.submitted_at).toLocaleString('ko-KR')}</p>}
          {monthRow?.confirmed_at && <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>확정 {new Date(monthRow.confirmed_at).toLocaleString('ko-KR')}{result.version ? '' : ' (예전 계산 방식)'}</p>}
        </div>
      </div>
    </>
  );
}

// =============================================================
// 손익표 (시술 매출 + 앱 결제 + 직접 입력 매출 - 인건비 - 학원 비용)
// =============================================================
function RecurringCosts({ list, onChanged }) {
  const [f, setF] = useState({ category: '임대료', description: '', amount: '', start_month: thisMonth() });
  const add = async () => {
    if (!Number(f.amount)) return toast('금액을 입력해주세요');
    const { error } = await supabase.from('payroll_recurring_costs').insert({ ...f, amount: Number(f.amount), description: f.description.trim() || null });
    if (error) return toast('저장 실패: ' + error.message);
    setF(x => ({ ...x, description: '', amount: '' }));
    onChanged();
  };
  const toggle = async (r) => {
    await supabase.from('payroll_recurring_costs').update({ active: !r.active, end_month: r.active ? thisMonth() : null }).eq('id', r.id);
    onChanged();
  };
  return (
    <Card>
      <p className="font-heading text-sm mb-1">매달 반복 비용</p>
      <p className="font-body text-[10px] mb-2" style={{ color: COLORS.muted }}>월세, 공과금처럼 매달 나가는 비용은 한 번 넣어두면 달마다 자동으로 들어갑니다. 금액이 바뀐 달은 그 달 비용에서 고치면 됩니다.</p>
      {list.map(r => (
        <div key={r.id} className="flex items-center justify-between py-1 font-body text-xs">
          <span style={{ color: r.active ? COLORS.ink : COLORS.muted }}><b>{r.category}</b> {r.description} <span style={{ color: COLORS.muted }}>{r.start_month}부터{r.end_month ? ` ${r.end_month}까지` : ''}</span></span>
          <span className="flex items-center gap-1"><span className="font-mono">{won(r.amount)}</span>
            <button onClick={() => toggle(r)} className="px-2 py-0.5 rounded-full text-[10px]" style={{ background: COLORS.cardElev }}>{r.active ? '멈춤' : '다시'}</button>
          </span>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2 mt-2">
        <select value={f.category} onChange={e => setF(x => ({ ...x, category: e.target.value }))} className={inputCls} style={inputStyle}>
          {COST_CATEGORIES.map(c => <option key={c}>{c}</option>)}
        </select>
        <input type="number" inputMode="numeric" value={f.amount} placeholder="매달 금액" onChange={e => setF(x => ({ ...x, amount: e.target.value }))} className={inputCls + ' text-right'} style={inputStyle} />
        <input value={f.description} placeholder="내용 (예: 학원 월세)" onChange={e => setF(x => ({ ...x, description: e.target.value }))} className={inputCls} style={inputStyle} />
        <input type="month" value={f.start_month} onChange={e => setF(x => ({ ...x, start_month: e.target.value }))} className={inputCls} style={inputStyle} />
      </div>
      <Btn small tone="ink" className="w-full mt-2" onClick={add}><Plus size={13} /> 반복 비용 추가</Btn>
    </Card>
  );
}

// readOnly: 원가 담당이 보는 손익표 (보기만, db/2026-10-28_pnl_viewer.sql)
export function ProfitLoss({ month, setMonth, settings, readOnly }) {
  const [all, setAll] = useState(null);
  const [costs, setCosts] = useState([]);
  const [revenues, setRevenues] = useState([]);
  const [orders, setOrders] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [stockCost, setStockCost] = useState(null);  // 재고에서 나간 원가 (재고 표가 없으면 null)
  const [trend, setTrend] = useState(null);
  const [f, setF] = useState({ category: '재료비', description: '', amount: '', date: '' });
  const [photo, setPhoto] = useState(null);
  const [rv, setRv] = useState({ category: '교육', description: '', amount: '', date: '' });

  const reload = useCallback(async () => {
    try {
      const p = payPeriod(month);
      const [from, to] = kstRange(p.start, p.end);
      const [a, rc] = await Promise.all([loadMonthAll(month), supabase.from('payroll_recurring_costs').select('*').order('id')]);
      // 반복 비용을 이 달 비용으로 채운다 (지난 달과 이번 달만)
      const rec = rc.data || [];
      if (!readOnly && month <= thisMonth()) {
        const { data: existing } = await supabase.from('payroll_costs').select('recurring_id').eq('month', month).not('recurring_id', 'is', null);
        const have = new Set((existing || []).map(x => x.recurring_id));
        const missing = rec.filter(r => r.active && r.start_month <= month && (!r.end_month || month <= r.end_month) && !have.has(r.id));
        if (missing.length) await supabase.from('payroll_costs').insert(missing.map(r => ({ month, category: r.category, description: r.description, amount: r.amount, recurring_id: r.id })));
      }
      const [c, rvs, od, sc] = await Promise.all([
        supabase.from('payroll_costs').select('*').eq('month', month).order('id'),
        supabase.from('payroll_revenues').select('*').eq('month', month).order('id'),
        fetchAll(() => supabase.from('orders').select('id,amount,item_type,paid_at').eq('status', 'paid').gte('paid_at', from).lte('paid_at', to).order('id')).catch(() => []),
        loadInventoryCost(p.start, p.end),
      ]);
      setAll(a);
      setStockCost(sc);
      setRecurring(rec);
      setCosts(c.data || []);
      setRevenues(rvs.data || []);
      setOrders(od);
    } catch (e) { toast('불러오기 실패: ' + e.message); }
  }, [month, readOnly]);
  useEffect(() => { setAll(null); reload(); }, [reload]);

  useEffect(() => {
    const months = lastMonths(12, month);
    const [from, to] = kstRange(payPeriod(months[0]).start, payPeriod(month).end);
    Promise.all([
      supabase.from('payroll_months').select('month,result').eq('status', 'confirmed').gte('month', months[0]).lte('month', month),
      supabase.from('payroll_costs').select('month,amount').gte('month', months[0]).lte('month', month),
      supabase.from('payroll_revenues').select('month,amount').gte('month', months[0]).lte('month', month),
      fetchAll(() => supabase.from('orders').select('id,amount,paid_at').eq('status', 'paid').gte('paid_at', from).lte('paid_at', to).order('id')).catch(() => []),
      !INVENTORY_ON ? [] : fetchAll(() => supabase.from('inventory_moves').select('id,type,amount,moved_on')
        .in('type', ['app_sale', 'shop_sale', 'app_return', 'use', 'loss', 'adjust'])
        .gte('moved_on', payPeriod(months[0]).start).lte('moved_on', payPeriod(month).end).order('id')).catch(() => []),
    ]).then(([m, c, r, o, mv]) => {
      setTrend(months.map(mm => {
        const rs = (m.data || []).filter(x => x.month === mm && x.result).map(x => x.result);
        const service = rs.reduce((s, x) => s + (x.sales || 0) - (x.discount || 0) + (x.product || 0), 0);
        const other = sumBy((r.data || []).filter(x => x.month === mm), 'amount') + o.filter(x => payMonthOf(kstDate(x.paid_at)) === mm).reduce((s, x) => s + Number(x.amount || 0), 0);
        const labor = sumBy(rs, 'employerCost');
        const cost = sumBy((c.data || []).filter(x => x.month === mm), 'amount') + summarizeCost(mv.filter(x => payMonthOf(x.moved_on) === mm)).total;
        return { month: mm, revenue: service + other, labor, cost, profit: service + other - labor - cost, n: rs.length };
      }));
    });
  }, [month, costs.length, revenues.length]);

  const addCost = async () => {
    if (!Number(f.amount)) return toast('금액을 입력해주세요');
    try {
      const receipt_path = photo ? (await uploadPayrollFile(`costs/${month}`, photo)).path : null;
      const { error } = await supabase.from('payroll_costs').insert({ month, category: f.category, description: f.description.trim() || null, amount: Number(f.amount), date: f.date || null, receipt_path });
      if (error) throw error;
      setF(x => ({ ...x, description: '', amount: '', date: '' }));
      setPhoto(null);
      reload();
    } catch (e) { toast('저장 실패: ' + e.message); }
  };
  const delCost = async (c) => {
    if (!(await confirmDialog(`${c.category} ${won(c.amount)} 을 삭제할까요?${c.recurring_id ? ' (반복 비용은 이 달만 지워집니다. 다시 열면 또 들어오니, 멈추려면 반복 비용에서 멈춤을 누르세요)' : ''}`))) return;
    await supabase.from('payroll_costs').delete().eq('id', c.id);
    reload();
  };
  const addRevenue = async () => {
    if (!Number(rv.amount)) return toast('금액을 입력해주세요');
    const { error } = await supabase.from('payroll_revenues').insert({ month, category: rv.category, description: rv.description.trim() || null, amount: Number(rv.amount), date: rv.date || null });
    if (error) return toast('저장 실패: ' + error.message);
    setRv(x => ({ ...x, description: '', amount: '', date: '' }));
    reload();
  };
  const delRevenue = async (r) => {
    if (!(await confirmDialog(`${r.category} ${won(r.amount)} 을 삭제할까요?`))) return;
    await supabase.from('payroll_revenues').delete().eq('id', r.id);
    reload();
  };

  const rows = all ? buildRows(all, month, settings) : [];
  const results = rows.map(r => r.result);
  const sales = sumBy(results, 'sales'), discount = sumBy(results, 'discount'), product = sumBy(results, 'product');
  const service = sales - discount + product;
  const appCourse = orders.filter(o => o.item_type === 'course').reduce((s, o) => s + Number(o.amount || 0), 0);
  const appProduct = orders.filter(o => o.item_type !== 'course').reduce((s, o) => s + Number(o.amount || 0), 0);
  const manualByCat = revenues.reduce((o, r) => ({ ...o, [r.category]: (o[r.category] || 0) + r.amount }), {});
  const totalRevenue = service + appCourse + appProduct + sumBy(revenues, 'amount');
  const labor = sumBy(results, 'employerCost');
  const stockTotal = stockCost?.total || 0;
  const costTotal = sumBy(costs, 'amount') + stockTotal;
  const profit = totalRevenue - labor - costTotal;
  const maxTrend = Math.max(1, ...(trend || []).map(t => Math.max(t.revenue, t.labor + t.cost)));

  const line = (label, value, strong, indent) => (
    <div key={label} className={`flex justify-between py-1.5 font-body text-sm ${strong ? 'font-heading border-t mt-1 pt-2' : ''}`} style={{ borderColor: COLORS.light, paddingLeft: indent ? 12 : 0, color: indent ? COLORS.stone : COLORS.ink }}>
      <span>{label}</span><span className="font-mono">{won(value)}</span>
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-heading text-base">{monthLabel(month)} 손익 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{periodLabel(month).split(',')[0]}</span></p>
        <MonthNav month={month} onChange={setMonth} />
      </div>
      {!all ? <Loading /> : (
        <div className="md:grid md:grid-cols-2 md:gap-6 mt-3">
          <div className="space-y-3">
            <Card>
              <p className="font-heading text-xs mb-1" style={{ color: COLORS.muted }}>매출</p>
              {line('시술 (할인 뺌, 점판 포함)', service, false, true)}
              {line('클래스 수강료 (앱 결제)', appCourse, false, true)}
              {line('재료샵 (앱 결제)', appProduct, false, true)}
              {Object.entries(manualByCat).map(([k, v]) => line(`${k} (직접 입력)`, v, false, true))}
              {line('매출 합계', totalRevenue, true)}
              <p className="font-heading text-xs mt-3 mb-1" style={{ color: COLORS.muted }}>비용</p>
              {stockCost && line('판매한 상품 원가 (재고)', -stockCost.sold, false, true)}
              {stockCost && line('소모품 사용 (재고)', -stockCost.used, false, true)}
              {stockCost && stockCost.lost !== 0 && line('폐기, 분실, 실사 차이 (재고)', -stockCost.lost, false, true)}
              {rows.map(r => line(`${r.emp.name} 인건비`, -r.result.employerCost, false, true))}
              {Object.entries(costs.reduce((o, c) => ({ ...o, [c.category]: (o[c.category] || 0) + c.amount }), {})).map(([k, v]) => line(k, -v, false, true))}
              {line('비용 합계', -(labor + costTotal), true)}
              <div className="rounded-xl p-3 mt-3 flex justify-between" style={{ background: COLORS.ink, color: COLORS.white }}>
                <span className="font-heading text-sm">남는 돈</span>
                <span className="font-display text-lg">{won(profit)}</span>
              </div>
              <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>급여 기간(28일 ~ 27일) 기준입니다. 인건비는 세전 지급액에 사업주 4대보험, 퇴직금 적립, 업무비를 더한 금액이고, 확정 전인 직원은 예상치입니다. 앱 결제는 결제 완료된 주문만 셉니다.{stockCost ? ' 재고 원가는 재고, 원가 탭에서 팔거나 쓴 만큼만 들어갑니다. 재고에 입고한 물건은 학원 비용에 또 넣지 마세요.' : ''}</p>
            </Card>

            <Card>
              <p className="font-heading text-sm mb-2">직접 입력 매출 <span className="font-body text-[10px]" style={{ color: COLORS.muted }}>현장 결제 수강료, 정부지원금 등</span></p>
              {revenues.map(r => (
                <div key={r.id} className="flex items-center justify-between py-1 font-body text-xs">
                  <span><b>{r.category}</b> {r.description} {r.date && <span style={{ color: COLORS.muted }}>{r.date.slice(5)}</span>}</span>
                  <span className="flex items-center gap-1"><span className="font-mono">{won(r.amount)}</span>{!readOnly && <button onClick={() => delRevenue(r)} className="p-1"><Trash2 size={12} /></button>}</span>
                </div>
              ))}
              {readOnly && revenues.length === 0 && <p className="font-body text-xs" style={{ color: COLORS.muted }}>없음</p>}
              {!readOnly && <>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <select value={rv.category} onChange={e => setRv(x => ({ ...x, category: e.target.value }))} className={inputCls} style={inputStyle}>
                  {REVENUE_CATEGORIES.map(c => <option key={c}>{c}</option>)}
                </select>
                <input type="number" inputMode="numeric" value={rv.amount} placeholder="금액" onChange={e => setRv(x => ({ ...x, amount: e.target.value }))} className={inputCls + ' text-right'} style={inputStyle} />
                <input value={rv.description} placeholder="내용 (예: 10월 원데이 클래스 현장 결제)" onChange={e => setRv(x => ({ ...x, description: e.target.value }))} className={inputCls} style={inputStyle} />
                <input type="date" value={rv.date} onChange={e => setRv(x => ({ ...x, date: e.target.value }))} className={inputCls} style={inputStyle} />
              </div>
              <Btn small tone="ink" className="w-full mt-2" onClick={addRevenue}><Plus size={13} /> 매출 추가</Btn>
              </>}
            </Card>

            <Card>
              <p className="font-heading text-sm mb-2">학원 비용</p>
              {costs.map(c => (
                <div key={c.id} className="flex items-center justify-between py-1 font-body text-xs">
                  <span><b>{c.category}</b> {c.description} {c.recurring_id && <span style={{ color: COLORS.muted }}>(반복)</span>} {c.date && <span style={{ color: COLORS.muted }}>{c.date.slice(5)}</span>}</span>
                  <span className="flex items-center gap-1">
                    {c.receipt_path && <button onClick={() => openPayrollFile(c.receipt_path)} className="p-1"><Paperclip size={12} /></button>}
                    <span className="font-mono">{won(c.amount)}</span>{!readOnly && <button onClick={() => delCost(c)} className="p-1"><Trash2 size={12} /></button>}
                  </span>
                </div>
              ))}
              {readOnly && costs.length === 0 && <p className="font-body text-xs" style={{ color: COLORS.muted }}>없음</p>}
              {!readOnly && <>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <select value={f.category} onChange={e => setF(x => ({ ...x, category: e.target.value }))} className={inputCls} style={inputStyle}>
                  {COST_CATEGORIES.map(c => <option key={c}>{c}</option>)}
                </select>
                <input type="number" inputMode="numeric" value={f.amount} placeholder="금액" onChange={e => setF(x => ({ ...x, amount: e.target.value }))} className={inputCls + ' text-right'} style={inputStyle} />
                <input value={f.description} placeholder="내용 (예: 색소 구입)" onChange={e => setF(x => ({ ...x, description: e.target.value }))} className={inputCls} style={inputStyle} />
                <input type="date" value={f.date} onChange={e => setF(x => ({ ...x, date: e.target.value }))} className={inputCls} style={inputStyle} />
              </div>
              <div className="flex items-center gap-2 mt-2">
                <FilePick onPick={setPhoto}><Paperclip size={12} /> {photo ? photo.name.slice(0, 16) : '영수증 사진'}</FilePick>
                <Btn small tone="ink" className="flex-1" onClick={addCost}><Plus size={13} /> 비용 추가</Btn>
              </div>
              </>}
            </Card>
            {!readOnly && <RecurringCosts list={recurring} onChanged={reload} />}
          </div>

          <div className="mt-3 md:mt-0">
            <Card>
              <p className="font-heading text-sm">최근 12개월</p>
              <p className="font-body text-[10px] mb-3" style={{ color: COLORS.muted }}>시술 매출과 인건비는 확정된 달 기준입니다. 주황 = 매출, 회색 = 인건비 + 비용</p>
              {!trend ? <Loading /> : trend.map(t => (
                <div key={t.month} className="py-1">
                  <div className="flex justify-between font-body text-[11px]">
                    <span style={{ color: t.month === month ? COLORS.primary : COLORS.stone }}>{t.month.replace('-', '.')}</span>
                    <span className="font-mono" style={{ color: t.profit < 0 ? '#C0392B' : COLORS.ink }}>{t.revenue || t.cost ? won(t.profit) : '-'}</span>
                  </div>
                  <div className="h-1.5 rounded-full mt-0.5" style={{ background: COLORS.cardElev }}><div className="h-full rounded-full" style={{ width: `${t.revenue / maxTrend * 100}%`, background: COLORS.primary }} /></div>
                  <div className="h-1.5 rounded-full mt-0.5" style={{ background: COLORS.cardElev }}><div className="h-full rounded-full" style={{ width: `${(t.labor + t.cost) / maxTrend * 100}%`, background: COLORS.muted }} /></div>
                </div>
              ))}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

// =============================================================
// 직원 관리 (정규직: 입사, 수습, 4대보험, 퇴사 / 프리랜서: 계약 시작, 시범 기간, 계약 종료 / 증명서)
// 프리랜서 계약 종료 체크리스트 문구 (근로자식 표현을 남기지 않는다)
const FREELANCER_CHECKLIST = { final_pay: '마지막 달 정산', documents: '용역 수행 확인서, 원천징수영수증 등 서류 전달', account_unlinked: '앱 계정 연결 해제' };
const checklistLabel = (c, regular) => (regular ? c.label : FREELANCER_CHECKLIST[c.key] || c.label);
// =============================================================
const EMPTY_EMP = {
  name: '', title: '', employment_type: 'freelancer', base_pay: '', meal_allowance: '', incentive_type: 'tier', incentive_rate: '',
  dependents: 1, children: 0, tax_rate_choice: 100, insured_wage: '', pension_first_month: false,
  hire_date: '', probation_end: '', probation_rate: 100, probation_scope: 'base', contract_end: '', birth_date: '', job_desc: '',
  work_days: DEFAULT_WORK_DAYS, daily_hours: 8, user_id: null, memo: '',
};
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

function AccountPicker({ value, onChange, suggestName }) {
  const [q, setQ] = useState(suggestName || '');
  const [results, setResults] = useState([]);
  const [linked, setLinked] = useState(null);
  useEffect(() => {
    if (!value) { setLinked(null); return; }
    supabase.from('profiles').select('id,name,username,email').eq('id', value).maybeSingle().then(({ data }) => setLinked(data));
  }, [value]);
  // 직원 이름으로 앱 가입자를 미리 찾아둔다
  useEffect(() => {
    if (value || !suggestName?.trim()) return;
    supabase.from('profiles').select('id,name,username,email,role,status').eq('name', suggestName.trim()).neq('status', 'deleted').limit(8)
      .then(({ data }) => setResults(data || []));
  }, [value, suggestName]);
  const search = async () => {
    const s = q.trim().replace(/[%,()]/g, '');
    if (!s) return;
    const { data } = await supabase.from('profiles').select('id,name,username,email,role,status')
      .or(`name.ilike.%${s}%,username.ilike.%${s}%,email.ilike.%${s}%`).neq('status', 'deleted').limit(8);
    setResults(data || []);
  };
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-xl px-3 py-2.5" style={inputStyle}>
        <span className="font-body text-sm flex items-center gap-1.5"><Link2 size={13} /> {linked ? `${linked.name} (${linked.username || linked.email})` : '연결됨'}</span>
        <button onClick={() => onChange(null)} className="font-body text-xs flex items-center gap-1" style={{ color: COLORS.stone }}><Unlink size={12} /> 해제</button>
      </div>
    );
  }
  return (
    <div>
      <div className="flex gap-2">
        <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} placeholder="이름, 아이디, 이메일" className={inputCls} style={inputStyle} />
        <Btn small tone="soft" onClick={search}><Search size={13} /></Btn>
      </div>
      {results.map(p => (
        <button key={p.id} onClick={() => { onChange(p.id); setResults([]); }} className="w-full text-left px-3 py-2 font-body text-xs rounded-lg mt-1" style={{ background: COLORS.cardElev }}>
          {p.name} <span style={{ color: COLORS.muted }}>{p.username || p.email} / {p.role === 'admin' ? '원장님' : p.role === 'staff' ? '운영진' : '회원'}{p.status === 'pending' ? ' / 가입 승인 대기' : ''}</span>
        </button>
      ))}
      <p className="font-body text-[10px] mt-1" style={{ color: COLORS.muted }}>직원이 히썹 앱에 가입한 뒤 그 계정을 찾아 연결합니다. 연결해야 직원이 앱에서 급여를 입력할 수 있습니다.</p>
    </div>
  );
}

function EmployeeForm({ initial, onSave, onCancel }) {
  const [f, setF] = useState({ ...EMPTY_EMP, ...(initial || {}), work_days: initial?.work_days?.length ? initial.work_days.map(Number) : DEFAULT_WORK_DAYS });
  const [probMonths, setProbMonths] = useState(initial?.probation_end ? 'custom' : '');
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const regular = f.employment_type === 'regular';
  const t = termsFor(f);

  const pickProbation = (v) => {
    setProbMonths(v);
    if (v === '') setF(x => ({ ...x, probation_end: '' }));
    else if (v !== 'custom' && f.hire_date) setF(x => ({ ...x, probation_end: addMonthsToDate(x.hire_date, Number(v)) }));
  };
  const toggleDay = (d) => setF(x => ({ ...x, work_days: x.work_days.includes(d) ? x.work_days.filter(y => y !== d) : [...x.work_days, d].sort() }));

  const submit = () => {
    if (!f.name.trim()) return toast('이름을 입력해주세요');
    if (f.incentive_type === 'custom' && f.incentive_rate === '') return toast('고정 인센티브 %를 입력해주세요');
    if (f.probation_end && !f.hire_date) return toast(`${t.trial}을 정하려면 ${t.start}을 입력해주세요`);
    if (f.probation_end && f.hire_date && f.probation_end < f.hire_date) return toast(`${t.trial} 마지막 날이 ${t.start}보다 빠릅니다`);
    if (!f.work_days.length) return toast('근무 요일을 하나 이상 골라주세요');
    onSave({
      // 칸이 생기기 전(SQL 실행 전)에는 보내지 않는다
      ...((initial && 'payroll_excluded' in initial) || f.payroll_excluded ? { payroll_excluded: !!f.payroll_excluded } : {}),
      name: f.name.trim(), title: f.title?.trim() || null, employment_type: f.employment_type,
      base_pay: Number(f.base_pay) || 0, meal_allowance: regular ? Number(f.meal_allowance) || 0 : 0,
      incentive_type: f.incentive_type, incentive_rate: f.incentive_type === 'custom' ? Number(f.incentive_rate) : null,
      dependents: Number(f.dependents) || 1, children: Number(f.children) || 0, tax_rate_choice: Number(f.tax_rate_choice) || 100,
      insured_wage: regular && Number(f.insured_wage) ? Number(f.insured_wage) : null, pension_first_month: regular && !!f.pension_first_month,
      hire_date: f.hire_date || null, probation_end: f.probation_end || null, probation_rate: f.probation_end ? Number(f.probation_rate) || 100 : 100,
      probation_scope: f.probation_scope, contract_end: f.contract_end || null, birth_date: f.birth_date || null, job_desc: f.job_desc?.trim() || null,
      work_days: f.work_days, daily_hours: Number(f.daily_hours) || 8, user_id: f.user_id || null,
    }, (f.memo || '').trim());
  };

  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="이름 *"><input value={f.name} onChange={set('name')} className={inputCls} style={inputStyle} /></Field>
        <Field label="직급 (표시용)"><input value={f.title || ''} onChange={set('title')} placeholder="예) 비비실장" className={inputCls} style={inputStyle} /></Field>
        <Field label="고용 형태" className="col-span-2">
          <Chips options={['프리랜서 (3.3%)', '정규직 (4대보험)']} value={regular ? '정규직 (4대보험)' : '프리랜서 (3.3%)'}
            onChange={v => v && setF(x => ({ ...x, employment_type: v.startsWith('정규직') ? 'regular' : 'freelancer', incentive_type: v.startsWith('정규직') && !initial ? 'none' : x.incentive_type }))} />
        </Field>
        <Field label={regular ? '월 기본급 (세전)' : t.base}><MoneyInput value={f.base_pay} onChange={set('base_pay')} /></Field>
        {regular && <Field label="식대 (월 20만 원까지 비과세)"><MoneyInput value={f.meal_allowance} onChange={set('meal_allowance')} /></Field>}
        <Field label="매출 인센티브" className="col-span-2">
          <Chips options={['구간별', '고정 %', '없음']} value={{ tier: '구간별', custom: '고정 %', none: '없음' }[f.incentive_type]}
            onChange={v => v && setF(x => ({ ...x, incentive_type: { '구간별': 'tier', '고정 %': 'custom', '없음': 'none' }[v] }))} />
          {f.incentive_type === 'custom' && (
            <div className="flex items-center gap-1 mt-2">
              <input type="number" value={f.incentive_rate ?? ''} onChange={set('incentive_rate')} className="w-20 rounded-lg px-2 py-1.5 text-right font-mono text-sm" style={inputStyle} />
              <span className="font-body text-xs">%</span>
            </div>
          )}
        </Field>
      </div>

      {regular && (
        <>
          <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>4대보험, 소득세</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Field label="신고 보수월액 (공단에 신고한 금액)"><MoneyInput value={f.insured_wage} onChange={set('insured_wage')} placeholder="비우면 실제 급여" /></Field>
            <Field label="공제대상 가족 수 (본인 포함)"><input type="number" min={1} value={f.dependents} onChange={set('dependents')} className={inputCls} style={inputStyle} /></Field>
            <Field label="8~20세 자녀 수"><input type="number" min={0} value={f.children} onChange={set('children')} className={inputCls} style={inputStyle} /></Field>
            <Field label="소득세 원천징수 비율"><Chips options={['80%', '100%', '120%']} value={`${f.tax_rate_choice}%`} onChange={v => v && setF(x => ({ ...x, tax_rate_choice: Number(v.replace('%', '')) }))} /></Field>
          </div>
          <Check2 checked={f.pension_first_month} onChange={set('pension_first_month')}>입사한 달 국민연금 납부 희망 (기본은 다음 달부터, 1일 입사는 그 달부터)</Check2>
        </>
      )}

      <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>{regular ? '입사, 수습, 계약' : '계약 기간, 시범 기간'}</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label={t.start}><input type="date" value={f.hire_date || ''} onChange={e => { set('hire_date')(e); if (probMonths && probMonths !== 'custom') setF(x => ({ ...x, probation_end: addMonthsToDate(e.target.value, Number(probMonths)) })); }} className={inputCls} style={inputStyle} /></Field>
        <Field label={`${t.trial} 기간`}>
          <select value={probMonths} onChange={e => pickProbation(e.target.value)} className={inputCls} style={inputStyle}>
            <option value="">{t.trial} 없음</option>
            {[1, 2, 3, 6].map(n => <option key={n} value={n}>{n}개월</option>)}
            <option value="custom">날짜 직접 입력</option>
          </select>
        </Field>
        {probMonths !== '' && (
          <>
            <Field label={`${t.trial} 마지막 날`}><input type="date" value={f.probation_end || ''} onChange={set('probation_end')} className={inputCls} style={inputStyle} /></Field>
            <Field label={`${t.trial} 중 ${t.trialRate}`}>
              <div className="flex items-center gap-1">
                <input type="number" value={f.probation_rate} onChange={set('probation_rate')} className={inputCls + ' text-right'} style={inputStyle} />
                <span className="font-body text-xs">%</span>
              </div>
            </Field>
            <Field label={`${t.trialRate} 적용 범위`} className="col-span-2">
              <Chips options={[`${t.base}만`, '인센티브까지']} value={f.probation_scope === 'all' ? '인센티브까지' : `${t.base}만`}
                onChange={v => v && setF(x => ({ ...x, probation_scope: v === '인센티브까지' ? 'all' : 'base' }))} />
            </Field>
          </>
        )}
        <Field label="계약 만료일 (있으면)"><input type="date" value={f.contract_end || ''} onChange={set('contract_end')} className={inputCls} style={inputStyle} /></Field>
        <Field label="생년월일 (증명서용, 선택)"><input type="date" value={f.birth_date || ''} onChange={set('birth_date')} className={inputCls} style={inputStyle} /></Field>
        <Field label="종사 업무" className="col-span-2"><input value={f.job_desc || ''} onChange={set('job_desc')} placeholder="예) 반영구 시술, 마케팅" className={inputCls} style={inputStyle} /></Field>
      </div>
      {regular && probMonths !== '' && (Number(f.probation_rate) < 90 || probMonths === '6') && (
        <p className="font-body text-[11px] mt-2" style={{ color: '#D35400' }}>정규직 수습 감액은 1년 이상 계약일 때 처음 3개월까지, 최저임금의 90%까지만 허용됩니다.</p>
      )}

      <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>근무 (근로일수, 연차 계산)</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {WEEK.map((w, d) => (
          <button key={w} type="button" onClick={() => toggleDay(d)} className="w-9 h-9 rounded-full font-heading text-xs"
            style={{ background: f.work_days.includes(d) ? COLORS.primary : COLORS.cardElev, color: f.work_days.includes(d) ? COLORS.white : COLORS.stone }}>{w}</button>
        ))}
        <div className="flex items-center gap-1 ml-2">
          <span className="font-body text-xs">하루</span>
          <input type="number" step="0.5" value={f.daily_hours} onChange={set('daily_hours')} className="w-16 rounded-lg px-2 py-1.5 text-right font-mono text-sm" style={inputStyle} />
          <span className="font-body text-xs">시간</span>
        </div>
      </div>

      <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>앱 계정 연결</p>
      <AccountPicker value={f.user_id} onChange={set('user_id')} suggestName={f.name} />

      <div className="mt-4"><Check2 checked={!!f.payroll_excluded} onChange={set('payroll_excluded')}>급여 관리에서 빼기 (지원사업 등으로 따로 처리하는 직원, 급여 목록과 손익표 인건비에 넣지 않습니다)</Check2></div>
      <Field label="메모 (원장님만 봅니다)" className="mt-4"><textarea value={f.memo || ''} onChange={set('memo')} rows={2} className={inputCls} style={inputStyle} /></Field>

      <div className="flex justify-end gap-2 mt-4">
        <Btn tone="soft" onClick={onCancel}>취소</Btn>
        <Btn tone="primary" onClick={submit}>저장</Btn>
      </div>
    </Card>
  );
}

function ResignForm({ emp, onDone, onCancel, user, settings }) {
  const t = termsFor(emp);
  const [f, setF] = useState({ resign_date: todayStr(), reason: t.endReasons[0], reason_detail: '', notes: '', unlink: false, checklist: {} });
  const [months, setMonths] = useState([]);
  const [sevAmount, setSevAmount] = useState(null);
  const regular = emp.employment_type === 'regular';

  useEffect(() => {
    if (!regular) return;
    supabase.from('payroll_months').select('month,result').eq('employee_id', emp.id).eq('status', 'confirmed').order('month', { ascending: false }).limit(3)
      .then(({ data }) => setMonths(data || []));
  }, [regular, emp.id]);
  const sev = regular ? severanceCalc(emp, f.resign_date, months, settings.insurance) : null;
  const amount = sevAmount ?? sev?.amount ?? '';

  const save = async () => {
    if (!f.resign_date) return toast(`${t.end}을 입력해주세요`);
    if (emp.hire_date && f.resign_date < emp.hire_date) return toast(`${t.end}이 ${t.start}보다 빠릅니다`);
    if (!(await confirmDialog(`${emp.name}님을 ${f.resign_date} 자로 ${t.leaveAction}합니다.`, { confirmText: t.leaveAction }))) return;
    const { error } = await supabase.from('payroll_resignations').insert({
      employee_id: emp.id, employee_name: emp.name, employment_type: emp.employment_type,
      hire_date: emp.hire_date, resign_date: f.resign_date, worked_days: emp.hire_date ? daysBetween(emp.hire_date, f.resign_date) : null,
      reason: f.reason, reason_detail: f.reason_detail.trim() || null,
      severance_eligible: !!sev?.eligible, severance_amount: amount === '' ? null : Number(amount),
      checklist: f.checklist, notes: f.notes.trim() || null, snapshot: { ...emp, severance: sev }, processed_by: user.id,
    });
    if (error) return toast('저장 실패: ' + error.message);
    const patch = { status: 'resigned', resign_date: f.resign_date, updated_at: new Date().toISOString() };
    if (f.unlink) patch.user_id = null;
    const { error: e2 } = await supabase.from('payroll_employees').update(patch).eq('id', emp.id);
    if (e2) return toast('직원 상태 변경 실패: ' + e2.message);
    toast(`${t.leaveAction}했습니다`);
    onDone();
  };

  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm mb-3">{emp.name} {t.leaveAction}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={regular ? '퇴사일 (마지막 근무일)' : t.end}><input type="date" value={f.resign_date} onChange={e => setF(x => ({ ...x, resign_date: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
        <Field label={regular ? '근속' : '계약 기간'}>
          <p className="font-body text-sm py-2.5">{emp.hire_date ? `${daysBetween(emp.hire_date, f.resign_date || todayStr())}일 (${t.start} ${emp.hire_date})` : `${t.start} 미입력`}</p>
        </Field>
        <Field label="사유" className="col-span-2"><Chips options={t.endReasons} value={f.reason} onChange={v => setF(x => ({ ...x, reason: v }))} /></Field>
        <Field label="상세 사유" className="col-span-2"><input value={f.reason_detail} onChange={e => setF(x => ({ ...x, reason_detail: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
      </div>
      {regular && sev && (
        <div className="rounded-xl p-3 mt-3" style={{ background: COLORS.cardElev }}>
          <p className="font-body text-xs" style={{ color: COLORS.stone }}>{sev.text}</p>
          {sev.eligible && (
            <>
              <div className="mt-2"><MoneyInput value={amount} onChange={setSevAmount} /></div>
              <p className="font-body text-[11px] mt-1" style={{ color: COLORS.stone }}>지급 기한 {sev.payBy} (퇴사 후 14일). 연간 상여금, 연차수당이 있으면 세무사와 확인해 고쳐주세요.</p>
            </>
          )}
        </div>
      )}
      <p className="font-heading text-xs mt-4 mb-2">처리할 일</p>
      {RESIGN_CHECKLIST.filter(c => regular || !['insurance_loss', 'severance_paid'].includes(c.key)).map(c => (
        <Check2 key={c.key} checked={f.checklist[c.key]} onChange={v => setF(x => ({ ...x, checklist: { ...x.checklist, [c.key]: v } }))}>{checklistLabel(c, regular)}</Check2>
      ))}
      {emp.user_id && (
        <Check2 checked={f.unlink} onChange={v => setF(x => ({ ...x, unlink: v }))}>앱 계정 연결도 해제 (해제하면 지난 {t.slip}도 볼 수 없습니다)</Check2>
      )}
      <Field label="메모" className="mt-3"><textarea value={f.notes} onChange={e => setF(x => ({ ...x, notes: e.target.value }))} rows={2} className={inputCls} style={inputStyle} /></Field>
      <div className="flex justify-end gap-2 mt-4">
        <Btn tone="soft" onClick={onCancel}>취소</Btn>
        <Btn tone="danger" onClick={save}>{t.leaveAction}</Btn>
      </div>
    </Card>
  );
}

function ResignationRecord({ r, onChanged }) {
  const [notes, setNotes] = useState(r.notes || '');
  const regular = r.employment_type === 'regular';
  const toggle = async (key, val) => {
    const checklist = { ...(r.checklist || {}), [key]: val };
    const { error } = await supabase.from('payroll_resignations').update({ checklist, updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast('저장 실패: ' + error.message);
    onChanged();
  };
  const items = RESIGN_CHECKLIST.filter(c => regular || !['insurance_loss', 'severance_paid'].includes(c.key));
  const done = items.filter(c => r.checklist?.[c.key]).length;
  const payBy = r.resign_date ? new Date(new Date(r.resign_date + 'T00:00:00').getTime() + 14 * 86400000).toLocaleDateString('sv-SE') : null;
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-heading text-sm">{r.employee_name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{TYPE_LABEL[r.employment_type]}</span></p>
          <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
            {r.hire_date || '?'} ~ {r.resign_date}{r.worked_days ? ` (${r.worked_days}일)` : ''} / {r.reason}{r.reason_detail ? `: ${r.reason_detail}` : ''}
          </p>
          {r.severance_eligible && (
            <p className="font-body text-[11px] mt-0.5" style={{ color: !r.checklist?.severance_paid && payBy && dDay(payBy) <= 3 ? '#D35400' : COLORS.ink }}>
              퇴직금 {won(r.severance_amount)}{!r.checklist?.severance_paid && payBy ? ` / 지급 기한 ${payBy} (D${dDay(payBy) >= 0 ? '-' : '+'}${Math.abs(dDay(payBy))})` : ''}
            </p>
          )}
        </div>
        <span className="font-heading text-[11px] px-2 py-0.5 rounded-full" style={{ background: done === items.length ? COLORS.ink : COLORS.cardElev, color: done === items.length ? COLORS.white : COLORS.stone }}>{done}/{items.length}</span>
      </div>
      <div className="mt-2">
        {items.map(c => <Check2 key={c.key} checked={r.checklist?.[c.key]} onChange={v => toggle(c.key, v)}>{checklistLabel(c, regular)}</Check2>)}
      </div>
      <textarea value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => notes !== (r.notes || '') && supabase.from('payroll_resignations').update({ notes }).eq('id', r.id)}
        rows={1} placeholder="메모" className={inputCls + ' mt-2 text-xs'} style={inputStyle} />
    </Card>
  );
}

const ddayTag = (label, date) => {
  if (!date) return null;
  const d = dDay(date);
  if (d < 0 || d > 30) return null;
  return <span className="font-body text-[10px] px-1.5 py-0.5 rounded ml-1" style={{ background: '#FFF0E3', color: '#D35400' }}>{label} D-{d}</span>;
};

function StaffManager({ user, settings }) {
  const [emps, setEmps] = useState(null);
  const [memos, setMemos] = useState({});
  const [resigns, setResigns] = useState([]);
  const [mode, setMode] = useState(null);   // {type:'new'} | {type:'edit'|'resign'|'rehire'|'cert', emp}
  const [rehireDate, setRehireDate] = useState(todayStr());

  const reload = useCallback(async () => {
    const [e, r, pv] = await Promise.all([
      supabase.from('payroll_employees').select('*').order('status').order('id'),
      supabase.from('payroll_resignations').select('*').order('resign_date', { ascending: false }),
      supabase.from('payroll_employee_private').select('*'),
    ]);
    if (e.error) toast('불러오기 실패: ' + e.error.message);
    setEmps(e.data || []);
    setResigns(r.data || []);
    setMemos(Object.fromEntries((pv.data || []).map(x => [x.employee_id, x.memo])));
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const save = async (values, memo) => {
    const req = mode.type === 'edit'
      ? supabase.from('payroll_employees').update({ ...values, updated_at: new Date().toISOString() }).eq('id', mode.emp.id).select().single()
      : supabase.from('payroll_employees').insert(values).select().single();
    const { data, error } = await req;
    if (error) return toast(error.message.includes('payroll_employees_user_key') ? '이 앱 계정은 이미 다른 직원에게 연결돼 있습니다' : '저장 실패: ' + error.message);
    if (memo !== (memos[data.id] || '')) {
      await supabase.from('payroll_employee_private').upsert({ employee_id: data.id, memo: memo || null, updated_at: new Date().toISOString() });
    }
    toast('저장했습니다');
    setMode(null);
    reload();
  };

  const rehire = async (emp) => {
    const { error } = await supabase.from('payroll_employees').update({
      status: 'active', resign_date: null, hire_date: rehireDate || null, probation_end: null, probation_rate: 100, updated_at: new Date().toISOString(),
    }).eq('id', emp.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast(`${termsFor(emp).rejoin} 처리했습니다. ${termsFor(emp).trial}이 있으면 정보 수정에서 정해주세요`);
    setMode(null);
    reload();
  };

  // 아직 앱 계정이 연결 안 된 직원을 이름이 똑같은 앱 가입자와 연결한다.
  //  같은 이름이 둘 이상이거나 없으면 건너뛰고, 직원 정보 수정에서 직접 고르게 한다.
  const autoLink = async () => {
    const unlinked = emps.filter(e => !e.user_id);
    const { data: profs, error } = await supabase.from('profiles').select('id,name,username,email,status')
      .in('name', unlinked.map(e => e.name.trim())).neq('status', 'deleted');
    if (error) return toast('앱 가입자를 찾지 못했습니다: ' + error.message);
    const taken = new Set(emps.map(e => e.user_id).filter(Boolean));
    const plan = [], skipped = [];
    unlinked.forEach(e => {
      const hits = (profs || []).filter(p => p.name?.trim() === e.name.trim() && !taken.has(p.id));
      if (hits.length === 1) { plan.push({ emp: e, prof: hits[0] }); taken.add(hits[0].id); }
      else skipped.push(`${e.name} (${hits.length ? `같은 이름 ${hits.length}명` : '가입자 없음'})`);
    });
    if (!plan.length) return toast(`자동으로 연결할 직원이 없습니다. ${skipped.join(', ')}`);
    const msg = plan.map(x => `${x.emp.name} → ${x.prof.name} (${x.prof.username || x.prof.email})`).join('\n')
      + (skipped.length ? `\n\n건너뜀: ${skipped.join(', ')}` : '');
    if (!(await confirmDialog(`이렇게 연결합니다.\n\n${msg}`, { confirmText: '연결' }))) return;
    for (const x of plan) {
      const { error: e2 } = await supabase.from('payroll_employees').update({ user_id: x.prof.id, updated_at: new Date().toISOString() }).eq('id', x.emp.id);
      if (e2) return toast(`${x.emp.name} 연결 실패: ${e2.message}`);
    }
    toast(`${plan.length}명을 연결했습니다`);
    reload();
  };

  if (!emps) return <Loading />;
  const active = emps.filter(e => e.status === 'active');
  const resigned = emps.filter(e => e.status === 'resigned');
  const unlinkedCount = emps.filter(e => !e.user_id).length;
  const inProbation = (e) => e.probation_end && e.probation_end >= todayStr();

  const row = (e) => (
    <div key={e.id}>
      <Card>
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-heading text-sm">{e.name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{e.title || ''} / {employeeNo(e)}</span>{ddayTag('수습 종료', e.probation_end)}{ddayTag('계약 만료', e.contract_end)}{e.payroll_excluded && <span className="font-body text-[10px] ml-1.5 px-1.5 py-0.5 rounded" style={{ background: COLORS.cardElev, color: COLORS.stone }}>급여 제외</span>}</p>
            <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
              {TYPE_LABEL[e.employment_type]} / {e.employment_type === 'regular' ? '기본급' : '지원금'} {won(e.base_pay)}
              {e.incentive_type === 'custom' ? ` / 인센티브 ${e.incentive_rate}% 고정` : e.incentive_type === 'tier' ? ' / 구간별 인센티브' : ''}
              {e.employment_type === 'regular' && e.insured_wage ? ` / 보수월액 ${won(e.insured_wage)}` : ''}
            </p>
            <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.muted }}>
              {termsFor(e).start.replace('일', '')} {e.hire_date || '미입력'}{e.resign_date ? ` / ${termsFor(e).leave} ${e.resign_date}` : ''}{e.user_id ? ' / 앱 연결됨' : ' / 앱 미연결'}
              {` / 근무 ${(e.work_days?.length ? e.work_days : DEFAULT_WORK_DAYS).map(d => WEEK[d]).join('')}`}
            </p>
            {inProbation(e) && <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.primary }}>{termsFor(e).trial} 중 ({e.probation_end}까지, {e.probation_rate}%)</p>}
            {memos[e.id] && <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>메모: {memos[e.id]}</p>}
          </div>
          <div className="flex md:flex-col gap-1 shrink-0 w-full md:w-auto">
            <Btn small tone="soft" onClick={() => setMode({ type: 'edit', emp: e })}><Pencil size={12} /> 수정</Btn>
            <Btn small tone="soft" onClick={() => setMode({ type: 'cert', emp: e })}><FileText size={12} /> 증명서</Btn>
            {e.status === 'active'
              ? <Btn small tone="danger" onClick={() => setMode({ type: 'resign', emp: e })}>{termsFor(e).leaveAction}</Btn>
              : <Btn small tone="soft" onClick={() => { setRehireDate(todayStr()); setMode({ type: 'rehire', emp: e }); }}>{termsFor(e).rejoin}</Btn>}
          </div>
        </div>
      </Card>
      {mode?.emp?.id === e.id && mode.type === 'edit' && <div className="mt-2"><EmployeeForm initial={{ ...e, memo: memos[e.id] || '' }} onSave={save} onCancel={() => setMode(null)} /></div>}
      {mode?.emp?.id === e.id && mode.type === 'cert' && <div className="mt-2"><CertificateMenu emp={e} company={settings.company} onClose={() => setMode(null)} /></div>}
      {mode?.emp?.id === e.id && mode.type === 'resign' && <div className="mt-2"><ResignForm emp={e} user={user} settings={settings} onCancel={() => setMode(null)} onDone={() => { setMode(null); reload(); }} /></div>}
      {mode?.emp?.id === e.id && mode.type === 'rehire' && (
        <Card className="mt-2" style={{ border: `1px solid ${COLORS.primary}` }}>
          <Field label={e.employment_type === 'freelancer' ? '다시 계약하는 날' : '다시 입사하는 날'}><input type="date" value={rehireDate} onChange={ev => setRehireDate(ev.target.value)} className={inputCls} style={inputStyle} /></Field>
          <p className="font-body text-[11px] mt-2" style={{ color: COLORS.stone }}>지난 {termsFor(e).leave} 기록은 그대로 남습니다.</p>
          <div className="flex justify-end gap-2 mt-3"><Btn small tone="soft" onClick={() => setMode(null)}>취소</Btn><Btn small tone="primary" onClick={() => rehire(e)}>재입사</Btn></div>
        </Card>
      )}
    </div>
  );

  return (
    <>
      {unlinkedCount > 0 && (
        <div className="rounded-2xl p-3 flex items-center justify-between gap-2" style={{ background: COLORS.peach, border: `1px solid ${COLORS.primary}` }}>
          <p className="font-body text-xs">앱 계정이 연결되지 않은 직원이 {unlinkedCount}명 있습니다. 이름이 같은 앱 가입자와 연결할 수 있습니다.</p>
          <Btn small tone="primary" onClick={autoLink}><Link2 size={13} /> 자동 연결</Btn>
        </div>
      )}
      <SectionTitle right={!mode && <Btn small tone="primary" onClick={() => setMode({ type: 'new' })}><Plus size={13} /> 직원 추가</Btn>}>재직 중 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{active.length}명</span></SectionTitle>
      {mode?.type === 'new' && <div className="mb-3"><EmployeeForm onSave={save} onCancel={() => setMode(null)} /></div>}
      <div className="grid md:grid-cols-2 gap-2">{active.map(row)}</div>
      {!active.length && <p className="font-body text-sm py-6 text-center" style={{ color: COLORS.muted }}>재직 중인 직원이 없습니다</p>}

      {resigned.length > 0 && (
        <>
          <SectionTitle>퇴사한 직원 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{resigned.length}명</span></SectionTitle>
          <div className="grid md:grid-cols-2 gap-2">{resigned.map(row)}</div>
        </>
      )}

      {resigns.length > 0 && (
        <>
          <SectionTitle>퇴사 기록 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{resigns.length}건</span></SectionTitle>
          <div className="grid md:grid-cols-2 gap-2">{resigns.map(r => <ResignationRecord key={r.id} r={r} onChanged={reload} />)}</div>
        </>
      )}
    </>
  );
}

// =============================================================
// 수정 기록
// =============================================================
const TABLE_LABEL = {
  payroll_entries: '시술', payroll_extras: '업무비, 보너스', payroll_months: '달 상태', payroll_employees: '직원 정보',
  payroll_leaves: '휴가, 근무', payroll_approvals: '결재', payroll_documents: '서류', payroll_costs: '학원 비용', payroll_revenues: '직접 입력 매출',
};
const FIELD_LABEL = {
  date: '날짜', customer: '고객', pay_method: '결제', visit_type: '신/재', service: '시술', sales: '시술금액', product: '점판', product_name: '점판제품',
  discount: '할인', discount_note: '할인내용', route: '경로', keyword: '키워드', amount: '금액', description: '내용', kind: '종류',
  status: '상태', goal: '목표', return_note: '돌려보낸 말', tax_override: '확정값', name: '이름', title: '직급, 제목', base_pay: '지원금/기본급',
  employment_type: '고용형태', incentive_type: '인센티브', incentive_rate: '인센티브%', hire_date: '입사일', resign_date: '퇴사일',
  probation_end: '수습종료', probation_rate: '수습지급률', user_id: '앱 연결', meal_allowance: '식대', dependents: '가족 수',
  insured_wage: '보수월액', children: '자녀 수', tax_rate_choice: '원천징수 비율', cash_handed: '현금 전달', cash_receipt: '현금영수증',
  paid_at: '지급일', paid_method: '지급 방법', viewed_at: '명세서 열람', start_date: '시작일', end_date: '끝나는 날', category: '분류',
  body: '내용', place: '출장지', needed_date: '날짜', decision_note: '결재 의견', reason: '사유',
};
const SKIP_FIELDS = ['updated_at', 'created_at', 'id', 'employee_id', 'month', 'created_by', 'legacy', 'result', 'confirmed_at', 'confirmed_by', 'submitted_at', 'decided_at', 'decided_by'];
const show = (v) => (v === null || v === undefined || v === '' ? '(빈칸)' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' && Math.abs(v) >= 1000 ? won(v) : String(v));

function describeAudit(a) {
  const row = a.after || a.before || {};
  if (a.action === 'mask') return { what: `${row.before_month} 전 고객 이름 ${row.count}건 가림`, changes: [] };
  const what = a.table_name === 'payroll_entries' ? `${row.date || ''} ${row.customer || ''} ${row.service || ''} ${won(row.sales)}`
    : a.table_name === 'payroll_extras' ? `${{ expense: '업무비', bonus: '보너스', deduction: '공제' }[row.kind] || ''} ${row.description || ''} ${won(row.amount)}`
    : a.table_name === 'payroll_months' ? `${row.month}`
    : a.table_name === 'payroll_leaves' ? `${row.kind} ${row.start_date || ''}`
    : a.table_name === 'payroll_documents' ? `${row.kind} ${row.title || ''}`
    : a.table_name === 'payroll_costs' || a.table_name === 'payroll_revenues' ? `${row.month} ${row.category} ${row.description || ''} ${won(row.amount)}`
    : row.name || '';
  if (a.action !== 'update') return { what, changes: [] };
  const changes = Object.keys({ ...a.before, ...a.after })
    .filter(k => !SKIP_FIELDS.includes(k) && JSON.stringify(a.before?.[k]) !== JSON.stringify(a.after?.[k]))
    .map(k => `${FIELD_LABEL[k] || k}: ${show(a.before?.[k])} → ${show(a.after?.[k])}`);
  return { what, changes };
}

function AuditLog() {
  const [items, setItems] = useState(null);
  const [emps, setEmps] = useState([]);
  const [emp, setEmp] = useState('');
  const [month, setMonth] = useState('');

  useEffect(() => { supabase.from('payroll_employees').select('id,name').then(({ data }) => setEmps(data || [])); }, []);
  useEffect(() => {
    let q = supabase.from('payroll_audit').select('*').order('at', { ascending: false }).limit(300);
    if (emp) q = q.eq('employee_id', emp);
    if (month) q = q.eq('month', month);
    setItems(null);
    q.then(({ data, error }) => { if (error) toast(error.message); setItems(data || []); });
  }, [emp, month]);

  const nameOf = (id) => emps.find(e => e.id === id)?.name || '';
  const actionLabel = { insert: '추가', update: '수정', delete: '삭제', mask: '이름 가림' };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <select value={emp} onChange={e => setEmp(e.target.value)} className="rounded-xl px-3 py-2 font-body text-xs" style={inputStyle}>
          <option value="">직원 전체</option>
          {emps.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <input type="month" value={month} onChange={e => setMonth(e.target.value)} className="rounded-xl px-3 py-2 font-body text-xs" style={inputStyle} />
        {month && <Btn small tone="soft" onClick={() => setMonth('')}>달 전체</Btn>}
      </div>
      <p className="font-body text-[11px] mt-2" style={{ color: COLORS.muted }}>최근 300건까지 보여줍니다. 옛 사이트에서 가져온 내역은 기록에 넣지 않았습니다.</p>
      {!items ? <Loading /> : (
        <div className="space-y-1.5 mt-3">
          {items.map(a => {
            const d = describeAudit(a);
            return (
              <div key={a.id} className="rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
                <div className="flex justify-between gap-2 font-body text-[11px]" style={{ color: COLORS.muted }}>
                  <span>{new Date(a.at).toLocaleString('ko-KR')} / {a.actor_name || '자동'}</span>
                  <span>{nameOf(a.employee_id)} {a.month || ''}</span>
                </div>
                <p className="font-body text-xs mt-0.5">
                  <b style={{ color: a.action === 'delete' ? '#C0392B' : a.action === 'insert' ? COLORS.primary : COLORS.ink }}>{TABLE_LABEL[a.table_name] || a.table_name} {actionLabel[a.action] || a.action}</b> {d.what}
                </p>
                {d.changes.map(c => <p key={c} className="font-mono text-[11px]" style={{ color: COLORS.stone }}>{c}</p>)}
              </div>
            );
          })}
          {!items.length && <p className="font-body text-sm text-center py-8" style={{ color: COLORS.muted }}>기록이 없습니다</p>}
        </div>
      )}
    </>
  );
}

// =============================================================
// 설정 (회사 정보, 운영 기준, 인센티브 구간, 4대보험 요율, 목록, 데이터 관리)
// =============================================================
const INSURANCE_FIELDS = [
  ['pension', '국민연금 근로자 %'], ['pension_min', '국민연금 기준소득 하한 (원)'], ['pension_max', '국민연금 기준소득 상한 (원)'],
  ['health', '건강보험 근로자 %'], ['care_of_health', '장기요양 (건강보험료의 %)'], ['employment', '고용보험 근로자 %'],
  ['employer_employment_extra', '고용안정 사업주 추가 %'], ['industrial', '산재보험 사업주 %'], ['meal_nontax_max', '식대 비과세 한도 (원)'],
  ['min_wage_hourly', '최저시급 (원)'], ['min_wage_hours', '월 소정근로시간'],
];
const COMPANY_FIELDS = [['name', '상호'], ['owner', '대표자'], ['biz_no', '사업자등록번호'], ['phone', '전화'], ['address', '주소']];

function ListEditor({ label, items, onChange }) {
  const [v, setV] = useState('');
  const add = () => { if (v.trim() && !items.includes(v.trim())) { onChange([...items, v.trim()]); setV(''); } };
  return (
    <Card>
      <p className="font-heading text-sm mb-2">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map(s => (
          <span key={s} className="flex items-center gap-1 px-2.5 py-1 rounded-full font-body text-xs" style={{ background: COLORS.cardElev }}>
            {s}<button onClick={() => onChange(items.filter(x => x !== s))}><Trash2 size={11} /></button>
          </span>
        ))}
      </div>
      <div className="flex gap-2 mt-2">
        <input value={v} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="추가할 이름" className={inputCls} style={inputStyle} />
        <Btn small tone="soft" onClick={add}><Plus size={13} /></Btn>
      </div>
    </Card>
  );
}

function DataTools({ user, settings }) {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [busy, setBusy] = useState('');
  const years = Number(settings.policy.customer_years) || 3;
  const cutoff = shiftMonth(thisMonth(), -12 * years);

  const backup = async () => {
    setBusy('backup');
    try {
      const counts = await fullBackup(user.id);
      toast(`백업을 받았습니다 (${Object.values(counts).reduce((a, b) => a + b, 0)}줄). 서류함 회사 서류에도 한 부 남겼습니다`);
    } catch (e) { toast('백업 실패: ' + e.message); }
    setBusy('');
  };
  const ledger = async () => {
    setBusy('ledger');
    try {
      const [{ data: emps }, months] = await Promise.all([
        supabase.from('payroll_employees').select('*'),
        fetchAll(() => supabase.from('payroll_months').select('employee_id,month,result').eq('status', 'confirmed').gte('month', `${year}-01`).lte('month', `${year}-12`).order('id')),
      ]);
      const items = months.filter(m => m.result).map(m => ({ emp: (emps || []).find(e => e.id === m.employee_id) || { id: m.employee_id, name: '?' }, month: m.month, result: m.result }));
      if (!items.length) toast('그 해에 확정된 달이 없습니다');
      else exportAnnualLedger(year, items);
    } catch (e) { toast('만들지 못했습니다: ' + e.message); }
    setBusy('');
  };
  const mask = async () => {
    const { count } = await supabase.from('payroll_entries').select('id', { count: 'exact', head: true }).lt('month', cutoff).not('customer', 'like', '%**').not('customer', 'is', null);
    if (!count) return toast(`${monthLabel(cutoff)} 이전에 가릴 고객 이름이 없습니다`);
    if (!(await confirmDialog(`${monthLabel(cutoff)} 이전 시술 ${count}건의 고객 이름을 가립니다 (예: 김민지 → 김**). 되돌릴 수 없습니다. 매출 금액은 그대로 남습니다.`, { confirmText: '가리기' }))) return;
    const { data, error } = await supabase.rpc('payroll_mask_old_customers', { p_before_month: cutoff });
    if (error) return toast('실패: ' + error.message);
    toast(`${data}건의 고객 이름을 가렸습니다`);
  };

  return (
    <Card className="md:col-span-2">
      <p className="font-heading text-sm mb-1">데이터 관리</p>
      <p className="font-body text-[11px] mb-3" style={{ color: COLORS.stone }}>
        급여 서류(임금대장, 계약서)는 3년, 세금 자료는 5년 보관해야 합니다. 고객 이름은 개인정보라 보관 기간이 지나면 가리는 것을 권합니다 (지금 기준 {years}년, 위 운영 기준에서 바꿀 수 있습니다).
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Btn small tone="ink" onClick={backup} disabled={!!busy}><Download size={12} /> {busy === 'backup' ? '백업 중...' : '전체 백업 받기'}</Btn>
        <span className="flex items-center gap-1">
          <input type="number" value={year} onChange={e => setYear(e.target.value)} className="w-20 rounded-lg px-2 py-1.5 font-mono text-xs" style={inputStyle} />
          <Btn small tone="soft" onClick={ledger} disabled={!!busy}><Download size={12} /> 연간 임금대장</Btn>
        </span>
        <Btn small tone="danger" onClick={mask}>{monthLabel(cutoff)} 이전 고객 이름 가리기</Btn>
      </div>
    </Card>
  );
}

function SettingsEditor({ user, settings, onSaved }) {
  const [s, setS] = useState(() => ({ ...JSON.parse(JSON.stringify(settings)), insurance: { ...(settings.savedInsurance || {}) } }));
  const [saving, setSaving] = useState(false);
  const limits = pensionLimits(thisMonth(), {});
  const placeholder = (k) => (k === 'pension_min' ? limits.min : k === 'pension_max' ? limits.max : DEFAULT_INSURANCE[k]);
  const setPolicy = (k, v) => setS(x => ({ ...x, policy: { ...x.policy, [k]: v } }));
  const save = async () => {
    setSaving(true);
    const tiers = s.tiers.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 })).sort((a, b) => a.threshold - b.threshold);
    // 기본값과 같거나 비운 칸은 저장하지 않는다 (해마다 바뀌는 기본값을 앱이 계속 따라가게)
    const insurance = Object.fromEntries(Object.entries(s.insurance)
      .filter(([k, v]) => v !== '' && v !== null && v !== undefined && Number(v) !== placeholder(k))
      .map(([k, v]) => [k, Number(v)]));
    const { data, error } = await supabase.from('payroll_settings').update({
      tiers, product_rate: Number(s.product_rate), freelancer_tax_rate: Number(s.freelancer_tax_rate),
      services: s.services, routes: s.routes, insurance, company: s.company, policy: s.policy, updated_at: new Date().toISOString(),
    }).eq('id', 1).select().single();
    setSaving(false);
    if (error) return toast('저장 실패: ' + error.message);
    onSaved(normalizeSettings(data));
    toast('설정을 저장했습니다. 이미 확정된 달은 바뀌지 않습니다');
  };
  return (
    <div className="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
      <Card>
        <p className="font-heading text-sm mb-2">회사 정보 (증명서, 명세서에 들어갑니다)</p>
        <div className="grid grid-cols-2 gap-2">
          {COMPANY_FIELDS.map(([k, label]) => (
            <Field key={k} label={label} className={k === 'address' ? 'col-span-2' : ''}>
              <input value={s.company[k] || ''} onChange={e => setS(x => ({ ...x, company: { ...x.company, [k]: e.target.value } }))} className={inputCls} style={inputStyle} />
            </Field>
          ))}
        </div>
      </Card>
      <Card>
        <p className="font-heading text-sm mb-2">운영 기준</p>
        <Check2 checked={s.policy.prorate_freelancer !== false} onChange={v => setPolicy('prorate_freelancer', v)}>프리랜서 기본 수수료도 계약 시작, 종료한 달은 일할 계산</Check2>
        <Check2 checked={!!s.policy.annual_leave} onChange={v => setPolicy('annual_leave', v)}>연차 현황 보여주기 (직원 화면 포함. 5인 미만 사업장은 법적 의무가 아닙니다)</Check2>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <Field label="추가근무 수당 배율"><Chips options={['1배', '1.5배']} value={Number(s.policy.overtime_rate) === 1.5 ? '1.5배' : '1배'} onChange={v => v && setPolicy('overtime_rate', v === '1.5배' ? 1.5 : 1)} /></Field>
          <Field label="점심연장 (한 달 횟수)"><input type="number" min={0} value={s.policy.lunch_per_month ?? 4} onChange={e => setPolicy('lunch_per_month', Number(e.target.value))} className={inputCls} style={inputStyle} /></Field>
          <Field label="점심연장 시간 (분)"><input type="number" min={60} step={10} value={s.policy.lunch_minutes ?? 90} onChange={e => setPolicy('lunch_minutes', Number(e.target.value) || 90)} className={inputCls} style={inputStyle} /></Field>
          <Field label="고객 이름 보관 (년)"><input type="number" min={1} value={s.policy.customer_years ?? 3} onChange={e => setPolicy('customer_years', Number(e.target.value) || 3)} className={inputCls} style={inputStyle} /></Field>
        </div>
        <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>5인 이상 사업장은 연장근로에 1.5배가 의무입니다.</p>
      </Card>
      <Card>
        <p className="font-heading text-sm mb-2">프리랜서 인센티브 구간</p>
        <p className="font-body text-[11px] mb-2" style={{ color: COLORS.stone }}>(시술 매출 - 할인)이 기준 금액 이상이면 그 구간 %를 전체 금액에 적용합니다.</p>
        {s.tiers.map((t, i) => (
          <div key={i} className="flex items-center gap-2 mb-1.5">
            <input type="number" value={t.threshold} onChange={e => setS(x => ({ ...x, tiers: x.tiers.map((y, j) => (j === i ? { ...y, threshold: e.target.value } : y)) }))} className={inputCls + ' text-right'} style={inputStyle} />
            <span className="font-body text-xs whitespace-nowrap">원 이상</span>
            <input type="number" value={t.rate} onChange={e => setS(x => ({ ...x, tiers: x.tiers.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)) }))} className="w-16 rounded-xl px-2 py-2.5 text-right font-mono text-sm" style={inputStyle} />
            <span className="font-body text-xs">%</span>
            <button onClick={() => setS(x => ({ ...x, tiers: x.tiers.filter((_, j) => j !== i) }))} className="p-1"><Trash2 size={13} /></button>
          </div>
        ))}
        <Btn small tone="soft" onClick={() => setS(x => ({ ...x, tiers: [...x.tiers, { threshold: '', rate: '' }] }))}><Plus size={12} /> 구간 추가</Btn>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <Field label="점판 수당 %"><input type="number" value={s.product_rate} onChange={e => setS(x => ({ ...x, product_rate: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
          <Field label="프리랜서 원천징수 %"><input type="number" step="0.1" value={s.freelancer_tax_rate} onChange={e => setS(x => ({ ...x, freelancer_tax_rate: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
        </div>
      </Card>
      <Card>
        <p className="font-heading text-sm mb-1">정규직 4대보험, 최저임금</p>
        <p className="font-body text-[11px] mb-2" style={{ color: COLORS.stone }}>비워둔 칸은 회색 기본값(2026년 기준)을 씁니다. 국민연금 상한, 하한은 매년 7월 값으로 앱이 바꿉니다. 요율이 바뀌면 세무사 안내대로 넣어주세요.</p>
        <div className="grid grid-cols-2 gap-2">
          {INSURANCE_FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" step="0.001" value={s.insurance[k] ?? ''} placeholder={String(placeholder(k))} onChange={e => setS(x => ({ ...x, insurance: { ...x.insurance, [k]: e.target.value } }))} className={inputCls + ' text-right'} style={inputStyle} />
            </Field>
          ))}
        </div>
      </Card>
      <ListEditor label="시술 목록" items={s.services} onChange={v => setS(x => ({ ...x, services: v }))} />
      <ListEditor label="방문 경로" items={s.routes} onChange={v => setS(x => ({ ...x, routes: v }))} />
      <div className="md:col-span-2 flex justify-end">
        <Btn tone="primary" onClick={save} disabled={saving}>{saving ? '저장 중...' : '설정 저장'}</Btn>
      </div>
      <DataTools user={user} settings={settings} />
    </div>
  );
}

// =============================================================
// 기존 데이터 가져오기 (salary.hssup.co.kr → 앱)
//   - 직원은 옛 이름 키(legacy_key)로 찾고, 없으면 새로 만든다. 비밀번호는 옮기지 않는다.
//   - 지난달까지는 '확정'으로, 이번 달부터는 '작성 중'으로 넣는다.
//   - 10월부터는 옛 사이트 내역을 날짜에 맞는 급여 기간(28일 ~ 27일)으로 다시 나눈다.
//   - 이미 가져온 달은 건너뛴다. 단, 아직 작성 중이고 새 앱에서 입력한 줄이 없으면
//     옛 사이트의 최신 내용으로 다시 덮어쓴다 (옮기는 기간에 옛 사이트에 입력한 것까지 반영).
// =============================================================
function LegacyImport({ user, settings, onSettings }) {
  const [parsed, setParsed] = useState(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState([]);
  const add = (m) => setLog(l => [...l, m]);

  const fetchLegacy = async () => {
    setLoading(true);
    try {
      const res = await fetch(LEGACY_DOC_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = await res.json();
      setParsed(parseLegacy(fromFirestoreFields(doc.fields)));
    } catch (e) {
      toast('옛 사이트 데이터를 읽지 못했습니다: ' + e.message);
    }
    setLoading(false);
  };

  const run = async () => {
    if (!(await confirmDialog('옛 급여 사이트 데이터를 앱으로 가져옵니다. 지난달까지는 확정, 이번 달부터는 작성 중으로 들어갑니다.', { confirmText: '가져오기' }))) return;
    setRunning(true);
    setLog([]);
    const now = thisMonth();
    try {
      for (const st of parsed.staff) {
        let { data: emp } = await supabase.from('payroll_employees').select('*').eq('legacy_key', st.legacy_key).maybeSingle();
        if (!emp) {
          const ins = await supabase.from('payroll_employees').insert({
            legacy_key: st.legacy_key, name: st.name, title: st.title, base_pay: st.base_pay,
            incentive_type: st.incentive_type, incentive_rate: st.incentive_rate, employment_type: 'freelancer',
          }).select().single();
          if (ins.error) throw ins.error;
          emp = ins.data;
          add(`${st.name}: 직원 새로 만듦`);
        }
        for (const m of st.months) {
          const { data: existing } = await supabase.from('payroll_months').select('*').eq('employee_id', emp.id).eq('month', m.month).maybeSingle();
          if (existing) {
            const { count } = await supabase.from('payroll_entries').select('id', { count: 'exact', head: true }).eq('employee_id', emp.id).eq('month', m.month).eq('legacy', false);
            if (existing.status !== 'draft' || count > 0) { add(`${st.name} ${m.month}: 이미 있어서 건너뜀`); continue; }
            await supabase.from('payroll_entries').delete().eq('employee_id', emp.id).eq('month', m.month).eq('legacy', true);
            await supabase.from('payroll_extras').delete().eq('employee_id', emp.id).eq('month', m.month).eq('legacy', true);
          }
          for (let i = 0; i < m.entries.length; i += 500) {
            const { error } = await supabase.from('payroll_entries').insert(m.entries.slice(i, i + 500).map(e => ({ ...e, employee_id: emp.id, month: m.month, legacy: true, created_by: user.id })));
            if (error) throw error;
          }
          if (m.extras.length) {
            const { error } = await supabase.from('payroll_extras').insert(m.extras.map(x => ({ ...x, employee_id: emp.id, month: m.month, legacy: true, created_by: user.id })));
            if (error) throw error;
          }
          const past = m.month < now;
          const result = past ? calcPay({ employee: emp, month: m.month, entries: m.entries, extras: m.extras, settings: { ...settings, tiers: parsed.tiers || settings.tiers } }) : null;
          const monthRow = {
            goal: m.goal, status: past ? 'confirmed' : 'draft',
            confirmed_at: past ? new Date().toISOString() : null, confirmed_by: past ? user.id : null, result,
          };
          const { error } = existing
            ? await supabase.from('payroll_months').update(monthRow).eq('id', existing.id)
            : await supabase.from('payroll_months').insert({ ...monthRow, employee_id: emp.id, month: m.month });
          if (error) throw error;
          add(`${st.name} ${m.month}: 시술 ${m.entries.length}건, 업무비/보너스 ${m.extras.length}건${past ? ' (확정)' : ' (작성 중)'}`);
        }
      }
      const latestServices = parsed.staff.flatMap(s => s.months).filter(m => m.services?.length).sort((a, b) => b.month.localeCompare(a.month))[0]?.services;
      const patch = {};
      if (parsed.tiers) patch.tiers = parsed.tiers;
      if (latestServices) patch.services = [...new Set([...latestServices, ...settings.services])];
      if (Object.keys(patch).length) {
        const { data } = await supabase.from('payroll_settings').update(patch).eq('id', 1).select().single();
        if (data) onSettings(normalizeSettings(data));
        add('인센티브 구간, 시술 목록을 옛 사이트 설정으로 맞춤');
      }
      add('끝났습니다. 직원 관리에서 각 직원의 앱 계정을 연결해주세요.');
      toast('가져오기를 마쳤습니다');
    } catch (e) {
      add('오류: ' + e.message);
      toast('가져오는 중 오류가 났습니다: ' + e.message);
    }
    setRunning(false);
  };

  return (
    <div className="space-y-3">
      <Card>
        <p className="font-heading text-sm">salary.hssup.co.kr 데이터 가져오기</p>
        <p className="font-body text-xs mt-1 leading-relaxed" style={{ color: COLORS.stone }}>
          옛 급여 사이트의 직원, 시술 내역, 업무비, 보너스, 목표, 인센티브 구간을 앱으로 옮깁니다. 비밀번호는 옮기지 않습니다. 여러 번 눌러도 이미 가져온 달은 건너뛰고, 아직 작성 중인 달은 옛 사이트의 최신 내용으로 다시 맞춥니다. {monthLabel(LEGACY_REMAP_FROM)}부터는 시술 날짜에 맞춰 급여 기간(28일 ~ 27일)으로 나눠 넣습니다. 옛 사이트를 마지막으로 쓰는 날(10월 30일) 다음에 한 번 더 눌러주세요.
        </p>
        <Btn tone="ink" className="mt-3" onClick={fetchLegacy} disabled={loading}>{loading ? '읽는 중...' : '옛 사이트 데이터 읽기'}</Btn>
      </Card>
      {parsed && (
        <Card>
          <p className="font-heading text-sm mb-2">읽은 내용</p>
          {parsed.staff.map(s => (
            <p key={s.legacy_key} className="font-body text-xs py-0.5">
              <b>{s.name}</b> {s.title} / 지원금 {won(s.base_pay)} / {s.months.length}개월 / 시술 {s.months.reduce((n, m) => n + m.entries.length, 0)}건
              {s.months.length > 0 && <span style={{ color: COLORS.muted }}> ({s.months[0].month} ~ {s.months[s.months.length - 1].month})</span>}
            </p>
          ))}
          {parsed.tiers && <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>인센티브 구간: {parsed.tiers.map(t => `${man(t.threshold)} 이상 ${t.rate}%`).join(', ')}</p>}
          <Btn tone="primary" className="mt-3" onClick={run} disabled={running}>{running ? '가져오는 중...' : '앱으로 가져오기'}</Btn>
        </Card>
      )}
      {log.length > 0 && (
        <Card>
          {log.map((l, i) => <p key={i} className="font-mono text-[11px] py-0.5" style={{ color: l.startsWith('오류') ? '#C0392B' : COLORS.stone }}>{l}</p>)}
        </Card>
      )}
    </div>
  );
}
