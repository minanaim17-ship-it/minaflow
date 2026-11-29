# MinaFlow setup
1. supabase.com → New project. SQL Editor → paste and run `supabase/schema.sql`.
2. Project Settings → API: copy Project URL and anon key into `.env.local` (see `.env.local.example`).
3. `npm install && npm run dev`, open http://localhost:3000, create an account.
4. Deploy: push to GitHub, import in Vercel, add the same two env vars. On Android Chrome: menu → Install app.
