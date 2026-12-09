// 미래병원 직원 포털: 직원 계정 관리 (관리자 전용)
// Supabase 대시보드 > Edge Functions 에서 이름을 "admin-users" 로 만들고 이 코드를 붙여넣으세요.
//
// 할 수 있는 일
//   create          직원 계정 만들기
//   reset_password  비밀번호 초기화 (다음 로그인 때 비밀번호를 바꾸게 함)
//   deactivate      퇴사 처리 (로그인 막기)
//   activate        다시 사용하게 하기

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const EMAIL_DOMAIN = Deno.env.get("STAFF_EMAIL_DOMAIN") ?? "mirae.local";
const STAFF_NO = /^[A-Za-z0-9]{2,20}$/;
const ROLES = ["staff", "manager", "admin"];

function addMonths(isoDate: string, months: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST 요청만 받아요" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // 1) 요청한 사람이 관리자인지 확인
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return json({ error: "로그인이 필요해요" }, 401);
  const { data: me } = await admin.from("profiles").select("role, active").eq("id", user.id).maybeSingle();
  if (!me || !me.active || me.role !== "admin") return json({ error: "관리자만 할 수 있어요" }, 403);

  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json({ error: "요청 내용을 읽을 수 없어요" }, 400); }

  try {
    switch (body.action) {
      case "create": {
        const staffNo = String(body.staff_no ?? "").trim();
        const name = String(body.name ?? "").trim();
        const password = String(body.password ?? "");
        const role = ROLES.includes(body.role) ? body.role : "staff";
        const joined = /^\d{4}-\d{2}-\d{2}$/.test(body.joined_on ?? "") ? body.joined_on : new Date().toISOString().slice(0, 10);
        if (!STAFF_NO.test(staffNo)) return json({ error: "직원 번호는 알파벳과 숫자만 2~20자로 적어주세요" }, 400);
        if (!name) return json({ error: "이름을 적어주세요" }, 400);
        if (password.length < 8) return json({ error: "첫 비밀번호는 8자 이상이어야 해요" }, 400);

        const { data: dup } = await admin.from("profiles").select("id").ilike("staff_no", staffNo).maybeSingle();
        if (dup) return json({ error: "이미 등록된 직원 번호예요" }, 409);

        const { data: created, error: e1 } = await admin.auth.admin.createUser({
          email: `${staffNo.toLowerCase()}@${EMAIL_DOMAIN}`, password, email_confirm: true,
        });
        if (e1 || !created.user) return json({ error: `계정을 만들지 못했어요: ${e1?.message}` }, 400);

        const { error: e2 } = await admin.from("profiles").insert({
          id: created.user.id, staff_no: staffNo, name, dept_id: body.dept_id, role,
          joined_on: joined, new_until: addMonths(joined, 3), must_change_pw: true,
        });
        if (e2) {
          await admin.auth.admin.deleteUser(created.user.id);
          return json({ error: `직원 정보를 저장하지 못했어요: ${e2.message}` }, 400);
        }
        return json({ ok: true });
      }

      case "reset_password": {
        const password = String(body.password ?? "");
        if (password.length < 8) return json({ error: "비밀번호는 8자 이상이어야 해요" }, 400);
        const { error } = await admin.auth.admin.updateUserById(body.user_id, { password });
        if (error) return json({ error: error.message }, 400);
        await admin.from("profiles").update({ must_change_pw: true }).eq("id", body.user_id);
        return json({ ok: true });
      }

      case "deactivate":
      case "activate": {
        if (body.user_id === user.id) return json({ error: "자기 계정은 막을 수 없어요" }, 400);
        const on = body.action === "activate";
        const { error } = await admin.auth.admin.updateUserById(body.user_id, { ban_duration: on ? "none" : "876000h" });
        if (error) return json({ error: error.message }, 400);
        await admin.from("profiles").update({ active: on }).eq("id", body.user_id);
        return json({ ok: true });
      }

      default:
        return json({ error: "알 수 없는 요청이에요" }, 400);
    }
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
