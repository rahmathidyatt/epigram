// Epigram reminders: GET /api/push -> public VAPID key; POST /api/push -> subscribe / done / unsubscribe.
// Subscriptions are kept in Netlify Blobs (free). The scheduled function remind.mjs sends the reminders.
import { requireUser, denied } from '../lib/auth.mjs';
import { getStore } from '@netlify/blobs';
import { createHash } from 'node:crypto';

const idOf = endpoint => createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 32);
const okTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');
const okTz = tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

export default async (req) => {
  const who = await requireUser(req);
  if (!who.ok) return denied(who);
  const pub = process.env.VAPID_PUBLIC_KEY;
  if (!pub || !process.env.VAPID_PRIVATE_KEY) return Response.json({ error: 'VAPID keys are not set' }, { status: 500 });
  if (req.method === 'GET') return Response.json({ key: pub });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  let b;
  try { b = await req.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  const store = getStore('epigram-push');

  if (b.action === 'subscribe') {
    const sub = b.subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return Response.json({ error: 'bad subscription' }, { status: 400 });
    if (!okTime(b.time) || !okTz(b.tz)) return Response.json({ error: 'bad time or timezone' }, { status: 400 });
    await store.setJSON(idOf(sub.endpoint), {
      subscription: { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } },
      time: b.time, tz: b.tz, name: String(b.name || '').slice(0, 40), lastDone: String(b.lastDone || ''), lastSent: ''
    });
    return Response.json({ ok: true });
  }

  if (b.action === 'done' || b.action === 'unsubscribe') {
    if (typeof b.endpoint !== 'string') return Response.json({ error: 'no endpoint' }, { status: 400 });
    const id = idOf(b.endpoint);
    if (b.action === 'unsubscribe') { await store.delete(id); return Response.json({ ok: true }); }
    const rec = await store.get(id, { type: 'json' });
    if (rec) { rec.lastDone = String(b.date || '').slice(0, 10); await store.setJSON(id, rec); }
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'unknown action' }, { status: 400 });
};

export const config = { path: '/api/push' };
