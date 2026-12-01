import http from 'node:http';
import { Readable } from 'node:stream';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../dist/server/index.js';
import { openDatabase } from './database.mjs';
import { createAuth } from './auth.mjs';

export function createServer({origin, databasePath}) {
  const publicOrigin = new URL(origin);
  if (!['http:','https:'].includes(publicOrigin.protocol) || publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash || publicOrigin.username || publicOrigin.password) throw new Error('APP_ORIGIN muss eine vollständige Website-Adresse ohne Pfad sein.');
  const database = openDatabase(databasePath);
  const AUTH = createAuth(database.sqlite,publicOrigin.origin);
  const server = http.createServer(async (incoming,outgoing) => {
    try {
      const url = new URL(incoming.url,publicOrigin.origin);
      if (url.origin !== publicOrigin.origin) { outgoing.writeHead(400); outgoing.end('Invalid request target'); return; }
      const headers = new Headers();
      for (const [name,value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) value.forEach(item => headers.append(name,item));
        else if (value !== undefined) headers.set(name,value);
      }
      const request = new Request(url,{method:incoming.method,headers,
        ...(!['GET','HEAD'].includes(incoming.method) ? {body:Readable.toWeb(incoming),duplex:'half'} : {})});
      const response = await app.fetch(request,{DB:database.DB,AUTH,remoteAddress:incoming.socket.remoteAddress});
      outgoing.writeHead(response.status,{
        ...Object.fromEntries(response.headers),
        'X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'same-origin',
        'X-Frame-Options':'SAMEORIGIN',
        ...(publicOrigin.protocol === 'https:' ? {'Strict-Transport-Security':'max-age=31536000'} : {})
      });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (cause) {
      console.error('HTTP request failed',cause.message);
      if (!outgoing.headersSent) outgoing.writeHead(500,{'Content-Type':'application/json','Cache-Control':'no-store'});
      outgoing.end(JSON.stringify({error:'Die Anfrage konnte nicht verarbeitet werden.'}));
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 20000;
  server.on('close',() => database.close());
  return server;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const origin = process.env.APP_ORIGIN || 'http://localhost:' + port;
  const root = fileURLToPath(new URL('../',import.meta.url));
  const dataDirectory = process.env.DATA_DIR || resolve(root,'data');
  const server = createServer({origin,databasePath:resolve(dataDirectory,'lukas.sqlite')});
  server.listen(port,process.env.HOST || '127.0.0.1',() => console.log('Lukas im Advent läuft auf ' + origin));
  const close = () => server.close(() => process.exit(0));
  process.on('SIGTERM',close);
  process.on('SIGINT',close);
}
