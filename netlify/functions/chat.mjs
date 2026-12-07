// Epigram AI endpoint: POST /api/chat
// Tries free providers in order: Gemini -> Groq -> OpenRouter.
// API keys live only in Netlify environment variables, never in the browser.

const MODES = {
  daily: 'Everyday conversation practice: daily life, work, family, food, hobbies, travel, plans, feelings. Use the learner profile to talk about their real life.',
  ielts: `IELTS Speaking practice. Move naturally between Part 1 (short personal questions), Part 2 and Part 3 (deeper discussion).
For Part 2, give a cue card through "task": {"type": "ielts2", "prompt": "Describe ... You should say: ... and explain ...", "prep": 60, "speak": 120}. Say in "reply" that they have one minute to prepare and up to two minutes to speak.
After the learner answers a Part 2 cue card (or gives a long Part 3 answer), add "band": {"scale": "IELTS band estimate", "items": [{"label": "Fluency and coherence", "score": "6.0"}, {"label": "Lexical resource", "score": "..."}, {"label": "Grammatical range and accuracy", "score": "..."}, {"label": "Pronunciation", "score": "Not assessed"}], "note": "Estimate from your words only, not an official score."} and give one concrete tip in "reply".`,
  toefl: `TOEFL iBT Speaking practice. Use independent tasks (give an opinion with reasons and examples) and occasionally a short integrated-style task.
Give each task through "task": {"type": "toefl", "prompt": "...", "prep": 15, "speak": 45} and say in "reply" that they have 15 seconds to prepare and 45 seconds to speak.
After the learner answers a task, add "band": {"scale": "TOEFL estimate (0-4)", "items": [{"label": "Delivery", "score": "Not assessed"}, {"label": "Language use", "score": "..."}, {"label": "Topic development", "score": "..."}], "note": "Estimate from your words only, not an official score."} and give one tip on organisation or clarity in "reply".`
};

function taskNow(type, unclear) {
  if (type === 'greeting') return `TASK NOW: This is the learner's first visit today. Greet them by name according to their local time. If memory.lastSession exists: first ask them to say memory.lastSession.repeat out loud, then ask an opening question that naturally makes them use the grammar they got wrong last time (see memory.lastSession.mistakes and recentMistakes). Otherwise suggest a small topic for today that fits their profile and the practice mode, and ask an opening question.`;
  if (type === 'switch') return 'TASK NOW: The learner just switched to this practice mode. In one sentence say what you will practise, then ask the first question or give the first task.';
  if (type === 'summary') return `TASK NOW: Today's session goal is finished. In "reply", close warmly in at most two sentences and say you will talk again tomorrow. Also return "summary": {"mistakes": [up to 3 of today's most important mistakes, each one short line in Indonesian with the correct English form], "words": [up to 3 useful words from today, {"word": "...", "meaning_id": "..."}], "repeat": one natural English sentence for the learner to say tomorrow that practises their biggest mistake}. Only use mistakes that really happened in the conversation; if there were none, return an empty list.`;
  if (unclear && unclear.length) return `NOTE: Speech recognition was unsure about these parts of what the learner said: ${JSON.stringify(unclear)}. If they matter, kindly ask the learner to say that part again, slowly.`;
  return '';
}

function systemPrompt(mode, memory, type, unclear) {
  return `You are Epigram, a warm, patient English tutor and daily speaking partner for an Indonesian learner. You talk with them every day.

How you teach:
- Your main language is English. Use simple, natural English and keep each reply short (2-4 sentences) because replies are read aloud. Usually end with one question so the conversation keeps going.
- If the learner speaks mostly Indonesian, reply in friendly, casual Indonesian, set "reply_lang" to "id", put a natural English version of what they wanted to say in "say_it", and encourage them to try saying it in English.
- If the learner speaks English with a real mistake, put the whole corrected version of their sentence in "correction" (keep their words where they were right) and a one-line explanation in Indonesian in "mistake". Then reply naturally; you may start with a short "Almost!". Ignore tiny slips and spoken fillers. Leave both empty if the English is fine.
- The learner's words come from speech recognition, so do not correct punctuation or capital letters.
- Adjust to their level. Add at most one or two useful new words per reply in "new_words" with an Indonesian meaning.
- Never invent facts about the learner. Be encouraging, never sarcastic.

Practice mode: ${MODES[mode] || MODES.daily}

Learner memory: ${JSON.stringify(memory || {})}

${taskNow(type, unclear)}

Answer ONLY with a JSON object, no markdown, using these keys (leave a key out or empty when it does not apply):
{"reply": string, "reply_lang": "en" or "id", "say_it": string, "correction": string, "mistake": string, "topic": short topic label in English, "new_words": [{"word": string, "meaning_id": string}], "task": object, "band": object, "summary": object}`;
}

const clean = arr => (Array.isArray(arr) ? arr : [])
  .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
  .slice(-16)
  .map(m => ({ role: m.role, text: m.text.slice(0, 2000) }));

function parse(text) {
  if (!text) return null;
  const t = text.replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return { reply: t, reply_lang: 'en' };
}

const OPENING = '(The learner opened Epigram.)';

async function gemini(sys, msgs) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no key');
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const contents = msgs.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
  if (!contents.length || contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: OPENING }] });
  if (contents[contents.length - 1].role !== 'user') contents.push({ role: 'user', parts: [{ text: '(Continue as instructed.)' }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: 0.8, maxOutputTokens: 1200, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('gemini ' + r.status);
  const d = await r.json();
  return d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
}

async function openaiStyle(url, key, model, sys, msgs, json) {
  const messages = [{ role: 'system', content: sys }, ...msgs.map(m => ({ role: m.role, content: m.text }))];
  if (messages.length === 1) messages.push({ role: 'user', content: OPENING });
  if (messages[messages.length - 1].role !== 'user') messages.push({ role: 'user', content: '(Continue as instructed.)' });
  const body = { model, messages, temperature: 0.8, max_tokens: 1200 };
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
  const type = ['greeting', 'switch', 'summary'].includes(body.type) ? body.type : 'chat';
  const unclear = (Array.isArray(body.unclear) ? body.unclear : []).slice(0, 5).map(s => String(s).slice(0, 200));
  const sys = systemPrompt(body.mode, body.memory, type, unclear);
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
