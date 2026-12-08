WEDNESDAY - after the app is live at tribesradio.com/app

Supabase > Authentication > URL Configuration
- Site URL: https://tribesradio.com/app/
- Redirect URLs: add https://tribesradio.com/app/**
- Keep the github.io entries until the new URL tests clean

Cloudflare Worker (worker-merged-v2.js)
- Stripe success_url and cancel_url -> https://tribesradio.com/app/
- Allowed origin (CORS) -> add https://tribesradio.com

Repo
- QA/QA-CASE-STUDY.md line 3 -> new app link