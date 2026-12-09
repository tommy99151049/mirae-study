// =====================================================================
// 미래병원 직원 포털
// =====================================================================
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import CONFIG from './config.js';

const app = document.getElementById('app');
const configured = CONFIG.SUPABASE_URL && !CONFIG.SUPABASE_URL.includes('YOUR-PROJECT');
const sb = configured ? createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY) : null;
const BUCKET = 'files';
const HN = CONFIG.HOSPITAL_NAME;

const SECTION = { dept: '부서 매뉴얼', orientation: '오리엔테이션', protocol: '핵심 프로토콜', intro: '병원 소개' };
const DEPT_CATS = ['매뉴얼', '프로토콜', '교육 영상', '기타'];
const COLORS = { blue: '파랑', teal: '초록', orange: '주황', red: '빨강', gray: '회색' };
const ROLE = { staff: '일반', manager: '부서 담당자', admin: '관리자' };

// ---------------------------------------------------------------------
// 상태
// ---------------------------------------------------------------------
const S = {
  me: null, depts: [], docs: [], forms: [], faqs: [], reads: new Set(),
  ui: { openCard: null, formDept: null, extQ: '', q: '', openDepts: new Set(), loginError: '', docFilter: 'mine' },
  pendingScroll: null, lastRoute: '',
};

// ---------------------------------------------------------------------
// 도우미
// ---------------------------------------------------------------------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const DAY = 864e5;
const todayStr = () => new Date().toLocaleDateString('sv-SE');
const fmt = iso => { if (!iso) return '-'; const d = new Date(iso); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
const fmtSize = n => !n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
const pad2 = n => String(n).padStart(2, '0');
const dept = id => S.depts.find(d => d.id === id);
const deptName = id => dept(id)?.name ?? '-';
const docById = id => S.docs.find(d => d.id === id);
const isAdmin = () => S.me?.role === 'admin';
const isManager = () => S.me?.role === 'manager';
const isNewHire = p => !!(p && p.new_until && p.new_until >= todayStr());
const canEditDoc = d => isAdmin() || (isManager() && d.section === 'dept' && d.dept_id === S.me.dept_id);
const canEditDept = id => isAdmin() || (isManager() && id === S.me.dept_id);
const bySection = s => S.docs.filter(d => d.section === s).sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
const deptDocs = id => S.docs.filter(d => d.section === 'dept' && d.dept_id === id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));

function recent(d) {
  const now = Date.now();
  if (now - new Date(d.created_at) <= 7 * DAY) return '<span class="tag new">NEW</span>';
  if (now - new Date(d.updated_at) <= 7 * DAY) return '<span class="tag upd">수정됨</span>';
  return '';
}
function kind(d) {
  const a = d.attachments || [];
  if (d.video_url || a.some(x => x.kind === 'video')) return ['video', '영상'];
  if (a.some(x => x.kind === 'file')) return ['file', '파일'];
  return ['text', '글'];
}
function trackedIds(deptId) {
  return [...bySection('orientation'), ...deptDocs(deptId), ...bySection('protocol')].map(d => d.id);
}
function progress() {
  const ids = trackedIds(S.me.dept_id);
  const done = ids.filter(id => S.reads.has(id)).length;
  const ori = bySection('orientation');
  return { done, total: ids.length, pct: ids.length ? Math.round(done / ids.length * 100) : 0, oriDone: ori.filter(d => S.reads.has(d.id)).length, oriTotal: ori.length };
}
function hl(text) {
  const s = esc(text); const q = S.ui.q.trim();
  if (!q) return s;
  const re = new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  return s.replace(re, m => `<mark>${m}</mark>`);
}
function toast(msg, bad = false) {
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), bad ? 4500 : 2600);
}
function must(res) { if (res.error) throw new Error(res.error.message); return res.data; }
async function guard(fn, btn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { console.error(e); toast(`문제가 생겼어요: ${e.message || e}`, true); }
  finally { if (btn) btn.disabled = false; }
}
function randomPw() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), n => c[n % c.length]).join('');
}

// 본문: 간단한 서식 (## 소제목, - 목록, 1. 번호, **굵게**)
function renderBody(text) {
  if (!text) return '';
  let html = '', list = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  for (const raw of esc(text).split(/\r?\n/)) {
    const l = raw.trimEnd();
    if (/^#{1,3}\s+/.test(l)) { close(); html += `<h3>${inline(l.replace(/^#{1,3}\s+/, ''))}</h3>`; }
    else if (/^[-•·]\s+/.test(l)) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(l.replace(/^[-•·]\s+/, ''))}</li>`; }
    else if (/^\d+[.)]\s+/.test(l)) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(l.replace(/^\d+[.)]\s+/, ''))}</li>`; }
    else if (!l.trim()) close();
    else { close(); html += `<p>${inline(l)}</p>`; }
  }
  close();
  return html;
}
function youtubeId(url) { const m = String(url || '').match(/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/)([\w-]{11})/); return m ? m[1] : null; }
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : null;

// 파일
async function uploadFile(prefix, file) {
  const ext = ((file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')) || 'bin';
  const path = `${prefix}/${crypto.randomUUID()}.${ext}`;
  must(await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false }));
  return path;
}
function checkSizes(files) {
  const max = CONFIG.MAX_FILE_MB * 1048576;
  const big = files.find(f => f.size > max);
  if (big) throw new Error(`"${big.name}" 파일이 너무 커요. 한 파일은 ${CONFIG.MAX_FILE_MB}MB까지 올릴 수 있어요.`);
}
async function download(path, name) {
  await guard(async () => {
    const data = must(await sb.storage.from(BUCKET).createSignedUrl(path, 300, { download: name }));
    location.href = data.signedUrl;
  });
}
async function hydrateMedia() {
  const els = [...app.querySelectorAll('[data-path]')];
  if (!els.length) return;
  const { data } = await sb.storage.from(BUCKET).createSignedUrls(els.map(e => e.dataset.path), 3600);
  (data || []).forEach((r, i) => { if (r.signedUrl) els[i].src = r.signedUrl; });
}

// ---------------------------------------------------------------------
// 데이터 불러오기
// ---------------------------------------------------------------------
async function loadAll() {
  const [depts, docs, forms, faqs, reads] = await Promise.all([
    sb.from('departments').select('*').order('sort'),
    sb.from('documents').select('*, attachments(*)'),
    sb.from('forms').select('*').order('created_at'),
    sb.from('faqs').select('*').order('sort').order('created_at'),
    sb.from('reads').select('document_id').eq('user_id', S.me.id),
  ]);
  S.depts = must(depts); S.docs = must(docs); S.forms = must(forms); S.faqs = must(faqs);
  S.reads = new Set(must(reads).map(r => r.document_id));
}

async function afterLogin(user) {
  const { data: me } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!me || !me.active) {
    await sb.auth.signOut();
    S.ui.loginError = !me ? '직원 정보가 등록되지 않은 계정이에요. 관리자에게 문의하세요.' : '사용이 중지된 계정이에요. 관리자에게 문의하세요.';
    S.me = null; render(); return;
  }
  S.me = me;
  if (!me.must_change_pw) {
    try { await loadAll(); }
    catch (e) { app.innerHTML = msgView('자료를 불러오지 못했어요', esc(e.message)); return; }
  }
  render();
}

// ---------------------------------------------------------------------
// 공통 화면 조각
// ---------------------------------------------------------------------
const swoosh = () => `<svg class="swoosh" viewBox="0 0 720 360" fill="none" aria-hidden="true">
  <path d="M40 300 C 220 120, 460 40, 720 60" stroke="#0A7BC2" stroke-width="26" stroke-linecap="round" opacity=".55"/>
  <path d="M120 330 C 300 170, 520 110, 740 130" stroke="#00B0F0" stroke-width="10" stroke-linecap="round" opacity=".6"/>
  <path d="M0 250 C 200 90, 420 0, 700 0" stroke="#5FC8F2" stroke-width="4" stroke-linecap="round" opacity=".5"/>
</svg>`;

