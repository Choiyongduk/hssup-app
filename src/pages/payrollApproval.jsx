import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { notifyUsers } from '../lib/notifications';
import {
  APPROVAL_KINDS, APPROVAL_STATUS, LEAVE_KINDS, LEAVE_STATUS, DEFAULT_LUNCH, won, todayStr, thisMonth, payMonthOf, lunchUsed, annualLeaveStatus,
} from '../lib/payroll';
import { notifyOwner, uploadPayrollFile, openPayrollFile, leaveLabel, loadMySignature, saveMySignature, printApprovalDoc } from '../lib/payrollData';
import { Card, SectionTitle, Btn, Field, MoneyInput, FilePick, Check2, SignaturePad, inputCls, inputStyle } from '../components/payrollUi';
import { LeaveForm, REQUEST_KINDS, remainText } from './payrollHr';
import { Check, X, Paperclip, Utensils, CalendarDays, Receipt, FileText, Plane, PenLine, Printer } from 'lucide-react';

// =============================================================
// 📝 결재 — 점심연장(복지), 휴가와 근무, 지출 결의, 구매 요청, 출장, 일반 품의
//   직원이 올리면 원장님 결재함으로 가고, 승인, 반려하면 직원에게 알림이 간다.
//   올릴 때 기안자 서명, 결재할 때 결재자 서명을 그 문서에 남긴다 (나중에 서명을 바꿔도 그대로).
//   휴가, 점심연장은 payroll_leaves (근무 기록과 같은 표), 나머지 문서는 payroll_approvals.
// =============================================================
const statusTone = (s) => (s === 'approved' ? { background: COLORS.ink, color: COLORS.white }
  : s === 'rejected' ? { background: '#FDECEC', color: '#C0392B' }
  : s === 'canceled' ? { background: COLORS.cardElev, color: COLORS.muted }
  : { background: COLORS.primary, color: COLORS.white });
