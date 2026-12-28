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
| `src/email.ts` | Notification emails (off until `MAIL_ENABLED` is `"true"`) |
| `migrations/` | Database schema. History edits and deletes are refused by the database itself |
| `public/` | Stylesheet and icon |
| `scripts/seed.example.sql` | Template for adding the workspace and its members |
| `scripts/test-auth.mjs` | Self-test for the Access token check |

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

## First setup (once)

1. **Database:** `npx wrangler d1 create ops-db`, then put the `database_id` it prints into `wrangler.jsonc`.
2. **Tables:** `npm run db:remote`, then `npx wrangler d1 execute ops-db --remote --file scripts/seed.sql`.
3. **Connect the repo** in Cloudflare (Workers & Pages → Create → Import a repository), the same way as the website. Build command: blank. Deploy command: `npx wrangler deploy`. Add the build variable `NODE_VERSION` = `22` on both the Production and Previews Base tabs.
4. **Access:** Zero Trust → Access → Applications → Add → Self-hosted. Domain `ops.859cyber.com`. Policy: Allow, emails = your two addresses, and require MFA. Copy the **Application Audience (AUD) tag**.
5. **Preview links behind Access:** Workers & Pages → 859cyber-ops → Settings → Domains & Routes → turn on **Cloudflare Access** for preview URLs. Copy that application's AUD tag too.
6. **Fill in** `ACCESS_TEAM_DOMAIN` (Zero Trust → Settings → Custom Pages shows `<team>.cloudflareaccess.com`) and `ACCESS_AUD` (both tags, comma separated) in `wrangler.jsonc`, through a PR.
7. **Check:** a private browser window on https://ops.859cyber.com gets the Cloudflare sign-in; only your two emails get in; the app shows your name.

## Email (after the sender check)

1. Confirm that onboarding `notify.859cyber.com` as a sending domain in Cloudflare Email Service does **not** turn on Email Routing for `859cyber.com` or change its MX records. Proton mail must not be touched. If it would, stop.
2. Onboard `notify.859cyber.com`, add the DNS records it asks for (on the subdomain only), and verify both founders' addresses as destination addresses.
3. In `wrangler.jsonc`: uncomment the `send_email` binding and set `MAIL_ENABLED` to `"true"`. Deploy through a PR.
4. **Check:** Lane requests a test change, Matt gets the email, and the email names only the ID, risk and date.

Every send is recorded in the `notifications` table. Failures show a warning on the dashboard.

## Rules (enforced in code and in the database)

- Only workspace members with a valid Access token see anything; forms only accept posts from this site.
- Nobody approves, sends back or rejects their own change (the database refuses it too).
- Why, risk, back-out plan and verification plan are required; medium and high risk also need "what could break".
- A change is closed (done, rolled back, failed) by its requester, only after approval, and only with notes.
- Emergency changes can be closed first, and stay flagged "Approve after" until the other founder decides.
- History is add-only. Every query filters by workspace.

## Before this repo goes private

It's public for now. Keep it free of secrets: no tokens, no emails, no `.dev.vars`, no `scripts/seed.sql` (all git-ignored). Switch it to private before ChangeControl is offered to anyone else.