const msgView = (title, body) => `<div class="center-msg"><div class="box"><h2>${title}</h2><div>${body}</div></div></div>`;

function topbar() {
  const u = S.me;
  return `<header class="topbar"><div class="wrap">
    <a class="brand" href="#/"><img src="images/logo.png" alt="${esc(HN)}"><span>직원 포털</span></a>
    <nav class="nav">
      <a href="#/" onclick="A.goSec('sec-quick');return false">자주 찾는 자료</a>
      <a href="#/" onclick="A.goSec('sec-intro');return false">병원 소개</a>
      <a href="#/" onclick="A.goSec('sec-dept');return false">부서별 매뉴얼</a>
      <a href="#/" onclick="A.goSec('sec-edu');return false">교육 자료</a>
    </nav>
    <div class="me">
      <div class="avatar">${esc(u.name[0] || '?')}</div>
      <span>${esc(u.name)} · ${esc(deptName(u.dept_id))}</span>
      ${isAdmin() || isManager() ? `<a class="btn-admin" href="#/admin">관리</a>` : ''}
      <button class="btn-ghost" onclick="A.logout()">로그아웃</button>
    </div>
  </div></header>`;
}
const footer = () => `<footer><div class="wrap"><img src="images/logo.png" alt="${esc(HN)}"><span>${esc(HN)} 직원 포털 · 직원 전용 사이트입니다. 환자 개인정보를 올리지 마세요.</span></div></footer>`;

// ---------------------------------------------------------------------
// 로그인 / 비밀번호 변경
// ---------------------------------------------------------------------
function viewLogin() {
  return `<div class="login">
    <div class="login-left">${swoosh()}
      <img src="images/logo.png" alt="${esc(HN)}">
      <div style="position:relative"><h1>${esc(HN)} 직원 포털</h1><p>부서별 매뉴얼과 교육 자료를 한곳에서.<br>직원만 이용할 수 있어요.</p></div>
      <p style="position:relative;font-size:13px">${esc(CONFIG.HERO_BADGE)}</p>
    </div>
    <div class="login-right"><form class="login-box" onsubmit="A.login(event)">
      <h2>로그인</h2>
      <p class="lead">병원에서 받은 직원 번호로 로그인하세요.</p>
      <div class="field"><label for="no">직원 번호</label><input type="text" id="no" name="no" autocomplete="username" placeholder="예: N26112 또는 202611" required></div>
      <div class="field"><label for="pw">비밀번호</label><input type="password" id="pw" name="pw" autocomplete="current-password" required></div>
      <div class="err">${esc(S.ui.loginError)}</div>
      <button class="btn primary">로그인</button>
      <div class="login-help">· 계정이 없거나 비밀번호를 잊었다면 ${esc(CONFIG.ADMIN_CONTACT)}에게 문의하세요.<br>· 처음 로그인하면 비밀번호를 바꾸는 화면이 나와요.</div>
    </form></div>
  </div>`;
}
function viewChangePw() {
  return `<div class="login">
    <div class="login-left">${swoosh()}<img src="images/logo.png" alt="${esc(HN)}">
      <div style="position:relative"><h1>${esc(S.me.name)}님, 반가워요</h1><p>처음 로그인하셨거나 비밀번호가 초기화됐어요.<br>나만 아는 비밀번호로 바꿔주세요.</p></div><span></span></div>
    <div class="login-right"><form class="login-box" onsubmit="A.changePw(event)">
      <h2>비밀번호 바꾸기</h2>
      <p class="lead">8자 이상으로 정해주세요.</p>
      <div class="field"><label for="p1">새 비밀번호</label><input type="password" id="p1" name="p1" autocomplete="new-password" minlength="8" required></div>
      <div class="field"><label for="p2">새 비밀번호 확인</label><input type="password" id="p2" name="p2" autocomplete="new-password" minlength="8" required></div>
      <div class="err" id="pw-err"></div>
      <button class="btn primary">바꾸고 시작하기</button>
      <div class="login-help"><a href="#" onclick="A.logout();return false" style="text-decoration:underline">다른 계정으로 로그인</a></div>
    </form></div>
  </div>`;
}

// ---------------------------------------------------------------------
// 메인 화면
// ---------------------------------------------------------------------
function viewHome() {
  const u = S.me; const nh = isNewHire(u); const p = progress();
  const side = nh ? `<div class="progress-card">
      <h3>${esc(u.name)}님, 입사를 환영해요</h3>
      <div class="sub">입사일 ${esc(u.joined_on)} · 신규 교육 진행 중</div>
      <div class="bar"><i style="width:${p.pct}%"></i></div>
      <div class="progress-rows">
        <div><span>전체 진행률</span><b>${p.done} / ${p.total} · ${p.pct}%</b></div>
        <div><span>오리엔테이션</span><b>${p.oriDone} / ${p.oriTotal}</b></div>
      </div>
      <button class="btn-white" onclick="A.openCard('ori', true)">오리엔테이션 이어서 보기</button>
    </div>` : '';
  const deptCount = S.docs.filter(d => d.section === 'dept').length;

  return topbar() + `
  <div class="hero">${swoosh()}<div class="wrap ${nh ? '' : 'solo'}">
    <div style="position:relative">
      <span class="badge">${esc(CONFIG.HERO_BADGE)}</span>
      <h1>필요한 매뉴얼과 교육 자료를<br>한곳에서 찾으세요</h1>
      <p>처음 오신 분은 오리엔테이션부터, 근무 중이신 분은 아래 검색창에서 부서나 매뉴얼 이름으로 바로 찾을 수 있어요.</p>
      <div class="hero-btns">
        <button class="btn-white" onclick="A.goSec('sec-quick')">자주 찾는 자료 보기</button>
        <button class="btn-line" onclick="A.goSec('sec-dept')">부서별 매뉴얼 찾기</button>
      </div>
    </div>${side}
  </div></div>

  <div class="wrap">
    <section class="block" id="sec-quick">
      <div class="sec-head"><div><div class="eyebrow">01 · 자주 찾는 자료</div><h2>자주 찾는 자료</h2><p>오리엔테이션부터 업무에 자주 쓰는 서식과 내선번호까지 한곳에 모았어요.</p></div></div>
      <div class="grid g4">
        ${quickCard('ori', '입사 안내', '오리엔테이션', '병원 소개, 근무 규칙, 전산 사용법, 부서 배치까지 입사 첫 교육 안내')}
        ${quickCard('forms', '서식', '서식 모음', '우리 병원에서 쓰는 서식을 부서별로 찾아 내려받아요')}
        ${quickCard('faq', '도움말', '자주 묻는 질문', '근무표, 식당, 주차, 휴가 신청 등 궁금한 것들')}
        ${quickCard('ext', '연락처', '부서 내선번호', `${S.depts.length}개 부서의 위치와 내선번호를 한눈에 확인해요`)}
      </div>
      <div id="quick-panel">${quickPanel()}</div>
    </section>

    <section class="block" id="sec-intro">
      <div class="sec-head"><div><div class="eyebrow">02 · 우리 병원 소개</div><h2>우리 병원을 알아보세요</h2></div></div>
      <div class="grid g4">
        ${bySection('intro').map(d => `<a class="card" href="#/doc/${d.id}"><h3>${esc(d.title)}</h3><p>${esc(d.summary)}</p></a>`).join('') || '<div class="empty">아직 등록된 소개 자료가 없어요.</div>'}
      </div>
    </section>

    <section class="block" id="sec-dept">
      <div class="sec-head"><div><div class="eyebrow">03 · 부서별 매뉴얼</div><h2>부서를 누르면 매뉴얼이 펼쳐져요</h2></div>
        <div class="count">${S.depts.length}개 부서 · 매뉴얼 ${deptCount}건</div></div>
      <div class="search-label">부서·매뉴얼·프로토콜 검색</div>
      <label class="search">${icon('search')}<input id="q" placeholder="예: 낙상, 원무과, 화재, CPR" value="${esc(S.ui.q)}" oninput="A.search(this.value)" autocomplete="off"></label>
      <div class="hint">부서 이름, 자료 제목, 자료 내용으로 찾을 수 있어요. (첨부파일 안의 글자는 찾지 못해요)</div>
      <div id="dept-list">${deptList()}</div>
    </section>

    <section class="block" id="sec-edu">
      <div class="sec-head"><div><div class="eyebrow">04 · 교육 자료</div><h2>우리 병원 핵심 프로토콜</h2><p>부서와 상관없이 모든 직원이 알고 있어야 하는 보고·대응 체계예요.</p></div></div>
      <div class="grid g3">
        ${bySection('protocol').map(d => `<a class="card proto" href="#/doc/${d.id}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start"><span class="tag ${esc(d.tag_color)}">${esc(d.category)}</span>${nh && S.reads.has(d.id) ? `<span class="check done">${icon('check')}</span>` : ''}</div>
          <h3>${esc(d.title)}</h3><p>${esc(d.summary)}</p></a>`).join('') || '<div class="empty">아직 등록된 프로토콜이 없어요.</div>'}
      </div>
    </section>
  </div>` + footer();
}

