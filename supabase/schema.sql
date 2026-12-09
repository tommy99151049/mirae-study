-- =====================================================================
-- 미래병원 직원 포털: 데이터베이스 설정
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 Run 을 누르세요.
-- 여러 번 실행해도 안전하게 만들어져 있어요.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. 표(테이블)
-- ---------------------------------------------------------------------

-- 부서
create table if not exists public.departments (
  id          text primary key,
  sort        int  not null default 0,
  abbr        text not null,
  name        text not null,
  description text not null default '',
  floor       text not null default '',
  ext         text not null default ''
);

-- 직원 (로그인 계정 1개당 1줄)
create table if not exists public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  staff_no       text not null unique,
  name           text not null,
  dept_id        text not null references public.departments(id),
  role           text not null default 'staff' check (role in ('staff','manager','admin')),
  joined_on      date not null default current_date,
  new_until      date,                       -- 이 날짜까지 신규 입사자로 봄
  active         boolean not null default true,
  must_change_pw boolean not null default true,
  created_at     timestamptz not null default now()
);

-- 자료 (부서 매뉴얼, 오리엔테이션, 핵심 프로토콜, 병원 소개)
create table if not exists public.documents (
  id          uuid primary key default gen_random_uuid(),
  section     text not null check (section in ('dept','orientation','protocol','intro')),
  dept_id     text references public.departments(id),
  category    text not null default '매뉴얼',
  tag_color   text not null default 'blue',
  title       text not null,
  summary     text not null default '',
  body        text not null default '',
  video_url   text,
  minutes     int,
  sort        int  not null default 0,
  author_name text,
  created_by  uuid references auth.users(id) on delete set null,
  updated_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint dept_doc_needs_dept check (section <> 'dept' or dept_id is not null)
);

-- 자료에 붙은 파일 (첨부파일, 사진, 영상)
create table if not exists public.attachments (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  kind        text not null check (kind in ('file','image','video')),
  file_path   text not null,
  file_name   text not null,
  size        bigint,
  created_at  timestamptz not null default now()
);

-- 서식
create table if not exists public.forms (
  id         uuid primary key default gen_random_uuid(),
  dept_id    text not null references public.departments(id),
  name       text not null,
  file_path  text not null,
  file_name  text not null,
  created_at timestamptz not null default now()
);

-- 자주 묻는 질문
create table if not exists public.faqs (
  id         uuid primary key default gen_random_uuid(),
  question   text not null,
  answer     text not null,
  sort       int  not null default 0,
  created_at timestamptz not null default now()
);

-- 읽음 표시 (신규 입사자)
create table if not exists public.reads (
  user_id     uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  read_at     timestamptz not null default now(),
  primary key (user_id, document_id)
);

-- 자료를 고치면 수정일 자동 갱신
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists documents_touch on public.documents;
create trigger documents_touch before update on public.documents
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 2. 권한 확인 도우미
-- ---------------------------------------------------------------------
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and role = 'admin')
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and active
$$;

create or replace function public.my_dept() returns text
language sql stable security definer set search_path = public as $$
  select dept_id from profiles where id = auth.uid() and active
$$;

-- 이 부서 자료를 고칠 수 있나? (관리자 또는 그 부서 담당자)
create or replace function public.can_edit_dept(d text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.my_role() = 'manager' and public.my_dept() = d)
$$;

