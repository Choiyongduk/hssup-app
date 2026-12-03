import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { PageIntro } from '../components/common';
import {
  TYPE_LABEL, won, man, termsFor, shiftMonth, monthLabel, calcPay, currentPayMonth, payPeriod, periodLabel, monthStatus, incentiveInfo, lastMonths,
} from '../lib/payroll';
import { loadSettings, fetchMonth, notifyOwner, printPayslip, printAnnualStatement } from '../lib/payrollData';
import {
  Card, SectionTitle, StatusBadge, MonthNav, Btn, Loading, PayslipCard, EntryForm, EntryList, ExtrasEditor, GoalProgress, MonthlyBars,
} from '../components/payrollUi';
import { MyDocuments } from './payrollHr';
import { ApprovalPanel } from './payrollApproval';
import { Plus, Send, Printer, AlertCircle, FileText } from 'lucide-react';

const AdminPayroll = lazy(() => import('./payrollAdmin').then(m => ({ default: m.AdminPayroll })));
import { INVENTORY_ON } from '../lib/features';
const InventoryPanel = lazy(() => import('./payrollInventory').then(m => ({ default: m.InventoryPanel })));

// =============================================================
// 💰 PayrollPage — /salary
//   원장님(admin) → 급여 관리 / 직원으로 연결된 계정 → 내 업무(급여, 결재, 서류, 내 기록) / 그 외 → 안내
// =============================================================
//   canManage: 원장님 + 매출 보기 권한자(최용덕). DB 도 payroll_is_owner() = can_view_sales() 로 같다.
//   관리자이면서 직원으로도 연결된 사람은 '급여 관리 / 내 업무'를 오갈 수 있다.
export function PayrollPage({ user, canManage }) {
  const manager = canManage ?? user?.role === 'admin';
  const [view, setView] = useState('manage');
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (!manager || !user?.id) return;
    supabase.from('payroll_employees').select('id').eq('user_id', user.id).maybeSingle().then(({ data }) => setLinked(!!data));
  }, [manager, user?.id]);
  const body = manager && view === 'manage'
    ? <Suspense fallback={<Loading />}><AdminPayroll user={user} /></Suspense>
    : <MyPayroll user={user} />;
  return (
    <div className="payroll-wide md:max-w-7xl md:mx-auto">
      {manager && linked && (
        <div className="px-5 pt-3 flex gap-1.5">
          {[['manage', '급여 관리'], ['mine', '내 업무']].map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} className="px-3.5 py-1.5 rounded-full font-heading text-xs"
              style={{ background: view === k ? COLORS.ink : COLORS.cardElev, color: view === k ? COLORS.white : COLORS.stone }}>{l}</button>
          ))}
        </div>
      )}
      {body}
    </div>
  );
}