function quickCard(key, kicker, title, desc) {
  const on = S.ui.openCard === key;
  return `<button class="card ${on ? 'on' : ''}" onclick="A.openCard('${key}')">
    <div class="kicker">${kicker}</div><h3>${title}</h3><p>${esc(desc)}</p>
    ${on ? `<div class="more">${title} 닫기 ↑</div>` : ''}</button>`;
}

function quickPanel() {
  const u = S.me; const k = S.ui.openCard; const nh = isNewHire(u);
  if (!k) return '';
  if (k === 'ori') {
    const list = bySection('orientation'); const p = progress();
    return `<div class="panel light">
      <div class="panel-title"><span>오리엔테이션 · 순서대로 보면 좋아요</span>${nh ? `<span class="count">${p.oriDone} / ${p.oriTotal} 완료</span>` : ''}</div>
      ${nh && p.oriTotal ? `<div class="bar"><i style="width:${Math.round(p.oriDone / p.oriTotal * 100)}%"></i></div>` : ''}
      <div class="ori-list">${list.map((d, i) => `<a class="ori" href="#/doc/${d.id}">
        <span class="no">${pad2(i + 1)}</span>
        <span class="t"><b>${esc(d.title)}</b><span>${esc(d.summary)}</span></span>
        ${d.minutes ? `<span class="min">${d.minutes}분</span>` : ''}
        ${nh ? `<span class="check ${S.reads.has(d.id) ? 'done' : ''}">${S.reads.has(d.id) ? icon('check') : ''}</span>` : ''}
      </a>`).join('') || '<div class="empty">아직 등록된 오리엔테이션이 없어요.</div>'}</div></div>`;
  }
  if (k === 'forms') {
    const dId = S.ui.formDept || u.dept_id; const list = S.forms.filter(f => f.dept_id === dId);
    return `<div class="panel">
      <div class="panel-title"><span>부서를 고르면 그 부서 서식이 보여요</span></div>
      <div class="chips">${S.depts.map(x => `<button class="chip ${x.id === dId ? 'on' : ''}" onclick="A.formDept('${x.id}')">${esc(x.name)}</button>`).join('')}</div>
      <div class="panel-title"><span>${esc(deptName(dId))} 서식</span><span class="count">${list.length}개</span></div>
      ${list.length ? `<div class="files">${list.map(f => `<div class="file">${icon('file')}<span class="name">${esc(f.name)}</span><button class="link-btn" onclick="A.dlForm('${f.id}')">내려받기</button></div>`).join('')}</div>`
        : '<div class="empty">아직 올라온 서식이 없어요.</div>'}
    </div>`;
  }
  if (k === 'faq') {
    return `<div class="panel">${S.faqs.length ? `<div class="faq">${S.faqs.map(f => `<details><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('')}</div>` : '<div class="empty">아직 등록된 질문이 없어요.</div>'}</div>`;
  }
  if (k === 'ext') {
    return `<div class="panel">
      <div class="panel-title"><span>부서 대표 내선번호</span>
        <label class="mini-search">${icon('search')}<input placeholder="부서 이름으로 찾기" value="${esc(S.ui.extQ)}" oninput="A.extSearch(this.value)"></label></div>
      <div id="ext-table">${extTable()}</div></div>`;
  }
  return '';
}
function extTable() {
  const q = S.ui.extQ.trim();
  const rows = S.depts.filter(d => !q || d.name.includes(q) || d.abbr.includes(q));
  if (!rows.length) return '<div class="empty">찾는 부서가 없어요.</div>';
  return `<table><thead><tr><th>부서</th><th>위치</th><th>내선번호</th></tr></thead><tbody>
    ${rows.map(d => `<tr><td>${esc(d.name)}</td><td>${esc(d.floor || '-')}</td><td class="num">${esc(d.ext || '-')}</td></tr>`).join('')}</tbody></table>`;
}

function deptList() {
  const u = S.me; const nh = isNewHire(u);
  const q = S.ui.q.trim().toLowerCase();
  const match = s => String(s || '').toLowerCase().includes(q);
  const docMatch = d => match(d.title) || match(d.summary) || match(d.body) || match(d.category);
  let extra = '';
  if (q) {
    const hits = [
      ...bySection('protocol').filter(docMatch).map(d => ({ where: '핵심 프로토콜', t: d.title, href: `#/doc/${d.id}` })),
      ...bySection('orientation').filter(docMatch).map(d => ({ where: '오리엔테이션', t: d.title, href: `#/doc/${d.id}` })),
      ...bySection('intro').filter(docMatch).map(d => ({ where: '병원 소개', t: d.title, href: `#/doc/${d.id}` })),
      ...S.faqs.filter(f => match(f.question) || match(f.answer)).map(f => ({ where: '자주 묻는 질문', t: f.question, faq: true })),
      ...S.forms.filter(f => match(f.name)).map(f => ({ where: `서식 · ${deptName(f.dept_id)}`, t: f.name, form: f.id })),
      ...S.depts.filter(d => match(d.ext) || (q.length >= 2 && match(d.floor))).map(d => ({ where: '내선번호', t: `${d.name} ${d.ext || ''}` })),
    ];
    if (hits.length) extra = `<div class="extra-results"><b>다른 곳에서 찾은 결과 ${hits.length}건</b><ul>
      ${hits.map(h => `<li><span class="tag">${esc(h.where)}</span>${h.href ? `<a href="${h.href}">${hl(h.t)}</a>`
        : h.form ? `<a href="#" onclick="A.dlForm('${h.form}');return false">${hl(h.t)} (내려받기)</a>`
        : h.faq ? `<a href="#" onclick="A.openCard('faq', true);return false">${hl(h.t)}</a>` : hl(h.t)}</li>`).join('')}</ul></div>`;
  }
  const rows = S.depts.map((d, idx) => {
    const all = deptDocs(d.id);
    const deptHit = q && (match(d.name) || match(d.abbr));
    const docs = q && !deptHit ? all.filter(docMatch) : all;
    if (q && !deptHit && !docs.length) return '';
    const open = q ? true : S.ui.openDepts.has(d.id);
    const showRead = nh && d.id === u.dept_id;
    return `<div class="dept ${open ? 'open' : ''}">
      <button class="dept-head" onclick="A.toggleDept('${d.id}')">
        <span class="no">${pad2(idx + 1)}</span>
        <span class="abbr c${idx % 3}">${esc(d.abbr)}</span>
        <span class="t"><b>${hl(d.name)}</b><span>${esc(d.description)}</span></span>
        ${showRead ? `<span class="pill ok">내 부서 · ${all.filter(x => S.reads.has(x.id)).length}/${all.length} 읽음</span>` : ''}
        <span class="pill">${q && !deptHit ? `${docs.length}건 찾음` : `${all.length}개 매뉴얼`}</span>
        ${icon('chev', 'i chev')}
      </button>
      ${open ? `<div class="dept-body">${docs.length ? docs.map(x => { const [k, kl] = kind(x); return `<a class="doc-row" href="#/doc/${x.id}">
          <span class="tag ${x.category === '프로토콜' ? 'blue' : x.category === '교육 영상' ? 'teal' : ''}">${esc(x.category)}</span>
          <span class="dt">${hl(x.title)} ${recent(x)}</span>
          <span class="ty">${icon(k)}${kl}</span>
          <span class="dd">${fmt(x.updated_at)}</span>
          ${showRead ? `<span class="ck"><span class="check ${S.reads.has(x.id) ? 'done' : ''}">${S.reads.has(x.id) ? icon('check') : ''}</span></span>` : ''}
        </a>`; }).join('') : '<div class="empty">아직 올라온 자료가 없어요. (준비 중)</div>'}</div>` : ''}
    </div>`;
  }).join('');
  return extra + (rows || `<div class="empty">"${esc(S.ui.q)}"(으)로 찾은 자료가 없어요. 다른 단어로 찾아보세요.</div>`);
}

