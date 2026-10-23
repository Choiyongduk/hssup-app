import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { monthLabel, thisMonth, payPeriod, dDay } from '../lib/payroll';
import { Wallet, ChevronRight } from 'lucide-react';

// =============================================================
// 💰 원장님 대시보드 급여 마감 카드 — 이번 달 마감, 지급, 결재 대기 (따로 불러오는 조각)
//   직원 개인 급여는 민감해서 홈, 대시보드에 띄우지 않고 '내 업무' 안에서만 보여준다.
// =============================================================
const shell = (onClick, children) => (
  <section className="px-5 pt-4">
    <button onClick={onClick} className="w-full text-left rounded-2xl p-4 transition-transform active:scale-[0.99]" style={{ background: COLORS.ink, color: COLORS.white }}>
      {children}
    </button>
  </section>
);
const dLabel = (d) => (d > 0 ? `D-${d}` : d === 0 ? '오늘' : `${-d}일 지남`);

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
