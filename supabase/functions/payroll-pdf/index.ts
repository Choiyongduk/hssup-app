// 📄 payroll-pdf — 세무사 급여대장 PDF, 4대보험 고지서 PDF를 읽어 직원별 공제 금액을 돌려준다.
//
//   1) 부른 사람이 원장님(role admin)인지 확인 (payroll_is_owner)
//   2) 비공개 저장소 payroll-files 의 company/... PDF 를 그 사람 권한으로 내려받기
//   3) Claude 에게 PDF 를 보내 정해진 JSON 모양으로 받기 (주민번호, 계좌번호는 뽑지 않는다)
//   앱은 결과를 원장님께 보여주고, 원장님이 고른 줄만 확정값(tax_override)으로 넣는다.
//
// 필요한 비밀값: ANTHROPIC_API_KEY   (npx supabase secrets set ANTHROPIC_API_KEY=... --project-ref xxrrcdfgwstrtknucxsl)
// 배포: npx supabase functions deploy payroll-pdf --project-ref xxrrcdfgwstrtknucxsl --use-api
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const amount = { anyOf: [{ type: "integer" }, { type: "null" }] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["doc_type", "period", "employees", "warnings"],
  properties: {
    doc_type: { type: "string", enum: ["tax_register", "insurance_bill", "other"] },
    period: { type: "string" },
    employees: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "gross", "pension", "health", "care", "employment", "income_tax", "local_tax", "business_income_tax", "business_local_tax", "net", "note"],
        properties: {
          name: { type: "string" },
          gross: amount,
          pension: amount,
          health: amount,
          care: amount,
          employment: amount,
          income_tax: amount,
          local_tax: amount,
          business_income_tax: amount,
          business_local_tax: amount,
          net: amount,
          note: { type: "string" },
        },
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
};

const instructions = (names: string[]) => `첨부한 PDF는 한국 미용학원(HSSUP)의 문서입니다. 세무사가 보낸 월 급여대장이거나, 4대보험(국민연금, 건강보험, 고용보험) 고지서 또는 가입자별 보험료 내역입니다.
직원별 금액을 원 단위 정수로 뽑아 주세요.

규칙:
- 근로자 본인 부담분만 적습니다. 고지서에 근로자와 사업주를 합친 금액만 있으면 절반을 적고, warnings 에 절반으로 나눴다고 적습니다.
- 건강보험료는 health, 장기요양보험료는 care 에 따로 적습니다. 둘이 합쳐져 있으면 health 에 합계를 적고 care 는 null 로 두고 warnings 에 적습니다.
- 근로소득세는 income_tax, 지방소득세는 local_tax 에 적습니다. 사업소득(3.3%) 직원은 business_income_tax, business_local_tax 에 적습니다.
- gross 는 지급 합계(세전), net 은 실지급액입니다.
- 문서에 없는 값은 null 입니다. 계산하거나 추측해서 채우지 않습니다.
- 주민등록번호, 계좌번호, 주소, 전화번호는 어디에도 적지 않습니다.
- name 은 문서에 적힌 이름 그대로 적습니다. 참고로 이 학원 직원 이름은 다음과 같습니다: ${names.join(", ") || "(목록 없음)"}
- period 는 문서의 귀속 달(YYYY-MM)입니다. 모르면 빈 문자열로 둡니다.
- doc_type 은 급여대장이면 tax_register, 4대보험 고지서나 보험료 내역이면 insurance_bill, 그 밖이면 other 입니다.
- 읽기 어려운 부분, 직원 이름과 맞지 않는 줄, 금액이 의심스러운 곳은 warnings 에 짧게 적습니다.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: isOwner, error: ownerError } = await supabase.rpc("payroll_is_owner");
    if (ownerError || !isOwner) return json({ error: "원장님 계정만 쓸 수 있습니다" }, 403);

    const { path, names } = await req.json();
    if (typeof path !== "string" || !path.startsWith("company/") || !path.toLowerCase().endsWith(".pdf")) {
      return json({ error: "PDF 파일 경로가 잘못됐습니다" }, 400);
    }
    const { data: file, error: downloadError } = await supabase.storage.from("payroll-files").download(path);
    if (downloadError || !file) return json({ error: "파일을 읽지 못했습니다: " + (downloadError?.message ?? "") }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 20 * 1024 * 1024) return json({ error: "PDF가 너무 큽니다 (20MB 이하)" }, 400);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const pdfBase64 = btoa(binary);

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) return json({ error: "ANTHROPIC_API_KEY 가 설정되지 않았습니다. Supabase 비밀값에 넣어주세요" }, 500);
    const client = new Anthropic({ apiKey });

    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } },
          { type: "text", text: instructions(Array.isArray(names) ? names.map(String).slice(0, 50) : []) },
        ],
      }],
    });

    if (response.stop_reason === "refusal") return json({ error: "이 문서는 자동으로 읽지 못했습니다. 확정값을 직접 입력해주세요" }, 422);
    if (response.stop_reason === "max_tokens") return json({ error: "문서가 길어 끝까지 읽지 못했습니다. 페이지를 나눠 올려주세요" }, 422);
    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return json({ error: "응답이 비어 있습니다" }, 502);
    const parsed = JSON.parse(text.text);
    return json({ ...parsed, model: response.model, usage: response.usage });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "Claude API 키가 맞지 않습니다" }, 500);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "요청이 많습니다. 잠시 후 다시 시도해주세요" }, 429);
    if (e instanceof Anthropic.BadRequestError) return json({ error: "PDF를 보내지 못했습니다: " + e.message }, 400);
    if (e instanceof Anthropic.APIError) return json({ error: `Claude API 오류 ${e.status}: ${e.message}` }, 502);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
