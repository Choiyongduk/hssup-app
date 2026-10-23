import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { notifyUsers } from '../lib/notifications';
import { PageIntro } from '../components/common';
import {
  COST_CATEGORIES, RESIGN_REASONS, RESIGN_CHECKLIST, TYPE_LABEL, DEFAULT_INSURANCE, LEGACY_DOC_URL,
  won, man, thisMonth, monthLabel, payPeriod, periodLabel, lastMonths, todayStr, addMonthsToDate, daysBetween,
  calcPay, entryFlags, groupSum, sumBy, estimateSeverance, fromFirestoreFields, parseLegacy,
} from '../lib/payroll';
import { fetchAll, loadSettings, normalizeSettings, printPayslip } from '../lib/payrollData';
import {
  Card, SectionTitle, StatusBadge, MonthNav, Btn, Chips, Field, MoneyInput, Loading,
  PayslipCard, EntryForm, EntryList, ExtrasEditor, inputCls, inputStyle,
} from './payroll';
import { ChevronLeft, Plus, Trash2, Pencil, Printer, Check, RotateCcw, Undo2, Search, Download, Link2, Unlink } from 'lucide-react';

// =============================================================
// 💰 AdminPayroll — 급여 관리 (원장님 전용)
// =============================================================
const TABS = [
  { id: 'overview', label: '이번 달 현황' },
  { id: 'pnl', label: '손익표' },
  { id: 'staff', label: '직원 관리' },
  { id: 'audit', label: '수정 기록' },
  { id: 'settings', label: '설정' },
  { id: 'import', label: '기존 데이터 가져오기' },
];

// 그 급여 기간(전달 28일 ~ 27일)에 재직했거나 그 달 기록이 있는 직원
const inMonth = (emp, month, hasData) => {
  const p = payPeriod(month);
  return hasData || ((!emp.hire_date || emp.hire_date <= p.end) && (emp.status === 'active' || (emp.resign_date && emp.resign_date >= p.start)));
};

async function loadMonthAll(month) {
  const [emps, months, entries, extras] = await Promise.all([
    supabase.from('payroll_employees').select('*').order('id'),
    supabase.from('payroll_months').select('*').eq('month', month),
    fetchAll(() => supabase.from('payroll_entries').select('*').eq('month', month).order('date', { ascending: true, nullsFirst: false }).order('id')),
    fetchAll(() => supabase.from('payroll_extras').select('*').eq('month', month).order('id')),
  ]);
  if (emps.error) throw emps.error;
  if (months.error) throw months.error;
  return { employees: emps.data || [], months: months.data || [], entries, extras };
}

function buildRows(all, month, settings) {
  return all.employees.map(emp => {
    const monthRow = all.months.find(m => m.employee_id === emp.id) || null;
    const entries = all.entries.filter(e => e.employee_id === emp.id);
    const extras = all.extras.filter(x => x.employee_id === emp.id);
    const result = monthRow?.status === 'confirmed' && monthRow.result
      ? monthRow.result
      : calcPay({ employee: emp, month, entries, extras, settings, override: monthRow?.tax_override });
    const flags = entries.filter(e => entryFlags(e, entries).length).length;
    return { emp, monthRow, entries, extras, result, flags, status: monthRow?.status || 'draft' };
  }).filter(r => inMonth(r.emp, month, r.entries.length || r.extras.length || r.monthRow));
}

export function AdminPayroll({ user }) {
  const [tab, setTab] = useState('overview');
  const [month, setMonth] = useState(thisMonth());
  const [settings, setSettings] = useState(null);

  useEffect(() => { loadSettings().then(setSettings); }, []);

  return (
    <>
      <PageIntro ko="급여 관리" en="Payroll" />
      <div className="px-5 pb-10" style={{ wordBreak: 'keep-all' }}>
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide -mx-5 px-5 pb-1">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} className="px-3.5 py-2 rounded-full font-heading text-xs whitespace-nowrap transition-all"
              style={{ background: tab === t.id ? COLORS.ink : COLORS.cardElev, color: tab === t.id ? COLORS.white : COLORS.stone }}>{t.label}</button>
          ))}
        </div>
        {!settings ? <Loading /> : (
          <div className="mt-4">
            {tab === 'overview' && <Overview user={user} month={month} setMonth={setMonth} settings={settings} />}
            {tab === 'pnl' && <ProfitLoss month={month} setMonth={setMonth} settings={settings} />}
            {tab === 'staff' && <StaffManager user={user} settings={settings} />}
            {tab === 'audit' && <AuditLog />}
            {tab === 'settings' && <SettingsEditor settings={settings} onSaved={setSettings} />}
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
    <div className="rounded-2xl p-4" style={{ background: dark ? COLORS.ink : COLORS.card, border: `1px solid ${COLORS.light}` }}>
      <p className="font-body text-[11px]" style={{ color: dark ? 'rgba(255,255,255,0.7)' : COLORS.stone }}>{label}</p>
      <p className="font-display text-xl mt-1" style={{ color: dark ? COLORS.white : COLORS.ink }}>{value}</p>
      {sub && <p className="font-body text-[10px] mt-0.5" style={{ color: dark ? 'rgba(255,255,255,0.6)' : COLORS.muted }}>{sub}</p>}
    </div>
  );
}

