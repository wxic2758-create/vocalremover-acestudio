import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { events, started, confirmed, used } from '../backend/conversion.mjs';

test('project attribution, privacy, paid funnel, replay and probe isolation', async () => {
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE shipsite_events(id TEXT PRIMARY KEY, name TEXT NOT NULL,path TEXT NOT NULL,props TEXT NOT NULL, occurred_at TEXT NOT NULL,sid TEXT NOT NULL)");
 sql.exec("INSERT INTO shipsite_events VALUES('old','page_view','/','{}',datetime('now'),'')");
 sql.exec(readFileSync('migrations/0004_conversion.sql','utf8'));
 assert.equal(sql.prepare("SELECT shipsite_project_id FROM shipsite_events WHERE id='old'").get().shipsite_project_id,null);
 const DB={prepare(q){
   const s=sql.prepare(q); let args=[];
   return {bind(...a){args=a;return this},run:async()=>({meta:s.run(...args)}),first:async()=>s.get(...args)};
 },async batch(list){
   sql.exec('BEGIN');
   try {for(const item of list) await item.run(); sql.exec('COMMIT');}
   catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 const origin='https://trackvocal.com', project='prj_0e2a71ed1d37d6aa4d403854', plan='monthly';
 const env={DB,SHIPSITE_ENVIRONMENT:'production',NEXT_PUBLIC_SITE_URL:origin};
 const request=(name, extra={}, props={},path='/')=>new Request(origin+'/api/_site/events',{
   method:'POST',headers:{origin,'Content-Type':'application/json','X-Conversion-Consent':'allow-v1', ...extra},
   body:JSON.stringify({name,path,props:{...props,account:'PRIVATE',order_id:'PRIVATE'},shipsite_project_id:'wrong'})
 });
 const rows=()=>sql.prepare('SELECT * FROM shipsite_events WHERE id<>?').all('old');
 const status=async (...args)=>(await events(request(...args),env)).status;
 assert.equal(await status('page_view',{origin:'https://example.org'}),403);
 assert.equal(await status('page_view',{}, {},'/?ref=PRIVATE'),400);
 assert.equal(await status('page_view',{'sec-gpc':'1'}),204);
 assert.equal(await status('page_view',{dnt:'1'}),204);
 assert.equal(await status('page_view',{'X-Conversion-Consent':''}),403);
 for(const name of ['checkout_started','purchase','first_paid_use']) assert.equal(await status(name),400);
 assert.equal(rows().length,0);
 const sequence=['page_view','task_start','task_complete','paywall_shown','cta_click'];
 for(const name of sequence) assert.equal(await status(name,{}, {entrance:true,offer_id:plan}),201);
 assert.equal(JSON.parse(rows()[0].props).entrance,true);
 assert.equal(JSON.parse(rows()[3].props).moment,'pricing');
 const order={ref:'PRIVATE-order',sku:plan}, cfg={mode:'prod'}, r=request('page_view',{'X-Shipsite-Probe':'1'});
 const paid=()=>confirmed(DB,cfg,order,'subscription.payment_succeeded',1);
 const use=()=>used(r,DB,order.ref,plan);
 await started(r,DB,{mode:'sandbox'},order);
 await started(request('page_view',{dnt:'1'}),DB,cfg,order);
 await paid(); await use();
 assert.equal(rows().length,5);
 await started(r,DB,cfg,order); await started(r,DB,cfg,order);
 await confirmed(DB,cfg,order,'subscription.payment_failed',1);
 await confirmed(DB,cfg,order,'subscription.payment_succeeded',2);
 await use();
 assert.equal(rows().length,6);
 await paid(); await paid(); await use(); await use();
 const all=rows();
 assert.deepEqual(all.map(row=>row.name),[...sequence,'checkout_started','purchase','first_paid_use']);
 assert.ok(all.every(row=>row.shipsite_project_id===project));
 assert.ok(!JSON.stringify(all).includes('PRIVATE'));
 const paidRows=all.slice(5).map(row=>JSON.parse(row.props));
 assert.ok(paidRows.every(p=>p.probe===1 && p.order_id && p.order_id===paidRows[0].order_id && p.plan_id===plan));
 const pass={sku:'pass',ref:'PRIVATE-pass'};
 await started(r,DB,cfg,pass);
 await confirmed(DB,cfg,pass,'order.completed',null);
 await confirmed(DB,cfg,pass,'order.completed',null);
 await used(r,DB,pass.ref,pass.sku);
 assert.deepEqual(rows().slice(-3).map(row=>row.name),['checkout_started','purchase','first_paid_use']);
 assert.equal(rows().length,11);
 sql.close();
});
