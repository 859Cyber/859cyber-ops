# ChangeControl by 859Cyber

A private change-approval app for 859Cyber: request a change, the other founder approves it, you make it, you record how you verified it. Every step lands in a history that can't be edited.

- Lives at **https://ops.859cyber.com**, behind **Cloudflare Access** (only workspace members, with MFA).
- Runs on a **Cloudflare Worker** with a **D1** database. Free tier for two people.
- Build plan and decisions: the "ChangeControl build plan" doc in the 859Cyber Start-up project.

## Where things are

| Path | What it is |
| --- | --- |
| `src/index.ts` | Routes, form handling, security headers |
| `src/auth.ts` | Checks the Cloudflare Access sign-in on every request |
| `src/rules.ts` | Who may approve, send back, reject, resubmit and close |
| `src/views.ts`, `src/html.ts` | The pages |
| `src/email.ts` | Notifications: email (off unless `MAIL_ENABLED` is `"true"`) and phone alerts |
| `src/webpush.ts` | Phone alerts: encryption and signing for Web Push |
| `migrations/` | Database schema. History edits and deletes are refused by the database itself |
| `public/` | Stylesheet and icon |
| `scripts/seed.example.sql` | Template for adding the workspace and its members |
| `scripts/test-auth.mjs` | Self-test for the Access token check |
| `scripts/make-push-key.mjs` | Makes the phone-alert signing key (run once) |

## Run it on your PC

```powershell
npm install
npm run db:local
copy scripts\seed.example.sql scripts\seed.sql     # then edit names and emails
npx wrangler d1 execute ops-db --local --file scripts/seed.sql
"DEV_USER=your.email@859cyber.com" | Out-File -Encoding ascii .dev.vars
npm run dev
```

Open http://localhost:8787. Locally you're signed in as `DEV_USER`. To test the two-person rule, open
`http://localhost:8787/dev/as?email=<the other person's email>` to act as them, and
`/dev/as?email=<yours>` to switch back. This only works on localhost with `.dev.vars`, which is never deployed.

## How it's set up (done Dec 28, 2026)

Kept here so it can be rebuilt or handed over. Nothing below needs doing again.

1. **Database:** `npx wrangler d1 create ops-db` (East US). Its `database_id` is in `wrangler.jsonc`.
2. **Tables and members:** `npm run db:remote`, then `npx wrangler d1 execute ops-db --remote --file scripts/seed.sql`.
3. **Builds:** Workers & Pages → Import a repository → `859cyber-ops`. Build command blank, deploy command `npx wrangler deploy`, `NODE_VERSION` = `22`. The Cloudflare GitHub app needed access to this repo added first.
4. **Access app "ChangeControl"** (Zero Trust → Access controls → Applications → Self-hosted and private):
   - Destination `ops.859cyber.com`, session 24 hours.
   - Policy **Founders**: Allow, Include → Emails → the two founder addresses.
   - Login method: **One-time PIN only** (Identity tab, "Accept all identity providers" off).
   - MFA: **Customize** → authenticator app or biometrics, 24 hours. Turned on at Access controls → Access settings first; each person enrolls in the App Launcher (`https://summer-band-0e3e.cloudflareaccess.com`) → Account.
5. **App settings** in `wrangler.jsonc`: `ACCESS_TEAM_DOMAIN` (the team domain above) and `ACCESS_AUD` (the app's Application Audience tag).
6. **Preview URLs** are not behind Access yet. They run the same code, which refuses anyone without a valid Access sign-in. If we start using previews, turn on Access for them and add that AUD tag to `ACCESS_AUD`, comma separated.

## Email

- Sending domain `notify.859cyber.com` (Compute → Email Service → Email Sending). Its records are all on the subdomain (`cf-bounce.notify…`, `_dmarc.notify…`). **Email Routing is not used**, so the root domain's mail records are untouched.
- On the free plan the app can only email **verified destination addresses** (Email Routing → Destination Addresses). Both founders are verified. A new member must be verified there too, or their emails fail.
- The binding only allows sending as `notify@notify.859cyber.com`.
- Emails carry who, the change ID, risk, planned date and a link. Never change details.
- Every send is recorded in the `notifications` table. Failures show a warning on the dashboard.

## Phone alerts

- Install: in Safari on iPhone, open ops.859cyber.com, Share → Add to Home Screen. Open it from the icon, then **Alerts** (top bar) → **Turn on alerts on this device**.
- Alerts go out at the same moments as the emails, with the same minimal content. Tapping one opens that change. Email stays on as the backup.
- The service worker caches nothing, so no change details are stored on the phone.
- Signing key: the Worker secret `VAPID_PRIVATE_JWK`, made once with `node scripts/make-push-key.mjs | npx wrangler secret put VAPID_PRIVATE_JWK`. It is never in the repo. Making a new one means every phone turns alerts on again.
- Devices are in the `push_subscriptions` table. Dead ones are removed automatically when Apple says they are gone. Each person can remove theirs on the Alerts page.
- The Worker only sends to Apple, Google, Mozilla and Microsoft push services.

## Adding a member

1. Add their email to the **Founders** policy (or a new policy) in the Access app.
2. Add a row to `members` (edit your local `scripts/seed.sql` pattern, or run an `INSERT` with `wrangler d1 execute ops-db --remote`).
3. Verify their address under Email Routing → Destination Addresses.
4. They enroll an authenticator in the App Launcher before their first sign-in.
5. Optional: they turn on phone alerts from the Alerts page.

## Changing the app

`main` is protected: every change goes through a pull request that the other founder approves.

```powershell
git checkout -b short-name
# make the change, then
git commit -am "What changed"
git push -u origin short-name
```

Open the PR on GitHub, get the approval, merge, then `git checkout main; git pull`.

## Rules (enforced in code and in the database)

- Only workspace members with a valid Access token see anything; forms only accept posts from this site.
- Nobody approves, sends back or rejects their own change (the database refuses it too).
- Why, risk, back-out plan and verification plan are required; medium and high risk also need "what could break".
- A change is closed (done, rolled back, failed) by its requester, only after approval, and only with notes.
- Emergency changes can be closed first, and stay flagged "Approve after" until the other founder decides.
- History is add-only. Every query filters by workspace.

## Before this repo goes private

It's public for now. Keep it free of secrets: no tokens, no emails, no `.dev.vars`, no `scripts/seed.sql` (all git-ignored). Switch it to private before ChangeControl is offered to anyone else.
