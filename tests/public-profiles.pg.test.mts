import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { neonConfig } from '@neondatabase/serverless';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { createPublicProfilesRouter } from '../server/routes/public-profiles.routes.ts';
import { signToken } from '../server/security.ts';

test("directorio en PostgreSQL efímero, migración repetible y bloqueos bidireccionales", async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  const { PGlite } = createRequire(import.meta.url)(process.env.PGLITE_PATH ? resolve(process.env.PGLITE_PATH) : '@electric-sql/pglite');
  delete process.env.PUBLIC_PROFILE_HANDLES_ENABLED;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.DATABASE_URL = 'postgresql://fixture@fixture.invalid/aliases';
  const db=await PGlite.create();
  await db.exec(`
  CREATE TABLE users(id varchar PRIMARY KEY,username text UNIQUE, name text, deleted_at timestamp);
  CREATE TABLE social_blocks(blocker_id varchar REFERENCES users,blocked_id varchar REFERENCES users);
  INSERT INTO users(id,username,name) VALUES ('u1','synthetic@example.test','synthetic@example.test'),('u2','viewer','Perfil sintético');
  `);
  await db.exec(await readFile(new URL('../migrations/public-handles.sql',import.meta.url),'utf8'));
  const handle = (await db.query('SELECT public_handle FROM users WHERE id=$1',['u1'])).rows[0].public_handle;
  assert.match(handle, /^vn_[0-9a-f]{32}$/);
  await db.exec(await readFile(new URL('../migrations/public-handles.sql',import.meta.url),'utf8'));
  assert.equal((await db.query("SELECT public_handle FROM users WHERE id='u1'")).rows[0].public_handle, handle);
  const created = (await db.query("INSERT INTO users (id,username) VALUES ('u3','nueva') RETURNING public_handle")).rows[0];
  assert.notEqual(created.public_handle, handle);
  assert.match(created.public_handle, /^vn_[0-9a-f]{32}$/);
  await assert.rejects(() => db.query("UPDATE users SET public_handle=$1 WHERE id='u3'", [handle]), { code: "23505" });
  let requests = 0;
  neonConfig.fetchEndpoint='https://fixture.invalid/sql';
  neonConfig.fetchFunction=async (url,options)=>{
   assert.equal(url,'https://fixture.invalid/sql');
   const {query,params}=JSON.parse(String(options.body));
   const r=await db.query(query,params,{rowMode:'array'});requests++;
   return Response.json({fields:r.fields,rows:r.rows,command:'SELECT',rowCount:r.rows.length});
  };
  const app=express();
  app.use('/api/public',createPublicProfilesRouter());
  const server=app.listen(0,'127.0.0.1');
  try{
   await once(server,'listening');
   const base='http://127.0.0.1:'+server.address().port+'/api/public';
   const profile=base+'/profiles/'+handle;
   const own={headers:{Authorization:'Bearer '+signToken({id:'u1',username:'synthetic@example.test'})}};
   const other={headers:{Authorization:'Bearer '+signToken({id:'u2',username:'viewer'})}};
   assert.equal((await fetch(profile)).status,404);
   assert.equal(requests,0);
   process.env.PUBLIC_PROFILE_HANDLES_ENABLED='true';
   assert.equal((await fetch(base+'/me/handle')).status,401);
   assert.deepEqual(await (await fetch(base+'/me/handle',own)).json(),{handle});
   for(const request of [undefined,other]){
    const response=await fetch(profile,request);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(response.headers.get('x-robots-tag'),'noindex');
    assert.deepEqual(await response.json(),{profile:{handle,displayName:'Perfil de ViaNova'}});
   }
   await db.exec("INSERT INTO social_blocks VALUES ('u1','u2')");
   assert.equal((await fetch(profile,other)).status,404);
   await db.exec('UPDATE social_blocks SET blocker_id=blocked_id, blocked_id=blocker_id');
   assert.equal((await fetch(profile,other)).status,404);
   await db.exec("UPDATE users SET deleted_at=NOW() WHERE id='u1'");
   assert.equal((await fetch(profile)).status,404);
   assert.equal((await fetch(base+'/me/handle',own)).status,404);
  }finally{server.closeAllConnections();server.close();await db.close();}
});
