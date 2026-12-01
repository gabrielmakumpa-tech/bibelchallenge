import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from '../server/start.mjs';
import { openDatabase } from '../server/database.mjs';
import { createAuth } from '../server/auth.mjs';

const origin = 'https://challenge.example';
const password = 'A test password for Luke 2026!';

test('Independent accounts preserve private sessions and community ownership', async t => {
  const directory = mkdtempSync(join(tmpdir(),'lukas-auth-'));
  const databasePath = join(directory,'test.sqlite');
  let server = createServer({origin,databasePath});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  let base = 'http://127.0.0.1:' + server.address().port;
  const cookies = {};
  async function request(path,{method='GET',data,as,extraHeaders={}} = {}) {
    const response = await fetch(base + '/api/' + path,{method,headers:{origin,...(data ? {'Content-Type':'application/json'} : {}),...(as && cookies[as] ? {cookie:cookies[as]} : {}),...extraHeaders},body:data ? JSON.stringify(data) : undefined});
    const cookie = response.headers.get('set-cookie');
    if (as && cookie) cookies[as] = cookie.split(';')[0];
    return {status:response.status,body:await response.json(),cookie};
  }
  try {
    await t.test('untrusted identity headers cannot sign a visitor in', async () => {
      const me = await request('me',{extraHeaders:{'oai-authenticated-user-id':'forged'}});
      assert.equal(me.body.authenticated,false);
      assert.equal((await request('community')).status,401);
    });
    await t.test('anonymous visitors can only see the login page and its assets', async () => {
      for (const path of ['/', '/index.html', '/?kapitel=12']) {
        const result = await fetch(base + path,{redirect:'manual'});
        assert.equal(result.status,302);
        assert.match(result.headers.get('location'),/^\/login\?next=/);
        assert.match(result.headers.get('cache-control'),/no-store/);
      }
      for (const path of ['/chapters.json','/app.js']) assert.equal((await fetch(base + path)).status,401);
      const login = await fetch(base + '/login');
      const markup = await login.text();
      assert.equal(login.status,200);
      assert.match(markup,/Angemeldet bleiben/);
      assert.equal(markup.includes('FNHpz2VHc45Lp1ULmTqZjR'),false);
      assert.equal(markup.includes('Verehrter Theophilus'),false);
      for (const path of ['/style.css','/christmas.css','/login.js']) assert.equal((await fetch(base + path)).status,200);
    });
    await t.test('registration creates one profile and an HttpOnly secure session', async () => {
      const response = await request('auth/register',{method:'POST',as:'alice',data:{email:' Alice@Example.com ',password,name:'Alice'}});
      assert.equal(response.status,200); assert.match(response.cookie,/HttpOnly/); assert.match(response.cookie,/Secure/); assert.match(response.cookie,/SameSite=Lax/); assert.doesNotMatch(response.cookie,/Max-Age|Expires/);
      const me = (await request('me',{as:'alice'})).body;
      assert.equal(me.user.name,'Alice'); assert.equal(me.authenticated,true);
      assert.equal(JSON.stringify(me).includes('alice@example.com'),false);
      assert.equal((await request('auth/register',{method:'POST',data:{email:'alice@example.com',password,name:'Duplicate'}})).status,409);
      assert.equal((await request('auth/register',{method:'POST',as:'bob',data:{email:'bob@example.com',password,name:'Bob'}})).status,200);
    });
    await t.test('members can read chapters and access the WhatsApp group link', async () => {
      const headers = {cookie:cookies.alice};
      const home = await fetch(base + '/', {headers});
      assert.equal(home.status,200);
      assert.match(home.headers.get('cache-control'),/private, no-store/);
      assert.match(home.headers.get('vary'),/Cookie/);
      assert.match(await home.text(),/https:\/\/chat.whatsapp.com\/FNHpz2VHc45Lp1ULmTqZjR/);
      const chapters = await fetch(base + '/chapters.json',{headers});
      assert.equal(chapters.status,200); assert.equal((await chapters.json()).length,24);
      const login = await fetch(base + '/login?next=%2F%3Fkapitel%3D12',{headers,redirect:'manual'});
      assert.equal(login.status,302); assert.equal(login.headers.get('location'),'/?kapitel=12');
      const external = await fetch(base + '/login?next=https%3A%2F%2Fother.example',{headers,redirect:'manual'});
      assert.equal(external.headers.get('location'),'/');
    });
    await t.test('remember me selects a 30-day cookie while ordinary login uses a session cookie', async () => {
      const remembered = await request('auth/login',{method:'POST',as:'alice',data:{email:'alice@example.com',password,remember:true}});
      assert.equal(remembered.status,200); assert.match(remembered.cookie,/Max-Age=2592000/);
      assert.match(remembered.cookie,/HttpOnly/); assert.match(remembered.cookie,/Secure/);
      const ordinary = await request('auth/login',{method:'POST',as:'bob',data:{email:'bob@example.com',password,remember:false}});
      assert.equal(ordinary.status,200); assert.doesNotMatch(ordinary.cookie,/Max-Age|Expires/);
      assert.equal((await request('auth/login',{method:'POST',data:{email:'bob@example.com',password,remember:'yes'}})).status,400);
    });
    await t.test('login validates passwords and rejects cross-origin requests', async () => {
      assert.equal((await request('auth/login',{method:'POST',data:{email:'alice@example.com',password:'The wrong password!'}})).status,401);
      assert.equal((await request('auth/login',{method:'POST',data:{email:'nobody@example.com',password:'The wrong password!'}})).status,401);
      assert.equal((await request('auth/login',{method:'POST',data:{email:'alice@example.com',password},extraHeaders:{origin:'https://other.example'}})).status,403);
      assert.equal((await request('auth/login',{method:'POST',as:'alice',data:{email:'alice@example.com',password}})).status,200);
    });
    await t.test('progress, likes, comments and profiles use the logged-in account', async () => {
      for (let i=0;i<2;i++) {
        assert.equal((await request('progress',{method:'PUT',as:'alice',data:{chapter:1,read:true}})).status,200);
        assert.equal((await request('likes',{method:'PUT',as:'alice',data:{chapter:1,verse:'1',liked:true}})).status,200);
      }
      const id = crypto.randomUUID();
      const comment = {id,chapter:1,verse:'1',body:'A test thought <script>escaped on the page</script>'};
      for (let i=0;i<2;i++) assert.equal((await request('comments',{method:'POST',as:'alice',data:comment})).status,200);
      assert.equal((await request('me',{as:'alice'})).body.progress.length,1);
      assert.equal((await request('me',{as:'bob'})).body.progress.length,0);
      const social = (await request('chapter?chapter=1',{as:'bob'})).body;
      assert.equal(social.likes[0].count,1); assert.equal(social.likes[0].mine,0); assert.equal(social.comments.length,1);
      await request('comments/'+id,{method:'DELETE',as:'bob'});
      assert.equal((await request('chapter?chapter=1',{as:'alice'})).body.comments.length,1);
      const community = (await request('community',{as:'alice'})).body;
      assert.equal(community.users.length,2); assert.equal(community.progress.length,1);
      const profile = (await request('user?id='+community.users.find(user=>user.name==='Alice').id,{as:'bob'})).body;
      assert.equal(profile.likes.length,1); assert.equal(profile.comments.length,1);
      assert.equal((await request('profile',{method:'PUT',as:'alice',data:{name:'Alice renamed'}})).body.name,'Alice renamed');
      assert.equal((await request('me',{as:'bob'})).body.user.name,'Bob');
    });
    await t.test('server restart preserves accounts, sessions and data', async () => {
      await new Promise(resolve=>server.close(resolve));
      server = createServer({origin,databasePath}); server.listen(0,'127.0.0.1'); await once(server,'listening');
      base = 'http://127.0.0.1:' + server.address().port;
      const me = (await request('me',{as:'alice'})).body;
      assert.equal(me.authenticated,true); assert.equal(me.progress.length,1);
      assert.equal((await request('auth/login',{method:'POST',as:'bob',data:{email:'bob@example.com',password}})).status,200);
    });
    await t.test('logout invalidates the session on the server', async () => {
      const oldCookie = cookies.alice;
      const response = await request('auth/logout',{method:'POST',as:'alice',data:{}});
      assert.match(response.cookie,/Max-Age=0/);
      assert.equal((await request('me',{extraHeaders:{cookie:oldCookie}})).body.authenticated,false);
    });
    await t.test('malformed inputs and repeated attempts are bounded', async () => {
      assert.equal((await request('auth/register',{method:'POST',data:{email:'invalid',password,name:'Bad'}})).status,400);
      assert.equal((await request('auth/register',{method:'POST',data:{email:'short@example.com',password:'short',name:'Bad'}})).status,400);
      assert.equal((await request('auth/register',{method:'POST',data:{email:'large@example.com',password:'a'.repeat(13000),name:'Bad'}})).status,413);
      for (let i=0;i<10;i++) assert.equal((await request('auth/login',{method:'POST',data:{email:'absent@example.com',password}})).status,401);
      assert.equal((await request('auth/login',{method:'POST',data:{email:'absent@example.com',password}})).status,429);
    });
  } finally {
    await new Promise(resolve=>server.close(resolve)); rmSync(directory,{recursive:true,force:true});
  }
});

test('expired sessions are rejected without exposing password material', async () => {
  const database = openDatabase(':memory:');
  try {
    database.sqlite.prepare('INSERT INTO users VALUES(?,?,?,?)').run('old','local:old','Old user',new Date().toISOString());
    const token = 'b'.repeat(64);
    const hash = createHash('sha256').update(token).digest('hex');
    database.sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash,'old',0);
    const auth = createAuth(database.DB,origin);
    assert.equal(await auth.session(new Request(origin,{headers:{cookie:'lukas_session='+token}})),null);
  } finally { database.close(); }
});
