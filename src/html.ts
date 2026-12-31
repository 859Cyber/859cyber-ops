// Tiny HTML helpers. Everything that came from a person goes through esc().

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ESC[ch]);

export const changeId = (n: number) => `CHG-${String(n).padStart(4, '0')}`;

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const fmtDay = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
export const when = (iso: string | null) => (iso ? `${fmt.format(new Date(iso))} ET` : '—');
export const day = (iso: string | null) => (iso ? fmtDay.format(new Date(iso)) : '—');

/** Links field: one URL per line. Only http(s) links become clickable. */
export function linkList(raw: string): string {
  const items = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!items.length) return '<span class="muted">None</span>';
  return items.map((u) => {
    let ok = false;
    try { ok = ['http:', 'https:'].includes(new URL(u).protocol); } catch { /* plain text */ }
    return ok ? `<a href="${esc(u)}" rel="noopener noreferrer">${esc(u)}</a>` : esc(u);
  }).join('<br>');
}

export function layout(opts: { title: string; who: string; workspace: string; body: string; flash?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#000000">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="apple-mobile-web-app-title" content="ChangeControl">
<meta name="robots" content="noindex, nofollow">
<title>${esc(opts.title)} · ChangeControl</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icons/icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="stylesheet" href="/app.css">
<script src="/app.js" defer></script>
</head>
<body>
<header class="top">
  <a class="brand" href="/">Change<span>Control</span> <small>BY 859CYBER</small></a>
  <div class="who">Workspace: <strong>${esc(opts.workspace)}</strong> · ${esc(opts.who)} · <a href="/settings">Alerts</a></div>
</header>
<main class="wrap">
${opts.flash ? `<p class="flash" role="status">${esc(opts.flash)}</p>` : ''}
${opts.body}
</main>
</body>
</html>`;
}

// datetime-local fields are in Eastern time; the database stores UTC.
const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function easternParts(ms: number) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
/** "2027-01-06T20:00" (Eastern) → ISO UTC, or null if blank or invalid. */
export function easternToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let ms = asUtc;
  for (let i = 0; i < 2; i++) { // two passes settle the offset, including DST edges
    const e = easternParts(ms);
    const shownAsUtc = Date.UTC(e.y, e.mo - 1, e.d, e.h, e.mi, e.s);
    ms = asUtc - (shownAsUtc - ms);
  }
  return new Date(ms).toISOString();
}
/** ISO UTC → "2027-01-06T20:00" in Eastern, for a datetime-local field. */
export function isoToEastern(iso: string | null | undefined): string {
  if (!iso) return '';
  const e = easternParts(new Date(iso).getTime());
  const two = (n: number) => String(n).padStart(2, '0');
  return `${e.y}-${two(e.mo)}-${two(e.d)}T${two(e.h)}:${two(e.mi)}`;
}
