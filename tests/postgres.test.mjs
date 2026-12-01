import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import handler from '../api/index.mjs';
import { openPostgres } from '../server/postgres.mjs';

// Run explicitly against a configured Neon database. Only generated fixtures are removed.
test('Vercel handler persists accounts and community data in Postgres',{skip:!process.env.RUN_POSTGRES_TESTS},async () => {
  const db = openPostgres(process.env.DATABASE_URL);
  const suffix = randomUUID();
  const users = ['a','b'].map(letter => ({email:letter + suffix + '@example.test',name:'Verification ' + letter,password:'Temporary verification password ' + suffix}));
  const cookies = {};
  const origin = 'https://bibelchallenge.vercel.app';
  const ip = 'verification-' + suffix;
  async function request(route,method='GET',data,as='a') {
    const response = await handler.fetch(new Request(origin+'/api/index?__route='+encodeURIComponent(route),{method,headers:{origin,'x-vercel-forwarded-for':ip,...(cookies[as] ? {cookie:cookies[as]} : {}),...(data ? {'Content-Type':'application/json'} : {})},body:data ? JSON.stringify(data) : undefined}));
    const cookie = response.headers.get('set-cookie');
    if (cookie) cookies[as] = cookie.split(';')[0];
    return {status:response.status,body:await response.json()};
  }
  try {
    assert.equal((await request('me')).body.authenticated,false);
    for (let n=0;n<users.length;n++) assert.equal((await request('auth/register','POST',{...users[n],remember:n===0},n===0?'a':'b')).status,200);
    assert.equal((await request('auth/register','POST',users[0])).status,409);
    for (let n=0;n<2;n++) {
      assert.equal((await request('progress','PUT',{chapter:1,read:true})).status,200);
      assert.equal((await request('likes','PUT',{chapter:1,verse:'1',liked:true})).status,200);
    }
    const id = randomUUID();
    for (let n=0;n<2;n++) assert.equal((await request('comments','POST',{id,chapter:1,verse:'1',body:'Temporary deployment verification '+suffix})).status,200);
    const anonymousChapter = await handler.fetch(new Request(origin+'/chapters.json'));
    assert.equal(anonymousChapter.status,401);
    const anonymousHome = await handler.fetch(new Request(origin+'/api/index?__page=__root'));
    assert.equal(anonymousHome.status,302);
    const privateHome = await handler.fetch(new Request(origin+'/',{headers:{cookie:cookies.a}}));
    assert.equal(privateHome.status,200);
    assert.match(await privateHome.text(),/FNHpz2VHc45Lp1ULmTqZjR/);
    const profile = (await request('me')).body;
    assert.equal(profile.progress.length,1);
    // The test route below uses a direct public API URL for ordinary query parameters.
    const direct = await handler.fetch(new Request(origin+'/api/chapter?chapter=1',{headers:{cookie:cookies.a}}));
    const directSocial = await direct.json();
    assert.equal(direct.status,200);assert.equal(directSocial.likes.find(row=>row.verse==='1').mine,1);
    const comment = directSocial.comments.find(row=>row.id===id);
    assert.equal(comment.user_id,profile.user.id);
    await request('comments/'+id,'DELETE',null,'b');
    const stillThere = await handler.fetch(new Request(origin+'/api/chapter?chapter=1',{headers:{cookie:cookies.a}}));
    assert.ok((await stillThere.json()).comments.some(row=>row.id===id));
    const community = (await request('community')).body;
    const current = community.users.find(row=>row.id===profile.user.id);
    assert.equal(current.chapters,1);assert.equal(current.likes,1);assert.equal(current.comments,1);
    const updated = await request('profile','PUT',{name:'Verification renamed '+suffix.slice(0,8)});
    assert.equal(updated.status,200);
    const freshHandler = (await import('../api/index.mjs?fresh='+suffix)).default;
    const fresh = await freshHandler.fetch(new Request(origin+'/api/me',{headers:{cookie:cookies.a}}));
    assert.equal((await fresh.json()).progress.length,1);
    const oldCookie = cookies.a;
    assert.equal((await request('auth/logout','POST',{})).status,200);
    const loggedOut = await freshHandler.fetch(new Request(origin+'/api/me',{headers:{cookie:oldCookie}}));
    assert.equal((await loggedOut.json()).authenticated,false);
    assert.equal((await request('auth/login','POST',users[0])).status,200);
    assert.equal((await request('me')).body.progress.length,1);
  } finally {
    for (const user of users) {
      await db.prepare('DELETE FROM users WHERE id IN (SELECT user_id FROM accounts WHERE email=?)').bind(user.email).run();
      const key = createHash('sha256').update('email:'+user.email).digest('hex');
      await db.prepare('DELETE FROM auth_attempts WHERE key=?').bind(key).run();
    }
    await db.prepare('DELETE FROM auth_attempts WHERE key=?').bind(createHash('sha256').update('ip:'+ip).digest('hex')).run();
  }
});
