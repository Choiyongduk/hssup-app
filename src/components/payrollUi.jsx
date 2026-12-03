import { useState, useEffect, useRef } from 'react';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { useDraft } from '../hooks';
import {
  PAY_METHODS, STATUS_LABEL, TYPE_LABEL, termsFor, won, man, shiftMonth, monthLabel, todayStr, entryFlags, entryTotal, sumBy,
  inPeriod, payPeriod, periodLabel, employeeNo,
} from '../lib/payroll';
import { uploadPayrollFile, openPayrollFile } from '../lib/payrollData';
import { ChevronLeft, ChevronRight, Loader2, Plus, Trash2, Pencil, Paperclip } from 'lucide-react';

// =============================================================
// 💰 급여 — 공용 화면 부품 (직원 화면, 원장님 화면, 근무와 서류 화면이 같이 쓴다)
// =============================================================
export const inputStyle = { background: COLORS.cardElev, color: COLORS.ink, border: `1px solid ${COLORS.light}` };
export const inputCls = 'w-full rounded-xl px-3 py-2.5 font-body text-sm focus:outline-none';

export function Card({ children, className = '', style = {} }) {
  return <div className={`rounded-2xl p-4 ${className}`} style={{ background: COLORS.card, border: `1px solid ${COLORS.light}`, ...style }}>{children}</div>;
}

export function SectionTitle({ children, right }) {
  return (
    <div className="flex items-center justify-between gap-2 mt-6 mb-2">
      <h2 className="font-heading text-base" style={{ color: COLORS.ink }}>{children}</h2>
      {right}
    </div>
  );
}

export function StatusBadge({ status }) {
  const s = STATUS_LABEL[status || 'draft'] || STATUS_LABEL.draft;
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

// 파일 고르기 버튼 (숨긴 input 을 감싼다)
export function FilePick({ accept = 'image/*,application/pdf', onPick, children, small = true, tone = 'soft', disabled }) {
  const tones = { soft: { background: COLORS.cardElev, color: COLORS.ink }, ink: { background: COLORS.ink, color: COLORS.white }, primary: { background: COLORS.primary, color: COLORS.white } };
  return (
    <label className={`rounded-xl ${small ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'} font-heading inline-flex items-center justify-center gap-1.5 cursor-pointer`} style={{ ...tones[tone], opacity: disabled ? 0.5 : 1 }}>
      <input type="file" accept={accept} className="hidden" disabled={disabled}
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f); }} />
      {children}
    </label>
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