function Overview({ user, month, setMonth, settings }) {
  const [all, setAll] = useState(null);
  const [openId, setOpenId] = useState(null);

  const reload = useCallback(() => {
    loadMonthAll(month).then(setAll).catch(e => toast('불러오기 실패: ' + e.message));
  }, [month]);
  useEffect(() => { setAll(null); reload(); }, [reload]);

  const rows = useMemo(() => (all ? buildRows(all, month, settings) : []), [all, month, settings]);
  const open = rows.find(r => r.emp.id === openId);

  if (open) {
    return <EmployeeMonthDetail key={open.emp.id + month} user={user} row={open} month={month} settings={settings} onBack={() => setOpenId(null)} onChanged={reload} />;
  }

  const totalSales = sumBy(rows.map(r => r.result), 'sales');
  const totalCost = sumBy(rows.map(r => r.result), 'employerCost');
  const confirmed = rows.filter(r => r.status === 'confirmed').length;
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
            <Kpi label="총 매출 (할인 전)" value={man(totalSales)} sub={won(totalSales)} />
            <Kpi label="인건비" value={man(totalCost)} sub="사업주 4대보험, 퇴직금 적립 포함" />
            <Kpi label="매출 - 인건비" value={man(totalSales - totalCost)} sub="학원 비용은 손익표에서" dark />
            <Kpi label="진행" value={`확정 ${confirmed} / ${rows.length}`} sub={submitted ? `제출 대기 ${submitted}명` : '제출 대기 없음'} />
          </div>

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
  entries.forEach(e => {
    if (!e.date) return;
    byDay[e.date] = (byDay[e.date] || 0) + (Number(e.sales) || 0) - (Number(e.discount) || 0) + (Number(e.product) || 0);
  });
  const max = Math.max(1, ...Object.values(byDay));
  return (
    <Card>
      <p className="font-heading text-sm mb-2">일별 매출</p>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['일', '월', '화', '수', '목', '금', '토'].map(d => <p key={d} className="font-body text-[10px]" style={{ color: COLORS.muted }}>{d}</p>)}
        {Array.from({ length: start.getDay() }, (_, i) => <div key={'b' + i} />)}
        {dates.map((d, i) => {
          const v = byDay[key(d)] || 0;
          return (
            <div key={i} className="rounded-lg py-1.5" style={{ background: v ? `rgba(255,92,31,${0.12 + 0.6 * v / max})` : COLORS.cardElev }}>
              <p className="font-body text-[10px]" style={{ color: v / max > 0.6 ? COLORS.white : COLORS.stone }}>{d.getDate() === 1 || i === 0 ? `${d.getMonth() + 1}/${d.getDate()}` : d.getDate()}</p>
              <p className="font-mono text-[9px] leading-tight" style={{ color: v / max > 0.6 ? COLORS.white : COLORS.ink }}>{v ? Math.round(v / 10000) : ''}</p>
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
      <p className="font-body text-[11px] mt-1 mb-3" style={{ color: COLORS.stone }}>세무사 급여대장 숫자를 넣으면 그 값으로 확정합니다. 비워두면 회색 예상값을 씁니다. 소득세 예상값은 간이세액표와 차이가 날 수 있습니다.</p>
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

function EmployeeMonthDetail({ user, row, month, settings, onBack, onChanged }) {
  const { emp, monthRow, entries, extras, result, status } = row;
  const editable = status !== 'confirmed';
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [svc, setSvc] = useState('');
  const [pay, setPay] = useState('');
  const [onlyFlags, setOnlyFlags] = useState(false);
  const [returnNote, setReturnNote] = useState(null);

  const flagged = entries.filter(e => entryFlags(e, entries).length);
  const shown = entries.filter(e =>
    (!q || [e.customer, e.service, e.keyword, e.discount_note, e.product_name].some(v => (v || '').includes(q)))
    && (!svc || e.service === svc) && (!pay || e.pay_method === pay) && (!onlyFlags || flagged.includes(e)));
  const totalForBars = sumBy(entries, 'sales') - sumBy(entries, 'discount') + sumBy(entries, 'product');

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
    if (!(await confirmDialog(`${emp.name} ${monthLabel(month)} 급여를 실수령 ${won(result.net)}으로 확정합니다. 확정하면 내역이 잠기고 직원에게 명세서가 열립니다.`, { confirmText: '확정' }))) return;
    const fresh = calcPay({ employee: emp, month, entries, extras, settings, override: monthRow?.tax_override });
    if (await saveMonth({ status: 'confirmed', confirmed_at: new Date().toISOString(), confirmed_by: user.id, result: fresh, return_note: null })) {
      toast('확정했습니다');
      if (emp.user_id) notifyUsers({ title: '급여 명세서', body: `${monthLabel(month)} 급여가 확정됐습니다. 실수령 ${won(fresh.net)}`, url: '/salary', userIds: emp.user_id });
    }
  };
  const unconfirm = async () => {
    if (!(await confirmDialog('확정을 취소하고 제출 상태로 되돌립니다. 직원 명세서는 다시 예상 급여로 바뀝니다.'))) return;
    if (await saveMonth({ status: 'submitted', confirmed_at: null, confirmed_by: null, result: null })) toast('확정을 취소했습니다');
  };
  const sendBack = async () => {
    if (await saveMonth({ status: 'draft', return_note: returnNote?.trim() || '내용을 다시 확인해주세요.' })) {
      toast('돌려보냈습니다');
      setReturnNote(null);
      if (emp.user_id) notifyUsers({ title: '급여 다시 확인', body: `원장님이 ${monthLabel(month)} 급여를 돌려보냈습니다: ${returnNote || '내용을 다시 확인해주세요.'}`, url: '/salary', userIds: emp.user_id });
    }
  };

  const saveEntry = async (values) => {
    setSaving(true);
    const req = editing?.id
      ? supabase.from('payroll_entries').update({ ...values, updated_at: new Date().toISOString() }).eq('id', editing.id)
      : supabase.from('payroll_entries').insert({ ...values, employee_id: emp.id, month, created_by: user.id });
    const { error } = await req;
    setSaving(false);
    if (error) return toast('저장 실패: ' + error.message);
    setEditing(null);
    onChanged();
  };
  const deleteEntry = async (e) => {
    if (!(await confirmDialog(`${e.customer || ''} ${e.service || ''} ${won(e.sales)} 내역을 삭제할까요? 수정 기록에는 남습니다.`))) return;
    const { error } = await supabase.from('payroll_entries').delete().eq('id', e.id);
    if (error) return toast('삭제 실패: ' + error.message);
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

  const exportCsv = () => {
    const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['날짜', '고객', '시술', '결제', '신/재', '시술금액', '할인', '할인내용', '점판', '점판제품', '방문경로', '키워드'];
    const body = entries.map(e => [e.date, e.customer, e.service, e.pay_method, e.visit_type, e.sales, e.discount, e.discount_note, e.product, e.product_name, e.route, e.keyword].map(cell).join(','));
    const blob = new Blob(['﻿' + [head.join(','), ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `HSSUP_${emp.name}_${month}.csv`;
    a.click();
  };

  return (
    <>
      <button onClick={onBack} className="flex items-center gap-1 font-body text-xs mb-3" style={{ color: COLORS.stone }}><ChevronLeft size={14} /> 직원 목록</button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-heading text-lg">{emp.name} <span className="font-body text-xs" style={{ color: COLORS.muted }}>{emp.title || ''} / {TYPE_LABEL[emp.employment_type]}</span></p>
          <p className="font-body text-xs" style={{ color: COLORS.stone }}>{monthLabel(month)} <StatusBadge status={status} /></p>
        </div>
        <div className="flex flex-wrap gap-2">
          {status === 'confirmed' ? (
            <>
              <Btn small tone="soft" onClick={() => printPayslip(emp, result, month)}><Printer size={13} /> 명세서</Btn>
              <Btn small tone="soft" onClick={unconfirm}><Undo2 size={13} /> 확정 취소</Btn>
            </>
          ) : (
            <>
              {status === 'submitted' && <Btn small tone="soft" onClick={() => setReturnNote('')}><RotateCcw size={13} /> 돌려보내기</Btn>}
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

      <div className="md:grid md:grid-cols-[1fr_340px] md:gap-6 mt-4">
        <div className="min-w-0 space-y-3">
          {entries.length > 0 && (
            <>
              <div className="grid md:grid-cols-2 gap-3">
                <Breakdown title="시술별" items={groupSum(entries, 'service')} total={totalForBars} />
                <Breakdown title="방문 경로별" items={groupSum(entries, 'route')} total={totalForBars} />
                <Breakdown title="결제 수단별" items={groupSum(entries, 'pay_method')} total={totalForBars} />
                <Breakdown title="신규 / 재방문" items={groupSum(entries, 'visit_type')} total={totalForBars} />
              </div>
              <DailyCalendar month={month} entries={entries} />
            </>
          )}

          {(emp.employment_type === 'freelancer' || entries.length > 0) && (
            <>
              <SectionTitle right={
                <div className="flex gap-1.5">
                  {entries.length > 0 && <Btn small tone="soft" onClick={exportCsv}><Download size={13} /> 엑셀</Btn>}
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
                  <EntryForm key={editing.id || 'new'} initial={editing.id ? editing : null} month={month} settings={settings} saving={saving} onSave={saveEntry} onCancel={() => setEditing(null)} />
                </div>
              )}
              <EntryList entries={shown} editable={editable} onEdit={setEditing} onDelete={deleteEntry} showFlags editingId={editing?.id} />
            </>
          )}

          <ExtrasEditor kind="expense" items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
          <ExtrasEditor kind="bonus" title={emp.employment_type === 'regular' ? '성과급, 수당' : '추가 보너스'} items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
          <ExtrasEditor kind="deduction" items={extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
        </div>

        <div className="mt-6 md:mt-0 space-y-3 md:sticky md:top-4 self-start">
          <PayslipCard employee={emp} result={result} month={month} status={status} />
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
            <TaxOverride key={monthRow?.id || 'none'} result={result} monthRow={monthRow} editable={editable} onSave={(v) => saveMonth({ tax_override: v })} />
          )}
          {monthRow?.submitted_at && <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>제출 {new Date(monthRow.submitted_at).toLocaleString('ko-KR')}</p>}
          {monthRow?.confirmed_at && <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>확정 {new Date(monthRow.confirmed_at).toLocaleString('ko-KR')}</p>}
        </div>
      </div>
    </>
  );
}

// =============================================================
// 손익표
// =============================================================
function ProfitLoss({ month, setMonth, settings }) {
  const [all, setAll] = useState(null);
  const [costs, setCosts] = useState([]);
  const [trend, setTrend] = useState(null);
  const [f, setF] = useState({ category: '재료비', description: '', amount: '' });

  const reload = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([
        loadMonthAll(month),
        supabase.from('payroll_costs').select('*').eq('month', month).order('id'),
      ]);
      setAll(a);
      setCosts(c.data || []);
    } catch (e) { toast('불러오기 실패: ' + e.message); }
  }, [month]);
  useEffect(() => { setAll(null); reload(); }, [reload]);

  useEffect(() => {
    const months = lastMonths(12, month);
    Promise.all([
      supabase.from('payroll_months').select('month,result').eq('status', 'confirmed').gte('month', months[0]).lte('month', month),
      supabase.from('payroll_costs').select('month,amount').gte('month', months[0]).lte('month', month),
    ]).then(([m, c]) => {
      setTrend(months.map(mm => {
        const rs = (m.data || []).filter(x => x.month === mm && x.result);
        const sales = sumBy(rs.map(x => x.result), 'sales');
        const labor = sumBy(rs.map(x => x.result), 'employerCost');
        const cost = sumBy((c.data || []).filter(x => x.month === mm), 'amount');
        return { month: mm, sales, labor, cost, profit: sales - labor - cost, n: rs.length };
      }));
    });
  }, [month, costs.length]);

  const addCost = async () => {
    if (!Number(f.amount)) return toast('금액을 입력해주세요');
    const { error } = await supabase.from('payroll_costs').insert({ month, category: f.category, description: f.description.trim() || null, amount: Number(f.amount) });
    if (error) return toast('저장 실패: ' + error.message);
    setF(x => ({ ...x, description: '', amount: '' }));
    reload();
  };
  const delCost = async (c) => {
    if (!(await confirmDialog(`${c.category} ${won(c.amount)} 을 삭제할까요?`))) return;
    await supabase.from('payroll_costs').delete().eq('id', c.id);
    reload();
  };

  const rows = all ? buildRows(all, month, settings) : [];
  const sales = sumBy(rows.map(r => r.result), 'sales');
  const discount = sumBy(rows.map(r => r.result), 'discount');
  const product = sumBy(rows.map(r => r.result), 'product');
  const revenue = sales - discount + product;
  const labor = sumBy(rows.map(r => r.result), 'employerCost');
  const costTotal = sumBy(costs, 'amount');
  const profit = revenue - labor - costTotal;
  const maxTrend = Math.max(1, ...(trend || []).map(t => Math.max(t.sales, t.labor + t.cost)));

  const line = (label, value, strong, indent) => (
    <div className={`flex justify-between py-1.5 font-body text-sm ${strong ? 'font-heading border-t mt-1 pt-2' : ''}`} style={{ borderColor: COLORS.light, paddingLeft: indent ? 12 : 0, color: indent ? COLORS.stone : COLORS.ink }}>
      <span>{label}</span><span className="font-mono">{won(value)}</span>
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-heading text-base">{monthLabel(month)} 손익</p>
        <MonthNav month={month} onChange={setMonth} />
      </div>
      {!all ? <Loading /> : (
        <div className="md:grid md:grid-cols-2 md:gap-6 mt-3">
          <div className="space-y-3">
            <Card>
              {line('시술 매출', sales)}
              {line('할인', -discount, false, true)}
              {line('점판 매출', product, false, true)}
              {line('실매출', revenue, true)}
              <div className="h-2" />
              {rows.map(r => line(`${r.emp.name} 인건비`, -r.result.employerCost, false, true))}
              {costs.length > 0 && Object.entries(costs.reduce((o, c) => ({ ...o, [c.category]: (o[c.category] || 0) + c.amount }), {}))
                .map(([k, v]) => line(k, -v, false, true))}
              <div className="rounded-xl p-3 mt-3 flex justify-between" style={{ background: COLORS.ink, color: COLORS.white }}>
                <span className="font-heading text-sm">남는 돈</span>
                <span className="font-display text-lg">{won(profit)}</span>
              </div>
              <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>인건비는 세전 지급액에 사업주 4대보험, 퇴직금 적립, 업무비를 더한 금액입니다. 확정 전인 직원은 예상치로 들어갑니다. 수강료, 재료샵 매출은 포함하지 않습니다.</p>
            </Card>

            <Card>
              <p className="font-heading text-sm mb-2">학원 비용</p>
              {costs.map(c => (
                <div key={c.id} className="flex items-center justify-between py-1 font-body text-xs">
                  <span><b>{c.category}</b> {c.description}</span>
                  <span className="flex items-center gap-1"><span className="font-mono">{won(c.amount)}</span><button onClick={() => delCost(c)} className="p-1"><Trash2 size={12} /></button></span>
                </div>
              ))}
              <div className="grid grid-cols-2 gap-2 mt-2">
                <select value={f.category} onChange={e => setF(x => ({ ...x, category: e.target.value }))} className={inputCls} style={inputStyle}>
                  {COST_CATEGORIES.map(c => <option key={c}>{c}</option>)}
                </select>
                <input type="number" inputMode="numeric" value={f.amount} placeholder="금액" onChange={e => setF(x => ({ ...x, amount: e.target.value }))} className={inputCls + ' text-right'} style={inputStyle} />
                <input value={f.description} placeholder="내용 (예: 10월 월세)" onChange={e => setF(x => ({ ...x, description: e.target.value }))} className={inputCls + ' col-span-2'} style={inputStyle} />
              </div>
              <Btn small tone="ink" className="w-full mt-2" onClick={addCost}><Plus size={13} /> 비용 추가</Btn>
            </Card>
          </div>

          <div className="mt-3 md:mt-0">
            <Card>
              <p className="font-heading text-sm">최근 12개월</p>
              <p className="font-body text-[10px] mb-3" style={{ color: COLORS.muted }}>확정된 달 기준입니다. 주황 = 매출, 회색 = 인건비 + 비용</p>
              {!trend ? <Loading /> : trend.map(t => (
                <div key={t.month} className="py-1">
                  <div className="flex justify-between font-body text-[11px]">
                    <span style={{ color: t.month === month ? COLORS.primary : COLORS.stone }}>{t.month.replace('-', '.')}</span>
                    <span className="font-mono" style={{ color: t.profit < 0 ? '#C0392B' : COLORS.ink }}>{t.n ? won(t.profit) : '-'}</span>
                  </div>
                  <div className="h-1.5 rounded-full mt-0.5" style={{ background: COLORS.cardElev }}><div className="h-full rounded-full" style={{ width: `${t.sales / maxTrend * 100}%`, background: COLORS.primary }} /></div>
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
// 직원 관리 (입사, 수습, 퇴사 처리, 재입사)
// =============================================================
const EMPTY_EMP = {
  name: '', title: '', employment_type: 'freelancer', base_pay: '', meal_allowance: '', incentive_type: 'tier', incentive_rate: '',
  dependents: 1, hire_date: '', probation_end: '', probation_rate: 100, probation_scope: 'base', memo: '', user_id: null,
};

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
  const [f, setF] = useState({ ...EMPTY_EMP, ...(initial || {}) });
  const [probMonths, setProbMonths] = useState(initial?.probation_end ? 'custom' : '');
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const regular = f.employment_type === 'regular';

  const pickProbation = (v) => {
    setProbMonths(v);
    if (v === '') setF(x => ({ ...x, probation_end: '' }));
    else if (v !== 'custom' && f.hire_date) setF(x => ({ ...x, probation_end: addMonthsToDate(x.hire_date, Number(v)) }));
  };

  const submit = () => {
    if (!f.name.trim()) return toast('이름을 입력해주세요');
    if (f.incentive_type === 'custom' && f.incentive_rate === '') return toast('고정 인센티브 %를 입력해주세요');
    if (f.probation_end && !f.hire_date) return toast('수습을 정하려면 입사일을 입력해주세요');
    if (f.probation_end && f.hire_date && f.probation_end < f.hire_date) return toast('수습 마지막 날이 입사일보다 빠릅니다');
    onSave({
      name: f.name.trim(), title: f.title?.trim() || null, employment_type: f.employment_type,
      base_pay: Number(f.base_pay) || 0, meal_allowance: regular ? Number(f.meal_allowance) || 0 : 0,
      incentive_type: f.incentive_type, incentive_rate: f.incentive_type === 'custom' ? Number(f.incentive_rate) : null,
      dependents: Number(f.dependents) || 1, hire_date: f.hire_date || null,
      probation_end: f.probation_end || null, probation_rate: f.probation_end ? Number(f.probation_rate) || 100 : 100,
      probation_scope: f.probation_scope, memo: f.memo?.trim() || null, user_id: f.user_id || null,
    });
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
        <Field label={regular ? '월 기본급 (세전)' : '지원금'}><MoneyInput value={f.base_pay} onChange={set('base_pay')} /></Field>
        {regular && <Field label="식대 (월 20만 원까지 비과세)"><MoneyInput value={f.meal_allowance} onChange={set('meal_allowance')} /></Field>}
        {regular && (
          <Field label="공제대상 가족 수 (본인 포함)">
            <input type="number" min={1} value={f.dependents} onChange={set('dependents')} className={inputCls} style={inputStyle} />
          </Field>
        )}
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

      <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>입사, 수습</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="입사일"><input type="date" value={f.hire_date || ''} onChange={e => { set('hire_date')(e); if (probMonths && probMonths !== 'custom') setF(x => ({ ...x, probation_end: addMonthsToDate(e.target.value, Number(probMonths)) })); }} className={inputCls} style={inputStyle} /></Field>
        <Field label="수습 기간">
          <select value={probMonths} onChange={e => pickProbation(e.target.value)} className={inputCls} style={inputStyle}>
            <option value="">수습 없음</option>
            {[1, 2, 3, 6].map(n => <option key={n} value={n}>{n}개월</option>)}
            <option value="custom">날짜 직접 입력</option>
          </select>
        </Field>
        {probMonths !== '' && (
          <>
            <Field label="수습 마지막 날"><input type="date" value={f.probation_end || ''} onChange={set('probation_end')} className={inputCls} style={inputStyle} /></Field>
            <Field label="수습 중 지급률">
              <div className="flex items-center gap-1">
                <input type="number" value={f.probation_rate} onChange={set('probation_rate')} className={inputCls + ' text-right'} style={inputStyle} />
                <span className="font-body text-xs">%</span>
              </div>
            </Field>
            <Field label="지급률 적용 범위" className="col-span-2">
              <Chips options={[regular ? '기본급만' : '지원금만', '인센티브까지']} value={f.probation_scope === 'all' ? '인센티브까지' : (regular ? '기본급만' : '지원금만')}
                onChange={v => v && setF(x => ({ ...x, probation_scope: v === '인센티브까지' ? 'all' : 'base' }))} />
            </Field>
          </>
        )}
      </div>
      {regular && probMonths !== '' && (Number(f.probation_rate) < 90 || probMonths === '6') && (
        <p className="font-body text-[11px] mt-2" style={{ color: '#D35400' }}>정규직 수습 감액은 1년 이상 계약일 때 처음 3개월까지, 최저임금의 90%까지만 허용됩니다.</p>
      )}

      <p className="font-heading text-xs mt-5 mb-2" style={{ color: COLORS.ink }}>앱 계정 연결</p>
      <AccountPicker value={f.user_id} onChange={set('user_id')} suggestName={f.name} />

      <Field label="메모" className="mt-4"><textarea value={f.memo || ''} onChange={set('memo')} rows={2} className={inputCls} style={inputStyle} /></Field>

      <div className="flex justify-end gap-2 mt-4">
        <Btn tone="soft" onClick={onCancel}>취소</Btn>
        <Btn tone="primary" onClick={submit}>저장</Btn>
      </div>
    </Card>
  );
}

function ResignForm({ emp, onDone, onCancel, user }) {
  const [f, setF] = useState({ resign_date: todayStr(), reason: '자진 퇴사', reason_detail: '', notes: '', unlink: false, checklist: {} });
  const [sev, setSev] = useState(null);
  const [sevAmount, setSevAmount] = useState('');
  const regular = emp.employment_type === 'regular';

  useEffect(() => {
    if (!regular) return;
    supabase.from('payroll_months').select('month,result').eq('employee_id', emp.id).eq('status', 'confirmed').order('month', { ascending: false }).limit(3)
      .then(({ data }) => {
        const est = estimateSeverance((data || []).map(d => d.result?.gross || 0), emp.hire_date, f.resign_date);
        setSev(est);
        setSevAmount(est.amount || '');
      });
  }, [regular, emp.id, emp.hire_date, f.resign_date]);

  const save = async () => {
    if (!f.resign_date) return toast('퇴사일을 입력해주세요');
    if (emp.hire_date && f.resign_date < emp.hire_date) return toast('퇴사일이 입사일보다 빠릅니다');
    if (!(await confirmDialog(`${emp.name}님을 ${f.resign_date} 자로 퇴사 처리합니다.`, { confirmText: '퇴사 처리' }))) return;
    const { error } = await supabase.from('payroll_resignations').insert({
      employee_id: emp.id, employee_name: emp.name, employment_type: emp.employment_type,
      hire_date: emp.hire_date, resign_date: f.resign_date, worked_days: emp.hire_date ? daysBetween(emp.hire_date, f.resign_date) : null,
      reason: f.reason, reason_detail: f.reason_detail.trim() || null,
      severance_eligible: !!sev?.eligible, severance_amount: sevAmount === '' ? null : Number(sevAmount),
      checklist: f.checklist, notes: f.notes.trim() || null, snapshot: emp, processed_by: user.id,
    });
    if (error) return toast('저장 실패: ' + error.message);
    const patch = { status: 'resigned', resign_date: f.resign_date, updated_at: new Date().toISOString() };
    if (f.unlink) patch.user_id = null;
    const { error: e2 } = await supabase.from('payroll_employees').update(patch).eq('id', emp.id);
    if (e2) return toast('직원 상태 변경 실패: ' + e2.message);
    toast('퇴사 처리했습니다');
    onDone();
  };

  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm mb-3">{emp.name} 퇴사 처리</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="퇴사일 (마지막 근무일)"><input type="date" value={f.resign_date} onChange={e => setF(x => ({ ...x, resign_date: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
        <Field label="근속">
          <p className="font-body text-sm py-2.5">{emp.hire_date ? `${daysBetween(emp.hire_date, f.resign_date || todayStr())}일 (입사 ${emp.hire_date})` : '입사일 미입력'}</p>
        </Field>
        <Field label="사유" className="col-span-2"><Chips options={RESIGN_REASONS} value={f.reason} onChange={v => setF(x => ({ ...x, reason: v }))} /></Field>
        <Field label="상세 사유" className="col-span-2"><input value={f.reason_detail} onChange={e => setF(x => ({ ...x, reason_detail: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
      </div>
      {regular && sev && (
        <div className="rounded-xl p-3 mt-3" style={{ background: COLORS.cardElev }}>
          <p className="font-body text-xs" style={{ color: COLORS.stone }}>
            {sev.eligible ? `퇴직금 대상입니다 (근속 1년 이상). 최근 확정 급여 평균으로 계산한 예상액입니다.` : '근속 1년 미만이라 퇴직금 대상이 아닙니다.'}
          </p>
          {sev.eligible && <div className="mt-2"><MoneyInput value={sevAmount} onChange={setSevAmount} /></div>}
        </div>
      )}
      <p className="font-heading text-xs mt-4 mb-2">처리할 일</p>
      {RESIGN_CHECKLIST.filter(c => regular || !['insurance_loss', 'severance_paid'].includes(c.key)).map(c => (
        <label key={c.key} className="flex items-center gap-2 py-1 font-body text-xs">
          <input type="checkbox" checked={!!f.checklist[c.key]} onChange={e => setF(x => ({ ...x, checklist: { ...x.checklist, [c.key]: e.target.checked } }))} />
          {c.label}
        </label>
      ))}
      {emp.user_id && (
        <label className="flex items-center gap-2 py-1 font-body text-xs mt-1" style={{ color: COLORS.stone }}>
          <input type="checkbox" checked={f.unlink} onChange={e => setF(x => ({ ...x, unlink: e.target.checked }))} />
          앱 계정 연결도 해제 (해제하면 지난 명세서도 볼 수 없습니다)
        </label>
      )}
      <Field label="메모" className="mt-3"><textarea value={f.notes} onChange={e => setF(x => ({ ...x, notes: e.target.value }))} rows={2} className={inputCls} style={inputStyle} /></Field>
      <div className="flex justify-end gap-2 mt-4">
        <Btn tone="soft" onClick={onCancel}>취소</Btn>
        <Btn tone="danger" onClick={save}>퇴사 처리</Btn>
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
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-heading text-sm">{r.employee_name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{TYPE_LABEL[r.employment_type]}</span></p>
          <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
            {r.hire_date || '?'} ~ {r.resign_date}{r.worked_days ? ` (${r.worked_days}일)` : ''} / {r.reason}{r.reason_detail ? `: ${r.reason_detail}` : ''}
          </p>
          {r.severance_eligible && <p className="font-body text-[11px] mt-0.5">퇴직금 {won(r.severance_amount)}</p>}
        </div>
        <span className="font-heading text-[11px] px-2 py-0.5 rounded-full" style={{ background: done === items.length ? COLORS.ink : COLORS.cardElev, color: done === items.length ? COLORS.white : COLORS.stone }}>{done}/{items.length}</span>
      </div>
      <div className="mt-2">
        {items.map(c => (
          <label key={c.key} className="flex items-center gap-2 py-0.5 font-body text-xs">
            <input type="checkbox" checked={!!r.checklist?.[c.key]} onChange={e => toggle(c.key, e.target.checked)} />{c.label}
          </label>
        ))}
      </div>
      <textarea value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => notes !== (r.notes || '') && supabase.from('payroll_resignations').update({ notes }).eq('id', r.id)}
        rows={1} placeholder="메모" className={inputCls + ' mt-2 text-xs'} style={inputStyle} />
    </Card>
  );
}

function StaffManager({ user }) {
  const [emps, setEmps] = useState(null);
  const [resigns, setResigns] = useState([]);
  const [mode, setMode] = useState(null);   // {type:'new'} | {type:'edit', emp} | {type:'resign', emp} | {type:'rehire', emp}
  const [rehireDate, setRehireDate] = useState(todayStr());

  const reload = useCallback(async () => {
    const [e, r] = await Promise.all([
      supabase.from('payroll_employees').select('*').order('status').order('id'),
      supabase.from('payroll_resignations').select('*').order('resign_date', { ascending: false }),
    ]);
    if (e.error) toast('불러오기 실패: ' + e.error.message);
    setEmps(e.data || []);
    setResigns(r.data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const save = async (values) => {
    const req = mode.type === 'edit'
      ? supabase.from('payroll_employees').update({ ...values, updated_at: new Date().toISOString() }).eq('id', mode.emp.id)
      : supabase.from('payroll_employees').insert(values);
    const { error } = await req;
    if (error) return toast(error.message.includes('payroll_employees_user_key') ? '이 앱 계정은 이미 다른 직원에게 연결돼 있습니다' : '저장 실패: ' + error.message);
    toast('저장했습니다');
    setMode(null);
    reload();
  };

  const rehire = async (emp) => {
    const { error } = await supabase.from('payroll_employees').update({
      status: 'active', resign_date: null, hire_date: rehireDate || null, probation_end: null, probation_rate: 100, updated_at: new Date().toISOString(),
    }).eq('id', emp.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast('재입사 처리했습니다. 수습이 있으면 정보 수정에서 정해주세요');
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
  const unlinkedCount = emps.filter(e => !e.user_id).length;
  const resigned = emps.filter(e => e.status === 'resigned');
  const inProbation = (e) => e.probation_end && e.probation_end >= todayStr();

  const row = (e) => (
    <div key={e.id}>
      <Card>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-heading text-sm">{e.name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{e.title || ''}</span></p>
            <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
              {TYPE_LABEL[e.employment_type]} / {e.employment_type === 'regular' ? '기본급' : '지원금'} {won(e.base_pay)}
              {e.incentive_type === 'custom' ? ` / 인센티브 ${e.incentive_rate}% 고정` : e.incentive_type === 'tier' ? ' / 구간별 인센티브' : ''}
            </p>
            <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.muted }}>
              입사 {e.hire_date || '미입력'}{e.resign_date ? ` / 퇴사 ${e.resign_date}` : ''}{e.user_id ? ' / 앱 연결됨' : ' / 앱 미연결'}
            </p>
            {inProbation(e) && <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.primary }}>수습 중 ({e.probation_end}까지, {e.probation_rate}%)</p>}
          </div>
          <div className="flex flex-col gap-1 shrink-0">
            <Btn small tone="soft" onClick={() => setMode({ type: 'edit', emp: e })}><Pencil size={12} /> 수정</Btn>
            {e.status === 'active'
              ? <Btn small tone="danger" onClick={() => setMode({ type: 'resign', emp: e })}>퇴사 처리</Btn>
              : <Btn small tone="soft" onClick={() => { setRehireDate(todayStr()); setMode({ type: 'rehire', emp: e }); }}>재입사</Btn>}
          </div>
        </div>
      </Card>
      {mode?.emp?.id === e.id && mode.type === 'edit' && <div className="mt-2"><EmployeeForm initial={e} onSave={save} onCancel={() => setMode(null)} /></div>}
      {mode?.emp?.id === e.id && mode.type === 'resign' && <div className="mt-2"><ResignForm emp={e} user={user} onCancel={() => setMode(null)} onDone={() => { setMode(null); reload(); }} /></div>}
      {mode?.emp?.id === e.id && mode.type === 'rehire' && (
        <Card className="mt-2" style={{ border: `1px solid ${COLORS.primary}` }}>
          <Field label="다시 입사하는 날"><input type="date" value={rehireDate} onChange={ev => setRehireDate(ev.target.value)} className={inputCls} style={inputStyle} /></Field>
          <p className="font-body text-[11px] mt-2" style={{ color: COLORS.stone }}>지난 퇴사 기록은 그대로 남습니다.</p>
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
          <SectionTitle>퇴사 처리 기록 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{resigns.length}건</span></SectionTitle>
          <div className="grid md:grid-cols-2 gap-2">{resigns.map(r => <ResignationRecord key={r.id} r={r} onChanged={reload} />)}</div>
        </>
      )}
    </>
  );
}

// =============================================================
// 수정 기록
// =============================================================
const TABLE_LABEL = { payroll_entries: '시술', payroll_extras: '업무비, 보너스', payroll_months: '달 상태', payroll_employees: '직원 정보' };
const FIELD_LABEL = {
  date: '날짜', customer: '고객', pay_method: '결제', visit_type: '신/재', service: '시술', sales: '시술금액', product: '점판', product_name: '점판제품',
  discount: '할인', discount_note: '할인내용', route: '경로', keyword: '키워드', amount: '금액', description: '내용', kind: '종류',
  status: '상태', goal: '목표', return_note: '돌려보낸 말', tax_override: '확정값', name: '이름', title: '직급', base_pay: '지원금/기본급',
  employment_type: '고용형태', incentive_type: '인센티브', incentive_rate: '인센티브%', hire_date: '입사일', resign_date: '퇴사일',
  probation_end: '수습종료', probation_rate: '수습지급률', user_id: '앱 연결', meal_allowance: '식대', dependents: '가족 수',
};
const SKIP_FIELDS = ['updated_at', 'created_at', 'id', 'employee_id', 'month', 'created_by', 'legacy', 'result', 'confirmed_at', 'confirmed_by', 'submitted_at'];
const show = (v) => (v === null || v === undefined || v === '' ? '(빈칸)' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' && Math.abs(v) >= 1000 ? won(v) : String(v));

function describeAudit(a) {
  const row = a.after || a.before || {};
  const what = a.table_name === 'payroll_entries' ? `${row.date || ''} ${row.customer || ''} ${row.service || ''} ${won(row.sales)}`
    : a.table_name === 'payroll_extras' ? `${{ expense: '업무비', bonus: '보너스', deduction: '공제' }[row.kind] || ''} ${row.description || ''} ${won(row.amount)}`
    : a.table_name === 'payroll_months' ? `${row.month}` : row.name || '';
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
  const actionLabel = { insert: '추가', update: '수정', delete: '삭제' };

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
                  <span>{new Date(a.at).toLocaleString('ko-KR')} / {a.actor_name || '알 수 없음'}</span>
                  <span>{nameOf(a.employee_id)} {a.month || ''}</span>
                </div>
                <p className="font-body text-xs mt-0.5">
                  <b style={{ color: a.action === 'delete' ? '#C0392B' : a.action === 'insert' ? COLORS.primary : COLORS.ink }}>{TABLE_LABEL[a.table_name]} {actionLabel[a.action]}</b> {d.what}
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
// 설정
// =============================================================
const INSURANCE_FIELDS = [
  ['pension', '국민연금 근로자 %'], ['pension_min', '국민연금 기준소득 하한 (원)'], ['pension_max', '국민연금 기준소득 상한 (원)'],
  ['health', '건강보험 근로자 %'], ['care_of_health', '장기요양 (건강보험료의 %)'], ['employment', '고용보험 근로자 %'],
  ['employer_employment_extra', '고용안정 사업주 추가 %'], ['industrial', '산재보험 사업주 %'], ['meal_nontax_max', '식대 비과세 한도 (원)'],
  ['min_wage_hourly', '최저시급 (원)'], ['min_wage_hours', '월 소정근로시간'],
];

function ListEditor({ label, items, onChange }) {
  const [v, setV] = useState('');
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
        <input value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && v.trim() && !items.includes(v.trim())) { onChange([...items, v.trim()]); setV(''); } }} placeholder="추가할 이름" className={inputCls} style={inputStyle} />
        <Btn small tone="soft" onClick={() => { if (v.trim() && !items.includes(v.trim())) { onChange([...items, v.trim()]); setV(''); } }}><Plus size={13} /></Btn>
      </div>
    </Card>
  );
}

function SettingsEditor({ settings, onSaved }) {
  const [s, setS] = useState(() => JSON.parse(JSON.stringify(settings)));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const tiers = s.tiers.map(t => ({ threshold: Number(t.threshold) || 0, rate: Number(t.rate) || 0 })).sort((a, b) => a.threshold - b.threshold);
    const insurance = Object.fromEntries(Object.entries(s.insurance).map(([k, v]) => [k, Number(v)]));
    const { data, error } = await supabase.from('payroll_settings').update({
      tiers, product_rate: Number(s.product_rate), freelancer_tax_rate: Number(s.freelancer_tax_rate),
      services: s.services, routes: s.routes, insurance, updated_at: new Date().toISOString(),
    }).eq('id', 1).select().single();
    setSaving(false);
    if (error) return toast('저장 실패: ' + error.message);
    onSaved(normalizeSettings(data));
    toast('설정을 저장했습니다. 이미 확정된 달은 바뀌지 않습니다');
  };
  return (
    <div className="space-y-3 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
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
        <p className="font-body text-[11px] mb-2" style={{ color: COLORS.stone }}>2026년 기준값이 들어 있습니다. 해마다 요율이 바뀌면 세무사 안내대로 고쳐주세요.</p>
        <div className="grid grid-cols-2 gap-2">
          {INSURANCE_FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" step="0.001" value={s.insurance[k] ?? DEFAULT_INSURANCE[k]} onChange={e => setS(x => ({ ...x, insurance: { ...x.insurance, [k]: e.target.value } }))} className={inputCls + ' text-right'} style={inputStyle} />
            </Field>
          ))}
        </div>
      </Card>
      <ListEditor label="시술 목록" items={s.services} onChange={v => setS(x => ({ ...x, services: v }))} />
      <ListEditor label="방문 경로" items={s.routes} onChange={v => setS(x => ({ ...x, routes: v }))} />
      <div className="md:col-span-2 flex justify-end">
        <Btn tone="primary" onClick={save} disabled={saving}>{saving ? '저장 중...' : '설정 저장'}</Btn>
      </div>
    </div>
  );
}

// =============================================================
// 기존 데이터 가져오기 (salary.hssup.co.kr → 앱)
//   - 직원은 옛 이름 키(legacy_key)로 찾고, 없으면 새로 만든다. 비밀번호는 옮기지 않는다.
//   - 지난달까지는 '확정'으로, 이번 달은 '작성 중'으로 넣는다.
//   - 이미 가져온 달은 건너뛴다. 단, 이번 달처럼 아직 작성 중이고 새 앱에서 입력한 줄이 없으면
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
    if (!(await confirmDialog('옛 급여 사이트 데이터를 앱으로 가져옵니다. 지난달까지는 확정, 이번 달은 작성 중으로 들어갑니다.', { confirmText: '가져오기' }))) return;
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
          옛 급여 사이트의 직원, 시술 내역, 업무비, 보너스, 목표, 인센티브 구간을 앱으로 옮깁니다. 비밀번호는 옮기지 않습니다. 여러 번 눌러도 이미 가져온 달은 건너뛰고, 아직 작성 중인 이번 달은 옛 사이트의 최신 내용으로 다시 맞춥니다.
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
