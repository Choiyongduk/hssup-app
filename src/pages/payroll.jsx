import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { PageIntro } from '../components/common';
import {
  PAY_METHODS, STATUS_LABEL, TYPE_LABEL, won, man, shiftMonth, monthLabel, todayStr, calcPay, entryFlags, sumBy,
  currentPayMonth, inPeriod, payPeriod, periodLabel,
} from '../lib/payroll';
import { loadSettings, fetchMonth, notifyOwner, printPayslip } from '../lib/payrollData';
import { ChevronLeft, ChevronRight, Loader2, Plus, Trash2, Pencil, Send, Printer, AlertCircle } from 'lucide-react';

const AdminPayroll = lazy(() => import('./payrollAdmin').then(m => ({ default: m.AdminPayroll })));

// =============================================================
// 💰 급여 — 공용 화면 부품
// =============================================================
export const inputStyle = { background: COLORS.cardElev, color: COLORS.ink, border: `1px solid ${COLORS.light}` };
export const inputCls = 'w-full rounded-xl px-3 py-2.5 font-body text-sm focus:outline-none';

export function Card({ children, className = '', style = {} }) {
  return <div className={`rounded-2xl p-4 ${className}`} style={{ background: COLORS.card, border: `1px solid ${COLORS.light}`, ...style }}>{children}</div>;
}

export function SectionTitle({ children, right }) {
  return (
    <div className="flex items-center justify-between mt-6 mb-2">
      <h2 className="font-heading text-base" style={{ color: COLORS.ink }}>{children}</h2>
      {right}
    </div>
  );
}

export function StatusBadge({ status }) {
  const s = STATUS_LABEL[status || 'draft'];
  const tone = s.tone === 'ink' ? { background: COLORS.ink, color: COLORS.white }
    : s.tone === 'primary' ? { background: COLORS.primary, color: COLORS.white }
    : { background: COLORS.cardElev, color: COLORS.stone };
  return <span className="font-heading text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap" style={tone}>{s.label}</span>;
}

export function MonthNav({ month, onChange }) {
  return (
    <div className="flex items-center gap-1">
      <button onClick={() => onChange(shiftMonth(month, -1))} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: COLORS.cardElev }}><ChevronLeft size={16} /></button>
      <input type="month" value={month} onChange={e => e.target.value && onChange(e.target.value)}
        className="rounded-xl px-3 py-2 font-heading text-sm focus:outline-none" style={inputStyle} />
      <button onClick={() => onChange(shiftMonth(month, 1))} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: COLORS.cardElev }}><ChevronRight size={16} /></button>
    </div>
  );
}

export function Btn({ children, onClick, tone = 'ink', disabled, className = '', small }) {
  const tones = {
    ink: { background: COLORS.ink, color: COLORS.white },
    primary: { background: COLORS.primary, color: COLORS.white },
    soft: { background: COLORS.cardElev, color: COLORS.ink },
    danger: { background: '#FDECEC', color: '#C0392B' },
  };
  return (
    <button onClick={onClick} disabled={disabled}
      className={`rounded-xl ${small ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'} font-heading transition-transform active:scale-95 inline-flex items-center justify-center gap-1.5 ${className}`}
      style={{ ...tones[tone], opacity: disabled ? 0.5 : 1 }}>
      {children}
    </button>
  );
}

export function Chips({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => {
        const on = value === o;
        return (
          <button key={o} type="button" onClick={() => onChange(on ? '' : o)}
            className="px-3 py-1.5 rounded-full font-body text-xs transition-all"
            style={{ background: on ? COLORS.primary : COLORS.cardElev, color: on ? COLORS.white : COLORS.ink }}>{o}</button>
        );
      })}
    </div>
  );
}

