// =============================================================
// 🔑 app-handoff — 홈페이지 관리자에서 앱(급여 등)으로 넘어갈 때 같은 계정으로 들어가게
//
//  홈페이지와 앱은 로그인을 따로 기억한다. 그래서 홈페이지에 내 계정으로 로그인해 있어도
//  같은 브라우저의 앱에 다른 사람(예: 원장님)이 로그인해 있으면 그 사람으로 열렸다.
//  → 홈페이지가 이 함수로 '한 번 쓰는 로그인 표'를 받아 앱 주소에 붙여 연다.
//    앱은 그 표로 같은 계정의 새 로그인을 만든다 (홈페이지 로그인과 따로 → 서로 끊기지 않는다).
//
//  - 원장님·운영진(admin/staff) 또는 급여 직원으로 연결된 계정만. 호출한 본인 계정의 표만 만든다 (다른 사람 것은 못 만든다).
//  - 표는 한 번만 쓸 수 있고 Supabase 로그인 링크와 같은 시간(기본 1시간) 뒤 만료된다.
//  - 메일은 보내지 않는다 (generateLink 는 링크만 만든다).
//
//  배포: npx supabase functions deploy app-handoff --remote=xxrrcdfgwstrtknucxsl --use-api --yes
//        (로그인한 사람만 부르므로 JWT 확인은 켠 채로 둔다)
// =============================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: '인증 필요' }, 401);
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user?.email) return json({ error: '인증 실패' }, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: profile } = await admin.from('profiles').select('role, status').eq('id', user.id).maybeSingle();
    let allowed = !!profile && ['admin', 'staff'].includes(profile.role);
    if (!allowed) {
      // 급여 직원 (홈페이지 머리글의 '내 업무') — 운영진이 아니어도 본인 급여 화면은 열 수 있어야 한다
      const { data: emp } = await admin.from('payroll_employees').select('id').eq('user_id', user.id).maybeSingle();
      allowed = !!emp;
    }
    if (!allowed) return json({ error: '원장님·운영진·급여 직원만 쓸 수 있어요' }, 403);

    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email });
    if (error || !data?.properties?.hashed_token) return json({ error: '로그인 표를 만들지 못했습니다' }, 500);
    // 만든 표가 정말 호출한 본인 것인지 한 번 더
    if (data.user?.id !== user.id) return json({ error: '계정이 맞지 않습니다' }, 403);

    return json({ token_hash: data.properties.hashed_token });
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});
