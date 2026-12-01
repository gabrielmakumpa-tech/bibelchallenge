import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const cookieName = 'lukas_session';
const sessionSeconds = 12 * 60 * 60;
const rememberedSeconds = 30 * 24 * 60 * 60;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const error = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const response = (data, cookie) => Response.json(data, {headers:{'Cache-Control':'no-store',...(cookie ? {'Set-Cookie':cookie} : {})}});

export function createAuth(db, origin) {
  const secure = new URL(origin).protocol === 'https:';
  let activeHashes = 0;
  function cookie(token, seconds) {
    const lifetime = seconds === undefined ? '' : '; Max-Age=' + seconds;
    return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax' + lifetime + (secure ? '; Secure' : '');
  }
  function readToken(request) {
    const match = (request.headers.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    const token = match?.slice(cookieName.length + 1);
    return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
  }
  async function session(request) {
    const token = readToken(request);
    if (!token) return null;
    return db.prepare('SELECT u.id,u.name,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(tokenHash(token), Date.now()).first();
  }
  async function issueSession(userId, request, remember, additionalStatements = []) {
    const lifetime = remember ? rememberedSeconds : sessionSeconds;
    const token = randomBytes(32).toString('hex');
    const old = readToken(request);
    const statements = [...additionalStatements,db.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(Date.now())];
    if (old) statements.push(db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(tokenHash(old)));
    statements.push(db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(tokenHash(token),userId,Date.now() + lifetime * 1000));
    await db.batch(statements);
    return cookie(token,remember ? rememberedSeconds : undefined);
  }
  async function limit(key, maximum) {
    const now = Date.now();
    await db.prepare('DELETE FROM auth_attempts WHERE reset_at<=?').bind(now).run();
    const attempt = await db.prepare('INSERT INTO auth_attempts(key,attempts,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=auth_attempts.attempts+1 RETURNING attempts').bind(tokenHash(key),now + 15 * 60 * 1000).first();
    if (attempt.attempts > maximum) error('Zu viele Anmeldeversuche. Bitte warte 15 Minuten.',429);
  }
  async function passwordKey(password, salt) {
    if (activeHashes >= 4) error('Der Login ist gerade ausgelastet. Bitte versuche es gleich erneut.',503);
    activeHashes++;
    try { return await deriveKey(password, salt, 64, scryptOptions); }
    finally { activeHashes--; }
  }
  async function handle(request, path, input, remoteAddress) {
    if (request.method !== 'POST') error('Diese Methode ist nicht erlaubt.',405);
    if (path === '/api/auth/logout') {
      const token = readToken(request);
      if (token) await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(tokenHash(token)).run();
      return response({ok:true},cookie('',0));
    }
    if (path !== '/api/auth/login' && path !== '/api/auth/register') error('Nicht gefunden.',404);
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = input.password;
    if (input.remember !== undefined && typeof input.remember !== 'boolean') error('Ungültige Anmeldeoption.');
    const remember = input.remember === true;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error('Bitte gib eine gültige E-Mail-Adresse ein.');
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) error('Das Passwort muss 12 bis 256 Zeichen lang sein.');
    await limit('ip:' + remoteAddress, 100);
    await limit('email:' + email, 10);
    if (path === '/api/auth/register') {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (name.length < 2 || name.length > 40) error('Dein Anzeigename muss 2 bis 40 Zeichen lang sein.');
      const salt = randomBytes(16).toString('hex');
      const hash = await passwordKey(password,salt);
      const id = randomUUID();
      try {
        const sessionCookie = await issueSession(id,request,remember,[
          db.prepare('INSERT INTO users(id,auth_id,name,created_at) VALUES(?,?,?,?)').bind(id,'local:' + id,name,new Date().toISOString()),
          db.prepare('INSERT INTO accounts(user_id,email,password_hash,password_salt) VALUES(?,?,?,?)').bind(id,email,hash.toString('hex'),salt)
        ]);
        return response({ok:true},sessionCookie);
      } catch (cause) {
        if (cause.code === '23505' || cause.errcode === 2067) error('Die Registrierung ist mit dieser E-Mail-Adresse nicht möglich. Melde dich gegebenenfalls an.',409);
        throw cause;
      }
    }
    const account = await db.prepare('SELECT user_id,password_hash,password_salt FROM accounts WHERE email=?').bind(email).first();
    const candidate = await passwordKey(password,account?.password_salt || '00000000000000000000000000000000');
    const expected = account ? Buffer.from(account.password_hash,'hex') : Buffer.alloc(64);
    if (!timingSafeEqual(candidate,expected) || !account) error('E-Mail-Adresse oder Passwort stimmt nicht.',401);
    await db.prepare('DELETE FROM auth_attempts WHERE key=?').bind(tokenHash('email:' + email)).run();
    return response({ok:true},await issueSession(account.user_id,request,remember));
  }
  return { session, handle };
}