// ---------------------------------------------------------------------
// 자료 상세
// ---------------------------------------------------------------------
function viewDoc(id) {
  const d = docById(id);
  if (!d) return topbar() + `<div class="wrap page"><div class="crumb"><a href="#/" style="color:var(--blue);font-weight:600">← 처음으로</a></div><div class="doc">자료를 찾을 수 없어요. 지워졌을 수 있어요.</div></div>` + footer();
  const u = S.me;
  const where = d.section === 'dept' ? `${deptName(d.dept_id)} › ${d.category}` : SECTION[d.section];
  const back = { dept: 'sec-dept', orientation: 'sec-quick', protocol: 'sec-edu', intro: 'sec-intro' }[d.section];
  const tracked = isNewHire(u) && trackedIds(u.dept_id).includes(d.id);
  const read = S.reads.has(d.id);
  const att = d.attachments || [];
  const images = att.filter(a => a.kind === 'image');
  const files = att.filter(a => a.kind === 'file');
  const videos = att.filter(a => a.kind === 'video');
  const yt = youtubeId(d.video_url); const link = safeUrl(d.video_url);
  const tag = d.section === 'protocol' ? `<span class="tag ${esc(d.tag_color)}">${esc(d.category)}</span>` : `<span class="tag">${esc(d.section === 'dept' ? d.category : SECTION[d.section])}</span>`;
  const empty = !d.body && !att.length && !d.video_url;

  return topbar() + `<div class="wrap page">
    <div class="crumb"><button onclick="A.goSec('${back}')">← 목록으로</button><span>·</span><span>${esc(where)}</span></div>
    <article class="doc">
      ${tag} ${recent(d)}
      <h1>${esc(d.title)}</h1>
      <div class="meta"><span>작성 ${esc(d.author_name || '-')} · 등록 ${fmt(d.created_at)} · 최종 수정 ${fmt(d.updated_at)}</span>
        ${canEditDoc(d) ? `<a class="link-btn" href="#/admin/edit/${d.id}" style="color:var(--blue);font-weight:600">이 자료 고치기</a>` : ''}</div>
      <div class="body">
        ${d.summary ? `<p class="lead">${esc(d.summary)}</p>` : ''}
        ${renderBody(d.body)}
        ${empty ? '<p class="lead">아직 내용이 준비되지 않았어요.</p>' : ''}
      </div>
      ${images.length ? `<div class="photos">${images.map(a => `<img data-path="${esc(a.file_path)}" alt="${esc(a.file_name)}">`).join('')}</div>` : ''}
      ${yt ? `<div class="video-frame"><iframe src="https://www.youtube-nocookie.com/embed/${yt}" allowfullscreen title="교육 영상"></iframe></div>`
        : link ? `<p><a href="${esc(link)}" target="_blank" rel="noopener" style="color:var(--blue);font-weight:600">${icon('video')} 영상 보러 가기</a></p>` : ''}
      ${videos.map(a => `<video class="video" controls preload="metadata" data-path="${esc(a.file_path)}"></video>`).join('')}
      ${files.length ? `<div class="attach"><h4>첨부파일 ${files.length}개</h4><div class="files">${files.map(a => `<div class="file">${icon('file')}<span class="name">${esc(a.file_name)}<br><small>${fmtSize(a.size)}</small></span><button class="link-btn" title="내려받기" onclick="A.dlAtt('${d.id}','${a.id}')">${icon('down')}</button></div>`).join('')}</div></div>` : ''}
      <div class="doc-foot">
        ${tracked ? (read ? `<span class="done-note">${icon('check')} 읽음 완료한 자료예요</span>` : `<button class="btn primary" onclick="A.markRead('${d.id}', this)">읽음 완료</button>`) : '<span></span>'}
        <button class="btn sub" onclick="A.goSec('${back}')">목록으로</button>
      </div>
    </article>
  </div>` + footer();
}

// ---------------------------------------------------------------------
// 관리 화면
// ---------------------------------------------------------------------
function adminTabs(active) {
  const tabs = [['docs', isAdmin() ? '전체 자료' : '우리 부서 자료'], ['new', '자료 올리기'], ['forms', '서식 관리'], ['read', '신규 입사자 읽음 현황']];
  if (isAdmin()) tabs.push(['faq', '자주 묻는 질문'], ['depts', '부서·내선번호'], ['accounts', '직원 계정']);
  return `<div class="tabs">${tabs.map(t => `<a href="#/admin/${t[0]}" class="${active === t[0] ? 'on' : ''}">${t[1]}</a>`).join('')}</div>`;
}
function viewAdmin(tab, arg) {
  if (!isAdmin() && !isManager()) return topbar() + `<div class="wrap page"><div class="doc">관리 권한이 없어요.</div></div>` + footer();
  if (!isAdmin() && ['faq', 'depts', 'accounts'].includes(tab)) tab = 'docs';
  const body = { docs: adminDocs, new: () => editor(null), edit: () => editor(arg), forms: adminForms, read: () => '<div id="read-box" class="empty">불러오는 중…</div>', faq: adminFaq, depts: adminDepts, accounts: () => '<div id="acc-box" class="empty">불러오는 중…</div>' }[tab] || adminDocs;
  return topbar() + `<div class="wrap page">
    <div class="crumb"><a href="#/" style="color:var(--blue);font-weight:600">← 포털로 돌아가기</a></div>
    <h1 style="font-size:30px;margin:14px 0 0">관리</h1>
    <p style="color:var(--muted);margin:4px 0 0">${isAdmin() ? '관리자 · 모든 부서와 계정을 관리해요' : `${esc(deptName(S.me.dept_id))} 담당자 · 우리 부서 자료만 올리고 고칠 수 있어요`}</p>
    ${adminTabs(tab === 'edit' ? 'new' : tab)}
    ${body()}
  </div>` + footer();
}

