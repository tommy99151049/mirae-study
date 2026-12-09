// =====================================================================
// 사이트 설정: Supabase 프로젝트를 만든 뒤 아래 두 줄을 바꿔주세요.
// Supabase 대시보드 > Project Settings > API 에서 복사할 수 있어요.
// (anon key 는 공개되어도 괜찮은 열쇠예요. service_role key 는 절대 여기에 넣지 마세요.)
// =====================================================================
export default {
  SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-KEY',

  // 직원 번호를 로그인용 주소로 바꿀 때 쓰는 뒷부분 (Edge Function 의 STAFF_EMAIL_DOMAIN 과 같아야 해요)
  EMAIL_DOMAIN: 'mirae.local',

  HOSPITAL_NAME: '미래병원',
  HERO_BADGE: '회복기재활 · 산재 재활인증 의료기관',
  ADMIN_CONTACT: '관리자',
  MAX_FILE_MB: 50,
};
