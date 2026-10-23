import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { notifyUsers } from '../lib/notifications';
import {
  LEAVE_KINDS, LEAVE_STATUS, DOC_KINDS, COMPANY_DOC_KINDS, TYPE_LABEL, todayStr, thisMonth, monthLabel, payPeriod, periodLabel,
  annualLeaveStatus, leaveDayCount, dDay,
} from '../lib/payroll';
import {
  notifyOwner, fetchLeaves, uploadPayrollFile, openPayrollFile, removePayrollFile, leaveLabel,
  printCertificate, printAnnualStatement,
} from '../lib/payrollData';
import { Card, SectionTitle, Btn, Field, Loading, MonthNav, FilePick, Check2, inputCls, inputStyle } from '../components/payrollUi';
import { Plus, Trash2, Check, X, Paperclip, FileText, Upload } from 'lucide-react';

// =============================================================
// 🗓 근무, 휴가 / 🗂 서류함 / 증명서
// =============================================================
const REQUEST_KINDS = Object.entries(LEAVE_KINDS).filter(([, k]) => !k.ownerOnly).map(([id]) => id);
// 입사 1년 안에는 한 달을 채워야 연차가 1일 생겨서, 그 전에 쓰면 앞당겨 쓴 것으로 보여준다
const remainText = (b) => (b.remaining >= 0 ? `${b.remaining}일 남음` : `${-b.remaining}일 앞당겨 씀`);
const statusTone = (s) => (s === 'approved' ? { background: COLORS.ink, color: COLORS.white } : s === 'rejected' ? { background: '#FDECEC', color: '#C0392B' } : { background: COLORS.primary, color: COLORS.white });

