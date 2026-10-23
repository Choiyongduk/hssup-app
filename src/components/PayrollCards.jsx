import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { won, man, monthLabel, thisMonth, currentPayMonth, payPeriod, dDay, calcPay, monthStatus } from '../lib/payroll';
import { loadSettings, fetchMonth } from '../lib/payrollData';
import { Wallet, ChevronRight } from 'lucide-react';

// =============================================================
// 💰 홈 화면 급여 카드 (급여 화면을 열지 않아도 이번 달 상황이 보이게)
//   MyPayCard: 급여 직원으로 연결된 계정 (홈, 운영진 대시보드)
//   PayrollDashCard: 원장님 대시보드 — 이번 달 마감, 지급 현황
//   둘 다 따로 불러오는 조각(lazy)이라 급여와 상관없는 회원은 거의 영향이 없다.
// =============================================================
const shell = (onClick, children) => (
  <section className="px-5 pt-4">
    <button onClick={onClick} className="w-full text-left rounded-2xl p-4 transition-transform active:scale-[0.99]" style={{ background: COLORS.ink, color: COLORS.white }}>
      {children}
    </button>
  </section>
);
const dLabel = (d) => (d > 0 ? `D-${d}` : d === 0 ? '오늘' : `${-d}일 지남`);

export function MyPayCard({ setCurrentPage }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: emp, error } = await supabase.from('payroll_employees').select('*').eq('user_id', user.id).eq('status', 'active').maybeSingle();
      if (error || !emp) return;
      const month = currentPayMonth();
      const [settings, data] = await Promise.all([loadSettings(), fetchMonth(emp.id, month)]);
      const row = data.monthRow;
      const result = row?.status === 'confirmed' && row.result ? row.result
        : calcPay({ employee: emp, month, entries: data.entries, extras: data.extras, settings, override: row?.tax_override, leaves: data.leaves });
      if (alive) setS({ emp, month, result, row, count: data.entries.length });
    })().catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!s) return null;
  const p = payPeriod(s.month);
  const freelancer = s.emp.employment_type === 'freelancer';
  const next = s.result.incentiveInfo?.next;
  return shell(() => setCurrentPage('salary'), (
    <>
      <div className="flex items-center justify-between">
        <p className="font-heading text-sm flex items-center gap-1.5"><Wallet size={14} /> 내 급여 <span className="font-body text-[11px]" style={{ opacity: 0.7 }}>{monthLabel(s.month)}</span></p>
        <ChevronRight size={16} style={{ opacity: 0.7 }} />
      </div>
      <div className="flex items-end justify-between mt-2 gap-3">
        <div>
          <p className="font-body text-[11px]" style={{ opacity: 0.7 }}>{monthStatus(s.row) === 'draft' ? '예상 실수령' : '실수령'}</p>
          <p className="font-display text-2xl">{won(s.result.net)}</p>
        </div>
        <div className="text-right font-body text-[11px]" style={{ opacity: 0.85 }}>
          {freelancer && <p>매출 {man(s.result.sales)} / {s.count}건</p>}
          <p>{todayInPeriod(p) ? `마감 ${dLabel(dDay(p.end))}` : `지급일 ${dLabel(dDay(p.payDay))}`}</p>
        </div>
      </div>
      {freelancer && next && <p className="font-body text-[11px] mt-2" style={{ color: COLORS.deep }}>{next.rate}% 구간까지 {won(next.need)} 남았습니다</p>}
    </>
  ));
}
const todayInPeriod = (p) => { const t = new Date().toLocaleDateString('sv-SE'); return t >= p.start && t <= p.end; };

export function PayrollDashCard({ setCurrentPage }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    const month = thisMonth();
    Promise.all([
      supabase.from('payroll_employees').select('id').eq('status', 'active'),
      supabase.from('payroll_months').select('status,paid_at').eq('month', month),
      supabase.from('payroll_leaves').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('payroll_approvals').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]).then(([e, m, l, a]) => {
      if (e.error) return;   // 급여 테이블이 아직 없으면 카드를 숨긴다
      const rows = m.data || [];
      setS({
        month, total: e.data.length,
        submitted: rows.filter(r => r.status === 'submitted').length,
        confirmed: rows.filter(r => r.status === 'confirmed').length,
        paid: rows.filter(r => r.paid_at).length,
        leaves: (l.count || 0) + (a.count || 0),
      });
    });
  }, []);
  if (!s || !s.total) return null;
  const p = payPeriod(s.month);
  return shell(() => setCurrentPage('salary'), (
    <>
      <div className="flex items-center justify-between">
        <p className="font-heading text-sm flex items-center gap-1.5"><Wallet size={14} /> 급여 마감 <span className="font-body text-[11px]" style={{ opacity: 0.7 }}>{monthLabel(s.month)} / 지급일 {dLabel(dDay(p.payDay))}</span></p>
        <ChevronRight size={16} style={{ opacity: 0.7 }} />
      </div>
      <div className="grid grid-cols-4 gap-2 mt-3 text-center">
        {[['직원', s.total], ['제출 대기', s.submitted], ['확정', s.confirmed], ['지급', s.paid]].map(([k, v]) => (
          <div key={k}><p className="font-display text-xl">{v}</p><p className="font-body text-[10px]" style={{ opacity: 0.7 }}>{k}</p></div>
        ))}
      </div>
      {s.leaves > 0 && <p className="font-body text-[11px] mt-2" style={{ color: COLORS.deep }}>결재 대기 {s.leaves}건</p>}
    </>
  ));
}
