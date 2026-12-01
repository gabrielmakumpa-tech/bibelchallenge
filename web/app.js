'use strict';
const $ = id => document.getElementById(id);
const berlinDate = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const today = berlinDate();
const currentDay = today < '2026-12-01' ? 1 : today > '2026-12-24' ? 24 : Number(today.slice(-2));
const requested = Number(new URLSearchParams(location.search).get('kapitel'));
let selected = Number.isInteger(requested) && requested >= 1 && requested <= 24 ? requested : currentDay;
let authMode = 'login';
let chapters = [], completed = new Set(), session = null, community = null, fontSize = 1.15;
let chapterSocial = {likes:[],comments:[]}, socialLoading = false, renderSequence = 0, progressBusy = false;
const drafts = new Map();
const commentIds = new Map();
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function announce(message) { $('notice').textContent = message; $('notice').hidden = !message; }
async function api(path, method = 'GET', data) {
  const response = await fetch('/api/' + path, {method,headers:data ? {'Content-Type':'application/json'} : {},body:data ? JSON.stringify(data) : undefined});
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { session = null; completed.clear(); location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search)); }
    throw new Error(result.error || 'Die Anfrage ist fehlgeschlagen.');
  }
  return result;
}
function signedIn() {
  if (!session?.authenticated) { openAuth(); return false; }
  if (!session.user) { openProfile(); return false; }
  return true;
}
function openProfile() {
  $('displayName').value = session?.user?.name || '';
  $('profileError').textContent = '';
  $('profile').showModal();
}
function updateAccount() {
  $('account').textContent = session?.user?.name || 'Anmelden';
  $('account').href = session?.authenticated ? '#profil' : '#anmelden';
  $('storageNote').textContent = session?.user ? 'Dein Fortschritt wird in deinem Benutzerkonto gespeichert.' : 'Melde dich an, um Fortschritt, Likes und Kommentare zu speichern.';
}
$('account').addEventListener('click', event => { event.preventDefault(); if (session?.authenticated) openProfile(); else openAuth(); });
function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === 'register';
  $('authTitle').textContent = registering ? 'Konto erstellen' : 'Anmelden';
  $('authSubmit').textContent = registering ? 'Konto erstellen' : 'Anmelden';
  $('registerName').hidden = !registering;
  $('registerDisplayName').required = registering;
  $('authPassword').autocomplete = registering ? 'new-password' : 'current-password';
  $('authHelp').textContent = registering ? 'Mindestens 12 Zeichen für dein Passwort. Dein Anzeigename, Lesefortschritt, Likes und Kommentare sind für angemeldete Mitglieder sichtbar. Deine E-Mail-Adresse bleibt privat.' : 'Melde dich mit deinem Benutzerkonto an.';
  $('switchAuth').textContent = registering ? 'Ich habe schon ein Konto' : 'Neues Konto erstellen';
  $('authError').textContent = '';
}
function openAuth() {
  setAuthMode('login');
  if (!$('auth').open) $('auth').showModal();
}
$('switchAuth').addEventListener('click',() => setAuthMode(authMode === 'login' ? 'register' : 'login'));
$('closeAuth').addEventListener('click',() => $('auth').close());
$('authForm').addEventListener('submit',async event => {
  event.preventDefault();
  $('authSubmit').disabled = true;
  $('authError').textContent = '';
  try {
    await api('auth/' + authMode,'POST',{email:$('authEmail').value,password:$('authPassword').value,name:$('registerDisplayName').value,remember:$('authRemember').checked});
    $('authPassword').value = '';
    $('auth').close();
    await loadSession(); render();
    const view = location.hash.slice(1);
    if (view === 'stats' || view === 'people') showView(view);
    announce('Du bist angemeldet.');
  } catch (error) { $('authError').textContent = error.message; }
  finally { $('authSubmit').disabled = false; }
});
$('logout').addEventListener('click',async () => {
  $('logout').disabled = true;
  try {
    await api('auth/logout','POST',{});
    session = null; completed.clear(); drafts.clear(); commentIds.clear();
    $('profile').close(); $('userDetail').close();
    $('statsContent').replaceChildren(); $('peopleContent').replaceChildren();
    $('authEmail').value = ''; $('authPassword').value = '';
    location.replace('/login');
  } catch (error) { announce(error.message); }
  finally { $('logout').disabled = false; }
});
$('closeProfile').addEventListener('click', () => $('profile').close());
$('closeDetail').addEventListener('click', () => $('userDetail').close());
$('profileForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try { session.user = await api('profile','PUT',{name:$('displayName').value}); $('profile').close(); updateAccount(); await loadSession(); await loadSocial(); announce('Dein Profil wurde gespeichert.'); }
  catch (error) { $('profileError').textContent = error.message; }
  finally { button.disabled = false; }
});
$('season').textContent = today < '2026-12-01' ? 'Wir starten am 1. Dezember. Du kannst schon hineinschauen.' : today > '2026-12-24' ? 'Alle 24 Kapitel sind bereit. Lies in deinem Tempo weiter.' : 'Heute lesen wir Lukas ' + currentDay + '.';
const start = document.querySelector('.intro .primary');
start.textContent = today >= '2026-12-01' && today <= '2026-12-24' ? 'Heutiges Kapitel lesen' : 'Mit Lukas 1 starten';
start.addEventListener('click', () => { selected = today >= '2026-12-01' && today <= '2026-12-24' ? currentDay : 1; showView('reading'); render(); });
for (let n = 1; n <= 24; n++) {
  const option = element('option',null,'Lukas ' + n); option.value = n; $('chapterSelect').append(option);
  const button = element('button','day'); button.dataset.chapter = n;
  button.append(element('strong',null,n),element('small',null,'DEZ'));
  button.addEventListener('click', () => { selected = n; render(); }); $('days').append(button);
}
function updateProgress() {
  $('count').textContent = completed.size;
  $('percent').textContent = Math.round(completed.size / 24 * 100) + ' %';
  $('bar').style.width = completed.size / 24 * 100 + '%';
  document.querySelectorAll('.day').forEach(button => {
    const n = Number(button.dataset.chapter);
    button.classList.toggle('read',completed.has(n)); button.classList.toggle('selected',n === selected);
    button.classList.toggle('today',today === '2026-12-' + String(n).padStart(2,'0'));
    button.setAttribute('aria-pressed',String(n === selected));
    button.setAttribute('aria-label',n + '. Dezember · Lukas ' + n + (completed.has(n) ? ' · Gelesen' : ''));
  });
  $('mark').textContent = completed.has(selected) ? '✓ Gelesen · Markierung aufheben' : 'Als gelesen markieren';
  $('mark').setAttribute('aria-pressed',String(completed.has(selected)));
  $('mark').disabled = !chapters.length || progressBusy;
  $('readStatus').textContent = completed.size === 24 ? 'Alle 24 Kapitel gelesen.' : completed.has(selected) ? 'Du hast dieses Kapitel als gelesen markiert.' : '';
}
function socialFor(verse) {
  return {like:chapterSocial.likes.find(item => item.verse === verse),comments:chapterSocial.comments.filter(item => item.verse === verse)};
}
function renderSocial(container, verse, chapter) {
  container.replaceChildren();
  const {like,comments} = socialFor(verse);
  const likeButton = element('button',like?.mine ? 'verse-like active' : 'verse-like',(like?.mine ? '♥ ' : '♡ ') + (like?.count || 0));
  likeButton.setAttribute('aria-label','Lukas ' + chapter + ', Vers ' + verse + ' liken');
  likeButton.setAttribute('aria-pressed',String(!!like?.mine));
  likeButton.disabled = socialLoading;
  likeButton.addEventListener('click', async () => {
    if (!signedIn()) return;
    likeButton.disabled = true;
    try { await api('likes','PUT',{chapter,verse,liked:!like?.mine}); if (selected === chapter) await loadSocial(); }
    catch (error) { announce(error.message); likeButton.disabled = false; }
  });
  const details = element('details','verse-comments');
  const summary = element('summary',null,'Kommentare · ' + comments.length);
  summary.setAttribute('aria-label','Kommentare zu Lukas ' + chapter + ', Vers ' + verse);
  details.append(summary);
  details.addEventListener('toggle',() => { if (details.open) drafts.set('open:' + chapter + ':' + verse,true); else drafts.delete('open:' + chapter + ':' + verse); });
  details.open = drafts.has('open:' + chapter + ':' + verse);
  for (const comment of comments) {
    const row = element('article','comment');
    const author = element('button','author',comment.name);
    author.addEventListener('click',() => openUser(comment.user_id));
    row.append(author,element('time','comment-time',new Date(comment.created_at).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'})),element('p',null,comment.body));
    if (comment.user_id === session?.user?.id) {
      const remove = element('button','delete-comment','Löschen');
      remove.addEventListener('click',async () => {
        remove.disabled = true;
        try { await api('comments/' + comment.id,'DELETE'); if (selected === chapter) await loadSocial(); }
        catch (error) { announce(error.message); remove.disabled = false; }
      }); row.append(remove);
    }
    details.append(row);
  }
  const form = element('form','comment-form');
  const textarea = element('textarea'); textarea.maxLength = 2000; textarea.required = true;
  textarea.placeholder = 'Dein Gedanke zu diesem Vers …'; textarea.setAttribute('aria-label','Kommentar zu Lukas ' + chapter + ', Vers ' + verse);
  const draftKey = chapter + ':' + verse;
  textarea.value = drafts.get(draftKey) || '';
  textarea.addEventListener('input',() => { drafts.set(draftKey,textarea.value); commentIds.delete(draftKey); });
  const submit = element('button','comment-submit','Kommentieren'); submit.type = 'submit';
  form.append(textarea,submit);
  form.addEventListener('submit',async event => {
    event.preventDefault(); if (!signedIn()) return;
    if (!textarea.value.trim()) return;
    submit.disabled = true;
    const id = commentIds.get(draftKey) || crypto.randomUUID(); commentIds.set(draftKey,id);
    try {
      await api('comments','POST',{id,chapter,verse,body:textarea.value}); drafts.delete(draftKey); commentIds.delete(draftKey);
      if (selected === chapter) await loadSocial();
    } catch (error) { announce(error.message); submit.disabled = false; }
  });
  details.append(form);
  container.append(likeButton,details);
}
async function loadSocial() {
  const chapter = selected, sequence = ++renderSequence;
  chapterSocial = {likes:[],comments:[]};
  socialLoading = !!session?.user;
  if (!socialLoading) { refreshSocial(); return; }
  refreshSocial();
  try {
    const result = await api('chapter?chapter=' + chapter);
    if (sequence !== renderSequence) return;
    chapterSocial = result;
  } catch (error) { if (sequence === renderSequence) announce(error.message); }
  finally { if (sequence === renderSequence) { socialLoading = false; refreshSocial(); } }
}
function refreshSocial() {
  document.querySelectorAll('.verse-social').forEach(container => renderSocial(container,container.dataset.verse,Number(container.dataset.chapter)));
}
function render() {
  $('chapterTitle').textContent = 'Lukas ' + selected; $('readDate').textContent = selected + '. Dezember 2026';
  $('chapterSelect').value = selected; $('prev').disabled = selected === 1; $('next').disabled = selected === 24;
  const url = new URL(location.href); url.searchParams.set('kapitel',selected); history.replaceState(null,'',url);
  if (chapters.length) {
    $('passage').replaceChildren();
    for (const block of chapters[selected-1].blocks) {
      if (block.heading) { $('passage').append(element('h3',null,block.heading)); continue; }
      if (!block.verse) { $('passage').append(element('p',null,block.text)); continue; }
      const row = element('div','verse'); row.id = 'vers-' + block.verse;
      const text = element('p'); text.innerHTML = '<sup>' + block.verse + '</sup>' + block.html;
      const social = element('div','verse-social'); social.dataset.verse = block.verse; social.dataset.chapter = selected;
      row.append(text,social); $('passage').append(row);
    }
  }
  updateProgress(); updateAccount(); loadSocial();
}
$('prev').addEventListener('click',() => { selected = Math.max(1,selected-1); render(); $('reading').scrollIntoView(); });
$('next').addEventListener('click',() => { selected = Math.min(24,selected+1); render(); $('reading').scrollIntoView(); });
$('chapterSelect').addEventListener('change',event => { selected = Number(event.target.value); render(); });
$('mark').addEventListener('click',async () => {
  if (!signedIn()) return;
  const chapter = selected, read = !completed.has(chapter); progressBusy = true; updateProgress();
  try { await api('progress','PUT',{chapter,read}); if (read) completed.add(chapter); else completed.delete(chapter); }
  catch (error) { announce(error.message); }
  finally { progressBusy = false; updateProgress(); }
});
function resize(change) { fontSize = Math.max(.95,Math.min(1.6,fontSize+change)); document.documentElement.style.setProperty('--reader',fontSize + 'rem'); }
$('smaller').addEventListener('click',() => resize(-.1)); $('larger').addEventListener('click',() => resize(.1));
$('passage').addEventListener('click',event => { const button = event.target.closest('[data-note]'); if (button) { $('note').querySelector('p').textContent = button.dataset.note; $('note').showModal(); } });
$('note').querySelector('button').addEventListener('click',() => $('note').close());
async function loadSession() {
  session = await api('me'); completed = new Set(session.progress.map(item => item.chapter)); updateAccount(); updateProgress();
  document.querySelector('.legacy-import')?.remove();
  let previous = [];
  try { const data = JSON.parse(localStorage.getItem('lukas-advent-2026-progress') || '[]'); if (Array.isArray(data)) previous = data.filter(n => Number.isInteger(n) && n >= 1 && n <= 24 && !completed.has(n)); } catch {}
  if (session.user && previous.length) {
    const card = element('div','legacy-import glass'); card.append(element('p',null,previous.length + ' gelesene Kapitel aus diesem Browser in dein Konto übernehmen?'));
    const button = element('button','primary','Fortschritt übernehmen');
    button.addEventListener('click',async () => {
      button.disabled = true;
      try { for (const chapter of previous) await api('progress','PUT',{chapter,read:true}); localStorage.removeItem('lukas-advent-2026-progress'); await loadSession(); announce('Dein bisheriger Fortschritt wurde übernommen.'); }
      catch (error) { announce(error.message); button.disabled = false; }
    }); card.append(button); document.querySelector('.progress').after(card);
  }
}
function showView(view) {
  const reading = view === 'reading';
  document.querySelector('.intro').hidden = !reading; document.querySelector('.progress').hidden = !reading; document.querySelector('.layout').hidden = !reading;
  document.querySelector('.legacy-import')?.toggleAttribute('hidden',!reading);
  $('stats').hidden = view !== 'stats'; $('people').hidden = view !== 'people';
  if (!reading) loadCommunity(view);
}
for (const link of document.querySelectorAll('[data-view]')) link.addEventListener('click',() => showView(link.dataset.view));
function metric(label, value) { const card = element('div','metric glass'); card.append(element('strong',null,value),element('span',null,label)); return card; }
function chapterDots(progress) {
  const row = element('div','chapter-dots');
  for (let n = 1; n <= 24; n++) { const read = progress.some(item => item.chapter === n); const dot = element('span',read ? 'done' : '',String(n)); dot.title = 'Lukas ' + n + (read ? ' · gelesen' : ' · offen'); row.append(dot); }
  return row;
}
async function loadCommunity(view) {
  const target = view === 'stats' ? $('statsContent') : $('peopleContent');
  target.replaceChildren(element('p',null,'Wird geladen …'));
  if (!signedIn()) { target.replaceChildren(element('p',null,'Melde dich an und lege dein Profil an, um die Community und Statistiken zu sehen.')); return; }
  try {
    community = await api('community'); target.replaceChildren();
    if (view === 'stats') {
      const cards = element('div','metrics');
      const chaptersRead = community.progress.length;
      cards.append(metric('Teilnehmende',community.users.length),metric('Kapitel gelesen',chaptersRead),metric('Likes',community.users.reduce((sum,u) => sum+u.likes,0)),metric('Kommentare',community.users.reduce((sum,u) => sum+u.comments,0)));
      target.append(cards);
      const chart = element('section','glass chapter-chart'); chart.append(element('h3',null,'Gelesene Kapitel in der Gruppe'));
      if (!community.users.length) chart.append(element('p',null,'Sobald jemand mitliest, erscheint hier der Fortschritt.'));
      for (let n = 1; n <= 24; n++) {
        const count = community.progress.filter(item => item.chapter === n).length;
        const row = element('div','chart-row'); const track = element('div','track'); const bar = element('div','chart-fill'); bar.style.width = (community.users.length ? count/community.users.length*100 : 0) + '%'; track.append(bar);
        row.append(element('span',null,'Lukas ' + n),track,element('span',null,count + '/' + community.users.length)); chart.append(row);
      }
      target.append(chart);
    } else {
      if (!community.users.length) target.append(element('p',null,'Noch keine Profile. Sei dabei und lege dein Profil an.'));
      const grid = element('div','people-grid');
      for (const user of community.users) {
        const card = element('article','person-card glass'); const name = element('button','person-name',user.name); name.addEventListener('click',() => openUser(user.id));
        const progress = community.progress.filter(item => item.user_id === user.id);
        card.append(name,element('p','person-meta',user.chapters + '/24 Kapitel · ' + user.likes + ' Likes · ' + user.comments + ' Kommentare'),chapterDots(progress));
        const onTime = progress.filter(item => item.read_date === '2026-12-' + String(item.chapter).padStart(2,'0')).length;
        card.append(element('p','person-meta',onTime + ' am vorgesehenen Tag gelesen')); grid.append(card);
      }
      target.append(grid);
    }
  } catch (error) { target.replaceChildren(element('p','error',error.message)); }
}
function chapterLink(chapter,verse,text) {
  const link = element('a','chapter-link',text); link.href = '?kapitel=' + chapter + '#vers-' + verse;
  link.addEventListener('click',event => { event.preventDefault(); $('userDetail').close(); selected = chapter; showView('reading'); render(); document.getElementById('vers-' + verse)?.scrollIntoView(); }); return link;
}
async function openUser(id) {
  $('detailContent').replaceChildren(element('p',null,'Profil wird geladen …')); if (!$('userDetail').open) $('userDetail').showModal();
  try {
    const data = await api('user?id=' + encodeURIComponent(id));
    const container = $('detailContent'); container.replaceChildren(element('h2',null,data.user.name));
    container.append(element('p',null,data.progress.length + '/24 Kapitel · ' + data.likes.length + ' Likes · ' + data.comments.length + ' Kommentare'),chapterDots(data.progress));
    container.append(element('h3',null,'Markierte Verse'));
    if (!data.likes.length) container.append(element('p',null,'Bisher keine Likes.'));
    const liked = element('div','liked-verses'); for (const like of data.likes) liked.append(chapterLink(like.chapter,like.verse,'Lukas ' + like.chapter + ',' + like.verse)); container.append(liked);
    container.append(element('h3',null,'Kommentare'));
    if (!data.comments.length) container.append(element('p',null,'Bisher keine Kommentare.'));
    for (const comment of data.comments) { const row = element('article','comment'); row.append(chapterLink(comment.chapter,comment.verse,'Lukas ' + comment.chapter + ',' + comment.verse),element('p',null,comment.body)); container.append(row); }
  } catch (error) { $('detailContent').replaceChildren(element('p','error',error.message)); }
}
async function initialize() {
  try {
    await loadSession();
    if (!session?.authenticated) {
      location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search));
      return;
    }
    const response = await fetch('/chapters.json');
    if (response.status === 401) { location.replace('/login'); return; }
    if (!response.ok) throw new Error('Die Kapitel konnten nicht geladen werden. Bitte lade die Seite erneut.');
    chapters = await response.json();
    render();
    const view = location.hash.slice(1);
    if (view === 'stats' || view === 'people') showView(view);
  } catch (error) { announce(error.message); }
}
window.addEventListener('pageshow',event => { if (event.persisted) location.reload(); });
initialize();
