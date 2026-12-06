// Epigram AI endpoint: POST /api/chat
// Tries free providers in order: Gemini -> Groq -> OpenRouter.
// API keys live only in Netlify environment variables, never in the browser.

const MODES = {
  daily: 'Everyday conversation practice: daily life, work, family, food, hobbies, travel, plans, feelings.',
  ielts: 'IELTS Speaking practice. Rotate naturally between Part 1 (short personal questions), Part 2 (give a cue card topic and let the learner talk for 1-2 minutes) and Part 3 (deeper discussion). Now and then give one short tip tied to the IELTS criteria: fluency and coherence, lexical resource, grammatical range and accuracy, pronunciation.',
  toefl: 'TOEFL iBT Speaking practice. Use independent-style questions (give an opinion with reasons and examples) and occasionally a short integrated-style task. Remind the learner of the time limits (15 seconds preparation, 45 seconds speaking for independent tasks) and give one short tip on organisation or clarity.'
};

function systemPrompt(mode, memory, type) {
  return `You are Epigram, a warm, patient English tutor and daily conversation partner for an Indonesian learner.

How you teach:
- Your main language is English. Use simple, natural English and keep each reply short (2-4 sentences) because replies are read aloud. Usually end with one question so the conversation keeps going.
- If the learner writes mostly in Indonesian, reply in friendly, casual Indonesian, set "reply_lang" to "id", put a natural English version of what they wanted to say in "say_it", and encourage them to try saying it in English.
- If the learner writes in English and makes a real mistake, reply naturally in English first, then put the corrected sentence in "correction" and a one-line explanation in Indonesian or simple English in "mistake". Do not correct small slips that do not matter. Leave both empty if the English is fine.
- Adjust to the learner's level from how they write. Introduce at most one or two useful new words per reply in "new_words" with an Indonesian meaning.
- Never invent facts about the learner. Be encouraging, never sarcastic.

Practice mode: ${MODES[mode] || MODES.daily}

Learner memory (from previous days): ${JSON.stringify(memory || {})}

${type === 'greeting' ? 'TASK NOW: This is the first visit today. Greet the learner according to their local time and day, mention their streak, briefly connect to a previous topic or one recurring mistake if the memory has one, suggest a small topic for today that fits the practice mode, and ask an opening question.' : ''}${type === 'switch' ? 'TASK NOW: The learner just switched to this practice mode. Briefly explain in one sentence what you will practise, then ask the first question.' : ''}

Answer ONLY with a JSON object, no markdown, with these keys:
{"reply": string, "reply_lang": "en" or "id", "say_it": string, "correction": string, "mistake": string, "topic": short topic label in English, "new_words": [{"word": string, "meaning_id": string}]}`;
}

const clean = arr => (Array.isArray(arr) ? arr : [])
  .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
  .slice(-14)
  .map(m => ({ role: m.role, text: m.text.slice(0, 1500) }));

function parse(text) {
  if (!text) return null;
  const t = text.replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return { reply: t, reply_lang: 'en' };
}

async function gemini(sys, msgs) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no key');
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const contents = msgs.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
  if (!contents.length || contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: '(The learner opened Epigram.)' }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: 0.8, maxOutputTokens: 800, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('gemini ' + r.status);
  const d = await r.json();
  return d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
}

async function openaiStyle(url, key, model, sys, msgs, json) {
  const messages = [{ role: 'system', content: sys }, ...msgs.map(m => ({ role: m.role, content: m.text }))];
  if (messages.length === 1) messages.push({ role: 'user', content: '(The learner opened Epigram.)' });
  const body = { model, messages, temperature: 0.8, max_tokens: 800 };
  if (json) body.response_format = { type: 'json_object' };
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error(model + ' ' + r.status);
  const d = await r.json();
  return d.choices?.[0]?.message?.content;
}

const groq = (sys, msgs) => {
  if (!process.env.GROQ_API_KEY) throw new Error('no key');
  return openaiStyle('https://api.groq.com/openai/v1/chat/completions', process.env.GROQ_API_KEY, process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', sys, msgs, true);
};
const openrouter = (sys, msgs) => {
  if (!process.env.OPENROUTER_API_KEY) throw new Error('no key');
  return openaiStyle('https://openrouter.ai/api/v1/chat/completions', process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_MODEL || 'openrouter/free', sys, msgs, false);
};

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  const type = ['greeting', 'switch'].includes(body.type) ? body.type : 'chat';
  const sys = systemPrompt(body.mode, body.memory, type);
  const msgs = clean(body.messages);

  const providers = [['gemini', gemini], ['groq', groq], ['openrouter', openrouter]];
  const errors = [];
  for (const [name, fn] of providers) {
    try {
      const out = parse(await fn(sys, msgs));
      if (out && out.reply) return Response.json({ ...out, provider: name });
      errors.push(name + ': empty');
    } catch (e) {
      errors.push(name + ': ' + e.message);
    }
  }
  console.error('All providers failed', errors);
  return Response.json({ error: 'All AI providers are busy. Please try again in a minute.' }, { status: 503 });
};

export const config = { path: '/api/chat' };
