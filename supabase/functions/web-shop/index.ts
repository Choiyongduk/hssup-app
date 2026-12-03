import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// =============================================================
// 🌐 web-shop — 홈페이지(hssup.co.kr) 전용 서버 함수
//
//   create_order   : 장바구니로 주문을 만든다. 비회원도 가능. 가격, 재고, 배송비는 여기서 DB 기준으로 다시 계산한다.
//                    결제 승인과 금액 재검증은 앱과 같은 nicepay-return 이 한다(주문표 orders, order_items 공용).
//   order_summary  : 결제 완료 화면용 요약(개인정보 없이). 주문번호를 아는 사람만 볼 수 있다.
//   lookup         : 비회원 주문 조회 (주문번호 + 주문자 연락처)
//   cancel_request : 비회원 취소 요청 (발송 전, 결제 완료 주문만) → 앱 '주문 관리'에서 원장님이 승인
//   inquiry        : 상담/예약 요청 접수 → site_inquiries + 원장님, 운영진 알림
//
// 비회원(로그인 없음)도 불러야 하므로 JWT 검사 없이 배포한다:
//   npx supabase functions deploy web-shop --no-verify-jwt
// =============================================================

// 배송비 — 앱(src/lib/shipping.js), nicepay-return 과 같은 숫자여야 한다. 바꿀 때는 세 곳을 함께 바꿀 것.
const SHIPPING_FEE = 3000;
const FREE_SHIPPING_MIN = 30000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (message: string, status = 400) => json({ error: message }, status);

