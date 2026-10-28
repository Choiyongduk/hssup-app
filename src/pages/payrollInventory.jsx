import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { COLORS } from '../lib/colors';
import { toast } from '../lib/toast';
import { confirmDialog } from '../lib/dialog';
import { won, monthLabel, payPeriod, periodLabel, todayStr } from '../lib/payroll';
import { fetchAll } from '../lib/payrollData';
import { Card, SectionTitle, MonthNav, Btn, Chips, Field, MoneyInput, Loading, inputCls, inputStyle } from '../components/payrollUi';
import { Plus, ChevronLeft, Search, Download, AlertTriangle } from 'lucide-react';
import { KINDS, INVENTORY_CATEGORIES, UNITS, MOVE_LABEL, ACTIONS, kindLabel, qtyText, isLow, noCost, summarizeCost } from '../lib/inventory';

// =============================================================
// 📦 재고, 원가 (원장님 전용) — 상수와 계산은 lib/inventory.js
// =============================================================
export function InventoryAdmin({ month, setMonth }) {
  const [items, setItems] = useState(null);
  const [products, setProducts] = useState([]);
  const [kind, setKind] = useState('sale');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [missing, setMissing] = useState(false);

  const reload = useCallback(async () => {
    const [it, pr] = await Promise.all([
      supabase.from('inventory_items').select('*').order('name'),
      supabase.from('products').select('id,name,category,stock,price').order('name'),
    ]);
    if (it.error) {
      // 42P01 = 표 없음 (SQL 실행 전)
      if (it.error.code === '42P01' || /inventory_items/.test(it.error.message)) setMissing(true);
      else toast('불러오기 실패: ' + it.error.message);
      setItems([]);
      return;
    }
    setItems(it.data || []);
    setProducts(pr.data || []);
  }, []);
  useEffect(() => { reload(); }, [reload]);

  if (!items) return <Loading />;
  if (missing) {
    return (
      <Card>
        <p className="font-heading text-sm">재고 관리를 쓰려면 데이터베이스 준비가 필요합니다</p>
        <p className="font-body text-xs mt-1" style={{ color: COLORS.stone }}>Supabase SQL Editor 에서 db/2026-10-28_inventory.sql 을 실행해 주세요.</p>
      </Card>
    );
  }

  const selected = items.find(i => i.id === selectedId);
  if (selected) return <ItemDetail item={selected} products={products} items={items} onBack={() => setSelectedId(null)} onChanged={reload} />;
  if (adding) return <ItemForm kind={kind} products={products} items={items} onDone={(id) => { setAdding(false); reload(); if (id) setSelectedId(id); }} />;

  const active = items.filter(i => i.active);
  const value = (k) => active.filter(i => i.kind === k).reduce((s, i) => s + Number(i.stock_qty) * Number(i.avg_cost), 0);
  const lows = active.filter(isLow);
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
        <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>판매 상품 재고 금액</p><p className="font-display text-base mt-1">{won(value('sale'))}</p></Card>
        <Card><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>소모품 재고 금액</p><p className="font-display text-base mt-1">{won(value('supply'))}</p></Card>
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
        <Btn small tone="ink" onClick={() => setAdding(true)}><Plus size={13} /> 품목 추가</Btn>
      </div>
      {kind === 'sale' && unlinkedProducts.length > 0 && (
        <Btn small tone="soft" className="w-full mt-2" onClick={importProducts}><Download size={13} /> 재료샵 상품 {unlinkedProducts.length}개 불러오기</Btn>
      )}

      <div className="mt-3 space-y-2">
        {shown.length === 0 ? (
          <Card><p className="font-body text-xs text-center py-4" style={{ color: COLORS.muted }}>
            {kind === 'sale' ? '판매 상품이 없습니다. 재료샵 상품을 불러오거나 품목을 추가해 주세요.' : '소모품이 없습니다. 품목 추가로 넣어 주세요.'}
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
                {noCost(i) && <span className="px-1.5 rounded" style={{ background: '#FDECEC', color: '#C0392B' }}>원가 미입력</span>}
                {!i.active && <span>사용 안 함</span>}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-display text-base">{qtyText(i.stock_qty, i.unit)}</p>
              <p className="font-mono text-[10px]" style={{ color: COLORS.muted }}>평균 {won(i.avg_cost)}</p>
            </div>
          </button>
        ))}
      </div>

      <MarginReport month={month} setMonth={setMonth} items={items} />
    </>
  );
}