export function Field({ label, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="font-body text-[11px] font-bold" style={{ color: COLORS.stone }}>{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

// 숫자 칸: 입력은 원 단위, 아래에 읽기 쉬운 금액을 같이 보여준다
export function MoneyInput({ value, onChange, placeholder = '0' }) {
  return (
    <div>
      <input type="number" inputMode="numeric" value={value === 0 || value ? value : ''} placeholder={placeholder}
        onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className={inputCls + ' text-right'} style={inputStyle} />
      {Number(value) >= 10000 && <p className="font-mono text-[10px] text-right mt-0.5" style={{ color: COLORS.muted }}>{won(value)}</p>}
    </div>
  );
}

export function Loading() {
  return <div className="flex justify-center py-12"><Loader2 size={22} className="animate-spin" style={{ color: COLORS.primary }} /></div>;
}

// ── 명세서 ────────────────────────────────────────────
export function PayslipCard({ employee, result, month, status, compact }) {
  if (!result) return null;
  const pays = result.lines.filter(l => l.kind === 'pay');
  const deducts = result.lines.filter(l => l.kind === 'deduct');
  const plus = result.lines.filter(l => l.kind === 'plus');
  const row = (l, sign = '') => (
    <div key={l.label} className="flex justify-between py-1 font-body text-sm">
      <span style={{ color: COLORS.stone }}>{l.label}</span>
      <span className="font-mono" style={{ color: l.kind === 'deduct' ? '#C0392B' : COLORS.ink }}>{sign}{won(l.amount)}</span>
    </div>
  );
  return (
    <Card>
      <div className="flex items-center justify-between">
        <div>
          <p className="font-heading text-sm" style={{ color: COLORS.ink }}>{monthLabel(month)} {status === 'confirmed' ? '급여 명세서' : '예상 급여'}</p>
          <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{employee.name} / {TYPE_LABEL[employee.employment_type]}</p>
          <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{periodLabel(month)}</p>
        </div>
        <StatusBadge status={status} />
      </div>
      <div className="rounded-xl p-4 mt-3 text-center" style={{ background: COLORS.ink }}>
        <p className="font-body text-[11px]" style={{ color: COLORS.white, opacity: 0.7 }}>실수령액</p>
        <p className="font-display text-3xl mt-1" style={{ color: COLORS.white }}>{won(result.net)}</p>
      </div>
      {!compact && (
        <>
          <div className="mt-3">
            <p className="font-heading text-[11px] mt-2" style={{ color: COLORS.muted }}>지급</p>
            {pays.map(l => row(l))}
            <div className="flex justify-between py-1 font-heading text-sm border-t mt-1" style={{ borderColor: COLORS.light }}>
              <span>세전 합계</span><span className="font-mono">{won(result.gross)}</span>
            </div>
            <p className="font-heading text-[11px] mt-3" style={{ color: COLORS.muted }}>공제</p>
            {deducts.map(l => row(l, '-'))}
            {plus.length > 0 && <p className="font-heading text-[11px] mt-3" style={{ color: COLORS.muted }}>더하는 금액</p>}
            {plus.map(l => row(l, '+'))}
          </div>
          {result.notes?.length > 0 && (
            <div className="mt-3 rounded-xl p-3 space-y-1" style={{ background: COLORS.cardElev }}>
              {result.notes.map(n => <p key={n} className="font-body text-[11px]" style={{ color: COLORS.stone }}>{n}</p>)}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ── 시술 입력 폼 ──────────────────────────────────────
const EMPTY_ENTRY = { date: '', customer: '', pay_method: '이체', visit_type: '재', service: '', sales: '', product_name: '', product: '', discount_note: '', discount: '', route: '', keyword: '' };

export function EntryForm({ initial, month, settings, onSave, onCancel, saving }) {
  const defaultDate = inPeriod(todayStr(), month) ? todayStr() : payPeriod(month).start;
  const [f, setF] = useState({ ...EMPTY_ENTRY, date: defaultDate, ...(initial || {}) });
  const [more, setMore] = useState(!!(initial && (initial.product || initial.discount || initial.keyword)));
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));

  const submit = () => {
    if (!f.date) return toast('날짜를 입력해주세요');
    if (!f.service) return toast('시술을 골라주세요');
    if (!Number(f.sales) && !Number(f.product)) return toast('시술 금액을 입력해주세요');
    if (!inPeriod(f.date, month)) return toast(`${monthLabel(month)} 급여 기간(${periodLabel(month).split(',')[0]}) 날짜만 입력할 수 있습니다`);
    onSave({
      date: f.date, customer: f.customer.trim() || null, pay_method: f.pay_method || null, visit_type: f.visit_type || null,
      service: f.service, sales: Number(f.sales) || 0, product_name: f.product_name?.trim() || null, product: Number(f.product) || 0,
      discount_note: f.discount_note?.trim() || null, discount: Number(f.discount) || 0, route: f.route || null, keyword: f.keyword?.trim() || null,
    });
  };

  const total = (Number(f.sales) || 0) + (Number(f.product) || 0) - (Number(f.discount) || 0);

  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="날짜 *"><input type="date" value={f.date} onChange={set('date')} className={inputCls} style={inputStyle} /></Field>
        <Field label="고객명"><input value={f.customer} onChange={set('customer')} placeholder="고객명" className={inputCls} style={inputStyle} /></Field>
        <Field label="시술 *" className="col-span-2 md:col-span-1">
          <select value={f.service} onChange={set('service')} className={inputCls} style={inputStyle}>
            <option value="">시술 선택</option>
            {settings.services.map(s => <option key={s} value={s}>{s}</option>)}
            {f.service && !settings.services.includes(f.service) && <option value={f.service}>{f.service}</option>}
          </select>
        </Field>
        <Field label="시술 금액 *"><MoneyInput value={f.sales} onChange={set('sales')} /></Field>
        <Field label="결제" className="col-span-2 md:col-span-2"><Chips options={PAY_METHODS} value={f.pay_method} onChange={set('pay_method')} /></Field>
        <Field label="신규 / 재방문"><Chips options={['신', '재']} value={f.visit_type} onChange={set('visit_type')} /></Field>
        <Field label="방문 경로">
          <select value={f.route} onChange={set('route')} className={inputCls} style={inputStyle}>
            <option value="">경로</option>
            {settings.routes.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
      </div>

      {!more ? (
        <button onClick={() => setMore(true)} className="mt-3 font-body text-xs underline" style={{ color: COLORS.stone }}>할인, 점판, 키워드 입력</button>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
          <Field label="할인 금액"><MoneyInput value={f.discount} onChange={set('discount')} /></Field>
          <Field label="할인 내용"><input value={f.discount_note} onChange={set('discount_note')} placeholder="예) 지인 할인" className={inputCls} style={inputStyle} /></Field>
          <Field label="점판 금액"><MoneyInput value={f.product} onChange={set('product')} /></Field>
          <Field label="점판 제품명"><input value={f.product_name} onChange={set('product_name')} placeholder="제품명" className={inputCls} style={inputStyle} /></Field>
          <Field label="키워드" className="col-span-2"><input value={f.keyword} onChange={set('keyword')} placeholder="검색 키워드 등" className={inputCls} style={inputStyle} /></Field>
        </div>
      )}

      <div className="flex items-center justify-between mt-4 gap-2">
        <p className="font-body text-xs" style={{ color: COLORS.stone }}>총액 <b className="font-mono" style={{ color: COLORS.ink }}>{won(total)}</b></p>
        <div className="flex gap-2">
          {onCancel && <Btn tone="soft" onClick={onCancel}>취소</Btn>}
          <Btn tone="primary" onClick={submit} disabled={saving}>{saving ? '저장 중...' : initial?.id ? '고친 내용 저장' : '추가'}</Btn>
        </div>
      </div>
    </Card>
  );
}

// ── 시술 목록 (휴대폰: 카드 / PC: 표) ─────────────────
export function EntryList({ entries, editable, onEdit, onDelete, showFlags, editingId }) {
  if (!entries.length) {
    return <p className="font-body text-sm text-center py-8 rounded-2xl" style={{ background: COLORS.cardElev, color: COLORS.muted }}>입력된 시술이 없습니다</p>;
  }
  const flagOf = (e) => (showFlags ? entryFlags(e, entries) : []);
  const net = (e) => (Number(e.sales) || 0) + (Number(e.product) || 0) - (Number(e.discount) || 0);
  return (
    <>
      <div className="md:hidden space-y-2">
        {entries.map(e => {
          const flags = flagOf(e);
          return (
            <div key={e.id} className="rounded-2xl p-3" style={{ background: COLORS.card, border: `1px solid ${editingId === e.id ? COLORS.primary : flags.length ? '#F0B27A' : COLORS.light}` }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-heading text-sm truncate" style={{ color: COLORS.ink }}>{e.service || '(시술 없음)'} <span className="font-body text-xs" style={{ color: COLORS.stone }}>{e.customer || ''}</span></p>
                  <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.muted }}>
                    {e.date?.slice(5).replace('-', '/')} / {e.pay_method || '-'} / {e.visit_type || '-'}{e.route ? ' / ' + e.route : ''}
                  </p>
                  {(e.discount > 0 || e.product > 0) && (
                    <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.stone }}>
                      {e.discount > 0 && `할인 -${won(e.discount)}${e.discount_note ? ' (' + e.discount_note + ')' : ''} `}
                      {e.product > 0 && `점판 ${won(e.product)}${e.product_name ? ' (' + e.product_name + ')' : ''}`}
                    </p>
                  )}
                  {flags.length > 0 && <p className="font-body text-[11px] mt-1" style={{ color: '#D35400' }}>확인 필요: {flags.join(', ')}</p>}
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-sm font-bold" style={{ color: COLORS.ink }}>{won(net(e))}</p>
                  {editable && (
                    <div className="flex gap-1 justify-end mt-1">
                      <button onClick={() => onEdit(e)} className="w-7 h-7 rounded-full flex items-center justify-center" style={{ background: COLORS.cardElev }}><Pencil size={12} /></button>
                      <button onClick={() => onDelete(e)} className="w-7 h-7 rounded-full flex items-center justify-center" style={{ background: COLORS.cardElev }}><Trash2 size={12} /></button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden md:block rounded-2xl overflow-x-auto" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
        <table className="w-full font-body text-xs">
          <thead>
            <tr style={{ background: COLORS.cardElev, color: COLORS.stone }}>
              {['날짜', '고객', '시술', '결제', '신/재', '시술금액', '할인', '점판', '총액', '경로', '키워드', ...(showFlags ? ['확인'] : []), ...(editable ? [''] : [])].map((h, i) => (
                <th key={i} className="px-3 py-2 text-left font-heading whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map(e => {
              const flags = flagOf(e);
              return (
                <tr key={e.id} className="border-t" style={{ borderColor: COLORS.light, background: editingId === e.id ? COLORS.peach : flags.length ? '#FFF6EE' : 'transparent' }}>
                  <td className="px-3 py-2 whitespace-nowrap">{e.date?.slice(5).replace('-', '/')}</td>
                  <td className="px-3 py-2">{e.customer}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{e.service}</td>
                  <td className="px-3 py-2">{e.pay_method}</td>
                  <td className="px-3 py-2">{e.visit_type}</td>
                  <td className="px-3 py-2 text-right font-mono">{won(e.sales)}</td>
                  <td className="px-3 py-2 text-right font-mono" title={e.discount_note || ''}>{e.discount ? '-' + won(e.discount) : ''}</td>
                  <td className="px-3 py-2 text-right font-mono" title={e.product_name || ''}>{e.product ? won(e.product) : ''}</td>
                  <td className="px-3 py-2 text-right font-mono font-bold">{won(net(e))}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{e.route}</td>
                  <td className="px-3 py-2">{e.keyword}</td>
                  {showFlags && <td className="px-3 py-2 whitespace-nowrap" style={{ color: '#D35400' }}>{flags.join(', ')}</td>}
                  {editable && (
                    <td className="px-2 py-2 whitespace-nowrap">
                      <button onClick={() => onEdit(e)} className="p-1.5"><Pencil size={13} /></button>
                      <button onClick={() => onDelete(e)} className="p-1.5"><Trash2 size={13} /></button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── 업무비 / 추가 보너스 / 공제 ───────────────────────
const EXTRA_LABEL = {
  expense: { title: '업무비', placeholder: '사용처 (예: 쿠팡 화장지)' },
  bonus: { title: '추가 보너스', placeholder: '예) 원데이클래스, 수강생 소개비' },
  deduction: { title: '공제', placeholder: '예) 가불 정산' },
};

export function ExtrasEditor({ kind, items, editable, month, onAdd, onDelete, title }) {
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ date: '', description: '', amount: '' });
  const meta = EXTRA_LABEL[kind];
  const list = items.filter(x => x.kind === kind);
  const save = async () => {
    if (!Number(f.amount)) return toast('금액을 입력해주세요');
    const ok = await onAdd({ kind, date: f.date || null, description: f.description.trim() || null, amount: Number(f.amount) });
    if (ok !== false) { setF({ date: '', description: '', amount: '' }); setAdding(false); }
  };
  return (
    <div>
      <SectionTitle right={<span className="font-mono text-xs" style={{ color: COLORS.stone }}>합계 {won(sumBy(list, 'amount'))}</span>}>{title || meta.title}</SectionTitle>
      <div className="space-y-1.5">
        {list.map(x => (
          <div key={x.id} className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
            <div className="min-w-0">
              <p className="font-body text-sm truncate" style={{ color: COLORS.ink }}>{x.description || '(내용 없음)'}</p>
              {x.date && <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>{x.date}</p>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="font-mono text-sm">{won(x.amount)}</span>
              {editable && <button onClick={() => onDelete(x)} className="p-1.5"><Trash2 size={13} /></button>}
            </div>
          </div>
        ))}
        {editable && (adding ? (
          <div className="rounded-xl p-3 grid grid-cols-2 md:grid-cols-4 gap-2" style={{ background: COLORS.card, border: `1px solid ${COLORS.primary}` }}>
            <input type="date" value={f.date} min={payPeriod(month).start} max={payPeriod(month).end} onChange={e => setF(x => ({ ...x, date: e.target.value }))} className={inputCls} style={inputStyle} />
            <input type="number" inputMode="numeric" value={f.amount} placeholder="금액" onChange={e => setF(x => ({ ...x, amount: e.target.value }))} className={inputCls + ' text-right'} style={inputStyle} />
            <input value={f.description} placeholder={meta.placeholder} onChange={e => setF(x => ({ ...x, description: e.target.value }))} className={inputCls + ' col-span-2'} style={inputStyle} />
            <div className="col-span-2 md:col-span-4 flex justify-end gap-2">
              <Btn small tone="soft" onClick={() => setAdding(false)}>취소</Btn>
              <Btn small tone="primary" onClick={save}>추가</Btn>
            </div>
          </div>
        ) : (
          <button onClick={() => setAdding(true)} className="w-full rounded-xl py-2 font-body text-xs flex items-center justify-center gap-1" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
            <Plus size={13} /> {meta.title} 추가
          </button>
        ))}
        {!editable && !list.length && <p className="font-body text-xs" style={{ color: COLORS.muted }}>없음</p>}
      </div>
    </div>
  );
}

// 목표 대비 진행 (프리랜서)
export function GoalProgress({ result, goal, editable, onGoal }) {
  const [val, setVal] = useState(goal ? Math.round(goal / 10000) : '');
  useEffect(() => { setVal(goal ? Math.round(goal / 10000) : ''); }, [goal]);
  const pct = goal ? Math.round(result.sales / goal * 1000) / 10 : 0;
  const next = result.incentiveInfo?.next;
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <p className="font-heading text-sm">이번 달 목표</p>
        <div className="flex items-center gap-1">
          <input type="number" inputMode="numeric" value={val} disabled={!editable} placeholder="0"
            onChange={e => setVal(e.target.value)} onBlur={() => onGoal(val === '' ? null : Number(val) * 10000)}
            className="w-20 rounded-lg px-2 py-1 text-right font-mono text-sm focus:outline-none" style={inputStyle} />
          <span className="font-body text-xs" style={{ color: COLORS.stone }}>만원</span>
        </div>
      </div>
      <div className="h-2.5 rounded-full mt-3 overflow-hidden" style={{ background: COLORS.cardElev }}>
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, pct)}%`, background: pct >= 100 ? COLORS.ink : COLORS.primary }} />
      </div>
      <p className="font-body text-xs mt-2" style={{ color: COLORS.stone }}>
        {goal ? <>현재 <b>{man(result.sales)}</b> / 목표 {man(goal)} ({pct}%)</> : '목표를 입력하면 진행률이 표시됩니다.'}
      </p>
      {next && <p className="font-body text-xs mt-1" style={{ color: COLORS.primary }}>{next.rate}% 구간까지 {won(next.need)} 남았습니다.</p>}
    </Card>
  );
}

// =============================================================
// 💰 PayrollPage — /salary
//   원장님(admin) → 급여 관리 / 직원으로 연결된 계정 → 내 급여 / 그 외 → 안내
// =============================================================
export function PayrollPage({ user }) {
  if (user?.role === 'admin') {
    return <Suspense fallback={<Loading />}><AdminPayroll user={user} /></Suspense>;
  }
  return <MyPayroll user={user} />;
}

function MyPayroll({ user }) {
  const [employee, setEmployee] = useState(undefined);
  const [settings, setSettings] = useState(null);
  const [month, setMonth] = useState(currentPayMonth());
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [editing, setEditing] = useState(null);   // null 닫힘 / {} 새로 / entry 고치기
  const [saving, setSaving] = useState(false);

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
    supabase.from('payroll_months').select('month,status,result').eq('employee_id', employee.id).order('month', { ascending: false }).limit(24)
      .then(({ data: rows }) => setHistory(rows || []));
  }, [employee, data?.monthRow?.status]);

  if (employee === undefined || !settings) return <Loading />;

  if (!employee) {
    return (
      <>
        <PageIntro ko="내 급여" en="Payroll" />
        <div className="px-5">
          <Card>
            <p className="font-body text-sm leading-relaxed" style={{ color: COLORS.ink }}>
              아직 급여 직원으로 연결되지 않은 계정입니다. 원장님께 아래 아이디로 연결을 요청하시면 이 화면에서 급여를 입력하고 명세서를 확인할 수 있습니다.
            </p>
            <p className="font-mono text-sm mt-3 p-3 rounded-xl" style={{ background: COLORS.cardElev }}>{user.username || user.email || user.name}</p>
          </Card>
        </div>
      </>
    );
  }

  const monthRow = data?.monthRow;
  const status = monthRow?.status || 'draft';
  const editable = employee.status === 'active' && status === 'draft';
  const isFreelancer = employee.employment_type === 'freelancer';
  const result = data && (status === 'confirmed' && monthRow?.result
    ? monthRow.result
    : calcPay({ employee, month, entries: data.entries, extras: data.extras, settings, override: monthRow?.tax_override }));

  const saveEntry = async (values) => {
    setSaving(true);
    const req = editing?.id
      ? supabase.from('payroll_entries').update({ ...values, updated_at: new Date().toISOString() }).eq('id', editing.id)
      : supabase.from('payroll_entries').insert({ ...values, employee_id: employee.id, month, created_by: user.id });
    const { error } = await req;
    setSaving(false);
    if (error) return toast('저장 실패: ' + error.message);
    toast(editing?.id ? '수정했습니다' : '추가했습니다');
    setEditing(editing?.id ? null : {});   // 새로 추가했으면 다음 건을 바로 입력할 수 있게 폼을 비워서 연다
    reload();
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
    if (!(await confirmDialog(`${monthLabel(month)} 급여를 원장님께 제출합니다. 제출하면 원장님이 돌려보내기 전까지 고칠 수 없습니다.`, { confirmText: '제출' }))) return;
    if (await saveMonth({ status: 'submitted', submitted_at: new Date().toISOString(), return_note: null })) {
      toast('제출했습니다');
      notifyOwner('급여 제출', `${employee.name}님이 ${monthLabel(month)} 급여를 제출했습니다.`);
    }
  };

  return (
    <>
      <PageIntro ko="내 급여" en="Payroll" />
      <div className="px-5 pb-10" style={{ wordBreak: 'keep-all' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-heading text-base">{employee.name} {employee.title && <span className="font-body text-xs" style={{ color: COLORS.stone }}>{employee.title}</span>}</p>
            <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{TYPE_LABEL[employee.employment_type]}{employee.status === 'resigned' ? ' / 퇴사' : ''}</p>
          </div>
          <MonthNav month={month} onChange={setMonth} />
        </div>

        {!data ? <Loading /> : (
          <div className="md:grid md:grid-cols-[1fr_340px] md:gap-6 mt-4">
            <div className="min-w-0">
              {status === 'draft' && monthRow?.return_note && (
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
                if (month === prev || !editable || !hiredBefore || (prevRow && prevRow.status !== 'draft')) return null;
                return (
                  <button onClick={() => setMonth(prev)} className="w-full text-left rounded-2xl p-3 mb-3 font-body text-xs" style={{ background: COLORS.peach, color: COLORS.ink, border: `1px solid ${COLORS.primary}` }}>
                    {monthLabel(prev)} 급여({periodLabel(prev).split(',')[0]})를 아직 제출하지 않았습니다. 눌러서 확인하고 제출해주세요.
                  </button>
                );
              })()}
              {status !== 'draft' && (
                <div className="rounded-2xl p-3 mb-3 font-body text-xs" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
                  {status === 'submitted' ? '제출한 달입니다. 원장님 확인을 기다리고 있습니다. 고칠 내용이 있으면 원장님께 돌려보내기를 요청해주세요.' : '확정된 달입니다. 아래 명세서를 확인해주세요.'}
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
                        saving={saving} onSave={saveEntry} onCancel={() => setEditing(null)} />
                    </div>
                  )}
                  <EntryList entries={data.entries} editable={editable} onEdit={setEditing} onDelete={deleteEntry} editingId={editing?.id} />
                </>
              )}

              <ExtrasEditor kind="expense" items={data.extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />
              {isFreelancer && <ExtrasEditor kind="bonus" items={data.extras} editable={editable} month={month} onAdd={addExtra} onDelete={deleteExtra} />}
              {!isFreelancer && data.extras.some(x => x.kind === 'bonus') && (
                <ExtrasEditor kind="bonus" title="성과급, 수당" items={data.extras} editable={false} month={month} />
              )}
            </div>

            <div className="mt-6 md:mt-0 space-y-3 md:sticky md:top-4 self-start">
              {isFreelancer && status !== 'confirmed' && <GoalProgress result={result} goal={monthRow?.goal} editable={editable} onGoal={(g) => saveMonth({ goal: g })} />}
              <PayslipCard employee={employee} result={result} month={month} status={status} />
              {status === 'confirmed' && <Btn tone="soft" className="w-full" onClick={() => printPayslip(employee, result, month)}><Printer size={14} /> 명세서 인쇄, PDF 저장</Btn>}
              {editable && <Btn tone="primary" className="w-full" onClick={submit}><Send size={14} /> {monthLabel(month)} 원장님께 제출</Btn>}

              {history.length > 0 && (
                <Card>
                  <p className="font-heading text-sm mb-2">지난 급여</p>
                  {history.map(h => (
                    <button key={h.month} onClick={() => setMonth(h.month)} className="w-full flex items-center justify-between py-1.5 font-body text-xs">
                      <span style={{ color: h.month === month ? COLORS.primary : COLORS.ink }}>{monthLabel(h.month)}</span>
                      <span className="flex items-center gap-2">
                        {h.result && <span className="font-mono">{won(h.result.net)}</span>}
                        <StatusBadge status={h.status} />
                      </span>
                    </button>
                  ))}
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