const statusLabel = (s) => APPROVAL_STATUS[s] || LEAVE_STATUS[s] || s;
const numOr = (v, d) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const lunchPolicy = (settings) => ({ per_month: numOr(settings?.policy?.lunch_per_month, DEFAULT_LUNCH.per_month), minutes: numOr(settings?.policy?.lunch_minutes, DEFAULT_LUNCH.minutes) || DEFAULT_LUNCH.minutes });
const minutesText = (m) => (m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`);
const period = (a, b) => (b && b !== a ? `${a} ~ ${b}` : a || '');

// 휴가 줄이든 결재 문서 줄이든 같은 모양의 '결재 문서'로 바꾼다 (보기, 인쇄)
function toDoc(item, requester, approver, settings) {
  if (item.type === 'leave') {
    const l = item.row, k = LEAVE_KINDS[l.kind] || LEAVE_KINDS.other;
    return {
      no: `L-${l.id}`, kindLabel: k.lunch ? '점심연장 신청' : '휴가, 근무 신청', title: k.label, status: l.status,
      rows: [
        ['기간', period(l.start_date, l.end_date)],
        ...(k.lunch ? [['점심시간', minutesText(lunchPolicy(settings).minutes)]] : []),
        ...(l.days ? [['일수', `${l.days}일`]] : []),
        ...(l.hours ? [['시간', `${l.hours}시간`]] : []),
        ['사유', l.reason || ''],
      ],
      requester, requestedAt: l.created_at, requestSignature: l.request_signature,
      approver, decidedAt: l.decided_at, decidedSignature: l.decided_signature, note: l.decision_note,
    };
  }
  const a = item.row, k = APPROVAL_KINDS[a.kind];
  return {
    no: `D-${a.id}`, kindLabel: k?.label || '결재', title: a.title, status: a.status,
    rows: [
      ...(k?.trip ? [['출장 기간', period(a.needed_date, a.end_date)], ['출장지', a.place || '']] : [[a.kind === 'expense' ? '쓴 날' : '필요한 날', a.needed_date || '']]),
      ...(a.amount ? [[k?.trip ? '예상 비용' : '금액', won(a.amount)]] : []),
      ['내용', a.body || ''],
      ...(a.extra_id ? [['처리', '업무비로 정산에 넣음']] : []),
    ],
    attachment: a.attachment_path,
    requester, requestedAt: a.created_at, requestSignature: a.request_signature,
    approver, decidedAt: a.decided_at, decidedSignature: a.decided_signature, note: a.decision_note,
  };
}

function SignBox({ label, img, name, date, empty }) {
  return (
    <div className="text-center rounded-lg overflow-hidden" style={{ border: `1px solid ${COLORS.border}` }}>
      <p className="font-heading text-[10px] py-0.5" style={{ background: COLORS.cardElev }}>{label}</p>
      <div className="h-12 flex items-center justify-center px-1">
        {empty ? null : img ? <img src={img} alt={`${name} 서명`} className="max-h-11 max-w-full object-contain" /> : <span className="font-heading text-sm">{name}</span>}
      </div>
      <p className="font-body text-[10px] pb-1" style={{ color: COLORS.muted }}>{name}{date && !empty ? ` ${date.slice(5, 10).replace('-', '/')}` : ''}</p>
    </div>
  );
}

function DocView({ doc, company, onClose }) {
  return (
    <Card style={{ border: `1px solid ${COLORS.ink}` }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px]" style={{ color: COLORS.muted }}>{doc.no}</p>
          <p className="font-heading text-base">{doc.kindLabel}</p>
          <p className="font-body text-sm mt-0.5">{doc.title}</p>
          <span className="inline-block font-heading text-[10px] px-2 py-0.5 rounded-full mt-1" style={statusTone(doc.status)}>{statusLabel(doc.status)}</span>
        </div>
        <div className="grid grid-cols-2 gap-1 w-40 shrink-0">
          <SignBox label="기안" img={doc.requestSignature} name={doc.requester} date={doc.requestedAt} />
          <SignBox label="결재" img={doc.decidedSignature} name={doc.approver} date={doc.decidedAt} empty={doc.status === 'pending' || doc.status === 'canceled'} />
        </div>
      </div>
      <div className="mt-3 rounded-xl overflow-hidden" style={{ border: `1px solid ${COLORS.light}` }}>
        {doc.rows.map(([k, v]) => (
          <div key={k} className="flex font-body text-xs border-b last:border-b-0" style={{ borderColor: COLORS.light }}>
            <span className="w-20 shrink-0 px-3 py-2" style={{ background: COLORS.cardElev, color: COLORS.stone }}>{k}</span>
            <span className="px-3 py-2 whitespace-pre-wrap break-words min-w-0">{v}</span>
          </div>
        ))}
        {doc.note && (
          <div className="flex font-body text-xs" style={{ borderTop: `1px solid ${COLORS.light}` }}>
            <span className="w-20 shrink-0 px-3 py-2" style={{ background: COLORS.cardElev, color: COLORS.stone }}>결재 의견</span>
            <span className="px-3 py-2">{doc.note}</span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 mt-3">
        {doc.attachment && <Btn small tone="soft" onClick={() => openPayrollFile(doc.attachment)}><Paperclip size={12} /> 첨부</Btn>}
        <Btn small tone="soft" onClick={() => printApprovalDoc(doc, company)}><Printer size={12} /> 인쇄, PDF</Btn>
        <Btn small tone="ink" onClick={onClose}>닫기</Btn>
      </div>
    </Card>
  );
}

// 목록 한 줄 (누르면 문서 보기)
function ItemRow({ item, name, onOpen, right }) {
  const r = item.row;
  const leave = item.type === 'leave';
  const k = leave ? LEAVE_KINDS[r.kind] : APPROVAL_KINDS[r.kind];
  const text = leave ? leaveLabel(r) : `${k?.label} ${r.title}${r.amount ? ` / ${won(r.amount)}` : ''}`;
  const sub = leave ? (r.reason || '') : (k?.trip ? `${period(r.needed_date, r.end_date)} ${r.place || ''}` : (r.body || ''));
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
      <button onClick={onOpen} className="min-w-0 text-left flex-1">
        <p className="font-body text-sm truncate">{name ? <b>{name} </b> : null}{text}</p>
        <p className="font-body text-[11px] truncate" style={{ color: COLORS.muted }}>{(r.created_at || '').slice(0, 10)}{sub ? ` / ${sub}` : ''}{r.decision_note ? ` / 의견: ${r.decision_note}` : ''}</p>
      </button>
      <div className="flex items-center gap-1 shrink-0">
        <span className="font-heading text-[10px] px-2 py-0.5 rounded-full whitespace-nowrap" style={statusTone(r.status)}>{statusLabel(r.status)}</span>
        {right}
      </div>
    </div>
  );
}

function DocForm({ kind, employee, onSave, onCancel }) {
  const [f, setF] = useState({ title: '', body: '', amount: '', needed_date: todayStr(), end_date: '', place: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const meta = APPROVAL_KINDS[kind];
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const submit = async () => {
    if (!f.title.trim()) return toast('제목을 입력해주세요');
    if (meta.amount === true && !Number(f.amount)) return toast('금액을 입력해주세요');
    if (meta.trip && !f.place.trim()) return toast('출장지를 입력해주세요');
    if (f.end_date && f.end_date < f.needed_date) return toast('끝나는 날이 시작일보다 빠릅니다');
    setBusy(true);
    try {
      const attachment_path = file ? (await uploadPayrollFile(`receipts/${employee.id}`, file)).path : null;
      await onSave({
        kind, title: f.title.trim(), body: f.body.trim() || null, amount: meta.amount && Number(f.amount) ? Number(f.amount) : null,
        needed_date: f.needed_date || null, end_date: meta.trip ? (f.end_date || f.needed_date || null) : null, place: meta.trip ? f.place.trim() : null, attachment_path,
      });
    } catch (e) { toast('첨부를 올리지 못했습니다: ' + e.message); }
    setBusy(false);
  };
  const placeholder = { expense: '예) 브로우 색소 구입', purchase: '예) 시술 베드 커버', trip: '예) 서울 뷰티 박람회 참관', general: '예) 세미나 참석' }[kind];
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm mb-2">{meta.label}</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="제목 *" className="col-span-2"><input value={f.title} onChange={set('title')} placeholder={placeholder} className={inputCls} style={inputStyle} /></Field>
        {meta.trip ? (
          <>
            <Field label="출발일"><input type="date" value={f.needed_date} onChange={set('needed_date')} className={inputCls} style={inputStyle} /></Field>
            <Field label="돌아오는 날"><input type="date" value={f.end_date} onChange={set('end_date')} className={inputCls} style={inputStyle} /></Field>
            <Field label="출장지 *"><input value={f.place} onChange={set('place')} placeholder="예) 코엑스" className={inputCls} style={inputStyle} /></Field>
            <Field label="예상 비용 (선택)"><MoneyInput value={f.amount} onChange={set('amount')} /></Field>
          </>
        ) : (
          <>
            {meta.amount && <Field label="금액 *"><MoneyInput value={f.amount} onChange={set('amount')} /></Field>}
            <Field label={kind === 'expense' ? '쓴 날' : '필요한 날'}><input type="date" value={f.needed_date} onChange={set('needed_date')} className={inputCls} style={inputStyle} /></Field>
          </>
        )}
        <Field label={meta.trip ? '목적, 일정' : '내용'} className="col-span-2"><textarea value={f.body} onChange={set('body')} rows={2} className={inputCls} style={inputStyle} /></Field>
      </div>
      <div className="flex items-center justify-between gap-2 mt-3">
        <FilePick onPick={setFile}><Paperclip size={12} /> {file ? file.name.slice(0, 16) : kind === 'expense' || kind === 'purchase' ? '영수증, 견적서' : '첨부'}</FilePick>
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
      <p className="font-heading text-sm">점심연장 (점심시간 {minutesText(policy.minutes)})</p>
      <p className="font-body text-xs mt-1" style={{ color: left > 0 ? COLORS.stone : '#C0392B' }}>이번 달 {policy.per_month}번 중 {used}번 신청, {Math.max(0, left)}번 남음</p>
      <div className="grid grid-cols-2 gap-2 mt-2">
        <Field label="날짜"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
        <Field label="메모 (선택)"><input value={reason} onChange={e => setReason(e.target.value)} placeholder="예) 병원" className={inputCls} style={inputStyle} /></Field>
      </div>
      <div className="flex justify-end gap-2 mt-3">
        <Btn small tone="soft" onClick={onCancel}>취소</Btn>
        <Btn small tone="primary" disabled={left <= 0 && date.startsWith(thisMonth())} onClick={() => onSave({ kind: 'lunch', start_date: date, end_date: date, reason: reason.trim() || null })}>결재 올리기</Btn>
      </div>
    </Card>
  );
}

// 내 서명 등록, 바꾸기 (직원, 원장님 같이 쓴다)
function MySignature({ user, signature, onChange }) {
  const [open, setOpen] = useState(false);
  const save = async (img) => {
    try { await saveMySignature(user.id, img); onChange(img); setOpen(false); toast('서명을 저장했습니다'); }
    catch (e) { toast('서명 저장 실패: ' + e.message); }
  };
  return open ? <div className="mb-2"><SignaturePad value={signature} onSave={save} onCancel={() => setOpen(false)} /></div> : (
    <button onClick={() => setOpen(true)} className="flex items-center gap-1.5 font-body text-xs mb-2" style={{ color: signature ? COLORS.stone : COLORS.primary }}>
      <PenLine size={12} /> {signature ? '내 서명 바꾸기' : '내 서명 등록하기 (없으면 문서에 이름이 들어갑니다)'}
    </button>
  );
}

const Tabs = ({ tabs, value, onChange }) => (
  <div className="flex gap-1 p-1 rounded-xl mb-2" style={{ background: COLORS.cardElev }}>
    {tabs.map(([id, label]) => (
      <button key={id} onClick={() => onChange(id)} className="flex-1 py-1.5 rounded-lg font-heading text-xs"
        style={{ background: value === id ? COLORS.card : 'transparent', color: value === id ? COLORS.ink : COLORS.stone }}>{label}</button>
    ))}
  </div>
);

// ── 직원: 결재 올리기, 내 결재함 ───────────────────────
export function ApprovalPanel({ employee, user, settings }) {
  const [leaves, setLeaves] = useState(null);
  const [docs, setDocs] = useState([]);
  const [signature, setSignature] = useState(null);
  const [open, setOpen] = useState(null);   // 'lunch' | 'leave' | 문서 종류
  const [filter, setFilter] = useState('active');
  const [viewing, setViewing] = useState(null);
  const policy = lunchPolicy(settings);

  const reload = useCallback(async () => {
    const since = `${Number(todayStr().slice(0, 4)) - 1}-01-01`;
    const [l, d] = await Promise.all([
      supabase.from('payroll_leaves').select('*').eq('employee_id', employee.id).gte('start_date', since).order('start_date', { ascending: false }),
      supabase.from('payroll_approvals').select('*').eq('employee_id', employee.id).order('created_at', { ascending: false }).limit(100),
    ]);
    setLeaves(l.data || []);
    setDocs(d.data || []);
  }, [employee.id]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { loadMySignature(user.id).then(setSignature); }, [user.id]);

  const saveLeave = async (values) => {
    const { error } = await supabase.from('payroll_leaves').insert({ ...values, employee_id: employee.id, status: 'pending', created_by: user.id, request_signature: signature });
    if (error) return toast('올리지 못했습니다: ' + error.message);
    toast('결재를 올렸습니다');
    setOpen(null);
    reload();
    notifyOwner('결재 요청', `${employee.name}님이 ${leaveLabel(values)} 결재를 올렸습니다.`);
  };
  const saveDoc = async (values) => {
    const { error } = await supabase.from('payroll_approvals').insert({ ...values, employee_id: employee.id, status: 'pending', created_by: user.id, request_signature: signature });
    if (error) return toast('올리지 못했습니다: ' + error.message);
    toast('결재를 올렸습니다');
    setOpen(null);
    reload();
    notifyOwner('결재 요청', `${employee.name}님이 ${APPROVAL_KINDS[values.kind].label} "${values.title}"${values.amount ? ` ${won(values.amount)}` : ''} 결재를 올렸습니다.`);
  };
  const cancel = async (item) => {
    if (!(await confirmDialog('이 결재를 취소할까요?'))) return;
    const { error } = item.type === 'leave'
      ? await supabase.from('payroll_leaves').delete().eq('id', item.row.id)
      : await supabase.from('payroll_approvals').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', item.row.id);
    if (error) return toast('취소 실패: ' + error.message);
    reload();
  };

  if (!leaves) return null;
  const used = lunchUsed(leaves, thisMonth());
  const balance = settings.policy?.annual_leave && employee.employment_type === 'regular' ? annualLeaveStatus(employee, leaves) : null;
  // 원장님이 직접 넣은 근무 기록(결근, 추가근무 등)은 결재함에 넣지 않는다
  const all = [
    ...leaves.filter(l => l.created_by === user.id).map(row => ({ type: 'leave', row })),
    ...docs.map(row => ({ type: 'doc', row })),
  ].sort((x, y) => String(y.row.created_at).localeCompare(String(x.row.created_at)));
  const shown = all.filter(it => (filter === 'active' ? it.row.status === 'pending' : filter === 'done' ? it.row.status !== 'pending' : true));
  const approver = settings.company?.owner || '원장';
  const buttons = [
    { id: 'lunch', label: '점심연장', icon: Utensils },
    { id: 'leave', label: '휴가, 근무', icon: CalendarDays },
    { id: 'expense', label: '지출 결의', icon: Receipt },
    { id: 'purchase', label: '구매 요청', icon: Receipt },
    { id: 'trip', label: '출장', icon: Plane },
    { id: 'general', label: '일반 품의', icon: FileText },
  ];
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 font-body text-xs" style={{ color: COLORS.stone }}>
        <span>점심연장 이번 달 <b style={{ color: COLORS.ink }}>{used} / {policy.per_month}번</b></span>
        {balance && <span>연차 {balance.granted}일 중 {balance.used}일 사용, <b style={{ color: COLORS.ink }}>{remainText(balance)}</b></span>}
      </div>
      {employee.status === 'active' && !open && (
        <div className="grid grid-cols-3 gap-1.5 mb-2">
          {buttons.map(b => (
            <button key={b.id} onClick={() => { setOpen(b.id); setViewing(null); }} className="rounded-xl py-2.5 flex flex-col items-center gap-1 font-heading text-[11px]" style={{ background: COLORS.cardElev, color: COLORS.ink }}>
              <b.icon size={15} style={{ color: COLORS.primary }} />{b.label}
            </button>
          ))}
        </div>
      )}
      <MySignature user={user} signature={signature} onChange={setSignature} />
      {open === 'lunch' && <div className="mb-2"><LunchForm used={used} policy={policy} onSave={saveLeave} onCancel={() => setOpen(null)} /></div>}
      {open === 'leave' && <div className="mb-2"><LeaveForm employees={[employee]} kinds={REQUEST_KINDS} onSave={saveLeave} onCancel={() => setOpen(null)} /></div>}
      {APPROVAL_KINDS[open] && <div className="mb-2"><DocForm kind={open} employee={employee} onSave={saveDoc} onCancel={() => setOpen(null)} /></div>}

      <SectionTitle>내 결재함</SectionTitle>
      <Tabs value={filter} onChange={setFilter} tabs={[['active', `진행 중 ${all.filter(i => i.row.status === 'pending').length}`], ['done', '완료'], ['all', '전체']]} />
      {viewing && <div className="mb-2"><DocView doc={toDoc(viewing, employee.name, approver, settings)} company={settings.company} onClose={() => setViewing(null)} /></div>}
      <div className="space-y-1.5">
        {shown.map(it => (
          <ItemRow key={it.type + it.row.id} item={it} onOpen={() => setViewing(it)}
            right={it.row.status === 'pending' && <button onClick={() => cancel(it)} className="p-1" title="취소"><X size={13} /></button>} />
        ))}
        {!shown.length && <p className="font-body text-xs py-4 text-center" style={{ color: COLORS.muted }}>{filter === 'active' ? '진행 중인 결재가 없습니다' : '결재 문서가 없습니다'}</p>}
      </div>
    </div>
  );
}

// ── 원장님: 결재함 (대기 / 완료) ───────────────────────
export function ApprovalInbox({ user, settings }) {
  const [emps, setEmps] = useState([]);
  const [pending, setPending] = useState(null);
  const [done, setDone] = useState([]);
  const [lunches, setLunches] = useState([]);
  const [signature, setSignature] = useState(null);
  const [notes, setNotes] = useState({});
  const [toExtra, setToExtra] = useState({});
  const [tab, setTab] = useState('pending');
  const [viewing, setViewing] = useState(null);

  const reload = useCallback(async () => {
    const [e, pl, pd, dl, dd, lu] = await Promise.all([
      supabase.from('payroll_employees').select('*').order('id'),
      supabase.from('payroll_leaves').select('*').eq('status', 'pending').order('start_date'),
      supabase.from('payroll_approvals').select('*').eq('status', 'pending').order('created_at'),
      supabase.from('payroll_leaves').select('*').neq('status', 'pending').not('decided_at', 'is', null).order('decided_at', { ascending: false }).limit(60),
      supabase.from('payroll_approvals').select('*').neq('status', 'pending').order('updated_at', { ascending: false }).limit(60),
      supabase.from('payroll_leaves').select('employee_id,kind,status,start_date').eq('kind', 'lunch').gte('start_date', `${thisMonth()}-01`),
    ]);
    setEmps(e.data || []);
    setPending([...(pl.data || []).map(row => ({ type: 'leave', row })), ...(pd.data || []).map(row => ({ type: 'doc', row }))]
      .sort((x, y) => String(x.row.created_at).localeCompare(String(y.row.created_at))));
    // 원장님이 직접 기록한 근무(결근 등)는 빼고, 직원이 올린 결재만
    setDone([...(dl.data || []).filter(l => l.created_by && l.created_by !== l.decided_by).map(row => ({ type: 'leave', row })), ...(dd.data || []).map(row => ({ type: 'doc', row }))]
      .sort((x, y) => String(y.row.decided_at || y.row.updated_at).localeCompare(String(x.row.decided_at || x.row.updated_at))));
    setLunches(lu.data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { loadMySignature(user.id).then(setSignature); }, [user.id]);

  const empOf = (id) => emps.find(e => e.id === id);
  const tell = (empId, title, body) => { const emp = empOf(empId); if (emp?.user_id) notifyUsers({ title, body, url: '/salary', userIds: emp.user_id }); };
  const approver = user.name || settings?.company?.owner || '원장';

  const decide = async (item, status) => {
    const r = item.row;
    const note = notes[item.type + r.id]?.trim() || null;
    const base = { status, decided_by: user.id, decided_at: new Date().toISOString(), decision_note: note, decided_signature: signature, updated_at: new Date().toISOString() };
    let error, extra_id = null;
    if (item.type === 'leave') {
      ({ error } = await supabase.from('payroll_leaves').update(base).eq('id', r.id));
    } else {
      // 지출 결의를 승인하면 그 달 업무비로 넣는다 (급여와 같이 정산)
      if (status === 'approved' && r.kind === 'expense' && (toExtra[r.id] ?? true) && r.amount) {
        const month = payMonthOf(r.needed_date || todayStr());
        const ins = await supabase.from('payroll_extras').insert({
          employee_id: r.employee_id, month, kind: 'expense', date: r.needed_date, description: `[결재] ${r.title}`, amount: r.amount, receipt_path: r.attachment_path, created_by: user.id,
        }).select().single();
        if (ins.error) return toast(`업무비로 넣지 못했습니다 (${month} 급여가 확정됐을 수 있습니다): ${ins.error.message}`);
        extra_id = ins.data.id;
      }
      ({ error } = await supabase.from('payroll_approvals').update({ ...base, extra_id }).eq('id', r.id));
    }
    if (error) return toast('저장 실패: ' + error.message);
    toast(status === 'approved' ? (extra_id ? '승인하고 업무비로 넣었습니다' : '승인했습니다') : '반려했습니다');
    const what = item.type === 'leave' ? leaveLabel(r) : `${APPROVAL_KINDS[r.kind].label} "${r.title}"`;
    tell(r.employee_id, status === 'approved' ? '결재 승인' : '결재 반려', `${what} 결재가 ${status === 'approved' ? '승인' : '반려'}됐습니다.${note ? ' ' + note : ''}`);
    reload();
  };

  if (!pending) return null;
  return (
    <>
      <SectionTitle>결재함</SectionTitle>
      <MySignature user={user} signature={signature} onChange={setSignature} />
      <Tabs value={tab} onChange={(t) => { setTab(t); setViewing(null); }} tabs={[['pending', `결재 대기 ${pending.length}`], ['done', '결재 완료']]} />
      {viewing && <div className="mb-2"><DocView doc={toDoc(viewing, empOf(viewing.row.employee_id)?.name || '', approver, settings)} company={settings?.company} onClose={() => setViewing(null)} /></div>}
      {tab === 'pending' ? (
        <div className="space-y-2">
          {pending.map(it => {
            const r = it.row, key = it.type + r.id;
            return (
              <Card key={key}>
                <ItemRow item={it} name={empOf(r.employee_id)?.name} onOpen={() => setViewing(it)} />
                {it.type === 'leave' && r.kind === 'lunch' && (
                  <p className="font-body text-[11px] mt-1" style={{ color: COLORS.muted }}>{Number(r.start_date.slice(5, 7))}월 점심연장 {lunchUsed(lunches.filter(x => x.employee_id === r.employee_id), r.start_date.slice(0, 7))}번째 신청 (대기 포함)</p>
                )}
                {it.type === 'doc' && r.kind === 'expense' && r.amount > 0 && (
                  <Check2 checked={toExtra[r.id] ?? true} onChange={v => setToExtra(x => ({ ...x, [r.id]: v }))}>승인하면서 {payMonthOf(r.needed_date || todayStr())} 급여 업무비로 넣기</Check2>
                )}
                <div className="flex flex-wrap gap-2 mt-2">
                  <input value={notes[key] || ''} onChange={e => setNotes(n => ({ ...n, [key]: e.target.value }))} placeholder="결재 의견 (선택)" className={inputCls + ' flex-1 min-w-[140px]'} style={inputStyle} />
                  <div className="flex gap-2">
                    <Btn small tone="soft" onClick={() => decide(it, 'rejected')}><X size={12} /> 반려</Btn>
                    <Btn small tone="primary" onClick={() => decide(it, 'approved')}><Check size={12} /> 승인</Btn>
                  </div>
                </div>
              </Card>
            );
          })}
          {!pending.length && <p className="font-body text-sm py-4 text-center" style={{ color: COLORS.muted }}>결재를 기다리는 문서가 없습니다</p>}
        </div>
      ) : (
        <div className="space-y-1.5">
          {done.map(it => <ItemRow key={it.type + it.row.id} item={it} name={empOf(it.row.employee_id)?.name} onOpen={() => setViewing(it)} />)}
          {!done.length && <p className="font-body text-sm py-4 text-center" style={{ color: COLORS.muted }}>결재한 문서가 없습니다</p>}
        </div>
      )}
    </>
  );
}