function MyPayroll({ user }) {
  const [employee, setEmployee] = useState(undefined);
  const [settings, setSettings] = useState(null);
  const [month, setMonth] = useState(currentPayMonth());
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [editing, setEditing] = useState(null);   // null 닫힘 / {} 새로 / entry 고치기
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('pay');   // pay 급여 / approval 결재 / docs 서류 / record 내 기록 / stock 재고
  const [showAll, setShowAll] = useState(false);
  const [prevCount, setPrevCount] = useState(0);   // 지난 급여 달 시술 건수 (미제출 안내용)

  useEffect(() => {
    Promise.all([
      supabase.from('payroll_employees').select('*').eq('user_id', user.id).maybeSingle(),
      loadSettings(),
    ]).then(([{ data: emp }, s]) => { setEmployee(emp || null); setSettings(s); });
  }, [user.id]);

  const reload = useCallback(async () => {
    if (!employee) return;
    try {
      setData(await fetchMonth(employee.id, month));
    } catch (e) {
      toast('급여 내역을 불러오지 못했습니다: ' + e.message);
    }
  }, [employee, month]);

  useEffect(() => { setData(null); setEditing(null); reload(); }, [reload]);

  useEffect(() => {
    if (!employee) return;
    supabase.from('payroll_months').select('month,status,result,paid_at').eq('employee_id', employee.id).order('month', { ascending: false }).limit(36)
      .then(({ data: rows }) => setHistory(rows || []));
  }, [employee, data?.monthRow?.status]);

  useEffect(() => {
    if (!employee) return;
    supabase.from('payroll_entries').select('id', { count: 'exact', head: true }).eq('employee_id', employee.id).eq('month', shiftMonth(currentPayMonth(), -1))
      .then(({ count }) => setPrevCount(count || 0));
  }, [employee]);

  // 확정 명세서를 처음 열면 열람 시각을 남긴다 (임금명세서 교부 증빙)
  useEffect(() => {
    const row = data?.monthRow;
    if (row?.status === 'confirmed' && !row.viewed_at) supabase.rpc('payroll_mark_viewed', { p_month_id: row.id });
  }, [data?.monthRow]);

  if (employee === undefined || !settings) return <Loading />;

  if (!employee) {
    return (
      <>
        <PageIntro ko="내 업무" en="My Work" />
        <div className="px-5">
          <Card>
            <p className="font-body text-sm leading-relaxed" style={{ color: COLORS.ink }}>
              아직 연결되지 않은 계정입니다. 원장님께 아래 아이디로 연결을 요청하시면 이 화면에서 시술 내역을 입력하고 정산 내역을 확인할 수 있습니다.
            </p>
            <p className="font-mono text-sm mt-3 p-3 rounded-xl" style={{ background: COLORS.cardElev }}>{user.username || user.email || user.name}</p>
          </Card>
        </div>
      </>
    );
  }

  const monthRow = data?.monthRow;
  const status = monthStatus(monthRow);
  const editable = employee.status === 'active' && (monthRow?.status || 'draft') === 'draft';
  const isFreelancer = employee.employment_type === 'freelancer';
  const t = termsFor(employee);   // 프리랜서는 정산, 계약 용어
  const final = monthRow?.status === 'confirmed' && monthRow?.result;
  const result = data && (final ? monthRow.result
    : calcPay({ employee, month, entries: data.entries, extras: data.extras, settings, override: monthRow?.tax_override, leaves: data.leaves }));

  const saveEntry = async (values) => {
    setSaving(true);
    const before = incentiveInfo(result.incBase, employee, settings);
    const req = editing?.id
      ? supabase.from('payroll_entries').update({ ...values, updated_at: new Date().toISOString() }).eq('id', editing.id)
      : supabase.from('payroll_entries').insert({ ...values, employee_id: employee.id, month, created_by: user.id });
    const { error } = await req;
    setSaving(false);
    if (error) { toast('저장 실패: ' + error.message); return false; }
    // 새 인센티브 구간에 들어서면 알려준다
    const delta = (values.sales - values.discount) - (editing?.id ? (Number(editing.sales) || 0) - (Number(editing.discount) || 0) : 0);
    const after = incentiveInfo(result.incBase + delta, employee, settings);
    if (isFreelancer && after.rate > before.rate) toast(`축하합니다. 이번 달 ${after.label} 구간에 들어섰습니다.`);
    else toast(editing?.id ? '수정했습니다' : '추가했습니다');
    setEditing(editing?.id ? null : {});   // 새로 추가했으면 다음 건을 바로 입력할 수 있게 폼을 비워서 연다
    reload();
    return true;
  };

  const deleteEntry = async (e) => {
    if (!(await confirmDialog(`${e.service || '시술'} ${won(e.sales)} 내역을 삭제할까요?`))) return;
    const { error } = await supabase.from('payroll_entries').delete().eq('id', e.id);
    if (error) return toast('삭제 실패: ' + error.message);
    reload();
  };

  const addExtra = async (x) => {
    const { error } = await supabase.from('payroll_extras').insert({ ...x, employee_id: employee.id, month, created_by: user.id });
    if (error) { toast('저장 실패: ' + error.message); return false; }
    reload();
  };
  const deleteExtra = async (x) => {
    if (!(await confirmDialog(`${x.description || '이 항목'} ${won(x.amount)} 을 삭제할까요?`))) return;
    const { error } = await supabase.from('payroll_extras').delete().eq('id', x.id);
    if (error) return toast('삭제 실패: ' + error.message);
    reload();
  };

  const saveMonth = async (patch) => {
    const req = monthRow
      ? supabase.from('payroll_months').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', monthRow.id)
      : supabase.from('payroll_months').insert({ employee_id: employee.id, month, status: 'draft', ...patch });
    const { error } = await req;
    if (error) { toast('저장 실패: ' + error.message); return false; }
    reload();
    return true;
  };

  const submit = async () => {
    if (isFreelancer && !data.entries.length && !(await confirmDialog('시술 내역이 없습니다. 그래도 제출할까요?'))) return;
    if (!(await confirmDialog(`${monthLabel(month)} ${t.pay}을 원장님께 제출합니다. 제출하면 원장님이 돌려보내기 전까지 고칠 수 없습니다.`, { confirmText: '제출' }))) return;
    if (await saveMonth({ status: 'submitted', submitted_at: new Date().toISOString(), return_note: null })) {
      toast('제출했습니다');
      notifyOwner(`${t.pay} 제출`, `${employee.name}님이 ${monthLabel(month)} ${t.pay}을 제출했습니다.`);
    }
  };

  return (
    <>
      <PageIntro ko="내 업무" en="My Work" />
      <div className="px-5 pb-10" style={{ wordBreak: 'keep-all' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-heading text-base">{employee.name} {employee.title && <span className="font-body text-xs" style={{ color: COLORS.stone }}>{employee.title}</span>}</p>
            <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{TYPE_LABEL[employee.employment_type]}{employee.status === 'resigned' ? ` / ${t.leave}` : ''}</p>
          </div>
          {tab === 'pay' && <MonthNav month={month} onChange={setMonth} />}
        </div>
        {/* 시술 내역이 길어져도 결재, 서류를 바로 열 수 있게 탭으로 나눈다 */}
        {/* 프리랜서는 정산 탭만 (결재, 서류, 기록, 재고는 정규직 업무) */}
        {!isFreelancer && (
          <div className={`grid ${INVENTORY_ON && employee.status === 'active' ? 'grid-cols-5' : 'grid-cols-4'} gap-1 mt-3 p-1 rounded-xl`} style={{ background: COLORS.cardElev }}>
            {[['pay', t.pay], ['approval', '결재'], ['docs', '서류'], ['record', '내 기록'], ...(INVENTORY_ON && employee.status === 'active' ? [['stock', '재고']] : [])].map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} className="py-2 rounded-lg font-heading text-xs"
                style={{ background: tab === id ? COLORS.card : 'transparent', color: tab === id ? COLORS.ink : COLORS.stone }}>{label}</button>
            ))}
          </div>
        )}

        {tab === 'approval' && <ApprovalPanel employee={employee} user={user} settings={settings} />}
        {tab === 'docs' && <MyDocuments employee={employee} user={user} />}
        {tab === 'stock' && <div className="mt-4"><Suspense fallback={<Loading />}><InventoryPanel /></Suspense></div>}
        {tab === 'record' && <MyRecord employee={employee} history={history} current={data && !final && month === currentPayMonth() ? { month, result } : null} settings={settings} onOpen={(m) => { setMonth(m); setTab('pay'); }} />}

        {tab === 'pay' && (!data ? <Loading /> : (
          <div className="md:grid md:grid-cols-[1fr_340px] md:gap-6 mt-4">
            {/* 휴대폰: 명세서가 맨 아래라서 위에 한 줄 요약을 둔다 */}
            <a href="#my-payslip" className="md:hidden flex items-center justify-between rounded-2xl px-4 py-3 mb-3" style={{ background: COLORS.ink, color: COLORS.white }}>
              <span className="font-body text-xs" style={{ opacity: 0.75 }}>{final ? t.net : `예상 ${t.net}`}{isFreelancer ? ` / 매출 ${won(result.sales)}` : ''}</span>
              <span className="font-display text-lg">{won(result.net)}</span>
            </a>
            <div className="min-w-0">
              {(monthRow?.status || 'draft') === 'draft' && monthRow?.return_note && (
                <div className="rounded-2xl p-4 mb-3 flex gap-2" style={{ background: COLORS.peach, border: `1px solid ${COLORS.primary}` }}>
                  <AlertCircle size={18} className="shrink-0" style={{ color: COLORS.primary }} />
                  <div>
                    <p className="font-heading text-sm">원장님이 돌려보낸 달입니다</p>
                    <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>{monthRow.return_note}</p>
                  </div>
                </div>
              )}
              {(() => {
                // 지난 급여 달을 아직 안 냈으면 알려준다 (28일이 지나 새 달로 넘어간 직후에 놓치기 쉽다)
                const prev = shiftMonth(currentPayMonth(), -1);
                const prevRow = history.find(h => h.month === prev);
                const hiredBefore = !employee.hire_date || employee.hire_date <= payPeriod(prev).end;
                const hasData = prevRow ? prevRow.status === 'draft' : prevCount > 0;
                if (month === prev || employee.status !== 'active' || !hiredBefore || !hasData) return null;
                return (
                  <button onClick={() => setMonth(prev)} className="w-full text-left rounded-2xl p-3 mb-3 font-body text-xs" style={{ background: COLORS.peach, color: COLORS.ink, border: `1px solid ${COLORS.primary}` }}>
                    {monthLabel(prev)} {t.pay}({periodLabel(prev).split(',')[0]})을 아직 제출하지 않았습니다. 눌러서 확인하고 제출해주세요.
                  </button>
                );
              })()}
              {(monthRow?.status || 'draft') !== 'draft' && (
                <div className="rounded-2xl p-3 mb-3 font-body text-xs" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
                  {monthRow.status === 'submitted' ? '제출한 달입니다. 원장님 확인을 기다리고 있습니다. 고칠 내용이 있으면 원장님께 돌려보내기를 요청해주세요.'
                    : monthRow.paid_at ? `지급이 끝난 달입니다 (${monthRow.paid_at}).` : `확정된 달입니다. ${t.slip}를 확인해주세요.`}
                </div>
              )}

              {isFreelancer && (
                <>
                  <SectionTitle right={editable && !editing && <Btn small tone="primary" onClick={() => setEditing({})}><Plus size={13} /> 시술 추가</Btn>}>
                    시술 내역 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{data.entries.length}건</span>
                  </SectionTitle>
                  {editing && (
                    <div className="mb-3">
                      <EntryForm key={editing.id || 'new-' + data.entries.length} initial={editing.id ? editing : null} month={month} settings={settings}
                        draftKey={`payroll_entry_${employee.id}_${month}`} saving={saving} onSave={saveEntry} onCancel={() => setEditing(null)} />
                    </div>
                  )}
                  <EntryList entries={showAll ? data.entries : data.entries.slice(-8)} editable={editable} onEdit={setEditing} onDelete={deleteEntry} editingId={editing?.id} />
                  {data.entries.length > 8 && (
                    <button onClick={() => setShowAll(v => !v)} className="w-full mt-2 py-2 rounded-xl font-body text-xs" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
                      {showAll ? '최근 8건만 보기' : `전체 ${data.entries.length}건 보기 (지금은 최근 8건)`}
                    </button>
                  )}
                </>
              )}

              <ExtrasEditor kind="expense" items={data.extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} receiptFolder={`receipts/${employee.id}`} />
              {isFreelancer && <ExtrasEditor kind="bonus" items={data.extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />}
              {!isFreelancer && data.extras.some(x => x.kind === 'bonus') && (
                <ExtrasEditor kind="bonus" title="성과급, 수당" items={data.extras} editable={false} month={month} />
              )}
              {data.extras.some(x => x.kind === 'deduction') && <ExtrasEditor kind="deduction" items={data.extras} editable={false} month={month} />}

            </div>

            <div id="my-payslip" className="mt-6 md:mt-0 space-y-3 md:sticky md:top-4 self-start">
              {isFreelancer && !final && <GoalProgress result={result} goal={monthRow?.goal} editable={editable} onGoal={(g) => saveMonth({ goal: g })} />}
              <PayslipCard employee={employee} result={result} month={month} status={status} monthRow={monthRow} />
              {final && <Btn tone="soft" className="w-full" onClick={() => printPayslip(employee, result, month, monthRow, settings.company)}><Printer size={14} /> {t.slip} 인쇄, PDF 저장</Btn>}
              {editable && <Btn tone="primary" className="w-full" onClick={submit}><Send size={14} /> {monthLabel(month)} 원장님께 제출</Btn>}

            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ── 내 기록: 월별 추이, 지난 급여, 연간 지급 내역 ─────
function MyRecord({ employee, history, current, settings, onOpen }) {
  const months = lastMonths(12, currentPayMonth());
  const byMonth = Object.fromEntries(history.filter(h => h.result).map(h => [h.month, h.result]));
  if (current) byMonth[current.month] = current.result;
  const freelancer = employee.employment_type === 'freelancer';
  const t = termsFor(employee);
  const sales = months.map(m => ({ month: m, value: byMonth[m] ? (byMonth[m].sales || 0) - (byMonth[m].discount || 0) + (byMonth[m].product || 0) : 0 }));
  const net = months.map(m => ({ month: m, value: byMonth[m]?.net || 0 }));
  const confirmedMonths = history.filter(h => h.status === 'confirmed' && h.result);
  const years = [...new Set(confirmedMonths.map(h => h.month.slice(0, 4)))];
  return (
    <div className="space-y-3 mt-4">
      {freelancer && <MonthlyBars title="월별 매출" data={sales} format={man} note="할인 뺌, 점판 포함 / 이번 달은 지금까지" />}
      <MonthlyBars title={`월별 ${t.net}`} data={net} format={man} note={current ? '이번 달은 예상 금액' : ''} />
      <Card>
        <p className="font-heading text-sm mb-2">지난 {t.pay}</p>
        {history.slice(0, 24).map(h => (
          <button key={h.month} onClick={() => onOpen(h.month)} className="w-full flex items-center justify-between py-1.5 font-body text-xs">
            <span>{monthLabel(h.month)}</span>
            <span className="flex items-center gap-2">
              {h.result && <span className="font-mono">{won(h.result.net)}</span>}
              <StatusBadge status={monthStatus(h)} />
            </span>
          </button>
        ))}
        {!history.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>아직 기록이 없습니다</p>}
        {years.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t" style={{ borderColor: COLORS.light }}>
            {years.map(y => (
              <Btn key={y} small tone="soft" onClick={() => printAnnualStatement(employee, y, confirmedMonths, settings.company)}><FileText size={12} /> {y}년 지급 내역</Btn>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