-- 이 파일 경로에 올리거나 지울 수 있나?
-- 경로 규칙: dept/<부서>/...  forms/<부서>/...  common/... (관리자만)
create or replace function public.can_edit_path(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or ((storage.foldername(p))[1] in ('dept','forms')
          and public.can_edit_dept((storage.foldername(p))[2]))
$$;

-- 첫 로그인 후 비밀번호를 바꿨다고 표시
create or replace function public.mark_password_changed() returns void
language sql security definer set search_path = public as $$
  update profiles set must_change_pw = false where id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- 3. 보안 규칙 (누가 무엇을 보고 고칠 수 있는지)
-- ---------------------------------------------------------------------
alter table public.departments enable row level security;
alter table public.profiles    enable row level security;
alter table public.documents   enable row level security;
alter table public.attachments enable row level security;
alter table public.forms       enable row level security;
alter table public.faqs        enable row level security;
alter table public.reads       enable row level security;

-- 부서: 직원은 보기, 관리자는 고치기
drop policy if exists dept_select on public.departments;
create policy dept_select on public.departments for select to authenticated using (public.is_active());
drop policy if exists dept_update on public.departments;
create policy dept_update on public.departments for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 직원 정보: 본인, 관리자(전체), 부서 담당자(자기 부서)만 보기 / 관리자만 고치기
drop policy if exists prof_select on public.profiles;
create policy prof_select on public.profiles for select to authenticated using (
  id = auth.uid() or public.is_admin()
  or (public.my_role() = 'manager' and dept_id = public.my_dept())
);
drop policy if exists prof_update on public.profiles;
create policy prof_update on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 자료: 직원은 모두 보기 / 부서 자료는 그 부서 담당자와 관리자, 나머지는 관리자만 고치기
drop policy if exists doc_select on public.documents;
create policy doc_select on public.documents for select to authenticated using (public.is_active());
drop policy if exists doc_insert on public.documents;
create policy doc_insert on public.documents for insert to authenticated with check (
  public.is_admin() or (section = 'dept' and public.can_edit_dept(dept_id))
);
drop policy if exists doc_update on public.documents;
create policy doc_update on public.documents for update to authenticated
  using      (public.is_admin() or (section = 'dept' and public.can_edit_dept(dept_id)))
  with check (public.is_admin() or (section = 'dept' and public.can_edit_dept(dept_id)));
drop policy if exists doc_delete on public.documents;
create policy doc_delete on public.documents for delete to authenticated using (
  public.is_admin() or (section = 'dept' and public.can_edit_dept(dept_id))
);

-- 첨부: 자료와 같은 규칙
drop policy if exists att_select on public.attachments;
create policy att_select on public.attachments for select to authenticated using (public.is_active());
drop policy if exists att_insert on public.attachments;
create policy att_insert on public.attachments for insert to authenticated with check (
  exists (select 1 from public.documents d where d.id = document_id
          and (public.is_admin() or (d.section = 'dept' and public.can_edit_dept(d.dept_id))))
);
drop policy if exists att_delete on public.attachments;
create policy att_delete on public.attachments for delete to authenticated using (
  exists (select 1 from public.documents d where d.id = document_id
          and (public.is_admin() or (d.section = 'dept' and public.can_edit_dept(d.dept_id))))
);

-- 서식: 직원은 보기 / 그 부서 담당자와 관리자만 올리고 지우기
drop policy if exists form_select on public.forms;
create policy form_select on public.forms for select to authenticated using (public.is_active());
drop policy if exists form_insert on public.forms;
create policy form_insert on public.forms for insert to authenticated with check (public.can_edit_dept(dept_id));
drop policy if exists form_delete on public.forms;
create policy form_delete on public.forms for delete to authenticated using (public.can_edit_dept(dept_id));

-- 자주 묻는 질문: 직원은 보기 / 관리자만 고치기
drop policy if exists faq_select on public.faqs;
create policy faq_select on public.faqs for select to authenticated using (public.is_active());
drop policy if exists faq_write on public.faqs;
create policy faq_write on public.faqs for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 읽음 표시: 본인 것만 남기기 / 본인, 관리자, 같은 부서 담당자가 보기
drop policy if exists read_select on public.reads;
create policy read_select on public.reads for select to authenticated using (
  user_id = auth.uid() or public.is_admin()
  or (public.my_role() = 'manager'
      and exists (select 1 from public.profiles p where p.id = reads.user_id and p.dept_id = public.my_dept()))
);
drop policy if exists read_insert on public.reads;
create policy read_insert on public.reads for insert to authenticated with check (user_id = auth.uid() and public.is_active());

-- ---------------------------------------------------------------------
-- 4. 파일 보관함 (비공개, 파일 1개 최대 50MB)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists files_select on storage.objects;
create policy files_select on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.is_active());
drop policy if exists files_insert on storage.objects;
create policy files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and public.can_edit_path(name));
drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'files' and public.can_edit_path(name));

