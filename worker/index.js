const json = (value, status = 200) => Response.json(value, {status, headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const todayBerlin = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const chapterData = JSON.parse(assets['/chapters.json'].body);
function validVerse(chapter, verse) {
  return Number.isInteger(chapter) && chapter >= 1 && chapter <= 24 && typeof verse === 'string' && chapterData[chapter-1].blocks.some(block => block.verse === verse);
}
function fail(message, status = 400) { throw Object.assign(new Error(message), {status}); }
async function bodyOf(request) {
  if (Number(request.headers.get('content-length')) > 12000) fail('Die Eingabe ist zu lang.', 413);
  const reader = request.body?.getReader();
  const chunks = [];
  let length = 0;
  if (!reader) fail('Ungültige Eingabe.');
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 12000) { await reader.cancel(); fail('Die Eingabe ist zu lang.',413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  const text = new TextDecoder().decode(bytes);
  if (text.length > 12000) fail('Die Eingabe ist zu lang.', 413);
  let input;
  try { input = JSON.parse(text); } catch { fail('Ungültige Eingabe.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Ungültige Eingabe.');
  return input;
}
async function api(request, env, url) {
  const mutation = !['GET','HEAD'].includes(request.method);
  if (mutation && request.headers.get('origin') !== url.origin) fail('Diese Anfrage ist nicht erlaubt.', 403);
  if (!env.DB) fail('Die Datenbank ist gerade nicht verfügbar.',503);
  const db = env.DB;
  if (!env.AUTH) fail('Der Login ist gerade nicht verfügbar.',503);
  if (url.pathname.startsWith('/api/auth/')) {
    const input = request.method === 'POST' ? await bodyOf(request) : {};
    return env.AUTH.handle(request,url.pathname,input,env.remoteAddress || 'unknown');
  }
  const user = await env.AUTH.session(request);
  if (url.pathname === '/api/me' && request.method === 'GET') {
    const progress = user ? (await db.prepare('SELECT chapter,read_date FROM progress WHERE user_id=? ORDER BY chapter').bind(user.id).all()).results : [];
    return json({authenticated:!!user,user,progress});
  }
  if (!user) fail('Bitte melde dich zuerst an.',401);
  if (url.pathname === '/api/profile' && request.method === 'PUT') {
    const input = await bodyOf(request);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || name.length > 40) fail('Bitte wähle einen Anzeigenamen mit 2 bis 40 Zeichen.');
    await db.prepare('UPDATE users SET name=? WHERE id=?').bind(name,user.id).run();
    return json(await db.prepare('SELECT id,name,created_at FROM users WHERE id=?').bind(user.id).first());
  }
  if (!user) fail('Bitte lege zuerst deinen Anzeigenamen fest.',403);
  if (url.pathname === '/api/progress' && request.method === 'PUT') {
    const input = await bodyOf(request);
    if (!Number.isInteger(input.chapter) || input.chapter < 1 || input.chapter > 24 || typeof input.read !== 'boolean') fail('Ungültiges Kapitel.');
    if (input.read) await db.prepare('INSERT INTO progress(user_id,chapter,read_at,read_date) VALUES(?,?,?,?) ON CONFLICT(user_id,chapter) DO NOTHING').bind(user.id,input.chapter,new Date().toISOString(),todayBerlin()).run();
    else await db.prepare('DELETE FROM progress WHERE user_id=? AND chapter=?').bind(user.id,input.chapter).run();
    return json({ok:true});
  }
  if (url.pathname === '/api/likes' && request.method === 'PUT') {
    const input = await bodyOf(request);
    if (!validVerse(input.chapter,input.verse) || typeof input.liked !== 'boolean') fail('Ungültiger Vers.');
    if (input.liked) await db.prepare('INSERT INTO likes(user_id,chapter,verse,created_at) VALUES(?,?,?,?) ON CONFLICT(user_id,chapter,verse) DO NOTHING').bind(user.id,input.chapter,input.verse,new Date().toISOString()).run();
    else await db.prepare('DELETE FROM likes WHERE user_id=? AND chapter=? AND verse=?').bind(user.id,input.chapter,input.verse).run();
    return json({ok:true});
  }
  if (url.pathname === '/api/comments' && request.method === 'POST') {
    const input = await bodyOf(request);
    const text = typeof input.body === 'string' ? input.body.trim() : '';
    if (!validVerse(input.chapter,input.verse) || !text || text.length > 2000 || typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id)) fail('Bitte schreibe einen Kommentar mit höchstens 2000 Zeichen.');
    await db.prepare('INSERT INTO comments(id,user_id,chapter,verse,body,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(input.id,user.id,input.chapter,input.verse,text,new Date().toISOString()).run();
    return json({ok:true});
  }
  if (url.pathname.startsWith('/api/comments/') && request.method === 'DELETE') {
    const id = url.pathname.split('/').pop();
    await db.prepare('DELETE FROM comments WHERE id=? AND user_id=?').bind(id,user.id).run();
    return json({ok:true});
  }
  if (url.pathname === '/api/chapter' && request.method === 'GET') {
    const chapter = Number(url.searchParams.get('chapter'));
    if (!Number.isInteger(chapter) || chapter < 1 || chapter > 24) fail('Ungültiges Kapitel.');
    const result = await db.batch([
      db.prepare('SELECT verse,COUNT(*) AS count,MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM likes WHERE chapter=? GROUP BY verse').bind(user.id,chapter),
      db.prepare('SELECT c.id,c.user_id,c.verse,c.body,c.created_at,u.name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.chapter=? ORDER BY c.created_at,c.id').bind(chapter)
    ]);
    return json({likes:result[0].results,comments:result[1].results});
  }
  if (url.pathname === '/api/community' && request.method === 'GET') {
    const result = await db.batch([
      db.prepare('SELECT u.id,u.name,u.created_at,(SELECT COUNT(*) FROM progress p WHERE p.user_id=u.id) AS chapters,(SELECT COUNT(*) FROM likes l WHERE l.user_id=u.id) AS likes,(SELECT COUNT(*) FROM comments c WHERE c.user_id=u.id) AS comments FROM users u ORDER BY LOWER(u.name),u.id'),
      db.prepare('SELECT user_id,chapter,read_date FROM progress ORDER BY chapter'),
      db.prepare('SELECT chapter,COUNT(*) AS count FROM likes GROUP BY chapter'),
      db.prepare('SELECT chapter,COUNT(*) AS count FROM comments GROUP BY chapter')
    ]);
    return json({users:result[0].results,progress:result[1].results,likes:result[2].results,comments:result[3].results});
  }
  if (url.pathname === '/api/user' && request.method === 'GET') {
    const id = url.searchParams.get('id');
    const profile = await db.prepare('SELECT id,name,created_at FROM users WHERE id=?').bind(id).first();
    if (!profile) fail('Dieses Profil wurde nicht gefunden.',404);
    const result = await db.batch([
      db.prepare('SELECT chapter,read_date FROM progress WHERE user_id=? ORDER BY chapter').bind(id),
      db.prepare('SELECT chapter,verse FROM likes WHERE user_id=? ORDER BY chapter,verse').bind(id),
      db.prepare('SELECT id,chapter,verse,body,created_at FROM comments WHERE user_id=? ORDER BY created_at DESC').bind(id)
    ]);
    return json({user:profile,progress:result[0].results,likes:result[1].results,comments:result[2].results});
  }
  fail('Nicht gefunden.',404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request,env,url);
      if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405});
      const publicAsset = url.pathname === '/style.css' || url.pathname === '/christmas.css' || url.pathname === '/login.js';
      const loginPage = url.pathname === '/login' || url.pathname === '/login.html';
      const user = publicAsset ? null : await env.AUTH?.session(request);
      if (loginPage && user) {
        const next = new URL(url.searchParams.get('next') || '/',url.origin);
        const destination = next.origin === url.origin && !next.pathname.startsWith('/login') ? next.pathname + next.search : '/';
        return new Response(null,{status:302,headers:{Location:destination,'Cache-Control':'private, no-store'}});
      }
      if (!publicAsset && !loginPage && !user) {
        if (url.pathname === '/chapters.json' || url.pathname === '/app.js') return json({error:'Bitte melde dich zuerst an.'},401);
        const next = encodeURIComponent(url.pathname + url.search);
        return new Response(null,{status:302,headers:{Location:'/login?next=' + next,'Cache-Control':'private, no-store'}});
      }
      const path = loginPage ? '/login.html' : url.pathname === '/' ? '/index.html' : url.pathname;
      const asset = assets[path];
      if (!asset) return new Response('Not found',{status:404});
      return new Response(request.method === 'HEAD' ? null : asset.body,{headers:{'Content-Type':asset.type,'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'}});
    } catch (error) {
      if (!error.status) console.error('Community API failed',error.message);
      return json({error:error.status?error.message:'Das Speichern oder Laden hat nicht geklappt. Bitte versuche es erneut.'},error.status || 500);
    }
  }
};
