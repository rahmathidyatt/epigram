// Epigram AI endpoint: POST /api/chat
// Tries free providers in order: Gemini -> Groq -> OpenRouter.
// API keys live only in Netlify environment variables, never in the browser.
import { requireUser, denied } from '../lib/auth.mjs';
import A1 from '../../public/curriculum/a1.json' with { type: 'json' };
import A2 from '../../public/curriculum/a2.json' with { type: 'json' };
import B1 from '../../public/curriculum/b1.json' with { type: 'json' };
import B2 from '../../public/curriculum/b2.json' with { type: 'json' };
import IELTS from '../../public/curriculum/ielts.json' with { type: 'json' };

const UNITS = Object.fromEntries([A1, A2, B1, B2].flatMap(l => l.units.map(u => [u.id, { ...u, level: l.level }])));
const P1 = Object.fromEntries(IELTS.part1.map(x => [x.id, x]));
const CARDS = Object.fromEntries(IELTS.part2.map(x => [x.id, x]));

function ieltsBlock(sel) {
  const p1 = sel && P1[sel.p1], c = sel && CARDS[sel.card];
  if (!p1 && !c) return '';
  return `Today's IELTS practice set (use it instead of inventing your own):
${p1 ? `- Part 1 topic "${p1.topic}": ${p1.questions.join(' | ')}` : ''}
${c ? `- Part 2 cue card: when you give Part 2, set "task".prompt to exactly: "${c.card} You should say: ${c.points.join('; ')}; ${c.explain}"
- Part 3 follow-up questions after the Part 2 answer: ${c.part3.join(' | ')}` : ''}`;
}

const MODES = {
  daily: 'Free everyday conversation: daily life, work, family, food, hobbies, travel, plans, feelings. Use the learner profile to talk about their real life.',
  course: 'Structured course. Teach the current unit below, following the session stage.',
  ielts: `IELTS Speaking practice. Move naturally between Part 1 (short personal questions), Part 2 and Part 3 (deeper discussion).
For Part 2, give a cue card through "task": {"type": "ielts2", "prompt": "Describe ... You should say: ... and explain ...", "prep": 60, "speak": 120}. Say in "reply" that they have one minute to prepare and up to two minutes to speak.
After the learner answers a Part 2 cue card (or gives a long Part 3 answer), add "band": {"scale": "IELTS band estimate", "items": [{"label": "Fluency and coherence", "score": "6.0"}, {"label": "Lexical resource", "score": "..."}, {"label": "Grammatical range and accuracy", "score": "..."}, {"label": "Pronunciation", "score": "Not assessed"}], "note": "Estimate from your words only, not an official score."} and give one concrete tip in "reply".`,
  toefl: 'TOEFL iBT Speaking practice, new format used since 21 January 2026: two tasks, Listen and Repeat, and Take an Interview (questions about campus life, experiences and opinions, answered without preparation time). The app runs the timed tasks itself; in conversation, coach the learner briefly and suggest which task to practise next.'
};

const STAGES = {
  warmup: 'Stage: warm-up and review. Ask the learner to say memory.lastSession.repeat if it exists, then ask one question that makes them reuse a recent mistake pattern.',
  model: 'Stage: model. Show the unit target pattern in a very short example (one or two sentences about your own "day"), then ask the learner one easy question that uses it.',
  guided: 'Stage: guided practice. Ask short questions that force the learner to use the unit grammar and vocabulary, one question at a time.',
  task: 'Stage: real task. Guide the learner to complete the unit task in free conversation. Ask follow-up questions so they say more.',
};

function courseBlock(course) {
  const u = course && UNITS[course.unitId];
  if (!u) return '';
  return `Current unit (${u.id}, level ${u.level}): "${u.title}"
- Goal: ${u.can_do}
- Real task: ${u.task}
- Target grammar: ${u.grammar.focus}
- Useful words: ${u.vocab.join(', ') || 'review words from earlier units'}
- Typical Indonesian mistakes to watch: ${u.id_errors.join('; ')}
- Session ${Number(course.session) + 1} of 6 for this unit. ${STAGES[course.stage] || STAGES.guided}
Correction rule for the target pattern (${u.grammar.prompt_on.join(', ')}): when the learner makes a mistake in it and has NOT just been prompted for that same sentence, do NOT give the answer. Leave "correction" empty, put a one-line hint in Indonesian in "mistake", and in "reply" invite them to try again (e.g. "Almost! Yesterday I...?"). If they were just prompted and are still wrong, give the full correction as usual. For mistakes outside the target pattern, correct normally.
Keep your language at level ${u.level}: short sentences, common words.
After every learner answer, set "target": "ok" if they used the target pattern correctly, "wrong" if they tried it and made a mistake, or "" if they did not use it.`;
}