-- ---------------------------------------------------------------------
-- 5. 처음 데이터
-- ---------------------------------------------------------------------
insert into public.departments (id, sort, abbr, name, description) values
  ('nurse', 1,  '간호', '간호부',       '입원 환자 간호와 병동 운영'),
  ('hd',    2,  '투석', '신장투석센터', '혈액투석 환자 치료와 관리'),
  ('pt',    3,  'PT',   '재활치료 PT',  '물리치료와 보행·운동 재활'),
  ('ot',    4,  'OT',   '재활치료 OT',  '일상생활동작 회복을 돕는 작업치료'),
  ('st',    5,  '언어', '언어치료실',   '언어·삼킴 장애 평가와 치료'),
  ('psy',   6,  '심리', '임상심리실',   '심리 평가와 상담'),
  ('adm',   7,  '원무', '원무과',       '접수·수납과 입퇴원 수속'),
  ('ga',    8,  '총무', '총무과',       '시설·물품 관리와 병원 살림'),
  ('rev',   9,  '심사', '심사과',       '진료비 청구와 보험 심사'),
  ('coop',  10, '협력', '진료협력팀',   '협력 병원과 환자 의뢰·회송'),
  ('sw',    11, '사회', '사회사업팀',   '환자·보호자 상담과 사회복지 지원'),
  ('diet',  12, '영양', '영양실',       '환자 식단과 영양 관리'),
  ('qps',   13, 'QPS',  'QPS실',        '의료 질 향상과 환자안전 관리'),
  ('ic',    14, '감염', '감염관리실',   '병원 감염 예방과 관리'),
  ('oh',    15, '보건', '보건관리자',   '직원 건강과 산업보건 관리')
on conflict (id) do nothing;

-- 오리엔테이션, 핵심 프로토콜, 병원 소개의 제목만 미리 넣어둠 (내용은 관리자가 채움)
do $$
begin
  if not exists (select 1 from public.documents where section <> 'dept') then
    insert into public.documents (section, category, tag_color, title, summary, minutes, sort, author_name) values
      ('orientation','오리엔테이션','blue','병원 소개와 비전','미래병원의 역사, 비전·미션, 우리가 하는 일',10,1,'관리자'),
      ('orientation','오리엔테이션','blue','근무 규칙과 복무','출퇴근, 근무표, 복장, 휴가 신청 방법',15,2,'관리자'),
      ('orientation','오리엔테이션','blue','전산(EMR) 사용법','로그인, 환자 조회, 기록 작성 기본',20,3,'관리자'),
      ('orientation','오리엔테이션','blue','개인정보 보호','환자 정보를 다룰 때 꼭 지켜야 할 것',10,4,'관리자'),
      ('orientation','오리엔테이션','blue','환자안전 기본','환자 확인, 낙상 예방, 사고 보고',15,5,'관리자'),
      ('orientation','오리엔테이션','blue','감염 예방 기본','손위생과 보호구 착용',10,6,'관리자'),
      ('orientation','오리엔테이션','blue','부서 배치와 첫 주 일정','소속 부서, 프리셉터, 첫 주 할 일',10,7,'관리자'),
      ('orientation','오리엔테이션','blue','복리후생과 편의시설','식당, 주차, 휴게실, 경조사 지원',5,8,'관리자'),
      ('protocol','환자안전','blue','환자안전 보고체계','낙상·투약 오류 등 사고가 나면 누구에게, 언제까지 보고하는지',null,1,'관리자'),
      ('protocol','직원안전','teal','직원 안전사고 발생 시 보고체계','근무 중 다치거나 주사침에 찔렸을 때 보고와 조치 순서',null,2,'관리자'),
      ('protocol','화재·재난','orange','화재 발생 시 대응체계','알리기, 초기 진화, 환자 대피 순서와 층별 대피 경로',null,3,'관리자'),
      ('protocol','응급','red','CPR팀 구성','CPR팀 구성원과 역할, 근무 시간대별 담당',null,4,'관리자'),
      ('protocol','응급','red','CPR팀 흐름도','심정지 발견부터 팀 호출, 소생술, 전원까지의 흐름',null,5,'관리자'),
      ('intro','병원 소개','blue','비전·미션','미래병원이 지향하는 가치와 목표',null,1,'관리자'),
      ('intro','병원 소개','blue','조직도','진료부·간호부·행정부 등 부서 구성',null,2,'관리자'),
      ('intro','병원 소개','blue','층별 안내','층마다 있는 병동, 치료실, 부서 위치',null,3,'관리자'),
      ('intro','병원 소개','blue','회복기재활·산재 재활','우리 병원이 맡은 재활의료기관의 역할',null,4,'관리자');
  end if;
end $$;
