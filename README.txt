CAMPUS DRUGS MART - DEPLOYMENT README (read this first)
=========================================================

WHAT IS IN THIS FOLDER
----------------------
This is the complete website + shop system ready to upload to GitHub:
- A customer shop (browse, search, cart, checkout, order tracking)
- A staff hub (sign-in page at /hub) with counter billing, stock,
  reports, delivery board and the admin panel at /hub/admin
- Product photos in public/products (compressed; smallest size that
  still looks sharp in the shop)

It is a Next.js program (Node version 20 or newer).
The database is Supabase (Postgres). Prices and stock are always
re-checked by the server when an order is placed - the browser
cannot cheat them.

HOW IT GOES ONLINE (THE SHORT VERSION)
--------------------------------------
  GitHub (your code)  ->  Netlify (website + server)  ->  Supabase (database)

Netlify runs the shop AND its server parts (password checks, orders,
stock updates) - no separate server to rent. Supabase holds all data.
Nothing is ever saved to Netlify's local disk: if it is not in
Supabase, it does not exist after a restart. Photo uploads go to
Supabase Storage automatically when the shop runs in supabase mode.


STEP 1 - TEST IT ON YOUR OWN PC FIRST (OPTIONAL BUT RECOMMENDED)
----------------------------------------------------------------
1. Install Node.js 20 or newer from nodejs.org.
2. Open a terminal in this folder and type:  npm install
3. Copy .env.example to a new file named .env.local
   (right-click Copy, then Paste, then rename the copy to .env.local).
4. In .env.local set DATA_ADAPTER=mock (PC testing only) and fill ONLY
   these three lines with long random secrets (32+ characters each):
     SESSION_SECRET=...
     OTP_PEPPER=...
     APP_SESSION_SECRET=...
5. Type:  npm run build      then:  npm run start
6. Open http://localhost:3000 in your browser. Done - it is running.
   (For PC testing the data stays in a file on this PC. Never use
   mock mode on Netlify - see Step 3.)


STEP 2 - DATABASE (SUPABASE, ONE TIME, ABOUT 2 MINUTES)
-------------------------------------------------------
1. Create a free project at supabase.com.
2. Left menu -> SQL Editor -> New query.
3. Open the file supabase-setup.sql in this folder, select all,
   copy, paste into the SQL Editor, click Run. (One time only,
   on the empty new project. If you see red errors, stop and ask.)
   This creates every table with Row Level Security switched on,
   plus the product-images photo bucket.
4. Keep these two values ready for Step 4:
   - Project URL (Settings -> API -> Project URL)
   - service_role secret key (Settings -> API -> service_role)
   - The postgres connection string (Settings -> Database ->
     Connection string, use the SESSION POOLER one for hosting)


STEP 3 - PUT THE CODE ON GITHUB
-------------------------------
1. Create a new EMPTY repository on github.com (do not add a README
   file there - this folder already has one).
2. In a terminal inside this folder, type exactly:
     git init
     git add .
     git commit -m "Campus Drugs Mart"
     git branch -M main
     git remote add origin https://github.com/YOURNAME/YOURREPO.git
     git push -u origin main
   (Replace YOURNAME/YOURREPO with your repository address.)
3. No secrets are in this folder: .env.local is git-ignored and
   .env.example contains names only, never values.


STEP 4 - NETLIFY SETTINGS (CLICKS)
----------------------------------
1. Go to app.netlify.com -> Add new site -> Import an existing project.
2. Connect GitHub and pick your repository from Step 3.
3. Build settings (netlify.toml in this folder already sets them):
     Build command:   npm run build
     (Publish folder is handled by the Next.js plugin automatically)
   Click Deploy. The first build takes a few minutes.
4. Site settings -> Environment variables -> Add:
     DATA_ADAPTER=supabase
     SUPABASE_URL=<from Step 2>
     SUPABASE_SERVICE_ROLE_KEY=<from Step 2, server secret>
     DATABASE_URL=<from Step 2, session pooler string>
     SESSION_SECRET / OTP_PEPPER / APP_SESSION_SECRET
       (three different long random values, 32+ characters)
     ADMIN_SETUP_CODE=<your long secret setup code, Step 5>
   Mark the secret ones as "Contains secret" if Netlify asks.
   NEVER prefix any of these with NEXT_PUBLIC_ - that would publish
   them in the website. The code only reads them on the server.
5. After adding variables, trigger a fresh deploy:
   Deploys -> Trigger deploy -> Deploy site (clear cache and deploy).
6. Optional but recommended: Site settings -> Domain management ->
   add your own domain, then set NEXT_PUBLIC_SITE_URL to it.


STEP 5 - CREATE YOUR ADMIN ACCOUNT (ONCE ONLY, ABOUT 1 MINUTE)
---------------------------------------------------------------
This shop starts with NO admin. You create the one and only admin
like this:
1. Make sure ADMIN_SETUP_CODE is set on Netlify (Step 4) and the
   latest deploy finished.
2. In your browser, TYPE this address yourself (it is deliberately
   not linked anywhere on the public shop):
       https://YOUR-SITE/hub/admin/setup
3. Enter: the secret setup code, your mobile number, and a strong
   password twice. Click "Create the one admin account".
4. SAVE WHAT IT SHOWS YOU: the authenticator manual key (add it to
   Google Authenticator / Aegis / 1Password) and the recovery codes.
   They are shown only once.
5. Go to https://YOUR-SITE/hub/admin/login and sign in with your
   mobile + password, then the 6-digit authenticator code.
   Tick "remember this device" on your own phone/laptop to stay
   signed in there. You can then remove ADMIN_SETUP_CODE from
   Netlify env vars for extra safety (setup is closed forever once
   the admin exists, with or without it).

Security facts (already enforced by the server, not just hidden):
- After the first admin exists, the setup page closes and the server
  rejects every further setup attempt - even with the right code.
- A stranger without the secret code gets "not correct" and is
  rate-limited after a few tries.
- The public shop has NO admin button anywhere. Customers can never
  see or change admin data: every database table has Row Level
  Security switched on for the anon key.


ENVIRONMENT VARIABLES (FULL LIST WITH HELP IN .env.example)
-----------------------------------------------------------
Required on Netlify:
  DATA_ADAPTER=supabase        must be supabase when hosted
  SUPABASE_URL                 your Supabase project URL
  SUPABASE_SERVICE_ROLE_KEY    server-only secret (never in GitHub)
  DATABASE_URL                 server-only Postgres string (counter)
  SESSION_SECRET               32+ random characters
  OTP_PEPPER                   32+ random characters
  APP_SESSION_SECRET           32+ random characters
  ADMIN_SETUP_CODE             owner-only setup code (Step 5)
Recommended OFF at first launch:
  COUNTER_ENABLED, AUTOMATION_ENABLED, MEDICINE_MODULE, DEMO_MODE
Optional (site works without them): Gmail, WhatsApp, SMS, push keys -
see .env.example for every name.

After changing ANY env var on Netlify, trigger a fresh deploy
(Step 4.5) or the running site keeps the old values.


GOOD TO KNOW
------------
- Shop data also lives in a single-row table called app_state when
  DATA_ADAPTER=supabase. That is by design in this codebase; the
  counter ledger uses normal tables (counter_*).
- Product photos in public/products are compressed (about 91% smaller
  than the originals) and still look sharp in the shop.
- After any code change pushed to GitHub, Netlify rebuilds and
  deploys automatically. The website never updates itself otherwise.
- Rate limits on Netlify are per running instance (serverless). They
  still stop abuse from one source; they just do not share counters
  across instances. Normal shops do not notice the difference.
