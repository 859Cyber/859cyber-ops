-- Copy to scripts/seed.sql (git ignores it), put in your real names and emails, then run:
--   npx wrangler d1 execute ops-db --local  --file scripts/seed.sql   (on your PC)
--   npx wrangler d1 execute ops-db --remote --file scripts/seed.sql   (the live database, once)
-- The emails must match the ones Cloudflare Access lets in, exactly.

INSERT INTO workspaces (id, name) VALUES (1, '859Cyber');

INSERT INTO members (workspace_id, email, display_name, role) VALUES
  (1, 'first.person@859cyber.com',  'Lane', 'admin'),
  (1, 'second.person@859cyber.com', 'Matt', 'admin');
