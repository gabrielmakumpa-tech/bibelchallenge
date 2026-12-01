import app from '../dist/server/index.js';
import { openPostgres } from '../server/postgres.mjs';
import { createAuth } from '../server/auth.mjs';

let database;
let authentication;
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const route = url.searchParams.get('__route');
    if (route !== null) {
      url.pathname = '/api/' + route;
      url.searchParams.delete('__route');
      request = new Request(url,request);
    }
    const page = url.searchParams.get('__page');
    if (route === null && page !== null) {
      url.pathname = page === '__root' ? '/' : '/' + page;
      url.searchParams.delete('__page');
      request = new Request(url,request);
    }
    if (!process.env.DATABASE_URL) return Response.json({error:'Die Datenbankverbindung ist noch nicht eingerichtet.'},{status:503,headers:{'Cache-Control':'no-store'}});
    try {
      database ||= openPostgres(process.env.DATABASE_URL);
      const origin = url.origin;
      authentication ||= createAuth(database,origin);
      return await app.fetch(request,{DB:database,AUTH:authentication,remoteAddress:request.headers.get('x-vercel-forwarded-for') || 'unknown'});
    } catch (error) {
      console.error('Database request failed',error.code || error.name);
      return Response.json({error:'Die Datenbank ist gerade nicht erreichbar. Bitte versuche es erneut.'},{status:503,headers:{'Cache-Control':'no-store'}});
    }
  }
};
