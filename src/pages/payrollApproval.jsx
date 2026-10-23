import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { notifyUsers } from '../lib/notifications';
import {
  APPROVAL_KINDS, APPROVAL_STATUS, DEFAULT_LUNCH, won, todayStr, thisMonth, payMonthOf, lunchUsed, annualLeaveStatus,
} from '../lib/payroll';
import { notifyOwner, uploadPayrollFile, openPayrollFile, leaveLabel } from '../lib/payrollData';
import { Card, SectionTitle, Btn, Field, MoneyInput, FilePick, Check2, inputCls, inputStyle } from '../components/payrollUi';
import { LeaveForm, LeaveRow, REQUEST_KINDS, remainText } from './payrollHr';
import { Check, X, Paperclip, Utensils, CalendarDays, Receipt, FileText } from 'lucide-react';

// =============================================================
// 📝 결재 — 긴 점심(복지), 휴가와 근무, 지출 결의, 구매 요청, 일반 품의
//   직원이 올리면 원장님 결재함으로 가고, 승인, 반려하면 직원에게 알림이 간다.
//   휴가, 긴 점심은 payroll_leaves (근무 기록과 같은 표), 나머지 문서는 payroll_approvals.
// =============================================================
const statusTone = (s) => (s === 'approved' ? { background: COLORS.ink, color: COLORS.white }
  : s === 'rejected' ? { background: '#FDECEC', color: '#C0392B' }
  : s === 'canceled' ? { background: COLORS.cardElev, color: COLORS.muted }
  : { background: COLORS.primary, color: COLORS.white });