export function Check2({ checked, onChange, children }) {
  return (
    <label className="flex items-center gap-2 py-1 font-body text-xs cursor-pointer">
      <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

// ── 명세서 (임금명세서 기재 사항: 식별 정보, 지급일, 항목별 금액과 계산 방법, 공제 합계, 근로일수) ──
export function PayslipCard({ employee, result, month, status, monthRow, compact, showViewed }) {
  if (!result) return null;
  const pays = result.lines.filter(l => l.kind === 'pay');
  const deducts = result.lines.filter(l => l.kind === 'deduct');
  const plus = result.lines.filter(l => l.kind === 'plus');
  const deductTotal = deducts.reduce((s, l) => s + l.amount, 0);
  const att = result.attendance;
  const final = status === 'confirmed' || status === 'paid';
  const row = (l, sign = '') => (
    <div key={l.label} className="py-1">
      <div className="flex justify-between font-body text-sm">
        <span style={{ color: COLORS.stone }}>{l.label}</span>
        <span className="font-mono" style={{ color: l.kind === 'deduct' ? '#C0392B' : COLORS.ink }}>{sign}{won(l.amount)}</span>
      </div>
      {l.calc && <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>{l.calc}</p>}
    </div>
  );
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-heading text-sm" style={{ color: COLORS.ink }}>{monthLabel(month)} {final ? termsFor(employee).slip : termsFor(employee).expected}</p>
          <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{employee.name} / {employeeNo(employee)} / {TYPE_LABEL[employee.employment_type]}</p>
          <p className="font-body text-[11px]" style={{ color: COLORS.muted }}>{periodLabel(month).split(',')[0]}, 지급일 {monthRow?.paid_at || result.payDay || payPeriod(month).payDay}</p>
        </div>
        <StatusBadge status={status} />
      </div>
      <div className="rounded-xl p-4 mt-3 text-center" style={{ background: COLORS.ink }}>
        <p className="font-body text-[11px]" style={{ color: COLORS.white, opacity: 0.7 }}>{termsFor(employee).net}</p>
        <p className="font-display text-3xl mt-1" style={{ color: COLORS.white }}>{won(result.net)}</p>
      </div>
      {!compact && (
        <>
          {att && employee.employment_type === 'regular' && (
            <p className="font-body text-[11px] mt-3 rounded-lg px-3 py-2" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
              근로일수 {att.workedDays}일 / 소정 {att.scheduled}일, 근로시간 {att.workHours}시간{att.overtimeHours ? ` (추가근무 ${att.overtimeHours}시간)` : ''}
              {att.leaveDays ? `, 휴가 ${att.leaveDays}일` : ''}
            </p>
          )}
          <div className="mt-3">
            <p className="font-heading text-[11px] mt-2" style={{ color: COLORS.muted }}>지급</p>
            {pays.map(l => row(l))}
            <div className="flex justify-between py-1 font-heading text-sm border-t mt-1" style={{ borderColor: COLORS.light }}>
              <span>지급 합계</span><span className="font-mono">{won(result.gross)}</span>
            </div>
            <p className="font-heading text-[11px] mt-3" style={{ color: COLORS.muted }}>공제</p>
            {deducts.map(l => row(l, '-'))}
            <div className="flex justify-between py-1 font-heading text-sm border-t mt-1" style={{ borderColor: COLORS.light }}>
              <span>공제 합계</span><span className="font-mono" style={{ color: '#C0392B' }}>-{won(deductTotal)}</span>
            </div>
            {plus.length > 0 && <p className="font-heading text-[11px] mt-3" style={{ color: COLORS.muted }}>더하는 금액</p>}
            {plus.map(l => row(l, '+'))}
          </div>
          {result.notes?.length > 0 && (
            <div className="mt-3 rounded-xl p-3 space-y-1" style={{ background: COLORS.cardElev }}>
              {result.notes.map(n => <p key={n} className="font-body text-[11px]" style={{ color: COLORS.stone }}>{n}</p>)}
            </div>
          )}
          {monthRow?.paid_at && <p className="font-body text-[11px] mt-2" style={{ color: COLORS.stone }}>지급 완료 {monthRow.paid_at}{monthRow.paid_method ? ` (${monthRow.paid_method})` : ''}</p>}
          {showViewed && final && (
            <p className="font-body text-[11px] mt-1" style={{ color: monthRow?.viewed_at ? COLORS.stone : '#D35400' }}>
              {monthRow?.viewed_at ? `열람 ${new Date(monthRow.viewed_at).toLocaleString('ko-KR')}` : `아직 ${termsFor(employee).slip}를 열어보지 않았습니다`}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

// ── 시술 입력 폼 ──────────────────────────────────────
//   새로 입력할 때는 쓰던 내용을 임시저장한다 (앱이 닫혀도 남는다). 고칠 때는 저장하지 않는다.
const EMPTY_ENTRY = { date: '', customer: '', pay_method: '이체', visit_type: '재', service: '', sales: '', product_name: '', product: '', discount_note: '', discount: '', route: '', keyword: '', cash_receipt: false, cash_handed: false };

export function EntryForm(props) {
  return props.initial?.id ? <EditEntryForm {...props} /> : <NewEntryForm {...props} />;
}
function NewEntryForm({ month, draftKey, ...rest }) {
  const defaultDate = inPeriod(todayStr(), month) ? todayStr() : payPeriod(month).start;
  const [f, setF, clearDraft] = useDraft(draftKey || `payroll_entry_${month}`, { ...EMPTY_ENTRY, date: defaultDate }, ['date', 'pay_method', 'visit_type']);
  return <EntryFormBody f={f} setF={setF} month={month} onDone={clearDraft} {...rest} />;
}
function EditEntryForm({ initial, month, ...rest }) {
  const [f, setF] = useState({ ...EMPTY_ENTRY, ...initial });
  return <EntryFormBody f={f} setF={setF} month={month} isEdit {...rest} />;
}

function EntryFormBody({ f, setF, month, settings, onSave, onCancel, saving, isEdit, onDone }) {
  const [more, setMore] = useState(!!(f.product || f.discount || f.keyword));
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const cash = f.pay_method === '현금';
  const total = (Number(f.sales) || 0) + (Number(f.product) || 0) - (Number(f.discount) || 0);

  const submit = async () => {
    if (!f.date) return toast('날짜를 입력해주세요');
    if (!f.service) return toast('시술을 골라주세요');
    if (!Number(f.sales) && !Number(f.product)) return toast('시술 금액을 입력해주세요');
    if (!inPeriod(f.date, month)) return toast(`${monthLabel(month)} 급여 기간(${periodLabel(month).split(',')[0]}) 날짜만 입력할 수 있습니다`);
    const ok = await onSave({
      date: f.date, customer: (f.customer || '').trim() || null, pay_method: f.pay_method || null, visit_type: f.visit_type || null,
      service: f.service, sales: Number(f.sales) || 0, product_name: f.product_name?.trim() || null, product: Number(f.product) || 0,
      discount_note: f.discount_note?.trim() || null, discount: Number(f.discount) || 0, route: f.route || null, keyword: f.keyword?.trim() || null,
      cash_receipt: cash ? !!f.cash_receipt : null, cash_handed: cash ? !!f.cash_handed : false,
    });
    if (ok !== false && onDone) onDone();
  };

  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="날짜 *"><input type="date" value={f.date} min={payPeriod(month).start} max={payPeriod(month).end} onChange={set('date')} className={inputCls} style={inputStyle} /></Field>
        <Field label="고객명"><input value={f.customer || ''} onChange={set('customer')} placeholder="고객명" className={inputCls} style={inputStyle} /></Field>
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
          <select value={f.route || ''} onChange={set('route')} className={inputCls} style={inputStyle}>
            <option value="">경로</option>
            {settings.routes.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
      </div>

      {cash && (
        <div className="flex flex-wrap gap-x-5 mt-2 rounded-xl px-3 py-1" style={{ background: COLORS.cardElev }}>
          <Check2 checked={f.cash_handed} onChange={set('cash_handed')}>원장님께 현금 전달함</Check2>
          <Check2 checked={f.cash_receipt} onChange={set('cash_receipt')}>현금영수증 발행{total >= 100000 ? ' (10만 원 이상)' : ''}</Check2>
        </div>
      )}

      {!more ? (
        <button onClick={() => setMore(true)} className="mt-3 font-body text-xs underline" style={{ color: COLORS.stone }}>할인, 점판, 키워드 입력</button>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
          <Field label="할인 금액"><MoneyInput value={f.discount} onChange={set('discount')} /></Field>
          <Field label="할인 내용"><input value={f.discount_note || ''} onChange={set('discount_note')} placeholder="예) 지인 할인" className={inputCls} style={inputStyle} /></Field>
          <Field label="점판 금액"><MoneyInput value={f.product} onChange={set('product')} /></Field>
          <Field label="점판 제품명"><input value={f.product_name || ''} onChange={set('product_name')} placeholder="제품명" className={inputCls} style={inputStyle} /></Field>
          <Field label="키워드" className="col-span-2"><input value={f.keyword || ''} onChange={set('keyword')} placeholder="검색 키워드 등" className={inputCls} style={inputStyle} /></Field>
        </div>
      )}

      <div className="flex items-center justify-between mt-4 gap-2">
        <p className="font-body text-xs" style={{ color: COLORS.stone }}>총액 <b className="font-mono" style={{ color: COLORS.ink }}>{won(total)}</b>{!isEdit && <span style={{ color: COLORS.muted }}> (쓰던 내용은 자동 저장)</span>}</p>
        <div className="flex gap-2">
          {onCancel && <Btn tone="soft" onClick={onCancel}>취소</Btn>}
          <Btn tone="primary" onClick={submit} disabled={saving}>{saving ? '저장 중...' : isEdit ? '고친 내용 저장' : '추가'}</Btn>
        </div>
      </div>
    </Card>
  );
}

// ── 시술 목록 (휴대폰: 카드 / PC: 표) ─────────────────
const CashTag = ({ e }) => (e.pay_method !== '현금' ? null : (
  <span className="font-body text-[10px] px-1.5 py-0.5 rounded ml-1 whitespace-nowrap" style={{ background: e.cash_handed ? COLORS.cardElev : '#FFF0E3', color: e.cash_handed ? COLORS.stone : '#D35400' }}>
    {e.cash_handed ? '전달' : '미전달'}{e.cash_receipt ? ', 영수증' : ''}
  </span>
));

export function EntryList({ entries, editable, onEdit, onDelete, showFlags, editingId, onToggleCash }) {
  if (!entries.length) {
    return <p className="font-body text-sm text-center py-8 rounded-2xl" style={{ background: COLORS.cardElev, color: COLORS.muted }}>입력된 시술이 없습니다</p>;
  }
  const flagOf = (e) => (showFlags ? entryFlags(e, entries) : []);
  const cashBtn = (e) => onToggleCash && e.pay_method === '현금' && (
    <button onClick={() => onToggleCash(e)} className="font-body text-[10px] underline ml-1" style={{ color: COLORS.stone }}>{e.cash_handed ? '전달 취소' : '전달 확인'}</button>
  );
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
                    {e.date?.slice(5).replace('-', '/')} / {e.pay_method || '-'}<CashTag e={e} />{cashBtn(e)} / {e.visit_type || '-'}{e.route ? ' / ' + e.route : ''}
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
                  <p className="font-mono text-sm font-bold" style={{ color: COLORS.ink }}>{won(entryTotal(e))}</p>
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
                <th key={i} className="px-2 py-2 text-left font-heading whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map(e => {
              const flags = flagOf(e);
              return (
                <tr key={e.id} className="border-t" style={{ borderColor: COLORS.light, background: editingId === e.id ? COLORS.peach : flags.length ? '#FFF6EE' : 'transparent' }}>
                  <td className="px-2 py-2 whitespace-nowrap">{e.date?.slice(5).replace('-', '/')}</td>
                  <td className="px-2 py-2">{e.customer}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{e.service}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{e.pay_method}<CashTag e={e} />{cashBtn(e)}</td>
                  <td className="px-2 py-2">{e.visit_type}</td>
                  <td className="px-2 py-2 text-right font-mono whitespace-nowrap">{won(e.sales)}</td>
                  <td className="px-2 py-2 text-right font-mono whitespace-nowrap" title={e.discount_note || ''}>{e.discount ? '-' + won(e.discount) : ''}</td>
                  <td className="px-2 py-2 text-right font-mono whitespace-nowrap" title={e.product_name || ''}>{e.product ? won(e.product) : ''}</td>
                  <td className="px-2 py-2 text-right font-mono font-bold whitespace-nowrap">{won(entryTotal(e))}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{e.route}</td>
                  <td className="px-2 py-2">{e.keyword}</td>
                  {showFlags && <td className="px-2 py-2 whitespace-nowrap" style={{ color: '#D35400' }}>{flags.join(', ')}</td>}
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

// ── 업무비 / 추가 보너스 / 공제 (업무비는 영수증 사진을 붙일 수 있다) ──
export const EXTRA_LABEL = {
  expense: { title: '업무비', placeholder: '사용처 (예: 쿠팡 화장지)' },
  bonus: { title: '추가 보너스', placeholder: '예) 원데이클래스, 수강생 소개비' },
  deduction: { title: '공제', placeholder: '예) 가불 정산' },
};

export function ExtrasEditor({ kind, items, editable, month, onAdd, onDelete, title, receiptFolder }) {
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ date: '', description: '', amount: '' });
  const [photo, setPhoto] = useState(null);
  const [saving, setSaving] = useState(false);
  const meta = EXTRA_LABEL[kind];
  const list = items.filter(x => x.kind === kind);
  const canReceipt = kind === 'expense' && receiptFolder;
  const save = async () => {
    if (!Number(f.amount)) return toast('금액을 입력해주세요');
    setSaving(true);
    try {
      const receipt_path = photo ? (await uploadPayrollFile(receiptFolder, photo)).path : null;
      const ok = await onAdd({ kind, date: f.date || null, description: f.description.trim() || null, amount: Number(f.amount), ...(receipt_path ? { receipt_path } : {}) });
      if (ok !== false) { setF({ date: '', description: '', amount: '' }); setPhoto(null); setAdding(false); }
    } catch (e) {
      toast('영수증을 올리지 못했습니다: ' + e.message);
    }
    setSaving(false);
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
              {x.receipt_path && <button onClick={() => openPayrollFile(x.receipt_path)} className="p-1.5" title="영수증 보기"><Paperclip size={13} /></button>}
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
            <div className="col-span-2 md:col-span-4 flex items-center justify-between gap-2">
              {canReceipt ? (
                <FilePick accept="image/*,application/pdf" onPick={setPhoto}><Paperclip size={12} /> {photo ? photo.name.slice(0, 18) : '영수증 사진'}</FilePick>
              ) : <span />}
              <div className="flex gap-2">
                <Btn small tone="soft" onClick={() => { setAdding(false); setPhoto(null); }}>취소</Btn>
                <Btn small tone="primary" onClick={save} disabled={saving}>{saving ? '저장 중...' : '추가'}</Btn>
              </div>
            </div>
          </div>
        ) : (
          <button onClick={() => setAdding(true)} className="w-full rounded-xl py-2 font-body text-xs flex items-center justify-center gap-1" style={{ background: COLORS.cardElev, color: COLORS.stone }}>
            <Plus size={13} /> {(title || meta.title).split(',')[0]} 추가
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
  const pctDone = goal ? Math.round(result.sales / goal * 1000) / 10 : 0;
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
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, pctDone)}%`, background: pctDone >= 100 ? COLORS.ink : COLORS.primary }} />
      </div>
      <p className="font-body text-xs mt-2" style={{ color: COLORS.stone }}>
        {goal ? <>현재 <b>{man(result.sales)}</b> / 목표 {man(goal)} ({pctDone}%)</> : '목표를 입력하면 진행률이 표시됩니다.'}
      </p>
      {next && <p className="font-body text-xs mt-1" style={{ color: COLORS.primary }}>{next.rate}% 구간까지 {won(next.need)} 남았습니다.</p>}
    </Card>
  );
}


// ── 월별 막대그래프 (한 가지 값만. 막대를 누르면 그 달 금액) ──
export function MonthlyBars({ title, data, format = won, note }) {
  const [sel, setSel] = useState(data.length - 1);
  const max = Math.max(1, ...data.map(d => d.value));
  const cur = data[sel] || data[data.length - 1];
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-heading text-sm">{title}</p>
        <p className="font-body text-xs" style={{ color: COLORS.stone }}>{monthLabel(cur.month)} <b className="font-mono" style={{ color: COLORS.ink }}>{won(cur.value)}</b></p>
      </div>
      <p className="font-body text-[10px] mt-0.5" style={{ color: COLORS.muted }}>가장 높은 달 {format(max)}</p>
      <div className="flex items-end gap-0.5 h-32 mt-2 border-b" style={{ borderColor: COLORS.border }} role="img" aria-label={`${title}: ` + data.map(d => `${monthLabel(d.month)} ${won(d.value)}`).join(', ')}>
        {data.map((d, i) => (
          <button key={d.month} onClick={() => setSel(i)} onMouseEnter={() => setSel(i)} className="flex-1 h-full flex items-end justify-center" title={`${monthLabel(d.month)} ${won(d.value)}`}>
            <span className="block transition-all" style={{ width: '62%', maxWidth: 18, height: d.value ? `${Math.max(3, d.value / max * 100)}%` : 0, background: COLORS.primary, opacity: i === sel ? 1 : 0.4, borderRadius: '4px 4px 0 0' }} />
          </button>
        ))}
      </div>
      <div className="flex gap-0.5 mt-1">
        {data.map((d, i) => <span key={d.month} className="flex-1 text-center font-mono text-[9px]" style={{ color: i === sel ? COLORS.ink : COLORS.muted }}>{Number(d.month.slice(5))}</span>)}
      </div>
      {note && <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>{note}</p>}
    </Card>
  );
}

// ── 서명 (손가락, 마우스로 그리거나 서명 이미지 올리기 → 작은 PNG) ──
export function SignaturePad({ value, onSave, onCancel }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const c = ref.current, ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
  }, []);
  const pos = (e) => { const r = ref.current.getBoundingClientRect(); return [(e.clientX - r.left) * ref.current.width / r.width, (e.clientY - r.top) * ref.current.height / r.height]; };
  const down = (e) => { e.preventDefault(); ref.current.setPointerCapture(e.pointerId); drawing.current = true; const ctx = ref.current.getContext('2d'); ctx.beginPath(); ctx.moveTo(...pos(e)); };
  const move = (e) => { if (!drawing.current) return; const ctx = ref.current.getContext('2d'); ctx.lineTo(...pos(e)); ctx.stroke(); setDirty(true); };
  const up = () => { drawing.current = false; };
  const clear = () => { const c = ref.current, ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); setDirty(false); };
  const fromImage = (file) => {
    const img = new Image();
    img.onload = () => {
      const c = ref.current, ctx = c.getContext('2d');
      clear();
      const k = Math.min(c.width / img.width, c.height / img.height);
      ctx.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
      setDirty(true);
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  };
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <p className="font-heading text-sm">결재 서명</p>
      <p className="font-body text-[11px] mt-0.5" style={{ color: COLORS.muted }}>아래 칸에 서명하거나 서명 이미지를 올리세요. 결재 문서에 이 서명이 찍힙니다.</p>
      {value && !dirty && <img src={value} alt="지금 서명" className="mt-2 h-12 rounded border" style={{ borderColor: COLORS.light }} />}
      <canvas ref={ref} width={600} height={200} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="w-full mt-2 rounded-xl" style={{ border: `1px dashed ${COLORS.border}`, touchAction: 'none', aspectRatio: '3 / 1', background: '#fff' }} />
      <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
        <div className="flex gap-2">
          <Btn small tone="soft" onClick={clear}>지우기</Btn>
          <FilePick accept="image/*" onPick={fromImage}>이미지 올리기</FilePick>
        </div>
        <div className="flex gap-2">
          {onCancel && <Btn small tone="soft" onClick={onCancel}>닫기</Btn>}
          <Btn small tone="primary" disabled={!dirty} onClick={() => onSave(ref.current.toDataURL('image/png'))}>서명 저장</Btn>
        </div>
      </div>
    </Card>
  );
}
