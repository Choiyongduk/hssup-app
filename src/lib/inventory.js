// 📦 재고, 원가 공용 상수와 계산 — db/2026-10-28_inventory.sql
//   구분: 판매 상품 / 소모품. 구분마다 카테고리가 따로 있다.
//   원가는 평균 원가. 손익표의 재료 원가는 "나간 것"의 원가로 잡는다(입고는 비용이 아니라 재고).
import { supabase } from './supabase';
import { fetchAll } from './payrollData';
import { INVENTORY_ON } from './features';

export const KINDS = [
  { id: 'sale', label: '판매 상품', desc: '재료샵에서 파는 상품' },
  { id: 'supply', label: '소모품', desc: '시술과 수업에 쓰는 물품' },
];
export const INVENTORY_CATEGORIES = {
  sale: ['색소', '니들/머신', '마취제', '도구', '기타'],
  supply: ['시술 소모품', '위생, 소독', '시술용 색소, 약품', '수업 재료, 교재', '사무, 비품', '기타'],
};
export const UNITS = ['개', '박스', '세트', '병', '팩', '롤', 'ml', 'g'];

export const MOVE_LABEL = {
  opening: '기초 재고', purchase: '입고', app_return: '앱 결제 취소',
  app_sale: '앱 판매', shop_sale: '현장 판매', use: '사용', loss: '폐기, 분실',
  adjust: '실사 맞추기', cost_fix: '원가 고치기',
};
// 구분별로 손으로 남길 수 있는 일
export const ACTIONS = {
  sale: ['purchase', 'shop_sale', 'use', 'loss', 'adjust', 'cost_fix'],
  supply: ['purchase', 'use', 'loss', 'adjust', 'cost_fix'],
};
// 원가 담당만 하는 일 (재고 담당 화면에서는 뺀다)
export const COST_ONLY_ACTIONS = ['cost_fix'];

// 내 권한: { stock: 재고 기록, cost: 원가, 마진 } — db/2026-10-28_inventory_v2_access.sql
//   함수가 아직 없으면(SQL 실행 전) missing
export async function loadInventoryAccess() {
  const { data, error } = await supabase.rpc('inventory_my_access');
  if (error) return { stock: false, cost: false, missing: true };
  return { stock: !!data?.stock, cost: !!data?.cost };
}

export const kindLabel = (k) => KINDS.find(x => x.id === k)?.label || k;
export const qtyText = (n, unit) => `${Number(n || 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}${unit || ''}`;
export const isLow = (it) => it.active && Number(it.safety_stock) > 0 && Number(it.stock_qty) <= Number(it.safety_stock);
export const noCost = (it) => Number(it.stock_qty) > 0 && !Number(it.avg_cost);

// 손익표용: 급여 기간 안에 나간 재고의 원가.
//   표가 아직 없으면(SQL 실행 전) null 을 돌려줘서 손익표는 예전처럼 그려진다.
export async function loadInventoryCost(start, end) {
  if (!INVENTORY_ON) return null;   // 재고 숨김 중에는 손익표에 재료 원가를 넣지 않는다
  try {
    const rows = await fetchAll(() => supabase.from('inventory_moves')
      .select('id,type,amount,sale_amount,moved_on,item_id')
      .in('type', ['app_sale', 'shop_sale', 'app_return', 'use', 'loss', 'adjust'])
      .gte('moved_on', start).lte('moved_on', end).order('id'));
    return summarizeCost(rows);
  } catch {
    return null;
  }
}

export function summarizeCost(rows) {
  const sum = (types) => -rows.filter(r => types.includes(r.type)).reduce((s, r) => s + Number(r.amount || 0), 0);
  const sold = sum(['app_sale', 'shop_sale', 'app_return']);
  const used = sum(['use']);
  const lost = sum(['loss', 'adjust']);
  return { sold, used, lost, total: sold + used + lost };
}
