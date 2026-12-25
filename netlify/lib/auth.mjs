// Checks that a request comes from a signed-in Epigram user whose email is on the allow-list.
// Uses the user's own Supabase token: no service key is needed on the server.
const cache = new Map(); // token -> { result, until }

const deny = (status, error) => ({ ok: false, status, error });

export function denied(r) {
  return Response.json({ error: r.error }, { status: r.status });
}

export async function requireUser(req) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return deny(503, 'Login is not set up on the server yet (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY).');
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return deny(401, 'Please sign in.');

  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return hit.result;

  let result;
  try {
    const headers = { apikey: key, Authorization: `Bearer ${token}` };
    const u = await fetch(`${url}/auth/v1/user`, { headers, signal: AbortSignal.timeout(8000) });
    if (!u.ok) result = deny(401, 'Your session has ended. Please sign in again.');
    else {
      const user = await u.json();
      const a = await fetch(`${url}/rest/v1/rpc/is_allowed`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
      const allowed = a.ok && (await a.json()) === true;
      result = allowed ? { ok: true, user: { id: user.id, email: user.email } } : deny(403, 'This email is not on the Epigram list yet.');
    }
  } catch (e) {
    return deny(503, 'Could not check your login. Please try again.');
  }
  cache.set(token, { result, until: Date.now() + 5 * 60 * 1000 });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return result;
}
