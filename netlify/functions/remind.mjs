// Scheduled every 15 minutes: sends the daily reminder at each learner's chosen time,
// unless today's session is already done or a reminder was already sent today.
import { getStore } from '@netlify/blobs';
import webpush from 'web-push';

const LINES = [
  name => `${name ? name + ', ' : ''}Epigram is waiting. Five minutes of English today?`,
  name => `Ready to talk${name ? ', ' + name : ''}? Your daily English chat is open.`,
  name => `Keep your streak going${name ? ', ' + name : ''}. Say hello to Epigram.`
];

function localNow(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute };
}

export default async () => {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
  if (!pub || !priv) { console.error('VAPID keys are not set'); return; }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || process.env.URL || 'mailto:epigram@localhost', pub, priv);

  const store = getStore('epigram-push');
  const { blobs } = await store.list();
  for (const { key } of blobs) {
    const rec = await store.get(key, { type: 'json' });
    if (!rec) continue;
    let now;
    try { now = localNow(rec.tz); } catch { continue; }
    const [h, m] = rec.time.split(':').map(Number);
    const target = h * 60 + m;
    if (rec.lastDone === now.date || rec.lastSent === now.date) continue;
    if (now.minutes < target || now.minutes >= target + 15) continue;
    const body = LINES[Math.floor(Math.random() * LINES.length)](rec.name);
    try {
      await webpush.sendNotification(rec.subscription, JSON.stringify({ title: 'Epigram', body, url: '/' }), { TTL: 3600 });
      rec.lastSent = now.date;
      await store.setJSON(key, rec);
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await store.delete(key);
      else console.error('push failed', e.statusCode, e.body);
    }
  }
};

export const config = { schedule: '*/15 * * * *' };
