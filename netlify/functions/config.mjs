// GET /api/config: public Supabase settings for the browser (the publishable key is meant to be public).
export default async () => {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return Response.json({ error: 'Login is not set up on the server yet.' }, { status: 503 });
  return Response.json({ url, key }, { headers: { 'Cache-Control': 'public, max-age=300' } });
};

export const config = { path: '/api/config' };
