const LIMIT = 24 * 1024;
const json = (status, error) => Response.json(error ? { ok: false, error } : { ok: true }, { status, headers: { 'Cache-Control': 'no-store' } });
async function digest(s) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
}
export async function contact(request, env) {
  if (request.method !== 'POST') return json(405, 'method_not_allowed');
  const origin = request.headers.get('Origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') return json(403, 'bad_origin');
  if (Number(request.headers.get('Content-Length')) > LIMIT) return json(413, 'payload_too_large');
  let data;
  try {
    const reader = request.body?.getReader();
    if (!reader) return json(400,'invalid_message');
    const decoder = new TextDecoder('utf-8', { fatal: true }); let size = 0, text = '';
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      if ((size += value.length) > LIMIT) { await reader.cancel(); return json(413,'payload_too_large'); }
      text += decoder.decode(value, { stream:true });
    }
    data = JSON.parse(text + decoder.decode());
  } catch { return json(400, 'invalid_message'); }
  const email = typeof data?.email === 'string' ? data.email.trim() : '';
  const message = typeof data?.message === 'string' ? data.message.trim() : '';
  const subject = data?.subject ?? '', name = data?.name ?? '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !message || message.length > 4000 || typeof subject !== 'string' || subject.length > 120 || typeof name !== 'string' || name.length > 120) return json(400,'invalid_message');
  const key = request.headers.get('Idempotency-Key');
  if (key && key.length > 200) return json(400,'invalid_message');
  const visitor = await digest((env.SHIPSITE_ENVIRONMENT === 'preview' && request.headers.get('x-shipsite-qa-visit')) || request.headers.get('CF-Connecting-IP') || 'local');
  const retryKey = key ? await digest(visitor + ':' + key) : null;
  const payload = JSON.stringify({ name, email, message, subject });
  const bodyHash = await digest(payload), now = Date.now();
  const id = 'msg_' + crypto.randomUUID().replaceAll('-','').slice(-16);
  try {
    const db = env.DB;
    // D1 batch is transactional: a failed insert cannot spend a slot or leave an unconfirmed message.
    const result = await db.batch([
      db.prepare('DELETE FROM contact_submissions WHERE stamped <= ?').bind(now - 86400000),
      db.prepare('INSERT INTO contact_submissions (msg_id,visitor,retry_key,body_hash,stamped) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM contact_submissions WHERE visitor=? AND stamped>?) < 5 ON CONFLICT(retry_key) DO NOTHING').bind(id,visitor,retryKey,bodyHash,now,visitor,now-3600000),
      db.prepare('INSERT INTO shipsite_contact_messages(id,path,payload,created_at) SELECT msg_id,?,?,? FROM contact_submissions WHERE msg_id=?').bind('/contact/',payload,new Date(now).toISOString(),id),
      db.prepare('SELECT body_hash FROM contact_submissions WHERE retry_key=?').bind(retryKey)
    ]);
    if (result[2].meta.changes === 1) return json(200);
    const previous = result[3].results[0];
    if (previous) return previous.body_hash === bodyHash ? json(200) : json(409,'idempotency_conflict');
    return json(429,'rate_limited');
  } catch { return json(503,'inbox_unavailable'); }
}
