import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { PageIntro } from '../components/common';
import { won, monthLabel, payPeriod, periodLabel, todayStr, thisMonth } from '../lib/payroll';
import { fetchAll, loadSettings } from '../lib/payrollData';
import { Card, SectionTitle, MonthNav, Btn, Chips, Field, MoneyInput, Loading, inputCls, inputStyle } from '../components/payrollUi';
import { Plus, ChevronLeft, Search, Download, AlertTriangle } from 'lucide-react';
import { INVENTORY_ON } from '../lib/features';
import { KINDS, INVENTORY_CATEGORIES, UNITS, MOVE_LABEL, ACTIONS, COST_ONLY_ACTIONS, kindLabel, qtyText, isLow, noCost, summarizeCost, loadInventoryAccess } from '../lib/inventory';

// =============================================================
// 📦 재고, 원가 — 상수와 계산은 lib/inventory.js
//   재고 담당(원장님, 운영진, 재직 직원): 수량만 기록, 원가는 안 보임
//   원가 담당(원장님 + inventory_managers): 품목 관리, 원가, 마진
// =============================================================

const ProfitLoss = lazy(() => import('./payrollAdmin').then(m => ({ default: m.ProfitLoss })));

// 운영진 메뉴의 "재고 관리" 화면
export function InventoryPage() {
  return (
    <>
      {/* 재고 숨김 중에는 원가 담당의 손익표 화면 (손익표 + 직원 구분) */}
      {INVENTORY_ON ? <PageIntro ko="재고 관리" en="Inventory" /> : <PageIntro ko="손익표" en="P&L" />}
      <div className="px-5 pb-10" style={{ wordBreak: 'keep-all' }}><InventoryPanel /></div>
    </>
  );
}

export function InventoryPanel({ month: monthProp, setMonth: setMonthProp }) {
  const [ownMonth, setOwnMonth] = useState(thisMonth());
  const month = monthProp || ownMonth, setMonth = setMonthProp || setOwnMonth;
  const [access, setAccess] = useState(null);
  const [view, setView] = useState(INVENTORY_ON ? 'stock' : 'pnl');   // stock 재고 / cost 원가, 마진 / pnl 손익표(급여 관리 밖에서만)
  const showPnl = !monthProp;   // 급여 관리 안에서는 손익표 탭이 따로 있다

  useEffect(() => { loadInventoryAccess().then(setAccess); }, []);

  if (!access) return <Loading />;
  if (access.missing) {
    return (
      <Card>
        <p className="font-heading text-sm">재고 관리를 쓰려면 데이터베이스 준비가 필요합니다</p>
        <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>Supabase SQL Editor 에서 db/2026-10-28_inventory.sql 과 db/2026-10-28_inventory_v2_access.sql 을 차례로 실행해 주세요.</p>
      </Card>
    );
  }
  if (!INVENTORY_ON && !access.cost) {
    return <Card><p className="font-body text-xs text-center py-4" style={{ color: COLORS.muted }}>볼 수 있는 권한이 없는 계정입니다</p></Card>;
  }
  if (!access.stock) {
    return <Card><p className="font-body text-xs text-center py-4" style={{ color: COLORS.muted }}>재고 관리 권한이 없는 계정입니다</p></Card>;
  }

  const views = [...(INVENTORY_ON ? [['stock', '재고'], ['cost', '원가, 마진']] : []), ...(showPnl ? [['pnl', '손익표'], ['types', '직원 구분']] : [])];
  return (
    <>
      {access.cost && (
        <div className="grid gap-1 mb-3 p-1 rounded-xl" style={{ background: COLORS.cardElev, gridTemplateColumns: `repeat(${views.length}, minmax(0, 1fr))` }}>
          {views.map(([id, label]) => (
            <button key={id} onClick={() => setView(id)} className="py-2 rounded-lg font-heading text-xs"
              style={{ background: view === id ? COLORS.card : 'transparent', color: view === id ? COLORS.ink : COLORS.stone }}>{label}</button>
          ))}
        </div>
      )}
      {view === 'types' && access.cost ? <EmployeeTypes />
        : view === 'pnl' && access.cost ? <PnlView month={month} setMonth={setMonth} />
        : view === 'cost' && access.cost ? <CostView month={month} setMonth={setMonth} />
        : <StockView canCost={access.cost} />}
    </>
  );
}

