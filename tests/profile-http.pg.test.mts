import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { neonConfig } from '@neondatabase/serverless';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { PGlite } = createRequire(import.meta.url)(process.env.PGLITE_PATH ? resolve(process.env.PGLITE_PATH) : '@electric-sql/pglite');
import { socialRouter } from '../server/routes/social.routes.ts';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://fixture@fixture.invalid/vianova_fixture';
const db=await PGlite.create();
await db.exec(`CREATE TABLE users (id varchar PRIMARY KEY, username text NOT NULL UNIQUE, name text, avatar_url text, role text DEFAULT 'traveler', created_at timestamp DEFAULT now());
INSERT INTO users (id,username,name) VALUES ('1','hotel-fixture','Hotel de prueba'),('2','viewer-fixture','Visitante de prueba');`);
let databaseQueries = 0;
neonConfig.fetchEndpoint = "https://fixture.invalid/sql";
neonConfig.fetchFunction = async (url: string, init: RequestInit) => {
 assert.ok(String(url).includes('fixture.invalid'), `El transporte debe ser simulado`);
 const {query, params} = JSON.parse(String(init.body));
 const x=await db.query(query,params,{rowMode:'array'});
 databaseQueries++;
 return Response.json({ fields:x.fields, rows:x.rows.map(row=>row.map(v=>v==null?null:typeof v==='boolean'?(v?'t':'f'):v instanceof Date?v.toISOString():String(v))), command:'SELECT',rowCount:x.rows.length });
};
const app=express();
app.use((req: any,_res,next)=>{ if(req.get('X-Fixture-Viewer')==='fixture') req.user={username:'viewer-fixture'}; next(); });
app.use('/api/social',socialRouter);
const server=app.listen(0,'127.0.0.1');
try {
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/social/users/`;
 assert.equal((await fetch(base+'hotel-fixture/profile')).status,200);
 await db.exec(`UPDATE users SET contact_email='contact@example.test', contact_visibility='followers' WHERE id='1'; INSERT INTO social_followers VALUES ('2','1',now());`);
 databaseQueries=0;
 const anon=await fetch(base+'hotel-fixture/profile');
 assert.equal(anon.status,200);
 assert.match(anon.headers.get('Server-Timing') ?? '', /^profile-read;dur=\d+(\.\d+)?$/);
 assert.equal(anon.headers.get('Cache-Control'),'private, no-store');
 assert.equal((await anon.json()).profile.contact,null);
 const follower=await fetch(base+'hotel-fixture/profile',{headers:{'X-Fixture-Viewer':'fixture'}});
 assert.equal(follower.status,200);
 assert.equal((await follower.json()).profile.contact.email,'contact@example.test');
 const missing=await fetch(base+'missing/profile');
 assert.equal(missing.status,404);
 assert.equal(missing.headers.get('Cache-Control'),'private, no-store');
 assert.equal(databaseQueries,3);
 console.log('HTTP fixture: 200 anonymous, private/no-store, 200 fixture follower, 404 missing; exactly one Neon request per warmed profile.');
} finally {server.closeAllConnections(); await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));await db.close();}
