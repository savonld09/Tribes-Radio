# Tribes Radio: QA Case Study

**Tester:** Savon "Chaama" Davis · **App:** [Tribes Radio](https://savonld09.github.io/Tribes-Radio/), a subscription streaming radio PWA (5 stations, $5/month) · **Period:** Nov 15 – Dec 7, 2026

I built Tribes Radio and then tested it the way a QA team would: a written test plan, manual test cases, bug tickets in Jira, API tests in Postman, database checks in SQL, and automated end-to-end tests that run on every push.

## Results at a glance

| Area | Tool | Result |
|---|---|---|
| Manual test cases | Excel ([test cases](tribes-radio-test-cases.csv)) | 49 of 49 pass |
| Bug tracking | Jira (project KAN) | 25 tickets logged, all closed |
| API tests | Postman ([collection](../Postman/)) | 6 of 6 assertions pass |
| Database checks | SQL / Supabase ([queries](tribes-radio-data-checks.sql)) | 8 of 8 pass |
| End-to-end automation | Playwright + GitHub Actions CI | 8 tests, green on every push |

## What I tested

- **Sign-in and accounts:** magic-link sign-in (Supabase Auth), sign-out, session expiry.
- **Paywall:** free station (Gospel & Praise) plays for everyone; the four paid stations show the subscribe box when signed out or unsubscribed.
- **Payments:** Stripe Checkout and customer portal in test mode (subscribe, cancel, resubscribe). No real money used.
- **Stream access:** the Cloudflare Worker gate blocks signed-out users and bad tokens (401) and allows active subscribers.
- **One-stream limit:** one account can't stream on two devices at once (claim / heartbeat / release, 409 on a second device).
- **Data integrity and security:** no orphan or duplicate subscriptions, every active subscriber has a Stripe customer, Row Level Security on every table, users can read only their own subscription.
- **Accessibility and devices:** largest phone text size, Android + desktop browsers, PWA install, lock-screen controls, deep links (`?station=<id>`).
- **Performance:** Lighthouse before/after (see `docs/`).

## 3 most interesting bugs

1. **Sign-in emails never arrived (KAN-8, blocker).** Found while running the sign-in test cases: the magic-link email silently failed, so nobody could sign in. Traced it through the Supabase auth logs to the default email sender's limits, then moved sign-in email to a custom SMTP sender (Brevo) and retested end to end.
2. **Tapping Play repeatedly while a station loads (KAN-24).** Found with exploratory "impatient user" testing: quick repeat taps could start more than one stream. Fixed by disabling Play until audio starts; retested by tapping rapidly during loading and confirming only one stream plays.
3. **Layout broke at the largest phone text size (KAN-23).** Found during accessibility testing: labels were cut off and overlapped the Play button. Fixed the layout to wrap and scale; retested at the maximum system font size.

## What I'd test next

- Load testing the stream server (many listeners at once) and the Worker's one-stream checks under load.
- Stripe webhook edge cases: failed renewals, refunds, and disputes changing access correctly.
- Cross-browser automation (run Playwright on Firefox and WebKit, not just Chromium).
- Automating the Postman collection in CI with Newman, and the ads/sponsor feature once it ships.
