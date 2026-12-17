// One Worker and one authoritative project per production host. The request
// cannot nominate a project or create a financial/entitlement event.
const project = 'prj_0e2a71ed1d37d6aa4d403854';
const origin = 'https://trackvocal.com';
const offers = new Set(["monthly", "yearly", "pass", "pro"]);
const steps = new Set(['page_view','task_start','task_complete','paywall_shown','cta_click','task_error','export']);
const blocked = r => r.headers.get('DNT') === '1' || r.headers.get('Sec-GPC') === '1';
const probe = r => r.headers.get('x-shipsite-probe') === '1';
const tag = plan => ({ plan_id: plan, offer_id: plan, variant: 'default', moment: 'pricing' });
const headers = { 'Cache-Control':'private, no-store' };
const reply = (status,error) => Response.json(error ? {error} : {ok:true}, {status,headers});
const hex = async key => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(project + ':' + key));
  return Array.from(new Uint8Array(digest,0,8), n=>n.toString(16).padStart(2,'0')).join('');
};
function insert(db,id,name,path,props) {
  return db.prepare(`INSERT INTO shipsite_events(id,name,path,props,occurred_at,sid,shipsite_project_id)
    VALUES(?,?,?,?,?,'',?) ON CONFLICT(id) DO NOTHING`).bind(
    id,name,path,JSON.stringify(props),new Date().toISOString(),project);
}
function projectProps(name, fields) {
  const props = {};
  if (name === 'page_view' && fields.entrance === true) {
    props.entrance = true;
    if (/^(google|bing|yahoo|duckduckgo|chatgpt|perplexity|reddit|facebook|youtube|instagram|x|newsletter|producthunt)$/i.test(fields.utm_source || '') &&
        typeof fields.utm_source === 'string') props.utm_source = fields.utm_source.toLowerCase();
  }
  if (name === 'paywall_shown' || name === 'cta_click') {
    if (!offers.has(fields.offer_id)) return null;
    Object.assign(props,tag(fields.offer_id));
    if (fields.moment === 'limit') props.moment = 'limit';
  }
  if (['sample','file','upload','split','edit','listen','export'].includes(fields.mode)) props.mode = fields.mode;
  if (typeof fields.attempt_id==='string' && /^(?:[a-f0-9]{16}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(fields.attempt_id)) props.attempt_id=fields.attempt_id;
  if (fields.retry === true) props.retry=true;
  if (['image-to-pdf','review-grid'].includes(fields.tool)) props.tool=fields.tool;
  if (['csv','xlsx','pdf','png','jpg','json','tsv','mp3','wav','zip','midi'].includes(fields.format)) props.format=fields.format;
  return props;
}
export async function events(request,env) {
  if (env.SHIPSITE_ENVIRONMENT !== 'production' || env.NEXT_PUBLIC_SITE_URL !== origin ||
      new URL(request.url).origin !== origin) return reply(404,'unavailable');
  if (request.method==='HEAD') return new Response(null,{status:204,headers});
  if (request.method!=='POST') return reply(405,'method_not_allowed');
  if (request.headers.get('X-Conversion-Consent') !== 'allow-v1') return reply(403,'consent_required');
  if (blocked(request)) return new Response(null,{status:204,headers});
  if (request.headers.get('origin')!==origin) return reply(403,'invalid_origin');
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply(415,'unsupported_media_type');
  if (Number(request.headers.get('content-length'))>4096) return reply(413,'body_too_large');
  let body;
  try {
    const reader=request.body.getReader();
    const bytes=new Uint8Array(4096);
    let n=0;
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      if (n+value.length>4096) { await reader.cancel(); return reply(413,'body_too_large'); }
      bytes.set(value,n); n+=value.length;
    }
    body=JSON.parse(new TextDecoder().decode(bytes.subarray(0,n)));
  } catch { return reply(400,'invalid_event'); }
  const {name,path,props={}}=body || {};
  if (!steps.has(name) || typeof path!=='string' || path.length>160 ||
      !/^\/(?:[A-Za-z0-9_-]{1,64}\/){0,5}$/.test(path) || !props || typeof props!=='object' ||
      Array.isArray(props)) return reply(400,'invalid_event');
  const clean=projectProps(name,props);
  if(!clean) return reply(400,'invalid_props');
  if (probe(request) || props.probe===1) clean.probe=1;
  try {
    const db=env.DB;
    const now=Date.now(), minute=Math.floor(now/60000);
    const bucket=await hex('limit:'+minute+':'+(request.headers.get('cf-connecting-ip')||'unknown'));
    const hit=await db.prepare(`INSERT INTO event_limits(bucket,expires,hits) VALUES(?,?,1)
      ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<120`).bind(bucket,(minute+1)*60000).run();
    if(!hit.meta.changes) return reply(429,'rate_limited');
    const id='evt_'+crypto.randomUUID().replaceAll('-','').slice(-16);
    await db.batch([db.prepare('DELETE FROM event_limits WHERE expires<=?').bind(now),
      db.prepare('DELETE FROM shipsite_events WHERE shipsite_project_id=? AND occurred_at<?')
        .bind(project,new Date(now-90*86400000).toISOString()),
      insert(db,id,name,path,clean)]);
    return reply(201);
  } catch {return reply(503,'unavailable');}
}

// One checkout, initial payment, and first paid use per order. Correlation uses
// an opaque digest of a random order reference, not an account ID. The
// payment ledger commits first and is independent of this optional projection.
async function capture(db,step,ref,sku,isProbe) {
  if (!ref || !offers.has(sku)) return;
  const key=await hex('order:'+ref);
  const eventId=async name=>'evt_'+await hex(name+':'+ref);
  if (step!=='checkout_started') {
    const previous=step==='purchase'?'checkout_started':'purchase';
    const row=await db.prepare('SELECT props FROM shipsite_events WHERE id=? AND name=? AND shipsite_project_id=?')
      .bind(await eventId(previous),previous,project).first();
    if (!row) return;
    const fields=JSON.parse(row.props);
    if (fields.order_id!==key || fields.plan_id!==sku) return;
    isProbe ||= fields.probe===1;
  }
  await insert(db,await eventId(step),step,step==='first_paid_use'?'/':'/pricing/',
    {...tag(sku),provider:'waffo',order_id:key,...(isProbe?{probe:1}:{})}).run();
}
export async function started(request,db,cfg,order,automated=false) {
  if (cfg.mode!=='prod' || blocked(request) || new URL(request.url).origin!==origin) return;
  try {await capture(db,'checkout_started',order.ref,order.sku,automated||probe(request));} catch { /* optional */ }
}
export async function confirmed(db,cfg,order,type,period) {
  if (cfg.mode!=='prod' || !((type==='subscription.payment_succeeded' && period===1 || type==='order.completed' && order.sku==='pass'))) return;
  try {await capture(db,'purchase',order.ref,order.sku,false);} catch { /* signed ledger remains authoritative */ }
}
export async function used(request,db,ref,sku) {
  if (request.headers.get('X-Conversion-Consent') !== 'allow-v1' || blocked(request) || new URL(request.url).origin!==origin) return;
  try {await capture(db,'first_paid_use',ref,sku,probe(request));} catch { /* never block paid access */ }
}
