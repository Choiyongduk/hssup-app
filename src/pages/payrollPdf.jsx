import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { won, monthLabel } from '../lib/payroll';
import { uploadPayrollFile } from '../lib/payrollData';
import { Card, Btn, FilePick, Check2, inputStyle } from '../components/payrollUi';
import { Upload, X, AlertCircle } from 'lucide-react';

// =============================================================
// 📄 PDF로 확정값 넣기 — 세무사 급여대장, 4대보험 고지서
//   PDF는 비공개 저장소(회사 서류)에 남기고, 서버(payroll-pdf)가 읽은 직원별 금액을 보여준다.
//   원장님이 직원과 맞는지 확인하고 고른 줄만 정규직 확정값(tax_override)으로 넣는다.
// =============================================================
const FIELDS = [
  ['pension', '국민연금'], ['health', '건강보험'], ['care', '장기요양'], ['employment', '고용보험'], ['income_tax', '소득세'], ['local_tax', '지방소득세'],
];
const norm = (s) => String(s || '').replace(/\s/g, '');

export function PdfImportPanel({ month, rows, user, onApplied, onClose }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [match, setMatch] = useState({});   // 문서 줄 번호 → 직원 id
  const [pick, setPick] = useState({});     // 문서 줄 번호 → 넣을지

  const upload = async (file) => {
    if (!/\.pdf$/i.test(file.name)) return toast('PDF 파일만 올릴 수 있습니다');
    setBusy(true);
    setRes(null);
    try {
      const up = await uploadPayrollFile(`company/${month}`, file, { compress: false });
      const { data, error } = await supabase.functions.invoke('payroll-pdf', { body: { path: up.path, names: rows.map(r => r.emp.name) } });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context?.json())?.error || msg; } catch { /* 응답 본문이 없으면 그대로 */ }
        throw new Error(msg);
      }
      if (data?.error) throw new Error(data.error);
      const kind = data.doc_type === 'insurance_bill' ? '4대보험 고지서' : data.doc_type === 'tax_register' ? '세무사 급여대장' : '기타';
      await supabase.from('payroll_documents').insert({ employee_id: null, kind, title: file.name, path: up.path, mime: 'application/pdf', size: up.size, month, shared: false, uploaded_by: user.id });
      const m = {}, p = {};
      (data.employees || []).forEach((e, i) => {
        const hit = rows.find(r => norm(r.emp.name) === norm(e.name)) || rows.find(r => norm(e.name).includes(norm(r.emp.name)));
        if (hit) {
          m[i] = hit.emp.id;
          p[i] = hit.emp.employment_type === 'regular' && hit.monthRow?.status !== 'confirmed';
        }
      });
      setMatch(m);
      setPick(p);
      setRes(data);
    } catch (e) {
      toast('PDF를 읽지 못했습니다: ' + e.message);
    }
    setBusy(false);
  };

  const apply = async () => {
    const fields = res.doc_type === 'insurance_bill' ? FIELDS.slice(0, 4).map(f => f[0]) : FIELDS.map(f => f[0]);
    let n = 0;
    for (const [i, on] of Object.entries(pick)) {
      if (!on) continue;
      const row = rows.find(r => r.emp.id === Number(match[i]));
      if (!row || row.emp.employment_type !== 'regular' || row.monthRow?.status === 'confirmed') continue;
      const e = res.employees[i];
      const add = Object.fromEntries(fields.filter(k => e[k] !== null && e[k] !== undefined).map(k => [k, e[k]]));
      if (!Object.keys(add).length) continue;
      const tax_override = { ...(row.monthRow?.tax_override || {}), ...add };
      const { error } = row.monthRow
        ? await supabase.from('payroll_months').update({ tax_override, updated_at: new Date().toISOString() }).eq('id', row.monthRow.id)
        : await supabase.from('payroll_months').insert({ employee_id: row.emp.id, month, status: 'draft', tax_override });
      if (error) { toast(`${row.emp.name} 저장 실패: ${error.message}`); continue; }
      n++;
    }
    toast(`${n}명에게 확정값을 넣었습니다`);
    onApplied();
  };

  const appValue = (row, k) => row?.result?.autoDeductions?.[k];
  return (
    <Card style={{ border: `1px solid ${COLORS.primary}` }}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-heading text-sm">PDF로 확정값 넣기 ({monthLabel(month)})</p>
        <button onClick={onClose} className="p-1"><X size={14} /></button>
      </div>
      <p className="font-body text-[11px] mt-1" style={{ color: COLORS.stone }}>
        세무사 급여대장이나 4대보험 고지서 PDF를 올리면 직원별 금액을 읽어 옵니다. 읽은 값을 확인하고 고른 정규직 직원에게만 넣습니다. PDF는 서류함(회사 서류)에 남습니다. 읽는 데 30초 정도 걸립니다.
      </p>
      <div className="mt-3"><FilePick accept="application/pdf" tone="primary" onPick={upload} disabled={busy}><Upload size={12} /> {busy ? '읽는 중...' : 'PDF 올리기'}</FilePick></div>

      {res && (
        <div className="mt-4">
          <p className="font-body text-xs" style={{ color: COLORS.stone }}>
            {res.doc_type === 'insurance_bill' ? '4대보험 고지서' : res.doc_type === 'tax_register' ? '세무사 급여대장' : '알 수 없는 문서'}
            {res.period ? ` / 귀속 ${res.period}` : ''} / {res.employees?.length || 0}명
          </p>
          {res.period && res.period !== month && (
            <p className="font-body text-[11px] mt-1 flex items-center gap-1" style={{ color: '#D35400' }}><AlertCircle size={12} /> 문서의 달({res.period})이 지금 보고 있는 달({month})과 다릅니다.</p>
          )}
          {(res.warnings || []).map((w, i) => <p key={i} className="font-body text-[11px] mt-1" style={{ color: '#D35400' }}>{w}</p>)}
          <div className="overflow-x-auto mt-2">
            <table className="w-full font-body text-xs">
              <thead>
                <tr style={{ background: COLORS.cardElev, color: COLORS.stone }}>
                  <th className="px-2 py-1.5 text-left">넣기</th><th className="px-2 py-1.5 text-left">문서 이름 → 직원</th>
                  {FIELDS.map(([, l]) => <th key={l} className="px-2 py-1.5 text-right whitespace-nowrap">{l}</th>)}
                  <th className="px-2 py-1.5 text-right">사업소득세</th><th className="px-2 py-1.5 text-right">지급 합계</th>
                </tr>
              </thead>
              <tbody>
                {(res.employees || []).map((e, i) => {
                  const row = rows.find(r => r.emp.id === Number(match[i]));
                  const regular = row?.emp.employment_type === 'regular';
                  const locked = row?.monthRow?.status === 'confirmed';
                  const diff = (k) => row && regular && e[k] != null && appValue(row, k) != null && e[k] !== appValue(row, k);
                  return (
                    <tr key={i} className="border-t align-top" style={{ borderColor: COLORS.light }}>
                      <td className="px-2 py-1.5">
                        {regular && !locked ? <Check2 checked={pick[i]} onChange={v => setPick(p => ({ ...p, [i]: v }))} /> : <span style={{ color: COLORS.muted }}>{locked ? '확정됨' : row ? '프리랜서' : ''}</span>}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        {e.name} →{' '}
                        <select value={match[i] || ''} onChange={ev => setMatch(m => ({ ...m, [i]: ev.target.value }))} className="rounded px-1 py-0.5" style={inputStyle}>
                          <option value="">(없음)</option>
                          {rows.map(r => <option key={r.emp.id} value={r.emp.id}>{r.emp.name}</option>)}
                        </select>
                        {e.note && <p className="text-[10px] mt-0.5" style={{ color: COLORS.muted }}>{e.note}</p>}
                      </td>
                      {FIELDS.map(([k]) => (
                        <td key={k} className="px-2 py-1.5 text-right font-mono whitespace-nowrap" style={{ color: diff(k) ? '#D35400' : COLORS.ink }}>
                          {e[k] == null ? '' : won(e[k])}
                          {diff(k) && <p className="text-[10px]" style={{ color: COLORS.muted }}>앱 {won(appValue(row, k))}</p>}
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                        {e.business_income_tax == null ? '' : won(e.business_income_tax)}
                        {row && !regular && e.business_income_tax != null && row.result.incomeTax != null && e.business_income_tax !== row.result.incomeTax && (
                          <p className="text-[10px]" style={{ color: '#D35400' }}>앱 {won(row.result.incomeTax)}</p>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                        {e.gross == null ? '' : won(e.gross)}
                        {row && e.gross != null && e.gross !== row.result.gross && <p className="text-[10px]" style={{ color: '#D35400' }}>앱 {won(row.result.gross)}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>주황색은 앱 계산과 다른 값입니다. {res.doc_type === 'insurance_bill' ? '고지서는 4대보험 네 칸만 넣습니다.' : '급여대장은 4대보험과 세금 여섯 칸을 넣습니다.'} 프리랜서는 비교만 합니다.</p>
          <div className="flex justify-end mt-3"><Btn small tone="primary" onClick={apply}>고른 직원에게 넣기</Btn></div>
        </div>
      )}
    </Card>
  );
}