function LeaveForm({ employees, kinds, onSave, onCancel, owner }) {
  const [f, setF] = useState({ employee_id: employees.length === 1 ? employees[0].id : '', kind: 'annual', start_date: todayStr(), end_date: '', hours: '', reason: '', paid: null });
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const k = LEAVE_KINDS[f.kind];
  const emp = employees.find(e => String(e.id) === String(f.employee_id));
  const days = emp && !k.hours ? leaveDayCount(emp, { ...f, end_date: f.kind === 'half' ? f.start_date : (f.end_date || f.start_date) }) : 0;
  const submit = () => {
    if (!emp) return toast('직원을 골라주세요');
    if (!f.start_date) return toast('날짜를 입력해주세요');
    if (f.end_date && f.end_date < f.start_date) return toast('끝나는 날이 시작일보다 빠릅니다');
    if (k.hours && !Number(f.hours)) return toast('추가근무 시간을 입력해주세요');
    onSave({
      employee_id: emp.id, kind: f.kind, start_date: f.start_date,
      end_date: f.kind === 'half' || k.hours ? f.start_date : (f.end_date || f.start_date),
      days: k.hours ? null : days, hours: k.hours ? Number(f.hours) : null, reason: f.reason.trim() || null,
      ...(owner && f.paid !== null ? { paid: f.paid } : {}),
    });
  };
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {employees.length > 1 && (
          <Field label="직원">
            <select value={f.employee_id} onChange={set('employee_id')} className={inputCls} style={inputStyle}>
              <option value="">선택</option>
              {employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="종류">
          <select value={f.kind} onChange={set('kind')} className={inputCls} style={inputStyle}>
            {kinds.map(id => <option key={id} value={id}>{LEAVE_KINDS[id].label}</option>)}
          </select>
        </Field>
        <Field label={f.kind === 'half' || k.hours ? '날짜' : '시작일'}><input type="date" value={f.start_date} onChange={set('start_date')} className={inputCls} style={inputStyle} /></Field>
        {f.kind !== 'half' && !k.hours && <Field label="끝나는 날 (하루면 비움)"><input type="date" value={f.end_date} onChange={set('end_date')} className={inputCls} style={inputStyle} /></Field>}
        {k.hours && <Field label="추가근무 시간"><input type="number" step="0.5" value={f.hours} onChange={set('hours')} className={inputCls} style={inputStyle} /></Field>}
        <Field label="사유" className="col-span-2"><input value={f.reason} onChange={set('reason')} className={inputCls} style={inputStyle} /></Field>
      </div>
      {owner && !k.hours && (
        <div className="flex gap-4 mt-2">
          <Check2 checked={f.paid ?? k.paid} onChange={(v) => setF(x => ({ ...x, paid: v }))}>급여에서 빼지 않음 (유급)</Check2>
        </div>
      )}
      <div className="flex items-center justify-between mt-3">
        <p className="font-body text-xs" style={{ color: COLORS.stone }}>{k.hours ? '' : `근무 요일 기준 ${days}일`}</p>
        <div className="flex gap-2">
          <Btn small tone="soft" onClick={onCancel}>취소</Btn>
          <Btn small tone="primary" onClick={submit}>{owner ? '기록' : '신청'}</Btn>
        </div>
      </div>
    </Card>
  );
}

function LeaveRow({ l, name, right }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
      <div className="min-w-0">
        <p className="font-body text-sm truncate">{name ? <b>{name} </b> : null}{leaveLabel(l)}{l.days ? ` / ${l.days}일` : ''}</p>
        <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>
          {l.reason || ''}{l.decision_note ? ` / 원장님: ${l.decision_note}` : ''}{(l.paid ?? LEAVE_KINDS[l.kind]?.paid) === false ? ' / 무급' : ''}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="font-heading text-[10px] px-2 py-0.5 rounded-full" style={statusTone(l.status)}>{LEAVE_STATUS[l.status]}</span>
        {right}
      </div>
    </div>
  );
}

// ── 직원: 휴가 신청 ───────────────────────────────────
export function LeaveRequestPanel({ employee, user, settings }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(false);
  const reload = useCallback(() => {
    supabase.from('payroll_leaves').select('*').eq('employee_id', employee.id).gte('start_date', `${Number(todayStr().slice(0, 4)) - 1}-01-01`).order('start_date', { ascending: false })
      .then(({ data, error }) => { if (!error) setList(data || []); });
  }, [employee.id]);
  useEffect(() => { reload(); }, [reload]);

  const save = async (values) => {
    const { error } = await supabase.from('payroll_leaves').insert({ ...values, status: 'pending', created_by: user.id });
    if (error) return toast('신청 실패: ' + error.message);
    toast('신청했습니다');
    setOpen(false);
    reload();
    notifyOwner('휴가 신청', `${employee.name}님이 ${leaveLabel(values)} 을 신청했습니다.`);
  };
  const cancel = async (l) => {
    if (!(await confirmDialog(`${leaveLabel(l)} 신청을 취소할까요?`))) return;
    const { error } = await supabase.from('payroll_leaves').delete().eq('id', l.id);
    if (error) return toast('취소 실패: ' + error.message);
    reload();
  };
  if (!list) return null;
  // 연차는 근로자(정규직)만. 프리랜서(사업소득)는 연차가 없다.
  const balance = settings.policy?.annual_leave && employee.employment_type === 'regular' ? annualLeaveStatus(employee, list) : null;
  return (
    <div>
      <SectionTitle right={employee.status === 'active' && !open && <Btn small tone="soft" onClick={() => setOpen(true)}><Plus size={13} /> 휴가, 근무 신청</Btn>}>휴가, 근무</SectionTitle>
      {balance && (
        <p className="font-body text-xs mb-2 rounded-xl px-3 py-2" style={{ background: COLORS.cardElev }}>
          연차 {balance.granted}일 중 {balance.used}일 사용, <b>{remainText(balance)}</b> ({balance.start} ~ {balance.end})
        </p>
      )}
      {open && <div className="mb-2"><LeaveForm employees={[employee]} kinds={REQUEST_KINDS} onSave={save} onCancel={() => setOpen(false)} /></div>}
      <div className="space-y-1.5">
        {list.slice(0, 10).map(l => (
          <LeaveRow key={l.id} l={l} right={l.status === 'pending' && <button onClick={() => cancel(l)} className="p-1"><X size={13} /></button>} />
        ))}
        {!list.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>신청한 휴가가 없습니다</p>}
      </div>
    </div>
  );
}

// ── 원장님: 근무, 휴가 ───────────────────────────────
export function LeaveAdmin({ user, settings }) {
  const [month, setMonth] = useState(thisMonth());
  const [emps, setEmps] = useState([]);
  const [pending, setPending] = useState([]);
  const [leaves, setLeaves] = useState(null);
  const [yearLeaves, setYearLeaves] = useState([]);
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState({});

  const reload = useCallback(async () => {
    const p = payPeriod(month);
    const [e, pend, ml, yl] = await Promise.all([
      supabase.from('payroll_employees').select('*').order('id'),
      supabase.from('payroll_leaves').select('*').eq('status', 'pending').order('start_date'),
      fetchLeaves({ start: p.start, end: p.end }).catch(() => []),
      supabase.from('payroll_leaves').select('*').eq('status', 'approved').gte('start_date', `${Number(todayStr().slice(0, 4)) - 2}-01-01`),
    ]);
    setEmps(e.data || []);
    setPending(pend.data || []);
    setLeaves(ml);
    setYearLeaves(yl.data || []);
  }, [month]);
  useEffect(() => { reload(); }, [reload]);

  const nameOf = (id) => emps.find(e => e.id === id)?.name || '';
  const decide = async (l, status) => {
    const patch = { status, decided_by: user.id, decided_at: new Date().toISOString(), decision_note: notes[l.id]?.trim() || null, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('payroll_leaves').update(patch).eq('id', l.id);
    if (error) return toast('저장 실패: ' + error.message);
    toast(status === 'approved' ? '승인했습니다' : '반려했습니다');
    const emp = emps.find(e => e.id === l.employee_id);
    if (emp?.user_id) notifyUsers({ title: status === 'approved' ? '휴가 승인' : '휴가 반려', body: `${leaveLabel(l)} 신청이 ${status === 'approved' ? '승인' : '반려'}됐습니다.${patch.decision_note ? ' ' + patch.decision_note : ''}`, url: '/salary', userIds: emp.user_id });
    reload();
  };
  const record = async (values) => {
    const { error } = await supabase.from('payroll_leaves').insert({ ...values, status: 'approved', decided_by: user.id, decided_at: new Date().toISOString(), created_by: user.id });
    if (error) return toast('저장 실패: ' + error.message);
    setOpen(false);
    reload();
  };
  const remove = async (l) => {
    if (!(await confirmDialog(`${nameOf(l.employee_id)} ${leaveLabel(l)} 기록을 지울까요? 수정 기록에는 남습니다.`))) return;
    const { error } = await supabase.from('payroll_leaves').delete().eq('id', l.id);
    if (error) return toast('삭제 실패: ' + error.message);
    reload();
  };

  if (!leaves) return <Loading />;
  const active = emps.filter(e => e.status === 'active');
  return (
    <>
      <SectionTitle>승인 대기 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{pending.length}건</span></SectionTitle>
      <div className="space-y-2">
        {pending.map(l => (
          <Card key={l.id}>
            <LeaveRow l={l} name={nameOf(l.employee_id)} />
            <div className="flex gap-2 mt-2">
              <input value={notes[l.id] || ''} onChange={e => setNotes(n => ({ ...n, [l.id]: e.target.value }))} placeholder="직원에게 남길 말 (선택)" className={inputCls} style={inputStyle} />
              <Btn small tone="soft" onClick={() => decide(l, 'rejected')}><X size={12} /> 반려</Btn>
              <Btn small tone="primary" onClick={() => decide(l, 'approved')}><Check size={12} /> 승인</Btn>
            </div>
          </Card>
        ))}
        {!pending.length && <p className="font-body text-sm py-4 text-center" style={{ color: COLORS.muted }}>승인을 기다리는 신청이 없습니다</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mt-6">
        <p className="font-heading text-base">{monthLabel(month)} 급여 기간 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{periodLabel(month).split(',')[0]}</span></p>
        <MonthNav month={month} onChange={setMonth} />
      </div>
      <div className="flex justify-end mt-2">{!open && <Btn small tone="primary" onClick={() => setOpen(true)}><Plus size={13} /> 휴가, 결근, 추가근무 기록</Btn>}</div>
      {open && <div className="mt-2"><LeaveForm employees={active} kinds={Object.keys(LEAVE_KINDS)} owner onSave={record} onCancel={() => setOpen(false)} /></div>}
      <div className="space-y-1.5 mt-2">
        {leaves.map(l => <LeaveRow key={l.id} l={l} name={nameOf(l.employee_id)} right={<button onClick={() => remove(l)} className="p-1"><Trash2 size={13} /></button>} />)}
        {!leaves.length && <p className="font-body text-sm py-4 text-center" style={{ color: COLORS.muted }}>이 기간 기록이 없습니다</p>}
      </div>

      {settings.policy?.annual_leave && (
        <>
          <SectionTitle>연차 현황</SectionTitle>
          <div className="grid md:grid-cols-2 gap-2">
            {active.filter(e => e.employment_type === 'regular').map(e => {
              const s = annualLeaveStatus(e, yearLeaves.filter(l => l.employee_id === e.id));
              return (
                <Card key={e.id}>
                  <p className="font-heading text-sm">{e.name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{TYPE_LABEL[e.employment_type]}</span></p>
                  <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>{s ? `${s.granted}일 중 ${s.used}일 사용, ${remainText(s)} (${s.start} ~ ${s.end})` : '입사일을 넣으면 계산합니다'}</p>
                </Card>
              );
            })}
          </div>
        </>
      )}
      <p className="font-body text-[11px] mt-4" style={{ color: COLORS.muted }}>
        승인된 휴가와 결근은 정규직 명세서의 근로일수에 반영됩니다. 무급(병가, 무급휴가, 결근)은 직원 세부내역에 공제 제안으로 나옵니다. 연차 현황은 설정에서 켤 수 있고, 정규직에게만 보입니다 (5인 미만 사업장은 법적 의무가 아닙니다).
      </p>
    </>
  );
}

// ── 직원: 내 서류 ─────────────────────────────────────
const SELF_DOC_KINDS = ['통장사본', '자격증', '보건증', '기타'];
export function MyDocuments({ employee, user }) {
  const [docs, setDocs] = useState(null);
  const [kind, setKind] = useState('통장사본');
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => {
    supabase.from('payroll_documents').select('*').eq('employee_id', employee.id).order('created_at', { ascending: false })
      .then(({ data }) => setDocs(data || []));
  }, [employee.id]);
  useEffect(() => { reload(); }, [reload]);
  const upload = async (file) => {
    setBusy(true);
    try {
      const up = await uploadPayrollFile(`docs/${employee.id}`, file);
      const { error } = await supabase.from('payroll_documents').insert({ employee_id: employee.id, kind, title: file.name, path: up.path, mime: up.mime, size: up.size, shared: true, uploaded_by: user.id });
      if (error) throw error;
      toast('올렸습니다');
      notifyOwner('서류 제출', `${employee.name}님이 ${kind} 서류를 올렸습니다.`);
      reload();
    } catch (e) { toast('올리지 못했습니다: ' + e.message); }
    setBusy(false);
  };
  const remove = async (d) => {
    if (!(await confirmDialog(`${d.title || d.kind} 을 지울까요?`))) return;
    const { error } = await supabase.from('payroll_documents').delete().eq('id', d.id);
    if (error) return toast('삭제 실패: ' + error.message);
    reload();
  };
  if (!docs) return null;
  return (
    <div>
      <SectionTitle right={employee.status === 'active' && (
        <div className="flex items-center gap-1.5">
          <select value={kind} onChange={e => setKind(e.target.value)} className="rounded-lg px-2 py-1.5 font-body text-xs" style={inputStyle}>
            {SELF_DOC_KINDS.map(k => <option key={k}>{k}</option>)}
          </select>
          <FilePick onPick={upload} disabled={busy}><Upload size={12} /> {busy ? '올리는 중' : '올리기'}</FilePick>
        </div>
      )}>내 서류</SectionTitle>
      <div className="space-y-1.5">
        {docs.map(d => (
          <div key={d.id} className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
            <button onClick={() => openPayrollFile(d.path)} className="min-w-0 text-left">
              <p className="font-body text-sm truncate"><b>{d.kind}</b> {d.title || ''}</p>
              <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>{d.created_at.slice(0, 10)}{d.expires_on ? ` / 만료 ${d.expires_on}` : ''}</p>
            </button>
            {d.uploaded_by === user.id && <button onClick={() => remove(d)} className="p-1.5"><Trash2 size={13} /></button>}
          </div>
        ))}
        {!docs.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>근로계약서 등 원장님이 올린 서류와 내가 올린 서류가 여기에 보입니다.</p>}
      </div>
    </div>
  );
}

// ── 원장님: 서류함 ────────────────────────────────────
export function DocumentsAdmin({ user }) {
  const [emps, setEmps] = useState([]);
  const [docs, setDocs] = useState(null);
  const [target, setTarget] = useState('company');
  const [f, setF] = useState({ kind: '근로계약서', title: '', expires_on: '', shared: true, month: thisMonth() });
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    const [e, d] = await Promise.all([
      supabase.from('payroll_employees').select('id,name,status').order('status').order('id'),
      supabase.from('payroll_documents').select('*').order('created_at', { ascending: false }).limit(500),
    ]);
    setEmps(e.data || []);
    setDocs(d.data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const isCompany = target === 'company';
  const kinds = isCompany ? COMPANY_DOC_KINDS : DOC_KINDS;
  useEffect(() => { setF(x => ({ ...x, kind: (isCompany ? COMPANY_DOC_KINDS : DOC_KINDS)[0] })); }, [isCompany]);

  const upload = async (file) => {
    setBusy(true);
    try {
      const folder = isCompany ? `company/${f.month || thisMonth()}` : `docs/${target}`;
      const up = await uploadPayrollFile(folder, file);
      const { error } = await supabase.from('payroll_documents').insert({
        employee_id: isCompany ? null : Number(target), kind: f.kind, title: f.title.trim() || file.name, path: up.path, mime: up.mime, size: up.size,
        month: isCompany ? f.month : null, expires_on: f.expires_on || null, shared: isCompany ? false : f.shared, uploaded_by: user.id,
      });
      if (error) throw error;
      toast('올렸습니다');
      setF(x => ({ ...x, title: '', expires_on: '' }));
      reload();
    } catch (e) { toast('올리지 못했습니다: ' + e.message); }
    setBusy(false);
  };
  const remove = async (d) => {
    if (!(await confirmDialog(`${d.title || d.kind} 을 지울까요? 파일도 함께 지워집니다.`))) return;
    const { error } = await supabase.from('payroll_documents').delete().eq('id', d.id);
    if (error) return toast('삭제 실패: ' + error.message);
    await removePayrollFile(d.path);
    reload();
  };
  const toggleShared = async (d) => {
    await supabase.from('payroll_documents').update({ shared: !d.shared }).eq('id', d.id);
    reload();
  };

  if (!docs) return <Loading />;
  const shown = docs.filter(d => (isCompany ? d.employee_id == null : String(d.employee_id) === String(target)));
  const expiring = docs.filter(d => d.expires_on && dDay(d.expires_on) <= 30);
  return (
    <>
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide pb-1">
        {[{ id: 'company', name: '회사 서류' }, ...emps].map(e => (
          <button key={e.id} onClick={() => setTarget(String(e.id))} className="px-3 py-1.5 rounded-full font-heading text-xs whitespace-nowrap"
            style={{ background: target === String(e.id) ? COLORS.ink : COLORS.cardElev, color: target === String(e.id) ? COLORS.white : COLORS.stone }}>
            {e.name}{e.status === 'resigned' ? ' (퇴사)' : ''}
          </button>
        ))}
      </div>
      {expiring.length > 0 && (
        <p className="font-body text-xs mt-3 rounded-xl px-3 py-2" style={{ background: '#FFF0E3', color: '#D35400' }}>
          만료가 30일 안으로 남은 서류: {expiring.map(d => `${emps.find(e => e.id === d.employee_id)?.name || '회사'} ${d.kind} (${d.expires_on})`).join(', ')}
        </p>
      )}
      <Card className="mt-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Field label="종류">
            <select value={f.kind} onChange={e => setF(x => ({ ...x, kind: e.target.value }))} className={inputCls} style={inputStyle}>
              {kinds.map(k => <option key={k}>{k}</option>)}
            </select>
          </Field>
          <Field label="제목 (비우면 파일 이름)"><input value={f.title} onChange={e => setF(x => ({ ...x, title: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
          {isCompany
            ? <Field label="해당 달"><input type="month" value={f.month} onChange={e => setF(x => ({ ...x, month: e.target.value }))} className={inputCls} style={inputStyle} /></Field>
            : <Field label="만료일 (보건증 등)"><input type="date" value={f.expires_on} onChange={e => setF(x => ({ ...x, expires_on: e.target.value }))} className={inputCls} style={inputStyle} /></Field>}
          <div className="flex items-end gap-2">
            {!isCompany && <Check2 checked={f.shared} onChange={v => setF(x => ({ ...x, shared: v }))}>직원에게 보임</Check2>}
            <FilePick tone="primary" onPick={upload} disabled={busy}><Upload size={12} /> {busy ? '올리는 중' : '파일 올리기'}</FilePick>
          </div>
        </div>
      </Card>
      <div className="space-y-1.5 mt-3">
        {shown.map(d => (
          <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
            <button onClick={() => openPayrollFile(d.path)} className="min-w-0 text-left">
              <p className="font-body text-sm truncate"><Paperclip size={11} className="inline mr-1" /><b>{d.kind}</b> {d.title || ''}</p>
              <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>
                {d.created_at.slice(0, 10)}{d.month ? ` / ${monthLabel(d.month)}` : ''}{d.expires_on ? ` / 만료 ${d.expires_on}` : ''}{d.uploaded_by !== user.id ? ' / 직원이 올림' : ''}
              </p>
            </button>
            <div className="flex items-center gap-1 shrink-0">
              {!isCompany && <button onClick={() => toggleShared(d)} className="font-body text-[10px] px-2 py-1 rounded-full" style={{ background: COLORS.cardElev }}>{d.shared ? '직원 공개' : '비공개'}</button>}
              <button onClick={() => remove(d)} className="p-1.5"><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
        {!shown.length && <p className="font-body text-sm py-6 text-center" style={{ color: COLORS.muted }}>서류가 없습니다</p>}
      </div>
    </>
  );
}

// ── 증명서 발급 (원장님) ──────────────────────────────
export function CertificateMenu({ emp, company, onClose }) {
  const [purpose, setPurpose] = useState('');
  const [months, setMonths] = useState([]);
  useEffect(() => {
    supabase.from('payroll_months').select('month,result').eq('employee_id', emp.id).eq('status', 'confirmed').then(({ data }) => setMonths(data || []));
  }, [emp.id]);
  const years = [...new Set(months.map(m => m.month.slice(0, 4)))].sort().reverse();
  const noCompany = !company?.name || !company?.owner;
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm">{emp.name} 증명서</p>
      {noCompany && <p className="font-body text-[11px] mt-1" style={{ color: '#D35400' }}>설정의 회사 정보(상호, 대표자)를 먼저 넣어주세요. 증명서 아래쪽에 들어갑니다.</p>}
      <Field label="용도" className="mt-2"><input value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="예) 은행 제출용" className={inputCls} style={inputStyle} /></Field>
      <div className="flex flex-wrap gap-2 mt-3">
        {emp.status === 'active' && <Btn small tone="ink" onClick={() => printCertificate('employment', emp, company, purpose)}><FileText size={12} /> 재직증명서</Btn>}
        <Btn small tone="ink" onClick={() => printCertificate('career', emp, company, purpose)}><FileText size={12} /> 경력증명서</Btn>
        {years.map(y => <Btn key={y} small tone="soft" onClick={() => printAnnualStatement(emp, y, months, company)}>{y}년 지급 내역</Btn>)}
        <Btn small tone="soft" onClick={onClose}>닫기</Btn>
      </div>
      {!years.length && <p className="font-body text-[11px] mt-2" style={{ color: COLORS.muted }}>확정된 달이 있어야 지급 내역을 만들 수 있습니다.</p>}
    </Card>
  );
}
