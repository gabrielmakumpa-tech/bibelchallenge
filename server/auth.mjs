import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const cookieName = 'lukas_session';
const sessionSeconds = 7 * 24 * 60 * 60;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const error = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const response = (data, cookie) => Response.json(data, {headers:{'Cache-Control':'no-store',...(cookie ? {'Set-Cookie':cookie} : {})}});

export function createAuth(sqlite, origin) {
  const secure = new URL(origin).protocol === 'https:';
  let activeHashes = 0;
  function cookie(token, seconds) {
    return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (secure ? '; Secure' : '');
  }
  function readToken(request) {
    const match = (request.headers.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    const token = match?.slice(cookieName.length + 1);
    return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
  }
  function session(request) {
    const token = readToken(request);
    if (!token) return null;
    return sqlite.prepare('SELECT u.id,u.name,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(tokenHash(token), Date.now()) || null;
  }
  function issueSession(userId, request) {
    const token = randomBytes(32).toString('hex');
    const old = readToken(request);
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      sqlite.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
      if (old) sqlite.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(old));
      sqlite.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash(token), userId, Date.now() + sessionSeconds * 1000);
      sqlite.exec('COMMIT');
    } catch (cause) { sqlite.exec('ROLLBACK'); throw cause; }
    return cookie(token, sessionSeconds);
  }
  function limit(key, maximum) {
    const now = Date.now();
    sqlite.prepare('DELETE FROM auth_attempts WHERE reset_at<=?').run(now);
    const attempt = sqlite.prepare('INSERT INTO auth_attempts(key,attempts,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts').get(tokenHash(key), now + 15 * 60 * 1000);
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
      if (token) sqlite.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token));
      return response({ok:true},cookie('',0));
    }
    if (path !== '/api/auth/login' && path !== '/api/auth/register') error('Nicht gefunden.',404);
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const password = input.password;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error('Bitte gib eine gültige E-Mail-Adresse ein.');
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) error('Das Passwort muss 12 bis 256 Zeichen lang sein.');
    limit('ip:' + remoteAddress, 100);
    limit('email:' + email, 10);
    if (path === '/api/auth/register') {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (name.length < 2 || name.length > 40) error('Dein Anzeigename muss 2 bis 40 Zeichen lang sein.');
      const salt = randomBytes(16).toString('hex');
      const hash = await passwordKey(password,salt);
      const id = randomUUID();
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        // Recheck uniqueness after hashing, including concurrent registrations.
        if (sqlite.prepare('SELECT 1 FROM accounts WHERE email=?').get(email)) error('Die Registrierung ist mit dieser E-Mail-Adresse nicht möglich. Melde dich gegebenenfalls an.',409);
        sqlite.prepare('INSERT INTO users(id,auth_id,name,created_at) VALUES(?,?,?,?)').run(id,'local:' + id,name,new Date().toISOString());
        sqlite.prepare('INSERT INTO accounts(user_id,email,password_hash,password_salt) VALUES(?,?,?,?)').run(id,email,hash.toString('hex'),salt);
        sqlite.exec('COMMIT');
      } catch (cause) { sqlite.exec('ROLLBACK'); throw cause; }
      return response({ok:true},issueSession(id,request));
    }
    const account = sqlite.prepare('SELECT user_id,password_hash,password_salt FROM accounts WHERE email=?').get(email);
    const candidate = await passwordKey(password,account?.password_salt || '00000000000000000000000000000000');
    const expected = account ? Buffer.from(account.password_hash,'hex') : Buffer.alloc(64);
    if (!timingSafeEqual(candidate,expected) || !account) error('E-Mail-Adresse oder Passwort stimmt nicht.',401);
    sqlite.prepare('DELETE FROM auth_attempts WHERE key=?').run(tokenHash('email:' + email));
    return response({ok:true},issueSession(account.user_id,request));
  }
  return { session, handle };
}