const lunchPolicy = (settings) => ({ ...DEFAULT_LUNCH, per_month: Number(settings.policy?.lunch_per_month) || DEFAULT_LUNCH.per_month, minutes: Number(settings.policy?.lunch_minutes) || DEFAULT_LUNCH.minutes });
const minutesText = (m) => (m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`);

function DocRow({ a, name, right }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
      <div className="min-w-0">
        <p className="font-body text-sm truncate">{name ? <b>{name} </b> : null}<span style={{ color: COLORS.stone }}>{APPROVAL_KINDS[a.kind]?.label}</span> {a.title}{a.amount ? ` / ${won(a.amount)}` : ''}</p>
        <p className="font-body text-[11px] truncate" style={{ color: COLORS.muted }}>
          {a.created_at?.slice(0, 10)}{a.needed_date ? ` / ${a.needed_date}` : ''}{a.body ? ` / ${a.body}` : ''}{a.decision_note ? ` / 원장님: ${a.decision_note}` : ''}{a.extra_id ? ' / 업무비로 넣음' : ''}
        </p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {a.attachment_path && <button onClick={() => openPayrollFile(a.attachment_path)} className="p-1"><Paperclip size={13} /></button>}
        <span className="font-heading text-[10px] px-2 py-0.5 rounded-full whitespace-nowrap" style={statusTone(a.status)}>{APPROVAL_STATUS[a.status]}</span>
        {right}
      </div>
    </div>
  );
}

function DocForm({ kind, employee, onSave, onCancel }) {
  const [f, setF] = useState({ title: '', body: '', amount: '', needed_date: todayStr() });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const meta = APPROVAL_KINDS[kind];
  const submit = async () => {
    if (!f.title.trim()) return toast('제목을 입력해주세요');
    if (meta.amount && !Number(f.amount)) return toast('금액을 입력해주세요');
    setBusy(true);
    try {
      const attachment_path = file ? (await uploadPayrollFile(`receipts/${employee.id}`, file)).path : null;
      await onSave({ kind, title: f.title.trim(), body: f.body.trim() || null, amount: meta.amount ? Number(f.amount) : null, needed_date: f.needed_date || null, attachment_path });
    } catch (e) { toast('첨부를 올리지 못했습니다: ' + e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm mb-2">{meta.label}</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="제목 *" className="col-span-2"><input value={f.title} onChange={e => setF(x => ({ ...x, title: e.target.value }))} placeholder={kind === 'general' ? '예) 세미나 참석' : '예) 브로우 색소 구입'} className={inputCls} style={inputStyle} /></Field>
        {meta.amount && <Field label="금액 *"><MoneyInput value={f.amount} onChange={v => setF(x => ({ ...x, amount: v }))} /></Field>}
        <Field label={kind === 'expense' ? '쓴 날' : '필요한 날'}><input type="date" value={f.needed_date} onChange={e => setF(x => ({ ...x, needed_date: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
        <Field label="내용" className="col-span-2"><textarea value={f.body} onChange={e => setF(x => ({ ...x, body: e.target.value }))} rows={2} className={inputCls} style={inputStyle} /></Field>
      </div>
      <div className="flex items-center justify-between gap-2 mt-3">
        <FilePick onPick={setFile}><Paperclip size={12} /> {file ? file.name.slice(0, 16) : kind === 'general' ? '첨부' : '영수증, 견적서'}</FilePick>
        <div className="flex gap-2">
          <Btn small tone="soft" onClick={onCancel}>취소</Btn>
          <Btn small tone="primary" onClick={submit} disabled={busy}>{busy ? '올리는 중...' : '결재 올리기'}</Btn>
        </div>
      </div>
    </Card>
  );
}

function LunchForm({ used, policy, onSave, onCancel }) {
  const [date, setDate] = useState(todayStr());
  const [reason, setReason] = useState('');
  const left = policy.per_month - used;
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm">긴 점심 ({minutesText(policy.minutes)})</p>
      <p className="font-body text-xs mt-1" style={{ color: left > 0 ? COLORS.stone : '#C0392B' }}>이번 달 {policy.per_month}번 중 {used}번 신청, {Math.max(0, left)}번 남음</p>
      <div className="grid grid-cols-2 gap-2 mt-2">
        <Field label="날짜"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
        <Field label="메모 (선택)"><input value={reason} onChange={e => setReason(e.target.value)} placeholder="예) 병원" className={inputCls} style={inputStyle} /></Field>
      </div>
      <div className="flex justify-end gap-2 mt-3">
        <Btn small tone="soft" onClick={onCancel}>취소</Btn>
        <Btn small tone="primary" disabled={left <= 0 && date.startsWith(thisMonth())} onClick={() => onSave({ kind: 'lunch', start_date: date, end_date: date, reason: reason.trim() || null })}>신청</Btn>
      </div>
    </Card>
  );
}

// ── 직원: 결재 올리기, 내 결재 ─────────────────────────
export function ApprovalPanel({ employee, user, settings }) {
  const [leaves, setLeaves] = useState(null);
  const [docs, setDocs] = useState([]);
  const [open, setOpen] = useState(null);   // 'lunch' | 'leave' | 'expense' | 'purchase' | 'general'
  const policy = lunchPolicy(settings);

  const reload = useCallback(async () => {
    const since = `${Number(todayStr().slice(0, 4)) - 1}-01-01`;
    const [l, d] = await Promise.all([
      supabase.from('payroll_leaves').select('*').eq('employee_id', employee.id).gte('start_date', since).order('start_date', { ascending: false }),
      supabase.from('payroll_approvals').select('*').eq('employee_id', employee.id).order('created_at', { ascending: false }).limit(30),
    ]);
    setLeaves(l.data || []);
    setDocs(d.data || []);
  }, [employee.id]);
  useEffect(() => { reload(); }, [reload]);

  const saveLeave = async (values) => {
    const { error } = await supabase.from('payroll_leaves').insert({ ...values, employee_id: employee.id, status: 'pending', created_by: user.id });
    if (error) return toast('신청 실패: ' + error.message);
    toast('결재를 올렸습니다');
    setOpen(null);
    reload();
    notifyOwner('결재 요청', `${employee.name}님이 ${leaveLabel(values)} 결재를 올렸습니다.`);
  };
  const saveDoc = async (values) => {
    const { error } = await supabase.from('payroll_approvals').insert({ ...values, employee_id: employee.id, status: 'pending', created_by: user.id });
    if (error) return toast('올리지 못했습니다: ' + error.message);
    toast('결재를 올렸습니다');
    setOpen(null);
    reload();
    notifyOwner('결재 요청', `${employee.name}님이 ${APPROVAL_KINDS[values.kind].label} "${values.title}"${values.amount ? ` ${won(values.amount)}` : ''} 결재를 올렸습니다.`);
  };
  const cancelLeave = async (l) => {
    if (!(await confirmDialog(`${leaveLabel(l)} 신청을 취소할까요?`))) return;
    const { error } = await supabase.from('payroll_leaves').delete().eq('id', l.id);
    if (error) return toast('취소 실패: ' + error.message);
    reload();
  };
  const cancelDoc = async (a) => {
    if (!(await confirmDialog(`${a.title} 결재를 취소할까요?`))) return;
    const { error } = await supabase.from('payroll_approvals').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', a.id);
    if (error) return toast('취소 실패: ' + error.message);
    reload();
  };

  if (!leaves) return null;
  const used = lunchUsed(leaves, thisMonth());
  const balance = settings.policy?.annual_leave && employee.employment_type === 'regular' ? annualLeaveStatus(employee, leaves) : null;
  const items = [
    ...leaves.map(l => ({ type: 'leave', at: l.created_at || l.start_date, l })),
    ...docs.map(a => ({ type: 'doc', at: a.created_at, a })),
  ].sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 15);
  const buttons = [
    { id: 'lunch', label: '긴 점심', icon: Utensils },
    { id: 'leave', label: '휴가, 근무', icon: CalendarDays },
    { id: 'expense', label: '지출 결의', icon: Receipt },
    { id: 'purchase', label: '구매 요청', icon: Receipt },
    { id: 'general', label: '일반 품의', icon: FileText },
  ];
  return (
    <div>
      <SectionTitle>결재</SectionTitle>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 font-body text-xs" style={{ color: COLORS.stone }}>
        <span>긴 점심 이번 달 <b style={{ color: COLORS.ink }}>{used} / {policy.per_month}번</b></span>
        {balance && <span>연차 {balance.granted}일 중 {balance.used}일 사용, <b style={{ color: COLORS.ink }}>{remainText(balance)}</b></span>}
      </div>
      {employee.status === 'active' && !open && (
        <div className="grid grid-cols-3 md:grid-cols-5 gap-1.5 mb-2">
          {buttons.map(b => (
            <button key={b.id} onClick={() => setOpen(b.id)} className="rounded-xl py-2.5 flex flex-col items-center gap-1 font-heading text-[11px]" style={{ background: COLORS.cardElev, color: COLORS.ink }}>
              <b.icon size={15} style={{ color: COLORS.primary }} />{b.label}
            </button>
          ))}
        </div>
      )}
      {open === 'lunch' && <div className="mb-2"><LunchForm used={used} policy={policy} onSave={saveLeave} onCancel={() => setOpen(null)} /></div>}
      {open === 'leave' && <div className="mb-2"><LeaveForm employees={[employee]} kinds={REQUEST_KINDS} onSave={saveLeave} onCancel={() => setOpen(null)} /></div>}
      {APPROVAL_KINDS[open] && <div className="mb-2"><DocForm kind={open} employee={employee} onSave={saveDoc} onCancel={() => setOpen(null)} /></div>}
      <div className="space-y-1.5">
        {items.map(it => (it.type === 'leave'
          ? <LeaveRow key={'l' + it.l.id} l={it.l} right={it.l.status === 'pending' && <button onClick={() => cancelLeave(it.l)} className="p-1"><X size={13} /></button>} />
          : <DocRow key={'d' + it.a.id} a={it.a} right={it.a.status === 'pending' && <button onClick={() => cancelDoc(it.a)} className="p-1"><X size={13} /></button>} />))}
        {!items.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>올린 결재가 없습니다</p>}
      </div>
    </div>
  );
}

// ── 원장님: 결재함 ─────────────────────────────────────
export function ApprovalInbox({ user }) {
  const [emps, setEmps] = useState([]);
  const [pendingLeaves, setPendingLeaves] = useState(null);
  const [pendingDocs, setPendingDocs] = useState([]);
  const [recent, setRecent] = useState([]);
  const [lunches, setLunches] = useState([]);
  const [notes, setNotes] = useState({});
  const [toExtra, setToExtra] = useState({});

  const reload = useCallback(async () => {
    const [e, pl, pd, rd, lu] = await Promise.all([
      supabase.from('payroll_employees').select('*').order('id'),
      supabase.from('payroll_leaves').select('*').eq('status', 'pending').order('start_date'),
      supabase.from('payroll_approvals').select('*').eq('status', 'pending').order('created_at'),
      supabase.from('payroll_approvals').select('*').neq('status', 'pending').order('created_at', { ascending: false }).limit(20),
      supabase.from('payroll_leaves').select('employee_id,kind,status,start_date').eq('kind', 'lunch').gte('start_date', `${thisMonth()}-01`),
    ]);
    setLunches(lu.data || []);
    setEmps(e.data || []);
    setPendingLeaves(pl.data || []);
    setPendingDocs(pd.data || []);
    setRecent(rd.data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const empOf = (id) => emps.find(e => e.id === id);
  const tell = (empId, title, body) => { const emp = empOf(empId); if (emp?.user_id) notifyUsers({ title, body, url: '/salary', userIds: emp.user_id }); };
  const noteOf = (key) => notes[key]?.trim() || null;

  const decideLeave = async (l, status) => {
    const note = noteOf('l' + l.id);
    const { error } = await supabase.from('payroll_leaves').update({ status, decided_by: user.id, decided_at: new Date().toISOString(), decision_note: note, updated_at: new Date().toISOString() }).eq('id', l.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast(status === 'approved' ? '승인했습니다' : '반려했습니다');
    tell(l.employee_id, status === 'approved' ? '결재 승인' : '결재 반려', `${leaveLabel(l)} 신청이 ${status === 'approved' ? '승인' : '반려'}됐습니다.${note ? ' ' + note : ''}`);
    reload();
  };
  const decideDoc = async (a, status) => {
    const note = noteOf('d' + a.id);
    let extra_id = null;
    // 지출 결의를 승인하면 그 달 업무비로 넣는다 (급여와 같이 정산)
    if (status === 'approved' && a.kind === 'expense' && (toExtra[a.id] ?? true) && a.amount) {
      const month = payMonthOf(a.needed_date || todayStr());
      const { data, error } = await supabase.from('payroll_extras').insert({
        employee_id: a.employee_id, month, kind: 'expense', date: a.needed_date, description: `[결재] ${a.title}`, amount: a.amount, receipt_path: a.attachment_path, created_by: user.id,
      }).select().single();
      if (error) return toast(`업무비로 넣지 못했습니다 (${month} 급여가 확정됐을 수 있습니다): ${error.message}`);
      extra_id = data.id;
    }
    const { error } = await supabase.from('payroll_approvals').update({ status, decided_by: user.id, decided_at: new Date().toISOString(), decision_note: note, extra_id, updated_at: new Date().toISOString() }).eq('id', a.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast(status === 'approved' ? (extra_id ? '승인하고 업무비로 넣었습니다' : '승인했습니다') : '반려했습니다');
    tell(a.employee_id, status === 'approved' ? '결재 승인' : '결재 반려', `${APPROVAL_KINDS[a.kind].label} "${a.title}" 결재가 ${status === 'approved' ? '승인' : '반려'}됐습니다.${note ? ' ' + note : ''}`);
    reload();
  };

  if (!pendingLeaves) return null;
  const total = pendingLeaves.length + pendingDocs.length;
  const actions = (key, onDecide) => (
    <div className="flex flex-wrap gap-2 mt-2">
      <input value={notes[key] || ''} onChange={e => setNotes(n => ({ ...n, [key]: e.target.value }))} placeholder="직원에게 남길 말 (선택)" className={inputCls + ' flex-1 min-w-[140px]'} style={inputStyle} />
      <div className="flex gap-2">
        <Btn small tone="soft" onClick={() => onDecide('rejected')}><X size={12} /> 반려</Btn>
        <Btn small tone="primary" onClick={() => onDecide('approved')}><Check size={12} /> 승인</Btn>
      </div>
    </div>
  );
  return (
    <>
      <SectionTitle>결재 대기 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{total}건</span></SectionTitle>
      <div className="space-y-2">
        {pendingLeaves.map(l => (
          <Card key={'l' + l.id}>
            <LeaveRow l={l} name={empOf(l.employee_id)?.name} />
            {l.kind === 'lunch' && <p className="font-body text-[11px] mt-1" style={{ color: COLORS.muted }}>{l.start_date.slice(5, 7).replace(/^0/, '')}월 긴 점심 {lunchUsed(lunches.filter(x => x.employee_id === l.employee_id), l.start_date.slice(0, 7))}번째 신청 (대기 포함)</p>}
            {actions('l' + l.id, (s) => decideLeave(l, s))}
          </Card>
        ))}
        {pendingDocs.map(a => (
          <Card key={'d' + a.id}>
            <DocRow a={a} name={empOf(a.employee_id)?.name} />
            {a.kind === 'expense' && a.amount > 0 && (
              <Check2 checked={toExtra[a.id] ?? true} onChange={v => setToExtra(x => ({ ...x, [a.id]: v }))}>승인하면서 {payMonthOf(a.needed_date || todayStr())} 급여 업무비로 넣기</Check2>
            )}
            {actions('d' + a.id, (s) => decideDoc(a, s))}
          </Card>
        ))}
        {!total && <p className="font-body text-sm py-4 text-center" style={{ color: COLORS.muted }}>결재를 기다리는 문서가 없습니다</p>}
      </div>
      {recent.length > 0 && (
        <>
          <SectionTitle>최근 결재한 문서</SectionTitle>
          <div className="space-y-1.5">{recent.map(a => <DocRow key={a.id} a={a} name={empOf(a.employee_id)?.name} />)}</div>
        </>
      )}
    </>
  );
}

