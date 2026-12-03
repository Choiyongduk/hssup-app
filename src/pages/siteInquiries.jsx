import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { PageIntro } from '../components/common';
import { Loader2, Phone, Mail, Calendar, Trash2 } from 'lucide-react';

// =============================================================
// 📩 AdminSiteInquiries - 홈페이지(hssup.co.kr) 상담/예약 요청 (원장님, 운영진)
//   홈페이지 '상담/예약' 폼으로 들어온 요청을 보고, 연락했는지 표시하고, 메모를 남긴다.
//   요청은 서버 함수(web-shop)가 site_inquiries 에 넣는다. (db/2026-12-02_website_shop.sql)
// =============================================================
const STATUS = {
  new: { label: '새 요청', bg: COLORS.primary, color: COLORS.white },
  contacted: { label: '연락함', bg: COLORS.peach, color: COLORS.deep },
  done: { label: '완료', bg: COLORS.cardElev, color: COLORS.stone },
};

const fmtDate = (d) => {
  if (!d) return '-';
  const t = new Date(d.length === 10 ? d + 'T00:00:00' : d);
  return t.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
};
const fmtTime = (d) => new Date(d).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function AdminSiteInquiries() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('new');
  const [memos, setMemos] = useState({});

  useEffect(() => {
    supabase.from('site_inquiries').select('*').order('created_at', { ascending: false }).limit(300)
      .then(({ data, error }) => {
        if (error) toast('요청 목록을 불러오지 못했어요: ' + error.message);
        setItems(data || []);
        setLoading(false);
      });
  }, []);

  const count = (s) => items.filter(i => i.status === s).length;
  const shown = filter === 'all' ? items : items.filter(i => i.status === filter);

  const update = async (item, patch, msg) => {
    const { error } = await supabase.from('site_inquiries')
      .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', item.id);
    if (error) return toast('저장 실패: ' + error.message);
    setItems(list => list.map(i => (i.id === item.id ? { ...i, ...patch } : i)));
    if (msg) toast(msg);
  };

  const remove = async (item) => {
    if (!(await confirmDialog(`${item.name}님의 요청을 지울까요?\n지우면 되돌릴 수 없어요.`))) return;
    const { error } = await supabase.from('site_inquiries').delete().eq('id', item.id);
    if (error) return toast('삭제 실패: ' + error.message);
    setItems(list => list.filter(i => i.id !== item.id));
  };

  const FILTERS = [['new', '새 요청'], ['contacted', '연락함'], ['done', '완료'], ['all', '전체']];

  return (
    <>
      <PageIntro ko="홈페이지 상담 요청" en="Website Inquiries" desc="hssup.co.kr 상담/예약 폼으로 들어온 요청" />
      <div className="px-5">
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide">
          {FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className="shrink-0 rounded-full px-3 py-1.5 font-heading text-xs"
              style={{ background: filter === k ? COLORS.primary : COLORS.cardElev, color: filter === k ? COLORS.white : COLORS.ink }}>
              {l} {k === 'all' ? items.length : count(k)}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 size={20} className="animate-spin" style={{ color: COLORS.primary }} /></div>
        ) : shown.length === 0 ? (
          <p className="text-center font-body text-sm py-10" style={{ color: COLORS.stone }}>
            {filter === 'new' ? '새로 들어온 요청이 없어요' : '요청이 없어요'}
          </p>
        ) : (
          <div className="space-y-2 mt-3">
            {shown.map(i => {
              const st = STATUS[i.status] || STATUS.new;
              const memo = memos[i.id] ?? i.admin_memo ?? '';
              return (
                <div key={i.id} className="rounded-2xl p-4" style={{ background: COLORS.card, border: `1px solid ${COLORS.light}` }}>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: st.bg, color: st.color }}>{st.label}</span>
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: COLORS.cream, color: COLORS.ink }}>{i.kind}</span>
                    <span className="ml-auto font-mono text-[10px]" style={{ color: COLORS.muted }}>{fmtTime(i.created_at)}</span>
                  </div>
                  <p className="font-heading text-base mt-2" style={{ color: COLORS.ink }}>{i.name}{i.user_id ? ' · 회원' : ''}</p>
                  <div className="mt-1 space-y-1">
                    <a href={`tel:${i.phone}`} className="flex items-center gap-1.5 font-body text-xs" style={{ color: COLORS.primary }}>
                      <Phone size={12} /> {i.phone}
                    </a>
                    {i.email && (
                      <a href={`mailto:${i.email}`} className="flex items-center gap-1.5 font-body text-xs" style={{ color: COLORS.stone }}>
                        <Mail size={12} /> {i.email}
                      </a>
                    )}
                    <p className="flex items-center gap-1.5 font-body text-xs" style={{ color: COLORS.ink }}>
                      <Calendar size={12} /> 희망 {fmtDate(i.preferred_date)}{i.preferred_time ? ` ${i.preferred_time}` : ''}
                    </p>
                  </div>
                  <p className="font-body text-sm mt-3 whitespace-pre-wrap break-words rounded-xl p-3" style={{ background: COLORS.cream, color: COLORS.ink }}>{i.message}</p>

                  <textarea value={memo} onChange={e => setMemos(m => ({ ...m, [i.id]: e.target.value }))}
                    onBlur={() => { if ((memos[i.id] ?? null) !== null && memos[i.id] !== (i.admin_memo ?? '')) update(i, { admin_memo: memos[i.id] }, '메모를 저장했어요'); }}
                    placeholder="메모 (예: 12/5 통화, 12/9 오후 2시 상담 예약)" rows={2}
                    className="w-full mt-2 font-body text-xs p-2 rounded-lg outline-none resize-none"
                    style={{ background: COLORS.cardElev, color: COLORS.ink }} />

                  <div className="flex gap-1.5 mt-2">
                    {Object.entries(STATUS).map(([k, v]) => (
                      <button key={k} onClick={() => i.status !== k && update(i, { status: k }, `'${v.label}'(으)로 바꿨어요`)}
                        className="flex-1 rounded-lg py-2 font-heading text-[11px]"
                        style={{ background: i.status === k ? COLORS.ink : COLORS.cardElev, color: i.status === k ? COLORS.white : COLORS.ink }}>
                        {v.label}
                      </button>
                    ))}
                    <button onClick={() => remove(i)} className="rounded-lg px-3" style={{ background: COLORS.cardElev }} aria-label="삭제">
                      <Trash2 size={13} style={{ color: COLORS.stone }} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