const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const longText = (v: unknown, max: number) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
const digits = (v: unknown) => String(v ?? "").replace(/[^0-9]/g, "");
const formatPhone = (d: string) =>
  d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`
  : d.length === 10 ? (d.startsWith("02") ? `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`)
  : d;
const isPhone = (d: string) => /^0\d{8,10}$/.test(d);
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// 주문번호: order_W + 날짜(YYMMDD) + 영문/숫자 6자리. 홈페이지 주문이라는 표시(W)가 들어간다.
const ORDER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newOrderId() {
  const now = new Date(Date.now() + 9 * 3600 * 1000); // 한국 날짜
  const ymd = now.toISOString().slice(2, 10).replace(/-/g, "");
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const tail = [...bytes].map((b) => ORDER_CHARS[b % ORDER_CHARS.length]).join("");
  return `order_W${ymd}${tail}`;
}
// 화면에 보이는 주문번호(앞의 order_ 를 뺀 것)로도 찾을 수 있게
const normalizeOrderId = (v: unknown) => {
  const s = String(v ?? "").trim().replace(/\s+/g, "");
  if (!s) return "";
  return s.startsWith("order_") ? s : `order_${s.toUpperCase()}`;
};

// 로그인한 회원이 부른 것이면 그 회원 id, 아니면 null
async function callerId(req: Request, url: string, anonKey: string): Promise<string | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token === anonKey || token.split(".").length !== 3) return null;
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data } = await client.auth.getUser(token);
  return data?.user?.id ?? null;
}

async function pushTo(supabaseUrl: string, serviceKey: string, payload: Record<string, unknown>) {
  try {
    await fetch(`${supabaseUrl}/functions/v1/send-push`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    console.error("push 실패:", e);
  }
}

type Ctx = { req: Request; db: SupabaseClient; body: Record<string, any>; url: string; serviceKey: string; anonKey: string };

// ---------- 주문 만들기 ----------
async function createOrder({ req, db, body, url, anonKey }: Ctx) {
  const userId = await callerId(req, url, anonKey);

  const items: any[] = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) return fail("주문할 상품이 없습니다.");
  if (items.length > 50) return fail("한 번에 주문할 수 있는 상품 수를 넘었습니다.");
  const qty = new Map<string, number>();
  for (const it of items) {
    const id = String(it?.product_id ?? "").trim();
    const q = Math.floor(Number(it?.quantity));
    if (!id || !Number.isFinite(q) || q < 1 || q > 99) return fail("상품 수량을 확인해 주세요.");
    qty.set(id, (qty.get(id) || 0) + q);
  }

  const { data: products, error: pErr } = await db
    .from("products").select("id, name, price, stock, is_active, web_sale").in("id", [...qty.keys()]);
  if (pErr) throw pErr;

  const lines: { product_id: string; product_name: string; unit_price: number; quantity: number }[] = [];
  let subtotal = 0;
  for (const [id, q] of qty) {
    const p = (products || []).find((x: any) => String(x.id) === id);
    if (!p || p.is_active === false || p.web_sale === false) return fail("판매하지 않는 상품이 들어 있습니다. 장바구니를 다시 확인해 주세요.");
    if (typeof p.stock === "number" && p.stock < q) {
      return fail(p.stock <= 0 ? `${p.name}: 품절된 상품입니다.` : `${p.name}: 재고가 ${p.stock}개 남았습니다.`);
    }
    const price = Number(p.price) || 0;
    if (price <= 0) return fail(`${p.name}: 가격 정보가 올바르지 않습니다.`);
    subtotal += price * q;
    lines.push({ product_id: p.id, product_name: p.name, unit_price: price, quantity: q });
  }

  const fulfillment = body.fulfillment === "pickup" ? "pickup" : "delivery";
  const shippingFee = fulfillment === "pickup" || subtotal >= FREE_SHIPPING_MIN ? 0 : SHIPPING_FEE;
  const amount = subtotal + shippingFee;

  // 주문자
  const buyer = body.buyer || {};
  const buyerName = text(buyer.name, 30);
  const buyerPhone = digits(buyer.phone);
  const buyerEmail = text(buyer.email, 100).toLowerCase();
  if (!buyerName) return fail("주문자 이름을 입력해 주세요.");
  if (!isPhone(buyerPhone)) return fail("주문자 연락처를 확인해 주세요.");
  if (buyerEmail && !isEmail(buyerEmail)) return fail("이메일 형식을 확인해 주세요.");

  // 받는 사람
  const ship = body.shipping || {};
  const shipName = text(ship.name, 30) || buyerName;
  const shipPhone = digits(ship.phone) || buyerPhone;
  if (!isPhone(shipPhone)) return fail("받는 분 연락처를 확인해 주세요.");
  const postal = digits(ship.postal).slice(0, 5);
  const address = text(ship.address, 200);
  const addressDetail = text(ship.address_detail, 100);
  if (fulfillment === "delivery") {
    if (postal.length !== 5 || !address) return fail("배송 주소를 '주소 검색'으로 입력해 주세요.");
    if (!addressDetail) return fail("상세 주소(동, 호수 등)를 입력해 주세요.");
  }

  const agree = body.agree || {};
  if (!agree.terms || !agree.privacy || !agree.refund) return fail("필수 약관에 모두 동의해 주세요.");

  const first = lines[0].product_name;
  const goodsName = (lines.length > 1 ? `${first} 외 ${lines.length - 1}건` : first).slice(0, 40);

  let orderId = "";
  for (let i = 0; i < 3; i++) {
    orderId = newOrderId();
    const { error } = await db.from("orders").insert({
      order_id: orderId,
      user_id: userId,
      course_id: null,
      product_id: null, // 장바구니형 주문 — 품목은 order_items 에
      course_title: goodsName,
      item_type: "product",
      amount,
      status: "pending",
      channel: "web",
      buyer_name: buyerName,
      buyer_phone: formatPhone(buyerPhone),
      buyer_email: buyerEmail || null,
      fulfillment,
      shipping_recipient_name: shipName,
      shipping_recipient_phone: formatPhone(shipPhone),
      shipping_postal_code: fulfillment === "pickup" ? null : postal,
      shipping_address: fulfillment === "pickup" ? null : address,
      shipping_address_detail: fulfillment === "pickup" ? null : addressDetail,
      shipping_memo: text(ship.memo, 100) || null,
      shipping_status: "pending",
    });
    if (!error) break;
    if (error.code !== "23505") throw error; // 주문번호가 겹친 경우만 다시 시도
    orderId = "";
  }
  if (!orderId) return fail("주문을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.", 500);

  const { error: lErr } = await db.from("order_items").insert(lines.map((l) => ({ ...l, order_id: orderId })));
  if (lErr) {
    await db.from("orders").delete().eq("order_id", orderId);
    throw lErr;
  }

  return json({
    orderId,
    orderNo: orderId.replace(/^order_/, ""),
    amount,
    subtotal,
    shippingFee,
    goodsName,
    buyerName,
    buyerTel: buyerPhone,
    buyerEmail,
  });
}

const ITEM_FIELDS = "product_id, product_name, unit_price, quantity";
const publicOrder = (o: any, items: any[]) => ({
  orderNo: String(o.order_id).replace(/^order_/, ""),
  status: o.status,
  title: o.course_title,
  amount: o.amount,
  paymentMethod: o.payment_method,
  cardCompany: o.card_company,
  receiptUrl: o.receipt_url,
  paidAt: o.paid_at,
  createdAt: o.created_at,
  fulfillment: o.fulfillment,
  isMember: !!o.user_id,
  items: items || [],
});

// ---------- 결제 완료 화면 ----------
async function orderSummary({ db, body }: Ctx) {
  const orderId = normalizeOrderId(body.orderId);
  if (!orderId) return fail("주문번호가 없습니다.");
  const { data: o } = await db.from("orders")
    .select("order_id, status, course_title, amount, payment_method, card_company, receipt_url, paid_at, created_at, fulfillment, user_id, channel")
    .eq("order_id", orderId).maybeSingle();
  if (!o || o.channel !== "web") return fail("주문을 찾을 수 없습니다.", 404);
  const { data: items } = await db.from("order_items").select(ITEM_FIELDS).eq("order_id", orderId);
  return json({ order: publicOrder(o, items || []) });
}

// ---------- 비회원 주문 조회 ----------
async function findGuestOrder(db: SupabaseClient, rawId: unknown, rawPhone: unknown) {
  const orderId = normalizeOrderId(rawId);
  const phone = digits(rawPhone);
  if (!orderId || !isPhone(phone)) return null;
  const { data: o } = await db.from("orders").select("*").eq("order_id", orderId).maybeSingle();
  if (!o || o.channel !== "web") return null;
  if (digits(o.buyer_phone) !== phone) return null;
  return o;
}

async function lookup({ db, body }: Ctx) {
  const o = await findGuestOrder(db, body.orderId, body.phone);
  if (!o) return fail("주문번호와 연락처가 맞는 주문이 없습니다.", 404);
  const { data: items } = await db.from("order_items").select(ITEM_FIELDS).eq("order_id", o.order_id);
  return json({
    order: {
      ...publicOrder(o, items || []),
      buyerName: o.buyer_name,
      recipientName: o.shipping_recipient_name,
      recipientPhone: o.shipping_recipient_phone,
      postalCode: o.shipping_postal_code,
      address: o.shipping_address,
      addressDetail: o.shipping_address_detail,
      memo: o.shipping_memo,
      shippingStatus: o.shipping_status,
      shippedAt: o.shipped_at,
      trackingCompany: o.tracking_company,
      trackingNumber: o.tracking_number,
      cancelStatus: o.cancel_status,
      cancelReason: o.cancel_reason,
    },
  });
}

// ---------- 비회원 취소 요청 ----------
async function cancelRequest({ db, body, url, serviceKey }: Ctx) {
  const o = await findGuestOrder(db, body.orderId, body.phone);
  if (!o) return fail("주문번호와 연락처가 맞는 주문이 없습니다.", 404);
  if (o.status !== "paid") return fail("결제가 완료된 주문만 취소를 요청할 수 있습니다.");
  if (o.cancel_status) return fail("이미 취소 요청이 접수된 주문입니다.");
  if (o.shipping_status && o.shipping_status !== "pending") {
    return fail("이미 발송(수령)된 주문은 전화(1533-7724)로 문의해 주세요.");
  }
  const reason = longText(body.reason, 300);
  if (!reason) return fail("취소 사유를 입력해 주세요.");
  const { error } = await db.from("orders").update({
    cancel_status: "requested",
    cancel_requested_at: new Date().toISOString(),
    cancel_reason_user: reason,
  }).eq("order_id", o.order_id).eq("status", "paid").is("cancel_status", null);
  if (error) throw error;
  await pushTo(url, serviceKey, {
    targetRole: "admin",
    title: "🔁 홈페이지 주문 취소 요청",
    body: `${o.course_title} · ${o.buyer_name}\n사유: ${reason.slice(0, 60)}`,
    url: "/?page=admin-shipments",
  });
  return json({ ok: true });
}

// ---------- 상담/예약 요청 ----------
const KINDS = ["상담", "예약", "시술/수강"];
async function inquiry({ req, db, body, url, serviceKey, anonKey }: Ctx) {
  if (text(body.website, 10)) return json({ ok: true }); // 사람 눈에 안 보이는 칸 — 채워져 있으면 자동 등록 프로그램
  const kind = KINDS.includes(body.kind) ? body.kind : "상담";
  const name = text(body.name, 30);
  const phone = digits(body.phone);
  const email = text(body.email, 100).toLowerCase();
  const message = longText(body.message, 2000);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.preferred_date || "")) ? body.preferred_date : null;
  const time = text(body.preferred_time, 20) || null;
  if (!name) return fail("이름을 입력해 주세요.");
  if (!isPhone(phone)) return fail("연락처를 확인해 주세요.");
  if (email && !isEmail(email)) return fail("이메일 형식을 확인해 주세요.");
  if (!date) return fail("상담 희망 날짜를 골라 주세요.");
  if (!message) return fail("내용을 입력해 주세요.");
  if (!body.agree) return fail("개인정보 수집, 이용에 동의해 주세요.");

  // 같은 번호로 10분에 3번 넘게는 받지 않는다
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count } = await db.from("site_inquiries").select("id", { count: "exact", head: true })
    .eq("phone", formatPhone(phone)).gte("created_at", since);
  if ((count || 0) >= 3) return fail("잠시 후 다시 보내 주세요. 급하시면 1533-7724 로 전화 주세요.", 429);

  const userId = await callerId(req, url, anonKey);
  const { error } = await db.from("site_inquiries").insert({
    kind, name, phone: formatPhone(phone), email: email || null,
    preferred_date: date, preferred_time: time, message, user_id: userId,
  });
  if (error) throw error;

  await pushTo(url, serviceKey, {
    targetRole: "admin",
    title: `📩 홈페이지 ${kind} 요청`,
    body: `${name} · ${formatPhone(phone)}\n희망일 ${date}${time ? " " + time : ""}`,
    url: "/?page=admin-inquiries",
  });
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail("POST 요청만 받습니다.", 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, any>;
  try {
    body = await req.json();
  } catch {
    return fail("잘못된 요청입니다.");
  }
  const ctx: Ctx = { req, db, body, url, serviceKey, anonKey };
  try {
    switch (body?.action) {
      case "create_order": return await createOrder(ctx);
      case "order_summary": return await orderSummary(ctx);
      case "lookup": return await lookup(ctx);
      case "cancel_request": return await cancelRequest(ctx);
      case "inquiry": return await inquiry(ctx);
      default: return fail("알 수 없는 요청입니다.");
    }
  } catch (e) {
    console.error("web-shop", body?.action, e);
    return fail("서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.", 500);
  }
});