// 품목 추가, 정보 고치기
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
function ItemDetail({ item, products, items, onBack, onChanged }) {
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
    const { data } = await supabase.from('inventory_moves').select('*').eq('item_id', item.id).order('moved_on', { ascending: false }).order('id', { ascending: false }).limit(60);
    setMoves(data || []);
  }, [item.id]);
  useEffect(() => { loadMoves(); }, [loadMoves]);

  if (editing) return <ItemForm item={item} products={products} items={items} onDone={() => { setEditing(false); onChanged(); }} />;

  const needsCost = type === 'purchase' || type === 'cost_fix';
  const submit = async () => {
    let n = Number(qty);
    if (type === 'adjust') {
      if (qty === '' || qty === null) return toast('실제로 세어 본 수량을 넣어 주세요');
      n = Number(qty) - Number(item.stock_qty);
      if (!n) return toast('지금 수량과 같습니다');
    } else if (type !== 'cost_fix' && !(n > 0)) return toast('수량을 넣어 주세요');
    if (type === 'purchase' && !(Number(cost) >= 0 && cost !== '')) return toast(`${item.unit}당 산 값을 넣어 주세요`);
    if (type === 'cost_fix' && !(Number(cost) > 0)) return toast('원가를 넣어 주세요');
    setSaving(true);
    const { data, error } = await supabase.rpc('inventory_move', {
      p_item: item.id, p_type: type, p_qty: type === 'cost_fix' ? 0 : n,
      p_unit_cost: needsCost ? Number(cost) : null, p_moved_on: date || null, p_memo: memo || null,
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
          <Btn small tone="soft" onClick={() => setEditing(true)}>정보 고치기</Btn>
        </div>
        <div className="grid grid-cols-3 gap-2 mt-3">
          <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>남은 수량</p><p className="font-display text-lg" style={{ color: isLow(item) ? COLORS.primary : COLORS.ink }}>{qtyText(item.stock_qty, item.unit)}</p></div>
          <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>평균 원가</p><p className="font-display text-lg">{won(item.avg_cost)}</p></div>
          <div><p className="font-body text-[10px]" style={{ color: COLORS.muted }}>재고 금액</p><p className="font-display text-lg">{won(Number(item.stock_qty) * Number(item.avg_cost))}</p></div>
        </div>
        {noCost(item) && <p className="font-body text-xs mt-2" style={{ color: '#C0392B' }}>원가가 비어 있습니다. 아래에서 "원가 고치기"로 {item.unit}당 사온 값을 넣어 주세요. 비어 있으면 손익표의 재료 원가가 0원으로 잡힙니다.</p>}
        {item.product_id && <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>앱에서 결제되면 자동으로 빠지고, 결제가 취소되면 다시 들어옵니다. 재료샵에 보이는 재고 수량도 여기에 맞춰집니다.</p>}
      </Card>

      <Card className="mt-3">
        <p className="font-heading text-sm mb-2">기록하기</p>
        <div className="flex flex-wrap gap-1.5">
          {ACTIONS[item.kind].map(t => (
            <button key={t} type="button" onClick={() => setType(t)} className="px-3 py-1.5 rounded-full font-heading text-xs"
              style={{ background: type === t ? COLORS.ink : COLORS.cardElev, color: type === t ? COLORS.white : COLORS.stone }}>{MOVE_LABEL[t]}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          {type !== 'cost_fix' && <Field label={qtyLabel} className={type === 'adjust' ? 'col-span-2' : ''}><MoneyInput value={qty} onChange={setQty} /></Field>}
          {needsCost && <Field label={type === 'cost_fix' ? `${item.unit}당 원가` : `${item.unit}당 산 값`}><MoneyInput value={cost} onChange={setCost} /></Field>}
          {type === 'shop_sale' && <Field label="받은 금액 (선택)"><MoneyInput value={saleAmount} onChange={setSaleAmount} /></Field>}
          <Field label="날짜"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
          <Field label="메모" className="col-span-2"><input value={memo} onChange={e => setMemo(e.target.value)} placeholder={type === 'purchase' ? '예: 거래처, 영수증 번호' : type === 'use' ? '예: 10월 정규반 수업' : ''} className={inputCls} style={inputStyle} /></Field>
        </div>
        <p className="font-body text-[10px] mt-2" style={{ color: COLORS.muted }}>
          {type === 'purchase' && '입고는 비용이 아니라 재고로 잡힙니다. 손익표에는 팔거나 쓴 만큼만 원가로 들어가니, 같은 물건을 학원 비용(재료비, 소모품)에 또 넣지 마세요.'}
          {type === 'shop_sale' && '학원에서 직접 판 것입니다. 매출은 급여의 점판이나 직접 입력 매출에 들어가고, 여기서는 재고와 원가만 뺍니다.'}
          {type === 'use' && '시술이나 수업에 쓴 양입니다. 그때의 평균 원가로 손익표 비용에 들어갑니다.'}
          {type === 'loss' && '깨지거나 유통기한이 지나 버린 양입니다.'}
          {type === 'adjust' && '실제로 세어 본 수량을 넣으면 차이만큼 맞춥니다. 차이는 손익표에 폐기, 분실, 실사 차이로 들어갑니다.'}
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
                <p><b>{MOVE_LABEL[m.type]}</b> <span style={{ color: COLORS.muted }}>{m.moved_on.slice(5).replace('-', '.')}</span></p>
                {m.memo && <p className="text-[10px] truncate" style={{ color: COLORS.muted }}>{m.memo}</p>}
              </div>
              <div className="text-right shrink-0">
                <p className="font-mono" style={{ color: Number(m.qty) > 0 ? COLORS.primary : COLORS.ink }}>
                  {m.type === 'cost_fix' ? `원가 ${won(m.unit_cost)}` : `${Number(m.qty) > 0 ? '+' : ''}${qtyText(m.qty, item.unit)}`}
                </p>
                <p className="font-mono text-[10px]" style={{ color: COLORS.muted }}>
                  {m.type !== 'cost_fix' && `${won(m.unit_cost)}씩, `}남음 {qtyText(m.stock_after, item.unit)}
                </p>
              </div>
            </div>
          ))}
        </Card>
      )}
    </>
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
      <div className="flex flex-wrap items-center justify-between gap-2 mt-6 mb-2">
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