function adminDocs() {
  const f = S.ui.docFilter;
  let list = S.docs.filter(canEditDoc);
  if (isAdmin() && f !== 'mine' && f !== 'all') list = list.filter(d => f.startsWith('sec:') ? d.section === f.slice(4) : d.section === 'dept' && d.dept_id === f);
  list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return `${isAdmin() ? `<div class="toolbar"><select onchange="A.docFilter(this.value)">
      <option value="all">전체 보기</option>
      ${Object.entries(SECTION).filter(([k]) => k !== 'dept').map(([k, v]) => `<option value="sec:${k}" ${f === 'sec:' + k ? 'selected' : ''}>${v}</option>`).join('')}
      <optgroup label="부서 매뉴얼">${S.depts.map(d => `<option value="${d.id}" ${f === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</optgroup>
    </select><span class="count">${list.length}건</span></div>` : ''}
  <div class="table-card"><table><thead><tr><th>구분</th><th>분류</th><th>제목</th><th>최종 수정</th><th></th></tr></thead><tbody>
    ${list.map(d => `<tr><td>${d.section === 'dept' ? esc(deptName(d.dept_id)) : SECTION[d.section]}</td><td><span class="tag">${esc(d.category)}</span></td>
      <td><a href="#/doc/${d.id}">${esc(d.title)}</a></td><td>${fmt(d.updated_at)}</td>
      <td style="text-align:right;white-space:nowrap"><a class="link-btn" href="#/admin/edit/${d.id}">고치기</a> · <button class="link-btn danger" onclick="A.deleteDoc('${d.id}', this)">지우기</button></td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">아직 올린 자료가 없어요. "자료 올리기"에서 시작하세요.</td></tr>'}
  </tbody></table></div>`;
}

function editor(id) {
  const d = id ? docById(id) : null;
  if (id && !d) return '<div class="doc">자료를 찾을 수 없어요.</div>';
  if (d && !canEditDoc(d)) return '<div class="doc">이 자료를 고칠 권한이 없어요.</div>';
  const sec = d?.section || 'dept';
  const deptId = d?.dept_id || S.me.dept_id;
  const show = (secs) => `data-show="${secs}" ${secs.split(' ').includes(sec) ? '' : 'style="display:none"'}`;
  const att = d?.attachments || [];
  const catOpts = DEPT_CATS.includes(d?.category) || !d ? DEPT_CATS : [d.category, ...DEPT_CATS];
  return `<form class="form card" id="ed" style="padding:28px" onsubmit="A.saveDoc(event, ${id ? `'${id}'` : 'null'})">
    <h2 style="margin:0">${d ? '자료 고치기' : '새 자료 올리기'}</h2>
    ${isAdmin() ? `<div class="field"><label>어디에 올릴까요? <em>*</em></label>
      <select name="section" onchange="A.sectionChanged(this.value)">${Object.entries(SECTION).map(([k, v]) => `<option value="${k}" ${k === sec ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`
      : `<input type="hidden" name="section" value="dept">`}
    <div class="row2" ${show('dept')}>
      <div class="field"><label>부서 <em>*</em></label>
        ${isAdmin() ? `<select name="dept_id">${S.depts.map(x => `<option value="${x.id}" ${x.id === deptId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
          : `<input type="text" value="${esc(deptName(S.me.dept_id))}" disabled><input type="hidden" name="dept_id" value="${esc(S.me.dept_id)}"><small>담당자는 자기 부서에만 올릴 수 있어요</small>`}</div>
      <div class="field"><label>분류 <em>*</em></label><select name="category_dept">${catOpts.map(c => `<option ${c === d?.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
    </div>
    <div class="row2" ${show('protocol')}>
      <div class="field"><label>분류 태그 <em>*</em></label><input type="text" name="category_protocol" value="${esc(sec === 'protocol' ? d?.category : '')}" placeholder="예: 환자안전, 응급"></div>
      <div class="field"><label>태그 색</label><select name="tag_color">${Object.entries(COLORS).map(([k, v]) => `<option value="${k}" ${k === (d?.tag_color || 'blue') ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    </div>
    <div class="row2" ${show('orientation protocol intro')}>
      <div class="field"><label>보여줄 순서</label><input type="number" name="sort" value="${d?.sort ?? ''}" placeholder="작은 숫자가 먼저"></div>
      <div class="field" ${show('orientation')}><label>예상 소요 시간 (분)</label><input type="number" name="minutes" value="${d?.minutes ?? ''}"></div>
    </div>
    <div class="field"><label>제목 <em>*</em></label><input type="text" name="title" value="${esc(d?.title)}" required maxlength="120"></div>
    <div class="field"><label>한 줄 설명</label><input type="text" name="summary" value="${esc(d?.summary)}" maxlength="200" placeholder="목록과 카드에 보이는 짧은 설명"></div>
    <div class="field"><label>본문</label><textarea name="body" placeholder="내용을 적어주세요.">${esc(d?.body)}</textarea>
      <small>쓰는 법: 줄 맨 앞에 <b>##</b> 을 쓰면 소제목, <b>-</b> 는 점 목록, <b>1.</b> 은 번호 목록, <b>**글자**</b> 는 굵게. 첨부파일만 올릴 때도 핵심 단어를 적어두면 검색에 잘 걸려요.</small></div>
    ${att.length ? `<div class="field"><label>지금 붙어 있는 파일</label><div class="att-list">${att.map(a => `<div class="att-item" data-att="${a.id}">${icon(a.kind === 'image' ? 'image' : a.kind === 'video' ? 'video' : 'file')}<span class="name">${esc(a.file_name)} <small style="color:var(--muted)">${fmtSize(a.size)}</small></span><button type="button" class="link-btn danger" onclick="A.toggleAtt(this)">빼기</button></div>`).join('')}</div></div>` : ''}
    <div class="row2">
      <div class="field"><label>사진 넣기 (여러 장 가능)</label><div class="drop"><input type="file" name="images" accept="image/*" multiple></div></div>
      <div class="field"><label>첨부파일 (PDF·한글·워드 등, 여러 개 가능)</label><div class="drop"><input type="file" name="files" multiple></div></div>
    </div>
    <div class="row2">
      <div class="field"><label>영상 파일</label><div class="drop"><input type="file" name="video" accept="video/*"></div><small>파일 하나는 ${CONFIG.MAX_FILE_MB}MB까지. 큰 영상은 오른쪽에 링크로 넣어주세요.</small></div>
      <div class="field"><label>영상 링크 (유튜브 등)</label><input type="url" name="video_url" value="${esc(d?.video_url)}" placeholder="https://youtu.be/..."><small>유튜브는 "일부 공개"로 올리면 링크를 아는 사람만 볼 수 있어요.</small></div>
    </div>
    <div class="err" id="ed-err"></div>
    <div style="display:flex;gap:10px;justify-content:flex-end">
      <a class="btn sub" href="${d ? `#/doc/${d.id}` : '#/admin/docs'}">취소</a>
      <button class="btn primary" id="ed-save">${d ? '저장하기' : '올리기'}</button></div>
    <small style="color:var(--muted)">* 표시는 꼭 적어야 해요. 본문, 사진, 첨부파일, 영상 중 하나 이상이 있어야 해요. <b>환자 개인정보는 절대 올리지 마세요.</b></small>
  </form>`;
}

function adminForms() {
  const dId = isAdmin() ? (S.ui.formDept || S.me.dept_id) : S.me.dept_id;
  const list = S.forms.filter(f => f.dept_id === dId);
  return `${isAdmin() ? `<div class="toolbar"><select onchange="A.adminFormDept(this.value)">${S.depts.map(d => `<option value="${d.id}" ${d.id === dId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>` : ''}
  <form class="card form" style="padding:24px;margin-bottom:16px;max-width:none" onsubmit="A.addForm(event, '${dId}')">
    <div class="panel-title" style="margin:0"><span>${esc(deptName(dId))} 서식 올리기</span></div>
    <div class="row3" style="grid-template-columns:1fr 1fr auto;align-items:end">
      <div class="field"><label>서식 이름 <em>*</em></label><input type="text" name="name" required placeholder="예: 낙상위험 평가지"></div>
      <div class="field"><label>파일 <em>*</em></label><div class="drop" style="padding:8px 12px"><input type="file" name="file" required></div></div>
      <button class="btn primary">올리기</button>
    </div></form>
  <div class="table-card"><table><thead><tr><th>서식 이름</th><th>파일</th><th>올린 날</th><th></th></tr></thead><tbody>
    ${list.map(f => `<tr><td>${esc(f.name)}</td><td>${esc(f.file_name)}</td><td>${fmt(f.created_at)}</td>
      <td style="text-align:right;white-space:nowrap"><button class="link-btn" onclick="A.dlForm('${f.id}')">내려받기</button> · <button class="link-btn danger" onclick="A.deleteForm('${f.id}', this)">지우기</button></td></tr>`).join('')
      || '<tr><td colspan="4" class="empty">아직 올린 서식이 없어요.</td></tr>'}
  </tbody></table></div>`;
}

async function loadReadStatus() {
  const box = document.getElementById('read-box'); if (!box) return;
  await guard(async () => {
    let q = sb.from('profiles').select('id,name,staff_no,dept_id,joined_on,new_until').eq('active', true).gte('new_until', todayStr()).order('joined_on', { ascending: false });
    if (!isAdmin()) q = q.eq('dept_id', S.me.dept_id);
    const people = must(await q);
    const reads = people.length ? must(await sb.from('reads').select('user_id,document_id').in('user_id', people.map(p => p.id))) : [];
    const byUser = {}; reads.forEach(r => (byUser[r.user_id] ||= new Set()).add(r.document_id));
    box.className = '';
    box.innerHTML = `<div class="note">신규 입사자(입사일부터 3개월)가 오리엔테이션, 자기 부서 매뉴얼, 핵심 프로토콜을 얼마나 읽었는지 보여줘요.${isAdmin() ? '' : ' 우리 부서 신규 입사자만 보여요.'}</div>
    <div class="table-card light"><table><thead><tr><th>이름</th><th>직원 번호</th><th>부서</th><th>입사일</th><th>신규 기간</th><th>진행률</th><th>아직 안 읽은 자료</th></tr></thead><tbody>
      ${people.map(p => {
        const ids = trackedIds(p.dept_id); const r = byUser[p.id] || new Set();
        const done = ids.filter(id => r.has(id)).length; const pct = ids.length ? Math.round(done / ids.length * 100) : 0;
        const left = ids.filter(id => !r.has(id)).map(id => docById(id).title);
        return `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.staff_no)}</td><td>${esc(deptName(p.dept_id))}</td><td>${esc(p.joined_on)}</td><td>~ ${esc(p.new_until)}</td>
          <td><div class="mini-bar"><div class="bar"><i style="width:${pct}%"></i></div><b style="width:72px">${done}/${ids.length}</b></div></td>
          <td style="color:var(--muted);font-size:13px">${left.length ? `${esc(left.slice(0, 2).join(', '))}${left.length > 2 ? ` 외 ${left.length - 2}개` : ''}` : '<span class="stat on">모두 읽음</span>'}</td></tr>`;
      }).join('') || '<tr><td colspan="7" class="empty">지금 신규 기간인 직원이 없어요.</td></tr>'}
    </tbody></table></div>`;
  });
}

function adminFaq() {
  return `<form class="card form" style="padding:24px;margin-bottom:16px;max-width:none" onsubmit="A.addFaq(event)">
    <div class="panel-title" style="margin:0"><span>질문 추가</span></div>
    <div class="field"><label>질문 <em>*</em></label><input type="text" name="question" required></div>
    <div class="field"><label>답 <em>*</em></label><textarea name="answer" required style="min-height:90px"></textarea></div>
    <div style="display:flex;justify-content:flex-end"><button class="btn primary">추가</button></div></form>
  <div class="table-card"><table><thead><tr><th style="width:80px">순서</th><th>질문</th><th>답</th><th></th></tr></thead><tbody>
    ${S.faqs.map(f => `<tr data-faq="${f.id}"><td><input class="cell" type="number" name="sort" value="${f.sort}"></td>
      <td><input class="cell" type="text" name="question" value="${esc(f.question)}"></td>
      <td><textarea class="cell" name="answer" rows="2">${esc(f.answer)}</textarea></td>
      <td style="white-space:nowrap"><button class="btn small primary" onclick="A.saveFaq('${f.id}', this)">저장</button> <button class="btn small danger" onclick="A.deleteFaq('${f.id}', this)">지우기</button></td></tr>`).join('')
      || '<tr><td colspan="4" class="empty">아직 등록된 질문이 없어요.</td></tr>'}
  </tbody></table></div>`;
}

function adminDepts() {
  return `<div class="note">부서 이름 아래 한 줄 설명, 위치(층), 대표 내선번호를 고칠 수 있어요. 줄마다 [저장]을 눌러주세요.</div>
  <div class="table-card"><table><thead><tr><th>부서</th><th style="width:90px">약칭</th><th>한 줄 설명</th><th style="width:120px">위치</th><th style="width:110px">내선번호</th><th></th></tr></thead><tbody>
    ${S.depts.map(d => `<tr data-dept="${d.id}"><td><b>${esc(d.name)}</b></td>
      <td><input class="cell" name="abbr" value="${esc(d.abbr)}" maxlength="4"></td>
      <td><input class="cell" name="description" value="${esc(d.description)}"></td>
      <td><input class="cell" name="floor" value="${esc(d.floor)}" placeholder="예: 2층"></td>
      <td><input class="cell" name="ext" value="${esc(d.ext)}" placeholder="예: 1100"></td>
      <td><button class="btn small primary" onclick="A.saveDept('${d.id}', this)">저장</button></td></tr>`).join('')}
  </tbody></table></div>`;
}

async function loadAccounts() {
  const box = document.getElementById('acc-box'); if (!box) return;
  await guard(async () => {
    const people = must(await sb.from('profiles').select('*').order('created_at', { ascending: false }));
    const today = todayStr();
    box.className = '';
    box.innerHTML = `<form class="card form" style="padding:24px;margin-bottom:16px;max-width:none" onsubmit="A.createAccount(event)">
      <div class="panel-title" style="margin:0"><span>계정 만들기</span></div>
      <div class="row3">
        <div class="field"><label>직원 번호 <em>*</em></label><input type="text" name="staff_no" required pattern="[A-Za-z0-9]{2,20}" placeholder="알파벳+숫자 또는 숫자"></div>
        <div class="field"><label>이름 <em>*</em></label><input type="text" name="name" required></div>
        <div class="field"><label>부서 <em>*</em></label><select name="dept_id">${S.depts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
        <div class="field"><label>역할</label><select name="role"><option value="staff">일반</option><option value="manager">부서 담당자</option><option value="admin">관리자</option></select></div>
        <div class="field"><label>입사일</label><input type="date" name="joined_on" value="${today}"><small>입사일부터 3개월 동안 신규 입사자로 봐요</small></div>
        <div class="field"><label>첫 비밀번호 <em>*</em></label><input type="text" name="password" value="${randomPw()}" minlength="8" required><small>직원에게 알려주세요. 첫 로그인 때 바꾸게 돼요</small></div>
      </div>
      <div class="err" id="acc-err"></div>
      <div style="display:flex;justify-content:flex-end"><button class="btn primary">만들기</button></div></form>
    <div class="table-card"><table><thead><tr><th>직원 번호</th><th>이름</th><th>부서</th><th>역할</th><th>입사일</th><th>신규 기간 끝</th><th>상태</th><th></th></tr></thead><tbody>
      ${people.map(p => `<tr data-acc="${p.id}">
        <td>${esc(p.staff_no)}</td><td><input class="cell" name="name" value="${esc(p.name)}" style="width:90px"></td>
        <td><select class="cell" name="dept_id">${S.depts.map(d => `<option value="${d.id}" ${d.id === p.dept_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></td>
        <td><select class="cell" name="role" ${p.id === S.me.id ? 'disabled' : ''}>${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${k === p.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td><input class="cell" type="date" name="joined_on" value="${esc(p.joined_on)}"></td>
        <td><input class="cell" type="date" name="new_until" value="${esc(p.new_until || '')}"></td>
        <td>${!p.active ? '<span class="stat bad">퇴사</span>' : isNewHire(p) ? '<span class="stat on">신규</span>' : '<span class="stat off">사용 중</span>'}</td>
        <td style="white-space:nowrap"><button class="btn small primary" onclick="A.saveAccount('${p.id}', this)">저장</button>
          <button class="link-btn" onclick="A.resetPw('${p.id}', this)">비밀번호 초기화</button>
          ${p.id === S.me.id ? '' : ` · <button class="link-btn danger" onclick="A.toggleActive('${p.id}', ${p.active}, this)">${p.active ? '퇴사 처리' : '다시 사용'}</button>`}</td></tr>`).join('')}
    </tbody></table></div>`;
  });
}

async function callAdmin(body) {
  const { data, error } = await sb.functions.invoke('admin-users', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* 무시 */ }
    throw new Error(msg);
  }
  return data;
}

// ---------------------------------------------------------------------
// 화면 전환
// ---------------------------------------------------------------------
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  return { a: parts[0] || 'home', b: parts[1], c: parts[2] };
}
function render() {
  if (!configured) {
    app.innerHTML = msgView('설정이 필요해요', `<p><b>site/js/config.js</b> 파일에 Supabase 주소와 anon key를 넣어주세요.</p><p>자세한 순서는 저장소의 <b>설치_가이드.md</b>에 있어요.</p>`);
    return;
  }
  if (!S.me) { app.innerHTML = viewLogin(); return; }
  if (S.me.must_change_pw) { app.innerHTML = viewChangePw(); return; }
  const r = route();
  const key = location.hash;
  if (r.a === 'doc') app.innerHTML = viewDoc(r.b);
  else if (r.a === 'admin') app.innerHTML = viewAdmin(r.b || 'docs', r.c);
  else app.innerHTML = viewHome();
  if (S.pendingScroll) { const id = S.pendingScroll; S.pendingScroll = null; requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView()); }
  else if (key !== S.lastRoute) window.scrollTo(0, 0);
  S.lastRoute = key;
  hydrateMedia();
  if (r.a === 'admin' && r.b === 'read') loadReadStatus();
  if (r.a === 'admin' && r.b === 'accounts' && isAdmin()) loadAccounts();
}
window.addEventListener('hashchange', render);

// ---------------------------------------------------------------------
// 동작 (화면의 버튼이 부르는 것들)
// ---------------------------------------------------------------------
const A = {
  goSec(id) {
    S.pendingScroll = id;
    if (route().a === 'home') render(); else location.hash = '#/';
  },
  async login(e) {
    e.preventDefault();
    const f = e.target; const no = f.no.value.trim(); const pw = f.pw.value;
    const btn = f.querySelector('button');
    if (!/^[A-Za-z0-9]{2,20}$/.test(no)) { S.ui.loginError = '직원 번호는 알파벳과 숫자만 적어주세요.'; render(); return; }
    btn.disabled = true; btn.textContent = '로그인 중…';
    const { data, error } = await sb.auth.signInWithPassword({ email: `${no.toLowerCase()}@${CONFIG.EMAIL_DOMAIN}`, password: pw });
    if (error) { S.ui.loginError = '직원 번호 또는 비밀번호가 맞지 않아요.'; render(); document.getElementById('no').value = no; return; }
    S.ui.loginError = '';
    await afterLogin(data.user);
  },
  async changePw(e) {
    e.preventDefault();
    const f = e.target; const err = document.getElementById('pw-err');
    if (f.p1.value.length < 8) { err.textContent = '8자 이상으로 정해주세요.'; return; }
    if (f.p1.value !== f.p2.value) { err.textContent = '두 비밀번호가 서로 달라요.'; return; }
    await guard(async () => {
      must(await sb.auth.updateUser({ password: f.p1.value }));
      must(await sb.rpc('mark_password_changed'));
      S.me.must_change_pw = false;
      await loadAll(); toast('비밀번호를 바꿨어요'); location.hash = '#/'; render();
    }, f.querySelector('button'));
  },
  async logout() {
    await sb.auth.signOut();
    S.me = null; S.ui.q = ''; S.ui.openCard = null; S.ui.openDepts.clear();
    location.hash = ''; render();
  },
  openCard(k, force) {
    S.ui.openCard = (S.ui.openCard === k && !force) ? null : k;
    if (route().a !== 'home') { S.pendingScroll = 'sec-quick'; location.hash = '#/'; return; }
    render();
    if (force) requestAnimationFrame(() => document.getElementById('sec-quick')?.scrollIntoView());
  },
  formDept(id) { S.ui.formDept = id; document.getElementById('quick-panel').innerHTML = quickPanel(); },
  extSearch(v) { S.ui.extQ = v; document.getElementById('ext-table').innerHTML = extTable(); },
  search(v) { S.ui.q = v; document.getElementById('dept-list').innerHTML = deptList(); },
  toggleDept(id) { S.ui.openDepts.has(id) ? S.ui.openDepts.delete(id) : S.ui.openDepts.add(id); document.getElementById('dept-list').innerHTML = deptList(); },
  dlForm(id) { const f = S.forms.find(x => x.id === id); if (f) download(f.file_path, f.file_name); },
  dlAtt(docId, attId) { const a = docById(docId)?.attachments.find(x => x.id === attId); if (a) download(a.file_path, a.file_name); },
  async markRead(id, btn) {
    await guard(async () => {
      must(await sb.from('reads').upsert({ user_id: S.me.id, document_id: id }, { onConflict: 'user_id,document_id', ignoreDuplicates: true }));
      S.reads.add(id); toast('읽음 완료! 진행률에 반영됐어요'); render();
    }, btn);
  },

  // --- 자료 올리기 / 고치기
  sectionChanged(v) {
    document.querySelectorAll('#ed [data-show]').forEach(el => { el.style.display = el.dataset.show.split(' ').includes(v) ? '' : 'none'; });
  },
  toggleAtt(btn) {
    const row = btn.closest('.att-item'); const on = row.classList.toggle('removed');
    btn.textContent = on ? '되돌리기' : '빼기';
  },
  async saveDoc(e, id) {
    e.preventDefault();
    const f = e.target; const err = document.getElementById('ed-err'); err.textContent = '';
    const fd = new FormData(f);
    const section = isAdmin() ? fd.get('section') : 'dept';
    const old = id ? docById(id) : null;
    const images = fd.getAll('images').filter(x => x.size);
    const files = fd.getAll('files').filter(x => x.size);
    const video = fd.getAll('video').filter(x => x.size);
    const removeIds = [...f.querySelectorAll('.att-item.removed')].map(x => x.dataset.att);
    const keep = (old?.attachments || []).filter(a => !removeIds.includes(a.id));
    const row = {
      section,
      dept_id: section === 'dept' ? (isAdmin() ? fd.get('dept_id') : S.me.dept_id) : null,
      category: section === 'dept' ? fd.get('category_dept') : section === 'protocol' ? String(fd.get('category_protocol') || '').trim() : SECTION[section],
      tag_color: section === 'protocol' ? fd.get('tag_color') : 'blue',
      title: String(fd.get('title') || '').trim(),
      summary: String(fd.get('summary') || '').trim(),
      body: String(fd.get('body') || '').trim(),
      video_url: String(fd.get('video_url') || '').trim() || null,
      sort: section === 'dept' ? 0 : (parseInt(fd.get('sort'), 10) || 0),
      minutes: section === 'orientation' ? (parseInt(fd.get('minutes'), 10) || null) : null,
      updated_by: S.me.id,
    };
    if (!row.title) { err.textContent = '제목을 적어주세요.'; return; }
    if (section === 'protocol' && !row.category) { err.textContent = '분류 태그를 적어주세요. (예: 환자안전)'; return; }
    if (row.video_url && !safeUrl(row.video_url)) { err.textContent = '영상 링크는 https:// 로 시작해야 해요.'; return; }
    if (!row.body && !keep.length && !images.length && !files.length && !video.length && !row.video_url) { err.textContent = '본문, 사진, 첨부파일, 영상 중 하나 이상을 넣어주세요.'; return; }
    try { checkSizes([...images, ...files, ...video]); } catch (x) { err.textContent = x.message; return; }

    const btn = document.getElementById('ed-save'); btn.textContent = '저장 중…';
    await guard(async () => {
      let docId = id;
      if (id) must(await sb.from('documents').update(row).eq('id', id));
      else docId = must(await sb.from('documents').insert({ ...row, author_name: S.me.name, created_by: S.me.id }).select('id').single()).id;

      const prefix = (section === 'dept' ? `dept/${row.dept_id}` : 'common') + `/${docId}`;
      const add = [];
      for (const [list, k] of [[images, 'image'], [files, 'file'], [video, 'video']]) {
        for (const file of list) add.push({ document_id: docId, kind: k, file_path: await uploadFile(prefix, file), file_name: file.name, size: file.size });
      }
      if (add.length) must(await sb.from('attachments').insert(add));
      if (removeIds.length) {
        const rm = old.attachments.filter(a => removeIds.includes(a.id));
        must(await sb.from('attachments').delete().in('id', removeIds));
        await sb.storage.from(BUCKET).remove(rm.map(a => a.file_path));
      }
      await loadAll();
      toast(id ? '저장했어요' : '올렸어요');
      location.hash = `#/doc/${docId}`;
    }, btn);
    btn.textContent = id ? '저장하기' : '올리기';
  },
  async deleteDoc(id, btn) {
    const d = docById(id); if (!d) return;
    if (!confirm(`"${d.title}" 자료를 지울까요? 첨부파일도 함께 지워지고 되돌릴 수 없어요.`)) return;
    await guard(async () => {
      const paths = (d.attachments || []).map(a => a.file_path);
      must(await sb.from('documents').delete().eq('id', id));
      if (paths.length) await sb.storage.from(BUCKET).remove(paths);
      await loadAll(); toast('지웠어요'); render();
    }, btn);
  },
  docFilter(v) { S.ui.docFilter = v; render(); },

  // --- 서식
  adminFormDept(v) { S.ui.formDept = v; render(); },
  async addForm(e, deptId) {
    e.preventDefault();
    const f = e.target; const file = f.file.files[0]; const name = f.name.value.trim();
    if (!file || !name || !canEditDept(deptId)) return;
    await guard(async () => {
      checkSizes([file]);
      const path = await uploadFile(`forms/${deptId}`, file);
      must(await sb.from('forms').insert({ dept_id: deptId, name, file_path: path, file_name: file.name }));
      await loadAll(); toast('서식을 올렸어요'); render();
    }, f.querySelector('button'));
  },
  async deleteForm(id, btn) {
    const f = S.forms.find(x => x.id === id); if (!f || !confirm(`"${f.name}" 서식을 지울까요?`)) return;
    await guard(async () => {
      must(await sb.from('forms').delete().eq('id', id));
      await sb.storage.from(BUCKET).remove([f.file_path]);
      await loadAll(); toast('지웠어요'); render();
    }, btn);
  },

  // --- 자주 묻는 질문
  async addFaq(e) {
    e.preventDefault(); const f = e.target;
    await guard(async () => {
      const sort = S.faqs.reduce((m, x) => Math.max(m, x.sort), 0) + 1;
      must(await sb.from('faqs').insert({ question: f.question.value.trim(), answer: f.answer.value.trim(), sort }));
      await loadAll(); toast('추가했어요'); render();
    }, f.querySelector('button'));
  },
  async saveFaq(id, btn) {
    const tr = document.querySelector(`[data-faq="${id}"]`); const v = n => tr.querySelector(`[name=${n}]`).value.trim();
    if (!v('question') || !v('answer')) { toast('질문과 답을 모두 적어주세요', true); return; }
    await guard(async () => {
      must(await sb.from('faqs').update({ question: v('question'), answer: v('answer'), sort: parseInt(v('sort'), 10) || 0 }).eq('id', id));
      await loadAll(); toast('저장했어요'); render();
    }, btn);
  },
  async deleteFaq(id, btn) {
    if (!confirm('이 질문을 지울까요?')) return;
    await guard(async () => { must(await sb.from('faqs').delete().eq('id', id)); await loadAll(); toast('지웠어요'); render(); }, btn);
  },

  // --- 부서
  async saveDept(id, btn) {
    const tr = document.querySelector(`[data-dept="${id}"]`); const v = n => tr.querySelector(`[name=${n}]`).value.trim();
    if (!v('abbr')) { toast('약칭을 적어주세요', true); return; }
    await guard(async () => {
      must(await sb.from('departments').update({ abbr: v('abbr'), description: v('description'), floor: v('floor'), ext: v('ext') }).eq('id', id));
      await loadAll(); toast('저장했어요');
    }, btn);
  },

  // --- 직원 계정
  async createAccount(e) {
    e.preventDefault();
    const f = e.target; const fd = Object.fromEntries(new FormData(f));
    const err = document.getElementById('acc-err'); err.textContent = '';
    await guard(async () => {
      try { await callAdmin({ action: 'create', ...fd }); }
      catch (x) { err.textContent = x.message; return; }
      toast(`${fd.name}님 계정을 만들었어요. 직원 번호 ${fd.staff_no} / 첫 비밀번호 ${fd.password}`);
      render();
    }, f.querySelector('button'));
  },
  async saveAccount(id, btn) {
    const tr = document.querySelector(`[data-acc="${id}"]`); const v = n => tr.querySelector(`[name=${n}]`).value;
    const upd = { name: v('name').trim(), dept_id: v('dept_id'), joined_on: v('joined_on'), new_until: v('new_until') || null };
    if (id !== S.me.id) upd.role = v('role');
    if (!upd.name) { toast('이름을 적어주세요', true); return; }
    await guard(async () => { must(await sb.from('profiles').update(upd).eq('id', id)); toast('저장했어요'); render(); }, btn);
  },
  async resetPw(id, btn) {
    const pw = prompt('새 비밀번호를 정해주세요 (8자 이상). 직원은 다음 로그인 때 다시 바꾸게 돼요.', randomPw());
    if (pw === null) return;
    if (pw.length < 8) { toast('8자 이상이어야 해요', true); return; }
    await guard(async () => { await callAdmin({ action: 'reset_password', user_id: id, password: pw }); toast(`비밀번호를 "${pw}"(으)로 초기화했어요`); }, btn);
  },
  async toggleActive(id, active, btn) {
    if (!confirm(active ? '이 직원의 로그인을 막을까요? (퇴사 처리)' : '이 직원이 다시 로그인할 수 있게 할까요?')) return;
    await guard(async () => { await callAdmin({ action: active ? 'deactivate' : 'activate', user_id: id }); toast('바꿨어요'); render(); }, btn);
  },
};
window.A = A;

// ---------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------
(async function boot() {
  if (!configured) { render(); return; }
  const { data: { session } } = await sb.auth.getSession();
  if (session) await afterLogin(session.user); else render();
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && S.me) { S.me = null; render(); } });
})();