// 👥 직원 구분: 정규직은 내 업무 탭을 모두, 프리랜서는 정산만 — db/2026-11-01_employment_type_access.sql
//   급여 계산(4대보험 / 3.3%)도 이 구분을 따른다.
function EmployeeTypes() {
  const [rows, setRows] = useState(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(null);
  const reload = useCallback(async () => {
    const { data, error } = await supabase.rpc('payroll_list_employee_types');
    if (error) { setMissing(true); setRows([]); return; }
    setRows(data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const change = async (emp, type) => {
    if (emp.employment_type === type) return;
    const to = type === 'regular' ? '정규직' : '프리랜서';
    if (!(await confirmDialog(`${emp.name}님을 ${to}으로 바꿀까요?\n\n급여 계산이 ${type === 'regular' ? '4대보험' : '3.3% 원천징수'} 방식으로 바뀝니다. 기본급, 지원금 같은 금액은 원장님이 직원 관리에서 확인해 주셔야 합니다.`))) return;
    setBusy(emp.id);
    const { error } = await supabase.rpc('payroll_set_employment_type', { p_employee: emp.id, p_type: type });
    setBusy(null);
    if (error) { toast('바꾸지 못했습니다: ' + error.message); return; }
    toast(`${emp.name}님을 ${to}으로 바꿨습니다`);
    reload();
  };

  if (!rows) return <Loading />;
  if (missing) {
    return (
      <Card>
        <p className="font-heading text-sm">직원 구분을 쓰려면 데이터베이스 준비가 필요합니다</p>
        <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>Supabase SQL Editor 에서 db/2026-11-01_employment_type_access.sql 을 실행해 주세요.</p>
      </Card>
    );
  }
  return (
    <>
      <Card>
        <p className="font-body text-xs" style={{ color: COLORS.stone }}>정규직은 내 업무에서 정산, 결재, 서류, 기록, 재고를 모두 씁니다. 프리랜서는 시술을 넣는 정산 화면만 보입니다.</p>
      </Card>
      <div className="space-y-2 mt-3">
        {rows.map(emp => (
          <Card key={emp.id}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-heading text-sm truncate">{emp.name} <span className="font-body text-[11px]" style={{ color: COLORS.muted }}>{emp.title || ''}{emp.status === 'resigned' ? ' / 퇴사' : ''}</span></p>
              </div>
              <div className="shrink-0 grid grid-cols-2 gap-1 p-1 rounded-xl" style={{ background: COLORS.cardElev, opacity: busy === emp.id ? 0.5 : 1 }}>
                {[['regular', '정규직'], ['freelancer', '프리랜서']].map(([id, label]) => (
                  <button key={id} disabled={busy === emp.id} onClick={() => change(emp, id)} className="px-3 py-1.5 rounded-lg font-heading text-xs"
                    style={{ background: emp.employment_type === id ? COLORS.primary : 'transparent', color: emp.employment_type === id ? COLORS.white : COLORS.stone }}>{label}</button>
                ))}
              </div>
            </div>
          </Card>
        ))}
        {!rows.length && <p className="font-body text-xs text-center py-6" style={{ color: COLORS.muted }}>등록된 직원이 없습니다</p>}
      </div>
    </>
  );
}

// 품목 목록은 권한에 맞춰 함수로 읽는다 (원가 담당이 아니면 원가가 빈 값으로 온다)
function useItems() {
  const [items, setItems] = useState(null);
  const reload = useCallback(async () => {
    const { data, error } = await supabase.rpc('inventory_list_items');
    if (error) toast('불러오기 실패: ' + error.message);
    setItems(data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return [items, reload];
}

function StockView({ canCost }) {
  const [items, reload] = useItems();
  const [products, setProducts] = useState([]);
  const [kind, setKind] = useState('sale');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    supabase.from('products').select('id,name,category,stock,price').order('name').then(({ data }) => setProducts(data || []));
  }, [items]);

  if (!items) return <Loading />;

  const selected = items.find(i => i.id === selectedId);
  if (selected) return <ItemDetail item={selected} canCost={canCost} products={products} items={items} onBack={() => setSelectedId(null)} onChanged={reload} />;
  if (adding) return <ItemForm kind={kind} products={products} items={items} onDone={(id) => { setAdding(false); reload(); if (id) setSelectedId(id); }} />;

  const active = items.filter(i => i.active);
  const value = (k) => active.filter(i => i.kind === k).reduce((s, i) => s + Number(i.stock_qty) * Number(i.avg_cost), 0);
  const lows = active.filter(isLow);
  const pending = items.reduce((s, i) => s + (i.pending_count || 0), 0);
  const unlinkedProducts = products.filter(p => !items.some(i => i.product_id === p.id));
  const shown = items
    .filter(i => i.kind === kind && (!cat || i.category === cat))
    .filter(i => !q.trim() || i.name.includes(q.trim()) || (i.memo || '').includes(q.trim()))
    .sort((a, b) => (b.active - a.active) || (isLow(b) - isLow(a)) || a.name.localeCompare(b.name, 'ko'));

  const importProducts = async () => {
    if (!(await confirmDialog(`재료샵 상품 ${unlinkedProducts.length}개를 판매 상품으로 불러올까요?\n\n지금 재료샵에 적힌 재고 수량이 기초 재고가 됩니다. 원가(사온 값)는 불러온 뒤 품목마다 넣어 주세요.`))) return;
    let done = 0;
    for (const p of unlinkedProducts) {
      const category = INVENTORY_CATEGORIES.sale.includes(p.category) ? p.category : '기타';
      const { data, error } = await supabase.from('inventory_items').insert({ kind: 'sale', category, name: p.name, product_id: p.id }).select().single();
      if (error) { toast(`${p.name}: ${error.message}`); continue; }
      if (Number(p.stock) > 0) await supabase.rpc('inventory_move', { p_item: data.id, p_type: 'opening', p_qty: Number(p.stock), p_unit_cost: 0, p_memo: '재료샵에서 불러옴' });
      done += 1;
    }
    toast(`${done}개를 불러왔습니다. 원가 미입력 표시가 있는 품목에 원가를 넣어 주세요.`);
    reload();
  };

  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {canCost ? (
          <>
            <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>판매 상품 재고 금액</p><p className="font-display text-base mt-1">{won(value('sale'))}</p></Card>
            <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>소모품 재고 금액</p><p className="font-display text-base mt-1">{won(value('supply'))}</p></Card>
          </>
        ) : KINDS.map(k => (
          <Card key={k.id}><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>{k.label}</p><p className="font-display text-base mt-1">{active.filter(i => i.kind === k.id).length}개 품목</p></Card>
        ))}
        <Card style={lows.length ? { borderColor: COLORS.primary } : {}}>
          <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>부족한 품목</p>
          <p className="font-display text-base mt-1" style={{ color: lows.length ? COLORS.primary : COLORS.ink }}>{lows.length}개</p>
        </Card>
      </div>
      {lows.length > 0 && (
        <Card className="mt-2" style={{ background: COLORS.peach, border: 'none' }}>
          <p className="font-heading text-xs flex items-center gap-1" style={{ color: COLORS.deep }}><AlertTriangle size={13} /> 주문이 필요한 품목</p>
          <p className="font-body text-xs mt-1" style={{ color: COLORS.ink }}>{lows.map(i => `${i.name} (${qtyText(i.stock_qty, i.unit)} 남음)`).join(', ')}</p>
        </Card>
      )}
      {canCost && pending > 0 && (
        <Card className="mt-2" style={{ background: '#FDECEC', border: 'none' }}>
          <p className="font-body text-xs" style={{ color: '#C0392B' }}>산 값 없이 들어온 입고가 {pending}건 있습니다. 원가, 마진 탭에서 산 값을 넣어 주세요.</p>
        </Card>
      )}

      {/* 구분: 판매 상품 / 소모품 */}
      <div className="grid grid-cols-2 gap-2 mt-4">
        {KINDS.map(k => (
          <button key={k.id} onClick={() => { setKind(k.id); setCat(''); }} className="rounded-2xl p-3 text-left"
            style={{ background: kind === k.id ? COLORS.ink : COLORS.card, color: kind === k.id ? COLORS.white : COLORS.ink, border: `1px solid ${kind === k.id ? COLORS.ink : COLORS.light}` }}>
            <p className="font-heading text-sm">{k.label} <span className="font-mono text-xs opacity-70">{items.filter(i => i.kind === k.id && i.active).length}</span></p>
            <p className="font-body text-[10px] mt-0.5 opacity-70">{k.desc}</p>
          </button>
        ))}
      </div>
      <div className="mt-3"><Chips options={INVENTORY_CATEGORIES[kind]} value={cat} onChange={setCat} /></div>
      <div className="flex gap-2 mt-3">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: COLORS.muted }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="품목 이름 검색" className={inputCls + ' pl-8'} style={inputStyle} />
        </div>
        {canCost && <Btn small tone="ink" onClick={() => setAdding(true)}><Plus size={13} /> 품목 추가</Btn>}
      </div>
      {canCost && kind === 'sale' && unlinkedProducts.length > 0 && (
        <Btn small tone="soft" className="w-full mt-2" onClick={importProducts}><Download size={13} /> 재료샵 상품 {unlinkedProducts.length}개 불러오기</Btn>
      )}

      <div className="mt-3 space-y-2">
        {shown.length === 0 ? (
          <Card><p className="font-body text-xs text-center py-4" style={{ color: COLORS.muted }}>
            {!canCost ? '아직 등록된 품목이 없습니다. 품목은 원가 담당이 추가합니다.'
              : kind === 'sale' ? '판매 상품이 없습니다. 재료샵 상품을 불러오거나 품목을 추가해 주세요.' : '소모품이 없습니다. 품목 추가로 넣어 주세요.'}
          </p></Card>
        ) : shown.map(i => (
          <button key={i.id} onClick={() => setSelectedId(i.id)} className="w-full text-left rounded-2xl p-3 flex items-center gap-3"
            style={{ background: COLORS.card, border: `1px solid ${isLow(i) ? COLORS.primary : COLORS.light}`, opacity: i.active ? 1 : 0.5 }}>
            <div className="flex-1 min-w-0">
              <p className="font-heading text-sm truncate">{i.name}</p>
              <p className="font-body text-[10px] mt-0.5 flex flex-wrap gap-1 items-center" style={{ color: COLORS.muted }}>
                <span>{i.category}</span>
                {i.product_id && <span className="px-1.5 rounded" style={{ background: COLORS.cardElev }}>재료샵 연결</span>}
                {isLow(i) && <span className="px-1.5 rounded" style={{ background: COLORS.peach, color: COLORS.deep }}>부족</span>}
                {canCost && noCost(i) && <span className="px-1.5 rounded" style={{ background: '#FDECEC', color: '#C0392B' }}>원가 미입력</span>}
                {canCost && i.pending_count > 0 && <span className="px-1.5 rounded" style={{ background: '#FDECEC', color: '#C0392B' }}>산 값 확인 {i.pending_count}</span>}
                {!i.active && <span>사용 안 함</span>}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-display text-base">{qtyText(i.stock_qty, i.unit)}</p>
              {canCost && <p className="font-mono text-[10px]" style={{ color: COLORS.muted }}>평균 {won(i.avg_cost)}</p>}
            </div>
          </button>
        ))}
      </div>
    </>
  );
}

// 품목 추가, 정보 고치기 (원가 담당)
function ItemForm({ kind: initialKind, item, products, items, onDone }) {
  const editing = !!item;
  const [f, setF] = useState(() => item ? {
    kind: item.kind, category: item.category, name: item.name, unit: item.unit, safety_stock: Number(item.safety_stock) || '',
    product_id: item.product_id || '', memo: item.memo || '', active: item.active, opening_qty: '', opening_cost: '',
  } : {
    kind: initialKind, category: INVENTORY_CATEGORIES[initialKind][0], name: '', unit: '개', safety_stock: '',
    product_id: '', memo: '', active: true, opening_qty: '', opening_cost: '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const linkable = products.filter(p => p.id === item?.product_id || !items.some(i => i.product_id === p.id));

  const pickProduct = (id) => {
    const p = products.find(x => String(x.id) === String(id));
    setF(x => ({
      ...x, product_id: id,
      name: x.name || p?.name || '',
      category: p && INVENTORY_CATEGORIES.sale.includes(p.category) ? p.category : x.category,
      opening_qty: x.opening_qty === '' && p ? Number(p.stock) || '' : x.opening_qty,
    }));
  };

  const save = async () => {
    if (!f.name.trim()) return toast('품목 이름을 넣어 주세요');
    setSaving(true);
    const row = {
      kind: f.kind, category: f.category, name: f.name.trim(), unit: f.unit, safety_stock: Number(f.safety_stock) || 0,
      product_id: f.kind === 'sale' && f.product_id ? Number(f.product_id) : null, memo: f.memo.trim() || null, active: f.active,
    };
    const res = editing
      ? await supabase.from('inventory_items').update(row).eq('id', item.id).select().single()
      : await supabase.from('inventory_items').insert(row).select().single();
    if (res.error) { setSaving(false); return toast('저장 실패: ' + res.error.message); }
    if (!editing && Number(f.opening_qty) > 0) {
      const { data } = await supabase.rpc('inventory_move', { p_item: res.data.id, p_type: 'opening', p_qty: Number(f.opening_qty), p_unit_cost: Number(f.opening_cost) || 0 });
      if (!data?.success) toast('기초 재고 저장 실패: ' + (data?.error || ''));
    }
    setSaving(false);
    toast(editing ? '저장했습니다' : '품목을 추가했습니다');
    onDone(res.data.id);
  };

  return (
    <>
      <button onClick={() => onDone(item?.id)} className="flex items-center gap-1 font-body text-xs mb-3" style={{ color: COLORS.stone }}><ChevronLeft size={14} /> 돌아가기</button>
      <Card>
        <p className="font-heading text-sm mb-3">{editing ? '품목 정보 고치기' : '품목 추가'}</p>
        <div className="space-y-3">
          <Field label="구분">
            <div className="grid grid-cols-2 gap-2">
              {KINDS.map(k => (
                <button key={k.id} type="button" disabled={editing && !!item.product_id}
                  onClick={() => setF(x => ({ ...x, kind: k.id, category: INVENTORY_CATEGORIES[k.id][0], product_id: k.id === 'sale' ? x.product_id : '' }))}
                  className="rounded-xl py-2 font-heading text-xs"
                  style={{ background: f.kind === k.id ? COLORS.ink : COLORS.cardElev, color: f.kind === k.id ? COLORS.white : COLORS.stone }}>{k.label}</button>
              ))}
            </div>
          </Field>
          {f.kind === 'sale' && (
            <Field label="재료샵 상품 연결 (연결하면 앱 결제 때 재고가 자동으로 빠집니다)">
              <select value={f.product_id} onChange={e => pickProduct(e.target.value)} className={inputCls} style={inputStyle}>
                <option value="">연결 안 함</option>
                {linkable.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="카테고리">
            <select value={f.category} onChange={e => set('category', e.target.value)} className={inputCls} style={inputStyle}>
              {INVENTORY_CATEGORIES[f.kind].map(c => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="품목 이름"><input value={f.name} onChange={e => set('name', e.target.value)} placeholder={f.kind === 'sale' ? '예: 브로우 색소 다크브라운' : '예: 니트릴 장갑 M'} className={inputCls} style={inputStyle} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="단위">
              <select value={f.unit} onChange={e => set('unit', e.target.value)} className={inputCls} style={inputStyle}>
                {UNITS.map(u => <option key={u}>{u}</option>)}
              </select>
            </Field>
            <Field label="부족 알림 기준 (이 수량 이하)"><MoneyInput value={f.safety_stock} onChange={v => set('safety_stock', v)} /></Field>
          </div>
          {!editing && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="지금 있는 수량 (기초 재고)"><MoneyInput value={f.opening_qty} onChange={v => set('opening_qty', v)} /></Field>
              <Field label={`${f.unit}당 사온 값`}><MoneyInput value={f.opening_cost} onChange={v => set('opening_cost', v)} /></Field>
            </div>
          )}
          <Field label="메모 (거래처, 주문 방법 등)"><input value={f.memo} onChange={e => set('memo', e.target.value)} className={inputCls} style={inputStyle} /></Field>
          {editing && (
            <label className="flex items-center gap-2 font-body text-xs">
              <input type="checkbox" checked={!f.active} onChange={e => set('active', !e.target.checked)} /> 더 이상 쓰지 않는 품목 (목록 아래로 내리고 합계에서 뺍니다)
            </label>
          )}
          <Btn tone="primary" className="w-full" disabled={saving} onClick={save}>{saving ? '저장 중' : '저장'}</Btn>
        </div>
      </Card>
    </>
  );
}

// 품목 상세: 입고, 사용, 판매 기록 + 이력
function ItemDetail({ item, canCost, products, items, onBack, onChanged }) {
  const [moves, setMoves] = useState(null);
  const [type, setType] = useState('purchase');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [saleAmount, setSaleAmount] = useState('');
  const [date, setDate] = useState(todayStr());
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const loadMoves = useCallback(async () => {
    const { data } = await supabase.rpc('inventory_list_moves', { p_item: item.id, p_limit: 60 });
    setMoves(data || []);
  }, [item.id]);
  useEffect(() => { loadMoves(); }, [loadMoves]);

  if (editing) return <ItemForm item={item} products={products} items={items} onDone={() => { setEditing(false); onChanged(); }} />;

  const actions = ACTIONS[item.kind].filter(t => canCost || !COST_ONLY_ACTIONS.includes(t));
  const needsCost = canCost && (type === 'purchase' || type === 'cost_fix');
  const submit = async () => {
    let n = Number(qty);
    if (type === 'adjust') {
      if (qty === '' || qty === null) return toast('실제로 세어 본 수량을 넣어 주세요');
      n = Number(qty) - Number(item.stock_qty);
      if (!n) return toast('지금 수량과 같습니다');
    } else if (type !== 'cost_fix' && !(n > 0)) return toast('수량을 넣어 주세요');
    if (type === 'cost_fix' && !(Number(cost) > 0)) return toast('원가를 넣어 주세요');
    setSaving(true);
    const { data, error } = await supabase.rpc('inventory_move', {
      p_item: item.id, p_type: type, p_qty: type === 'cost_fix' ? 0 : n,
      // 입고 단가를 비우면 "산 값 확인 필요"로 남는다
      p_unit_cost: needsCost && cost !== '' ? Number(cost) : null, p_moved_on: date || null, p_memo: memo || null,
      p_sale_amount: type === 'shop_sale' && saleAmount !== '' ? Number(saleAmount) : null,
    });
    setSaving(false);
    if (error || !data?.success) return toast('저장 실패: ' + (error?.message || data?.error || ''));
    toast(`${MOVE_LABEL[type]} 기록했습니다. 남은 수량 ${qtyText(data.stock, item.unit)}`);
    setQty(''); setCost(''); setSaleAmount(''); setMemo('');
    onChanged();
    loadMoves();
  };

  const product = products.find(p => p.id === item.product_id);
  const qtyLabel = type === 'adjust' ? `실제로 세어 본 수량 (지금 기록: ${qtyText(item.stock_qty, item.unit)})` : `수량 (${item.unit})`;

  return (
    <>
      <button onClick={onBack} className="flex items-center gap-1 font-body text-xs mb-3" style={{ color: COLORS.stone }}><ChevronLeft size={14} /> 목록으로</button>
      <Card>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-body text-[10px]" style={{ color: COLORS.muted }}>{kindLabel(item.kind)} / {item.category}{product ? ` / 재료샵 "${product.name}" 연결` : ''}</p>
            <p className="font-heading text-base mt-0.5">{item.name}</p>
            {item.memo && <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>{item.memo}</p>}
          </div>
          {canCost && <Btn small tone="soft" onClick={() => setEditing(true)}>정보 고치기</Btn>}
        </div>
        <div className={`grid ${canCost ? 'grid-cols-3' : 'grid-cols-2'} gap-2 mt-3`}>
          <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>남은 수량</p><p className="font-display text-lg" style={{ color: isLow(item) ? COLORS.primary : COLORS.ink }}>{qtyText(item.stock_qty, item.unit)}</p></div>
          {canCost ? (
            <>
              <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>평균 원가</p><p className="font-display text-lg">{won(item.avg_cost)}</p></div>
              <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>재고 금액</p><p className="font-display text-lg">{won(Number(item.stock_qty) * Number(item.avg_cost))}</p></div>
            </>
          ) : (
            <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>부족 알림 기준</p><p className="font-display text-lg">{Number(item.safety_stock) > 0 ? qtyText(item.safety_stock, item.unit) : '없음'}</p></div>
          )}
        </div>
        {canCost && noCost(item) && <p className="font-body text-xs mt-2" style={{ color: '#C0392B' }}>원가가 비어 있습니다. 아래에서 "원가 고치기"로 {item.unit}당 사온 값을 넣어 주세요. 비어 있으면 손익표의 재료 원가가 0원으로 잡힙니다.</p>}
        {item.product_id && <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>앱에서 결제되면 자동으로 빠지고, 결제가 취소되면 다시 들어옵니다. 재료샵에 보이는 재고 수량도 여기에 맞춰집니다.</p>}
      </Card>

      <Card className="mt-3">
        <p className="font-heading text-sm mb-2">기록하기</p>
        <div className="flex flex-wrap gap-1.5">
          {actions.map(t => (
            <button key={t} type="button" onClick={() => setType(t)} className="px-3 py-1.5 rounded-full font-heading text-xs"
              style={{ background: type === t ? COLORS.ink : COLORS.cardElev, color: type === t ? COLORS.white : COLORS.stone }}>{MOVE_LABEL[t]}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          {type !== 'cost_fix' && <Field label={qtyLabel} className={type === 'adjust' || (type === 'purchase' && !canCost) ? 'col-span-2' : ''}><MoneyInput value={qty} onChange={setQty} /></Field>}
          {needsCost && <Field label={type === 'cost_fix' ? `${item.unit}당 원가` : `${item.unit}당 산 값 (모르면 비워 두기)`}><MoneyInput value={cost} onChange={setCost} /></Field>}
          {type === 'shop_sale' && <Field label="받은 금액 (선택)"><MoneyInput value={saleAmount} onChange={setSaleAmount} /></Field>}
          <Field label="날짜"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
          <Field label="메모" className="col-span-2"><input value={memo} onChange={e => setMemo(e.target.value)} placeholder={type === 'purchase' ? '예: 거래처, 영수증 번호' : type === 'use' ? '예: 10월 정규반 수업' : ''} className={inputCls} style={inputStyle} /></Field>
        </div>
        <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>
          {type === 'purchase' && (canCost
            ? '입고는 비용이 아니라 재고로 잡힙니다. 손익표에는 팔거나 쓴 만큼만 원가로 들어가니, 같은 물건을 학원 비용(재료비, 소모품)에 또 넣지 마세요. 산 값을 비워 두면 "산 값 확인"으로 남습니다.'
            : '들어온 수량만 넣어 주세요. 산 값은 원가 담당이 따로 넣습니다.')}
          {type === 'shop_sale' && '학원에서 직접 판 것입니다. 매출은 급여의 점판이나 직접 입력 매출에 들어가고, 여기서는 재고만 뺍니다.'}
          {type === 'use' && (canCost ? '시술이나 수업에 쓴 양입니다. 그때의 평균 원가로 손익표 비용에 들어갑니다.' : '시술이나 수업에 쓴 양입니다.')}
          {type === 'loss' && '깨지거나 유통기한이 지나 버린 양입니다.'}
          {type === 'adjust' && `실제로 세어 본 수량을 넣으면 차이만큼 맞춥니다.${canCost ? ' 차이는 손익표에 폐기, 분실, 실사 차이로 들어갑니다.' : ''}`}
          {type === 'cost_fix' && '평균 원가를 직접 고칩니다. 원가 없이 불러온 품목에 처음 원가를 넣을 때 씁니다.'}
        </p>
        <Btn tone="primary" className="w-full mt-3" disabled={saving} onClick={submit}>{saving ? '저장 중' : `${MOVE_LABEL[type]} 기록`}</Btn>
      </Card>

      <SectionTitle>기록</SectionTitle>
      {!moves ? <Loading /> : moves.length === 0 ? (
        <Card><p className="font-body text-xs text-center py-3" style={{ color: COLORS.muted }}>아직 기록이 없습니다</p></Card>
      ) : (
        <Card>
          {moves.map(m => (
            <div key={m.id} className="flex items-center justify-between gap-2 py-1.5 border-b last:border-0 font-body text-xs" style={{ borderColor: COLORS.light }}>
              <div className="min-w-0">
                <p><b>{MOVE_LABEL[m.type]}</b> <span style={{ color: COLORS.muted }}>{m.moved_on.slice(5).replace('-', '.')} {m.by_name || (m.type.startsWith('app_') ? '자동' : '')}</span>
                  {canCost && m.cost_pending && <span className="ml-1 px-1.5 rounded text-[10px]" style={{ background: '#FDECEC', color: '#C0392B' }}>산 값 확인</span>}</p>
                {m.memo && <p className="text-[10px] truncate" style={{ color: COLORS.muted }}>{m.memo}</p>}
              </div>
              <div className="text-right shrink-0">
                <p className="font-mono" style={{ color: Number(m.qty) > 0 ? COLORS.primary : COLORS.ink }}>
                  {m.type === 'cost_fix' ? (canCost ? `원가 ${won(m.unit_cost)}` : '원가 고침') : `${Number(m.qty) > 0 ? '+' : ''}${qtyText(m.qty, item.unit)}`}
                </p>
                <p className="font-mono text-[10px]" style={{ color: COLORS.muted }}>
                  {canCost && m.type !== 'cost_fix' && `${won(m.unit_cost)}씩, `}남음 {qtyText(m.stock_after, item.unit)}
                </p>
              </div>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

// 손익표 보기 (원가 담당, 넣고 고치는 건 원장님이 급여 관리에서)
function PnlView({ month, setMonth }) {
  const [settings, setSettings] = useState(null);
  useEffect(() => { loadSettings().then(setSettings); }, []);
  if (!settings) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <p className="font-body text-[10px] mb-2" style={{ color: COLORS.muted }}>보기 전용입니다. 매출과 비용 입력은 원장님이 급여 관리에서 합니다.</p>
      <ProfitLoss month={month} setMonth={setMonth} settings={settings} readOnly />
    </Suspense>
  );
}

// 원가, 마진 (원가 담당)
function CostView({ month, setMonth }) {
  const [items, reload] = useItems();
  if (!items) return <Loading />;
  return (
    <>
      <PendingCosts items={items} onChanged={reload} />
      <MarginReport month={month} setMonth={setMonth} items={items} />
    </>
  );
}

// 재고 담당이 산 값 없이 넣은 입고에 실제 산 값 넣기
function PendingCosts({ items, onChanged }) {
  const [rows, setRows] = useState(null);
  const [costs, setCosts] = useState({});
  const load = useCallback(async () => {
    const { data } = await supabase.from('inventory_moves').select('id,item_id,qty,moved_on,memo').eq('cost_pending', true).order('moved_on');
    setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!rows?.length) return null;
  const item = (id) => items.find(i => i.id === id);
  const save = async (r) => {
    const v = costs[r.id];
    if (v === '' || v === undefined) return toast('산 값을 넣어 주세요');
    const { data, error } = await supabase.rpc('inventory_fix_pending', { p_move: r.id, p_unit_cost: Number(v) });
    if (error || !data?.success) return toast('저장 실패: ' + (error?.message || data?.error || ''));
    toast(`평균 원가를 ${won(data.avg)}으로 맞췄습니다`);
    load();
    onChanged();
  };

  return (
    <Card className="mb-3">
      <p className="font-heading text-sm">산 값 확인이 필요한 입고 {rows.length}건</p>
      <p className="font-body text-[10px] mt-0.5 mb-2" style={{ color: COLORS.muted }}>산 값 없이 들어온 입고입니다. 넣기 전까지는 그때의 평균 원가로 계산해 둡니다.</p>
      {rows.map(r => {
        const it = item(r.item_id);
        return (
          <div key={r.id} className="flex items-center gap-2 py-2 border-t" style={{ borderColor: COLORS.light }}>
            <div className="flex-1 min-w-0 font-body text-xs">
              <p className="truncate"><b>{it?.name || '삭제된 품목'}</b> +{qtyText(r.qty, it?.unit)}</p>
              <p className="text-[10px] truncate" style={{ color: COLORS.muted }}>{r.moved_on.slice(5).replace('-', '.')}{r.memo ? ` ${r.memo}` : ''}</p>
            </div>
            <div className="w-28"><MoneyInput value={costs[r.id] ?? ''} onChange={v => setCosts(c => ({ ...c, [r.id]: v }))} /></div>
            <Btn small tone="ink" onClick={() => save(r)}>확인</Btn>
          </div>
        );
      })}
    </Card>
  );
}

// 급여 기간(28일 ~ 27일) 동안 판매 상품별 마진과 소모품 사용 원가
function MarginReport({ month, setMonth, items }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    const p = payPeriod(month);
    setRows(null);
    fetchAll(() => supabase.from('inventory_moves').select('id,item_id,type,qty,amount,sale_amount')
      .in('type', ['app_sale', 'shop_sale', 'app_return', 'use', 'loss', 'adjust'])
      .gte('moved_on', p.start).lte('moved_on', p.end).order('id'))
      .then(setRows).catch(() => setRows([]));
  }, [month]);

  const byItem = {};
  (rows || []).forEach(r => {
    const b = (byItem[r.item_id] ||= { sold: 0, sales: 0, saleCost: 0, used: 0, usedCost: 0, lostCost: 0, unpriced: 0 });
    const cost = -Number(r.amount || 0);
    if (['app_sale', 'shop_sale', 'app_return'].includes(r.type)) {
      b.sold += -Number(r.qty);
      b.saleCost += cost;
      if (r.sale_amount === null || r.sale_amount === undefined) b.unpriced += 1;
      else b.sales += Number(r.sale_amount);
    } else if (r.type === 'use') { b.used += -Number(r.qty); b.usedCost += cost; } else b.lostCost += cost;
  });
  const sum = summarizeCost(rows || []);
  const name = (id) => items.find(i => i.id === Number(id));
  const saleRows = Object.entries(byItem).filter(([, b]) => b.sold);
  const useRows = Object.entries(byItem).filter(([, b]) => b.used);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="font-heading text-base">{monthLabel(month)} 원가 <span className="font-body text-xs" style={{ color: COLORS.muted }}>{periodLabel(month).split(',')[0]}</span></p>
        <MonthNav month={month} onChange={setMonth} />
      </div>
      {!rows ? <Loading /> : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>판매한 상품 원가</p><p className="font-display text-base mt-1">{won(sum.sold)}</p></Card>
            <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>소모품 사용</p><p className="font-display text-base mt-1">{won(sum.used)}</p></Card>
            <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>폐기, 분실, 실사 차이</p><p className="font-display text-base mt-1">{won(sum.lost)}</p></Card>
          </div>
          <Card className="mt-2">
            <p className="font-heading text-sm mb-2">상품별 마진</p>
            {saleRows.length === 0 ? <p className="font-body text-xs" style={{ color: COLORS.muted }}>이 기간에 판 상품이 없습니다</p> : (
              <>
                <div className="grid grid-cols-12 gap-1 font-body text-[10px] pb-1" style={{ color: COLORS.muted }}>
                  <span className="col-span-4">상품</span><span className="col-span-2 text-right">수량</span><span className="col-span-2 text-right">매출</span><span className="col-span-2 text-right">원가</span><span className="col-span-2 text-right">남은 돈</span>
                </div>
                {saleRows.map(([id, b]) => (
                  <div key={id} className="grid grid-cols-12 gap-1 font-body text-xs py-1 border-t" style={{ borderColor: COLORS.light }}>
                    <span className="col-span-4 truncate">{name(id)?.name || '삭제된 품목'}</span>
                    <span className="col-span-2 text-right font-mono">{qtyText(b.sold)}</span>
                    <span className="col-span-2 text-right font-mono">{b.unpriced ? '-' : won(b.sales)}</span>
                    <span className="col-span-2 text-right font-mono">{won(b.saleCost)}</span>
                    <span className="col-span-2 text-right font-mono" style={{ color: b.sales - b.saleCost < 0 ? '#C0392B' : COLORS.ink }}>{b.unpriced ? '-' : won(b.sales - b.saleCost)}</span>
                  </div>
                ))}
                <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>앱 판매는 결제 금액으로 계산합니다. 현장 판매에서 받은 금액을 비워 둔 상품은 매출과 남은 돈을 "-"로 표시합니다.</p>
              </>
            )}
          </Card>
          {useRows.length > 0 && (
            <Card className="mt-2">
              <p className="font-heading text-sm mb-2">사용한 소모품</p>
              {useRows.map(([id, b]) => (
                <div key={id} className="flex justify-between font-body text-xs py-1 border-t first:border-0" style={{ borderColor: COLORS.light }}>
                  <span className="truncate">{name(id)?.name || '삭제된 품목'} <span style={{ color: COLORS.muted }}>{qtyText(b.used, name(id)?.unit)}</span></span>
                  <span className="font-mono">{won(b.usedCost)}</span>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
    </>
  );
}