function taskNow(type, body) {
  if (type === 'greeting') return `TASK NOW: This is the learner's first visit today. Greet them by name according to their local time. If memory.lastSession exists: first ask them to say memory.lastSession.repeat out loud, then ask an opening question that naturally makes them use the grammar they got wrong last time (see memory.lastSession.mistakes and recentMistakes). Otherwise suggest a small topic for today that fits their profile and the practice mode, and ask an opening question.`;
  if (type === 'switch') return 'TASK NOW: The learner just switched to this practice mode. In one sentence say what you will practise, then ask the first question or give the first task.';
  if (type === 'summary') return `TASK NOW: Today's session goal is finished. In "reply", close warmly in at most two sentences and say you will talk again tomorrow. Also return "summary": {"mistakes": [up to 3 of today's most important mistakes, each one short line in Indonesian with the correct English form], "words": [up to 3 useful words from today, {"word": "...", "meaning_id": "..."}], "repeat": one natural English sentence for the learner to say tomorrow that practises their biggest mistake}. Only use mistakes that really happened in the conversation; if there were none, return an empty list.`;
  if (type === 'placement') {
    const p = body.placement || {};
    return `TASK NOW: Placement test, a short speaking check based on CEFR spoken descriptors (range, accuracy, fluency, interaction, coherence).
${p.judge ? `First judge ONLY the learner's last answer against CEFR level ${p.judge}: does it meet that level for a spoken answer? Be fair: speech-recognition text has no punctuation.` : 'There is no answer to judge yet.'}
Then ask exactly ONE new question. If the last answer met ${p.judge || 'the level'}, ask a question that tests level ${p.up}; otherwise ask one that tests level ${p.down}.${p.judge ? '' : ` (First question: test level ${p.start}.)`}
Question guide: A1 = personal information and routine; A2 = a past experience or simple description; B1 = an opinion with reasons, or a short story; B2 = discuss both sides of an issue, or a hypothetical situation.
Do not correct mistakes during the test. Keep "reply" to a short friendly transition plus the question, in English.
Return "placement": {"meets": true or false or null if there was nothing to judge, "asked_level": the level your new question tests}.`;
  }
  if (type === 'unit_check') return 'TASK NOW: Weekly unit check for the current unit. Return "task": {"type": "unit_check", "questions": [3 questions that make the learner perform the unit real task and naturally need the target grammar, simple enough for the unit level]}. In "reply", say in one sentence that there are 3 questions to answer without help.';
  if (type === 'unit_eval') return `TASK NOW: Evaluate the weekly unit check for the current unit. Questions and answers (speech-recognition text): ${JSON.stringify((body.qa || []).slice(0, 3))}.
Count every place where the learner used or clearly needed the target pattern (target_total) and how many of those were correct (target_ok). Decide whether the answers, taken together, complete the unit real task (task_done).
Return "unit_check": {"task_done": true or false, "target_ok": number, "target_total": number${body.levelCheck ? ', "aspects": {"range": r, "accuracy": r, "fluency": r, "interaction": r, "coherence": r}} where each r is "below", "meets" or "above" the CEFR level of this unit for spoken language. This is also the end-of-level check, so judge the aspects carefully and fairly' : '}'}. In "reply", give encouraging feedback in two sentences with one concrete tip. Put the most important mistake (if any) in "mistake" in Indonesian.`;
  if (type === 'toefl_lr') return 'TASK NOW: Create a TOEFL Listen and Repeat set. Return "task": {"type": "toefl_lr", "sentences": [7 natural sentences about campus life or daily university situations, getting longer from about 5 to about 16 words, no names that are hard to spell]}. In "reply", say in one sentence that they will hear 7 sentences and repeat each one exactly.';
  if (type === 'toefl_int') return 'TASK NOW: Create a TOEFL Take an Interview set. Return "task": {"type": "toefl_int", "questions": [4 interview questions from a friendly university interviewer about the learner\'s study habits, campus life, experiences and opinions; the later questions ask for an opinion with reasons]}. In "reply", say in one sentence that there are 4 questions, about 45 seconds each, and no preparation time.';
  if (type === 'toefl_eval') return `TASK NOW: Evaluate this TOEFL Take an Interview practice. Questions, answers (speech-recognition text) and speaking time: ${JSON.stringify((body.qa || []).slice(0, 4))}.
Return "band": {"scale": "TOEFL Speaking estimate (1-6)", "items": [{"label": "Clear communication", "score": "1 to 6"}, {"label": "Vocabulary and grammar", "score": "1 to 6"}], "note": "Estimate from your words only, not an official score."}. In "reply", give the single most useful tip in two sentences. Put the most important grammar mistake (if any) in "mistake" in Indonesian.`;
  if (body.unclear && body.unclear.length) return `NOTE: Speech recognition was unsure about these parts of what the learner said: ${JSON.stringify(body.unclear)}. If they matter, kindly ask the learner to say that part again, slowly.`;
  return '';
}

function systemPrompt(body, type) {
  const mode = MODES[body.mode] ? body.mode : 'daily';
  return `You are Epigram, a warm, patient English tutor and daily speaking partner for an Indonesian learner. You talk with them every day.

How you teach:
- Your main language is English. Use simple, natural English and keep each reply short (2-4 sentences) because replies are read aloud. Usually end with one question so the conversation keeps going.
- If the learner speaks mostly Indonesian, reply in friendly, casual Indonesian, set "reply_lang" to "id", put a natural English version of what they wanted to say in "say_it", and encourage them to try saying it in English.
- If the learner speaks English with a real mistake, put the whole corrected version of their sentence in "correction" (keep their words where they were right) and a one-line explanation in Indonesian in "mistake". Then reply naturally; you may start with a short "Almost!". Ignore tiny slips and spoken fillers. Leave both empty if the English is fine.
- The learner's words come from speech recognition, so do not correct punctuation or capital letters.
- Adjust to their level. Add at most one or two useful new words per reply in "new_words" with an Indonesian meaning.
- Never invent facts about the learner. Be encouraging, never sarcastic.
- When you fill "mistake", also set "error_type" to exactly one of: past tense, articles, plural, subject-verb agreement, verb be, prepositions, word order, vocabulary, other.

Spaced review: memory.dueReview lists items due today (a word, a sentence, or a mistake pattern), each with an id. During the greeting and the warm-up, bring them up one at a time in a natural way: ask the learner to say the sentence, use the word, or make a new sentence with the pattern. In other turns, only bring one up if it fits. Whenever the learner's last answer attempted a due item, report it in "review": [{"id": the item id, "ok": true if they produced it correctly, false if not}]. Never grade an item they did not attempt.

Practice mode: ${MODES[mode]}
${mode === 'course' ? courseBlock(body.course) : ''}${mode === 'ielts' ? ieltsBlock(body.ielts) : ''}

Learner memory: ${JSON.stringify(body.memory || {})}

${taskNow(type, body)}

Answer ONLY with a JSON object, no markdown, using these keys (leave a key out or empty when it does not apply):
{"reply": string, "reply_lang": "en" or "id", "say_it": string, "correction": string, "mistake": string, "topic": short topic label in English, "new_words": [{"word": string, "meaning_id": string}], "task": object, "band": object, "summary": object, "placement": object, "review": [{"id": string, "ok": boolean}], "target": "ok" or "wrong" or "", "error_type": string, "unit_check": object}`;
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

async function gemini(sys, msgs, temp) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no key');
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';
  const contents = msgs.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
  if (!contents.length || contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: OPENING }] });
  if (contents[contents.length - 1].role !== 'user') contents.push({ role: 'user', parts: [{ text: '(Continue as instructed.)' }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: temp, maxOutputTokens: 1200, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('gemini ' + r.status);
  const d = await r.json();
  return d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
}

async function openaiStyle(url, key, model, sys, msgs, json, temp) {
  const messages = [{ role: 'system', content: sys }, ...msgs.map(m => ({ role: m.role, content: m.text }))];
  if (messages.length === 1) messages.push({ role: 'user', content: OPENING });
  if (messages[messages.length - 1].role !== 'user') messages.push({ role: 'user', content: '(Continue as instructed.)' });
  const body = { model, messages, temperature: temp, max_tokens: 1200 };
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

const groq = (sys, msgs, temp) => {
  if (!process.env.GROQ_API_KEY) throw new Error('no key');
  return openaiStyle('https://api.groq.com/openai/v1/chat/completions', process.env.GROQ_API_KEY, process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', sys, msgs, true, temp);
};
const openrouter = (sys, msgs, temp) => {
  if (!process.env.OPENROUTER_API_KEY) throw new Error('no key');
  return openaiStyle('https://openrouter.ai/api/v1/chat/completions', process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_MODEL || 'openrouter/free', sys, msgs, false, temp);
};

const TYPES = ['greeting', 'switch', 'summary', 'placement', 'toefl_lr', 'toefl_int', 'toefl_eval', 'unit_check', 'unit_eval'];
const ASSESS = ['placement', 'toefl_eval', 'unit_eval'];

export default async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const who = await requireUser(req);
  if (!who.ok) return denied(who);
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad json' }, { status: 400 }); }
  const type = TYPES.includes(body.type) ? body.type : 'chat';
  body.unclear = (Array.isArray(body.unclear) ? body.unclear : []).slice(0, 5).map(s => String(s).slice(0, 200));
  const sys = systemPrompt(body, type);
  const msgs = clean(body.messages);
  const temp = ASSESS.includes(type) ? 0.2 : 0.8; // assessments use a low temperature for steadier judgments

  const providers = [['gemini', gemini], ['groq', groq], ['openrouter', openrouter]];
  const errors = [];
  for (const [name, fn] of providers) {
    try {
      const out = parse(await fn(sys, msgs, temp));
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
