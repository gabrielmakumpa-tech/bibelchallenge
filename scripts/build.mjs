import {readFileSync,writeFileSync,mkdirSync,rmSync,cpSync} from 'node:fs';
const assets={};
for(const [file,type] of [['index.html','text/html; charset=utf-8'],['app.js','text/javascript; charset=utf-8'],['style.css','text/css; charset=utf-8'],['chapters.json','application/json; charset=utf-8'],['login.html','text/html; charset=utf-8'],['login.js','text/javascript; charset=utf-8'],['christmas.css','text/css; charset=utf-8']])assets['/'+file]={type,body:readFileSync('web/'+file,'utf8')};
rmSync('dist',{recursive:true,force:true});
mkdirSync('dist/server',{recursive:true});
writeFileSync('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+readFileSync('worker/index.js','utf8'));
mkdirSync('dist/public',{recursive:true});
for (const file of ['style.css','christmas.css','login.js']) cpSync('web/'+file,'dist/public/'+file);
console.log('Built static frontend and server application.');
