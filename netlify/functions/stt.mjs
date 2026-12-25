import { requireUser, denied } from '../lib/auth.mjs';
// Epigram speech-to-text: POST /api/stt (multipart field "audio")
// Uses Groq Whisper (free tier). Whisper detects English or Indonesian automatically.

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const who = await requireUser(req);
  if (!who.ok) return denied(who);
  const key = process.env.GROQ_API_KEY;
  if (!key) return Response.json({ error: 'GROQ_API_KEY is not set' }, { status: 500 });

  let audio;
  try { audio = (await req.formData()).get('audio'); } catch { return Response.json({ error: 'bad form' }, { status: 400 }); }
  if (!audio || typeof audio === 'string') return Response.json({ error: 'no audio' }, { status: 400 });
  if (audio.size > 5 * 1024 * 1024) return Response.json({ error: 'audio too long' }, { status: 413 });

  const fd = new FormData();
  fd.append('file', audio, audio.name || 'speech.webm');
  fd.append('model', process.env.STT_MODEL || 'whisper-large-v3-turbo');
  fd.append('response_format', 'verbose_json');
  fd.append('prompt', 'A learner practising English. They may speak English or Indonesian.');

  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: fd,
      signal: AbortSignal.timeout(20000)
    });
    if (!r.ok) {
      console.error('Groq STT', r.status, await r.text());
      return Response.json({ error: 'transcription failed' }, { status: 502 });
    }
    const d = await r.json();
    // Segments Whisper was unsure about (low confidence) are sent back so Epigram can ask to repeat them.
    const unclear = (Array.isArray(d.segments) ? d.segments : [])
      .filter(s => s && s.text && s.text.trim() && (s.avg_logprob < -0.9 || s.compression_ratio > 2.6) && s.no_speech_prob < 0.6)
      .map(s => s.text.trim())
      .slice(0, 3);
    return Response.json({ text: (d.text || '').trim(), language: d.language || '', unclear });
  } catch (e) {
    console.error('Groq STT error', e.message);
    return Response.json({ error: 'transcription failed' }, { status: 502 });
  }
};

export const config = { path: '/api/stt' };
