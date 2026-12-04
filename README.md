# EcoRec Factory System — Bamboo Trybe Limited (Osogbo)

React + Vite front end, Supabase (Postgres + Auth + Storage + Edge Functions) back end, hosted on Vercel.

**The rules that protect quality and stop theft live in the database**, not in the browser:
price band, cash-float limits, blind gate weighing, batch filling, production order,
bag numbering, batch reconciliation, bill approval, overselling, audit trail. The app
calls them; nobody can get around them by editing the web page.

## Set up (fresh project)
1. Supabase → SQL Editor: run `database-schema.sql`, then `supabase/migrations/002_core_upgrade.sql`.
2. Supabase → Authentication → Providers → Email: **Confirm email ON**. Authentication → Settings: **Allow new users to sign up OFF**.
3. Authentication → URL Configuration: Site URL `https://www.myecorec.com`; add `https://www.myecorec.com/login` to Redirect URLs.
4. Create the owner: Authentication → Users → *Invite user* (your e-mail). Then in SQL Editor:
   `update profiles set role='owner', is_active=true, name='Your Name' where email='you@…';`
5. Deploy functions: `supabase functions deploy invite-user` and `supabase functions deploy notify-alert`
   (secrets and webhook: see the header of `supabase/functions/notify-alert/index.ts`).
6. Vercel → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Redeploy.

## Existing live database
Run only `supabase/migrations/002_core_upgrade.sql` (safe to re-run; keeps data). Then steps 2–6.
Old logins in the `users` table no longer work — invite each person from **Staff & access**.

## Local
```bash
npm ci
cp .env.example .env.local   # fill in, or set VITE_DEMO_MODE=true for sample data
npm run dev
```

## Tests
Database rules: `supabase/tests/README.md`.

See **PROGRAMMER NOTE** (Word document supplied with this release) for the full change list,
what still needs doing, and the go-live checklist.
