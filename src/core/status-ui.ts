/** The dashboard's look: Qoopia Graphite Focus (DESIGN.md) in a dark and a warm light theme that follow the
 * device, bundled Manrope, the exact Q and wordmark (shape unchanged, colour from the theme), flat rows with
 * fine separators, a sidebar on wide screens and a bottom tab bar on phones. Server-rendered; the only script
 * formats times in the reader's clock; lists that change refresh themselves with a plain HTML refresh every 30 seconds. */
import font from './assets/Manrope.woff2' with {type: 'file'};

export const FONT_FILE = font;
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const q = (o: Record<string, string | number | undefined>) =>
  '/status?' + esc(new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)] as [string, string])));
export const time = (ms: number | null | undefined, never = 'Never') =>
  ms ? `<time datetime="${new Date(ms).toISOString()}">${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC</time>` : `<span class="faint">${never}</span>`;
export const first = (s: string, n: number) => { const l = s.replace(/\s+/g, ' ').trim(); return l.length > n ? l.slice(0, n - 1).trimEnd() + '…' : l; };
export const initials = (name: string) => (name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
export const avatar = (name: string, cls = '') => `<span class="av${cls ? ' ' + cls : ''}" aria-hidden="true">${esc(initials(name).slice(0, 2))}</span>`;
export const count = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

const MARK = '<svg class="mark" viewBox="0 0 100 120" aria-hidden="true"><path fill="currentColor" d="M44.1 10.68C36.26 12.36 29.78 15.88 23.86 21.8C15.46 30.2 10.9 40.36 9.94 52.36C7.78 81.56 32.82 102.84 59.7 94.44C63.7 93.24 71.3 89.4 71.3 88.6C71.3 88.36 69.7 86.2 67.7 83.72L64.1 79.16L59.14 81.16C45.94 86.52 31.38 80.84 25.22 67.96C22.1 61.4 21.62 52.36 24.1 45.08C32.58 19.56 64.1 15.72 75.46 38.84C77.94 43.8 78.1 44.76 78.1 52.2C78.1 59.32 77.86 60.76 75.86 65C74.66 67.64 73.06 70.36 72.34 71.16C71.22 72.44 71.46 72.92 75.22 77.72L79.3 83V93.8V104.6H84.9H90.5L90.74 81.56C90.98 48.2 90.9 44.68 89.3 39.4C85.14 24.76 74.66 14.28 60.5 10.6C54.82 9.16 50.98 9.16 44.1 10.68Z"/></svg>';
const WORD = '<svg class="word" viewBox="0 0 255 72" role="img" aria-label="Qoopia"><g fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="22" cy="30" r="17"/><path d="M39 13v49"/><circle cx="66" cy="30" r="17"/><circle cx="110" cy="30" r="17"/><circle cx="154" cy="30" r="17"/><path d="M137 14v48M187 15v33"/><circle cx="221" cy="30" r="17"/><path d="M238 13v34"/></g><circle cx="187" cy="3" r="2.5" fill="currentColor"/></svg>';
/** Stroked 24px icons (Lucide shapes, ISC), drawn at 16px in the sidebar and 22px in the tab bar. */
const ICONS: Record<string, string> = {
  overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  agentcomm: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  agents: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  memory: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  sessions: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  connections: '<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z"/>',
  devices: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 18h.01"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
};
export const icon = (name: string, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;

/** A one-button form: actions are same-origin POSTs; a question to confirm is asked only for lasting changes. */
export const action = (op: string, label: string, fields: Record<string, string> = {}, o: {kind?: 'primary' | 'danger'; confirm?: string} = {}) =>
  `<form method="post" action="/status" class="inline"${o.confirm ? ` data-confirm="${esc(o.confirm)}"` : ''}><input type="hidden" name="op" value="${esc(op)}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}<button class="btn${o.kind ? ' ' + o.kind : ''}">${esc(label)}</button></form>`;

const CSS = `@font-face{font-family:Manrope;src:url(/status/manrope.woff2) format("woff2");font-weight:200 800;font-display:swap}
:root{color-scheme:light dark;--bg:oklch(97.6% .005 85);--side:oklch(95.8% .006 85);--surface:oklch(99.2% .003 85);--raised:oklch(93.6% .007 85);--sel:oklch(90.4% .008 85);
--line:oklch(89.5% .007 85);--soft:oklch(92.8% .006 85);--control:oklch(64% .01 85);--text:oklch(21% .006 85);--text-2:oklch(40% .008 85);--text-3:oklch(51% .008 85);
--invert:oklch(21% .006 85);--on-invert:oklch(97.6% .005 85);--warm:oklch(54% .13 62);--ok:oklch(50% .11 150);--bad:oklch(51% .17 27);--bar:oklch(97.6% .005 85 / .86)}
@media (prefers-color-scheme:dark){:root{--bg:#111110;--side:#111110;--surface:#191918;--raised:#242321;--sel:#343330;--line:#2c2b29;--soft:#1f1e1c;--control:#8a847b;
--text:#f2efe9;--text-2:#c3bdb4;--text-3:#8f897f;--invert:#f2efe9;--on-invert:#111110;--warm:oklch(80% .12 75);--ok:oklch(78% .12 150);--bad:oklch(73% .15 27);--bar:rgb(17 17 16 / .86)}}
*{box-sizing:border-box}html{font:400 13px/1.5 Manrope,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;-webkit-text-size-adjust:100%;font-feature-settings:"tnum" 0}
body{margin:0;background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased}a{color:inherit;text-decoration:none}
:focus-visible{outline:2px solid var(--text);outline-offset:2px;border-radius:4px}
.app{display:grid;grid-template-columns:208px minmax(0,1fr);min-height:100dvh}
.side{position:sticky;top:0;height:100dvh;display:flex;flex-direction:column;gap:20px;padding:18px 10px 14px;background:var(--side);border-right:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:9px;padding:0 8px;color:var(--text)}.mark{height:22px;width:auto}.word{width:84px;height:auto}
.where{padding:0 8px;color:var(--text-3);font-size:12px;line-height:1.4}.where b{display:block;color:var(--text-2);font-weight:500}
.nav{display:flex;flex-direction:column;gap:2px}.nav .grp{margin:14px 10px 4px;font-size:11px;color:var(--text-3)}
.nav a{display:flex;align-items:center;gap:10px;height:30px;padding:0 10px;border-radius:6px;color:var(--text-2);font-weight:500}
.nav a:hover{background:var(--raised);color:var(--text)}.nav a[aria-current]{background:var(--sel);color:var(--text);font-weight:600}
.ic{width:16px;height:16px;flex:none}.nav .n{margin-left:auto;font-size:11px;font-variant-numeric:tabular-nums;color:var(--text-3)}.nav .n.warm{color:var(--warm)}
.foot{margin-top:auto;padding:0 8px;font-size:11px;color:var(--text-3);line-height:1.6}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;height:48px;padding:0 32px;background:var(--bar);border-bottom:1px solid var(--line);backdrop-filter:saturate(1.4) blur(14px);-webkit-backdrop-filter:saturate(1.4) blur(14px)}
.crumb{display:flex;align-items:center;gap:6px;min-width:0;font-weight:500;color:var(--text-2)}.crumb a:hover{color:var(--text)}.crumb b{color:var(--text);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.top .mark{display:none}.top.solo .crumb{display:none}.live{margin-left:auto;display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-3)}.live i{width:6px;height:6px;border-radius:50%;background:var(--ok)}
main{width:100%;max-width:1120px;padding:28px 32px 72px}
.head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px 16px;margin-bottom:20px}
h1{margin:0;font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-.02em;text-wrap:balance}.sub{margin:4px 0 0;color:var(--text-3)}
h2{display:flex;align-items:baseline;justify-content:space-between;margin:0 0 4px;font-size:14px;font-weight:600}h2 a,.more-link{font-size:12px;font-weight:500;color:var(--text-3)}h2 a:hover{color:var(--text)}
section+section{margin-top:32px}.cols>section{margin-top:0}.cols{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:40px;margin-top:28px}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.stat{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:14px 20px 14px 0}.stat+.stat{padding-left:20px;border-left:1px solid var(--line)}
.stat span{color:var(--text-2)}.stat b{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.01em}.stat b.warm{color:var(--warm)}
.rows{display:flex;flex-direction:column}.row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;min-height:52px;padding:9px 10px;margin:0 -10px;border-radius:8px;position:relative}
.row::after{content:"";position:absolute;left:10px;right:10px;bottom:0;border-bottom:1px solid var(--soft)}.rows .row:last-child::after{display:none}a.row:hover{background:var(--raised)}a.row:hover::after{display:none}
.row .t{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.row .t.plain{font-weight:500}.row .d{color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.row .m{color:var(--text-3);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row .r{display:flex;flex-direction:column;align-items:flex-end;gap:3px;font-size:12px;color:var(--text-3);white-space:nowrap}
.av{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--raised);border:1px solid var(--line);color:var(--text-2);font-size:11px;font-weight:600;letter-spacing:.02em;flex:none}
.pair{display:inline-flex}.pair .av+.av{margin-left:-9px;box-shadow:0 0 0 2px var(--bg)}a.row:hover .pair .av+.av{box-shadow:0 0 0 2px var(--raised)}
.badge{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 6px;border-radius:9px;background:var(--warm);color:var(--on-invert);font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
.faint{color:var(--text-3)}.warm{color:var(--warm)}.ok{color:var(--ok)}.bad{color:var(--bad)}.num{font-variant-numeric:tabular-nums}
.table{width:100%;border-collapse:collapse}.table th{padding:0 12px 8px 0;text-align:left;font-size:11px;font-weight:500;color:var(--text-3);border-bottom:1px solid var(--line)}
.table td{padding:10px 12px 10px 0;border-bottom:1px solid var(--soft);vertical-align:middle}.table th.n,.table td.n{text-align:right;font-variant-numeric:tabular-nums;padding-right:0;padding-left:16px}
.who{display:flex;align-items:center;gap:10px;min-width:0}.who .t{font-weight:600}.chip .av{width:20px;height:20px;font-size:9.5px;margin:-2px 6px -2px -6px}.chip.person{display:inline-flex;align-items:center}.who a:hover .t{text-decoration:underline;text-underline-offset:3px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:6px;border:1px solid var(--control);background:transparent;color:var(--text);font:500 13px/1 Manrope,-apple-system,system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.btn:hover{background:var(--raised)}.btn.primary{background:var(--invert);border-color:var(--invert);color:var(--on-invert)}.btn.primary:hover{opacity:.88}
.btn.danger{color:var(--bad);border-color:color-mix(in oklch,var(--bad) 50%,transparent)}.btns{display:flex;flex-wrap:wrap;gap:8px}form.inline{display:inline}
.field{height:32px;padding:0 10px;border-radius:7px;border:1px solid var(--control);background:var(--surface);color:var(--text);font:inherit;min-width:0}
.search{display:flex;gap:8px;margin-bottom:12px}.search .field{flex:1}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}.chip{padding:4px 11px;border-radius:999px;border:1px solid var(--line);color:var(--text-2);font-weight:500}.chip:hover{border-color:var(--control);color:var(--text)}.chip[aria-current]{border-color:var(--text);color:var(--text)}
.tabs{display:flex;gap:18px;border-bottom:1px solid var(--line);margin:4px 0 16px}.tabs a{padding:8px 0;margin-bottom:-1px;border-bottom:2px solid transparent;color:var(--text-2);font-weight:500}.tabs a[aria-current]{border-color:var(--text);color:var(--text);font-weight:600}
.panel{border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--surface)}.note{margin-top:12px}
.prose{max-width:75ch;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.65}
.thread{display:flex;flex-direction:column;gap:16px;max-width:780px}.msg{display:flex;flex-direction:column;max-width:min(86%,640px)}.msg.l{align-self:flex-start}.msg.r{align-self:flex-end;align-items:flex-end}
.msg .by{display:flex;gap:8px;align-items:baseline;margin:0 4px 5px;font-size:12px;color:var(--text-3)}.msg .by b{color:var(--text-2);font-weight:600}
.bub{padding:10px 13px;border-radius:12px;background:var(--raised);white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.6}.msg.l .bub{border-bottom-left-radius:4px}.msg.r .bub{background:var(--sel);border-bottom-right-radius:4px}
.msg .st{margin:5px 4px 0;font-size:11.5px;color:var(--text-3)}.day{align-self:center;font-size:11.5px;color:var(--text-3);padding:2px 0}
.end{align-self:center;margin-top:8px}.up{position:fixed;right:24px;bottom:24px;z-index:9;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--text);box-shadow:0 6px 20px rgb(0 0 0 / .14);cursor:pointer;opacity:0;transform:translateY(8px);pointer-events:none}.up.on{opacity:1;transform:none;pointer-events:auto}.up .ic{width:20px;height:20px}
.code{font:600 30px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.08em;margin:8px 0}.key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;user-select:all;overflow-wrap:anywhere;margin-top:8px}
.empty{padding:12px 0 4px;margin:0;color:var(--text-3)}.notice{padding:12px 14px;border-radius:10px;background:var(--raised);margin-bottom:20px}
details>summary{cursor:pointer;color:var(--text-2);font-weight:500;list-style:none;display:inline-flex;align-items:center;gap:6px}details:not(.add)>summary::before{content:"";width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);margin-right:2px}details[open]:not(.add)>summary::before{transform:rotate(45deg)}details>summary::-webkit-details-marker{display:none}details[open]>summary{margin-bottom:12px}
.gap{margin-top:32px}.gap-s{margin-top:16px}.gap-b{margin-bottom:24px}.cols.tight{margin-top:0}.clip{min-width:0}.small{font-size:12px}.panel p{margin:6px 0 0}
.who.big{align-items:flex-start;gap:14px}.who.big .av{width:40px;height:40px;font-size:14px;margin-top:1px}
details.add{position:relative}details.add>summary{list-style:none}details.add[open]>summary{margin-bottom:0}details.add form{position:absolute;right:0;top:calc(100% + 8px);z-index:4;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--surface);flex-wrap:nowrap;box-shadow:0 8px 24px rgb(0 0 0 / .12)}
.tabbar{display:none}
@media (max-width:1000px){.cols{grid-template-columns:minmax(0,1fr);gap:32px}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.stat:nth-child(3){padding-left:0;border-left:0}.stat:nth-child(n+3){border-top:1px solid var(--line)}}
@media (max-width:760px){html{font-size:12px}.app{display:block}.side{display:none}
.top{gap:10px;padding:0 14px;padding-top:env(safe-area-inset-top);height:calc(44px + env(safe-area-inset-top))}.top .mark{display:block;height:17px;color:var(--text)}.crumb{font-size:12.5px}.live{font-size:11px}
main{padding:16px 14px calc(76px + env(safe-area-inset-bottom))}h1{font-size:17px}.sub{font-size:12px;margin-top:2px}.head{margin-bottom:12px}h2{font-size:13px}.gap{margin-top:24px}.cols{gap:24px;margin-top:20px}
.prose,.bub{font-size:13px;line-height:1.5}.bub{padding:8px 11px}.thread{gap:12px}.msg{max-width:92%}.msg .by{font-size:11px;margin:0 3px 3px}.msg .st{font-size:11px;margin:4px 3px 0}
.field{height:36px;font-size:16px}.btn{height:34px;padding:0 12px;font-size:12.5px}.stat{padding:10px 12px 10px 0}.stat+.stat{padding-left:12px}.stat:nth-child(3){padding-left:0}.stat span{font-size:11.5px}.stat b{font-size:16px}
.chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:0 -14px 12px;padding:0 14px}.chips::-webkit-scrollbar{display:none}.chip{flex:none;padding:3px 10px;font-size:11.5px}
.row{min-height:48px;gap:10px;padding:7px 10px}.row .m,.row .r{font-size:11px}.av{width:24px;height:24px;font-size:9.5px}.pair .av+.av{margin-left:-8px}.who.big .av{width:32px;height:32px;font-size:12px}
.table th{font-size:10.5px}.table td{padding:8px 10px 8px 0}.table .hide{display:none}.small{font-size:11px}.badge{min-width:16px;height:16px;padding:0 5px;font-size:10px}.code{font-size:24px}.key{font-size:12px}.notice{padding:10px 12px}
.tabbar{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;z-index:10;padding:4px 4px calc(4px + env(safe-area-inset-bottom));background:var(--bar);border-top:1px solid var(--line);backdrop-filter:saturate(1.4) blur(16px);-webkit-backdrop-filter:saturate(1.4) blur(16px)}
.tabbar a{display:flex;flex-direction:column;align-items:center;gap:2px;padding:3px 0;color:var(--text-3);font-size:10px;font-weight:500;position:relative;white-space:nowrap}.tabbar a[aria-current]{color:var(--text)}.tabbar .ic{width:21px;height:21px}
.up{width:40px;height:40px;right:14px;bottom:calc(62px + env(safe-area-inset-bottom))}.tabbar .dot{position:absolute;top:0;left:calc(50% + 6px);min-width:15px;height:15px;padding:0 4px;border-radius:8px;background:var(--warm);color:var(--on-invert);font-size:9.5px;font-weight:700;line-height:15px;text-align:center}}
@media (pointer:coarse){.btn{min-height:36px}.nav a{height:40px}}
@media (prefers-reduced-motion:no-preference){a.row,.btn,.nav a,.chip{transition:background-color .15s cubic-bezier(.25,1,.5,1),color .15s cubic-bezier(.25,1,.5,1)}.up{transition:opacity .18s cubic-bezier(.25,1,.5,1),transform .18s cubic-bezier(.25,1,.5,1)}}`;

const SCRIPT = `const hm=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit'}),dm=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short'}),dy=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'});
function fmt(){const now=new Date();for(const t of document.querySelectorAll('time')){const d=new Date(t.dateTime),s=(now-d)/1e3;t.title=d.toLocaleString();
t.textContent=s<45?'now':s<3600?Math.round(s/60)+' min ago':d.toDateString()===now.toDateString()?hm.format(d):s<172800&&new Date(now-864e5).toDateString()===d.toDateString()?'Yesterday '+hm.format(d):d.getFullYear()===now.getFullYear()?dm.format(d)+', '+hm.format(d):dy.format(d)}}
fmt();const up=document.querySelector('.up');addEventListener('scroll',()=>up.classList.toggle('on',scrollY>120),{passive:true});
up.addEventListener('click',()=>scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));
for(const f of document.querySelectorAll('form[data-confirm]'))f.addEventListener('submit',e=>{if(!confirm(f.dataset.confirm))e.preventDefault()});`;

export type Nav = {view: string; pending: number; device: string; host?: string};
const NAV: [string, string, string][] = [['overview', 'Overview', 'overview'], ['agentcomm', 'Conversations', 'agentcomm'], ['agents', 'Agents', 'agents'], ['memory', 'Memory', 'memory'], ['sessions', 'Sessions', 'sessions']];
const SETUP: [string, string, string][] = [['connections', 'Connections', 'connections'], ['devices', 'Devices', 'devices']];
const TABS: [string, string, string][] = [['overview', 'Overview', 'overview'], ['agentcomm', 'Conversations', 'agentcomm'], ['agents', 'Agents', 'agents'], ['memory', 'Memory', 'memory'], ['more', 'More', 'more']];
const isMore = (v: string) => ['more', 'sessions', 'connections', 'devices'].includes(v);

/** One page: sidebar, top bar with the trail, the content, and the phone tab bar. */
export function layout(o: Nav & {title: string; trail?: [string, string][]; body: string; live?: boolean; status?: number}) {
  const n = (v: string) => v === 'connections' && o.pending ? `<span class="n warm">${o.pending}</span>` : '';
  const link = ([v, label, ic]: [string, string, string]) => `<a href="${q({view: v})}"${o.view === v ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${n(v)}</a>`;
  const tab = ([v, label, ic]: [string, string, string]) => `<a href="${q({view: v})}"${o.view === v || (v === 'more' && isMore(o.view)) ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${v === 'more' && o.pending ? `<span class="dot">${o.pending}</span>` : ''}</a>`;
  const trail = (o.trail ?? []).map(([href, label]) => `<a href="${href}">${esc(label)}</a><span class="faint">/</span>`).join('');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Qoopia"><meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="theme-color" content="#f7f5f1" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#111110" media="(prefers-color-scheme: dark)">
${o.live ? '<meta http-equiv="refresh" content="30">' : ''}<link rel="preload" href="/status/manrope.woff2" as="font" type="font/woff2" crossorigin><title>${esc(o.title)} · Qoopia</title><style>${CSS}</style></head>
<body><div class="app"><aside class="side"><a class="brand" href="${q({view: 'overview'})}">${MARK}${WORD}</a>
<div class="where"><b>Owner workspace</b>${esc(o.device)}</div><nav class="nav" aria-label="Sections">${NAV.map(link).join('')}<div class="grp">This installation</div>${SETUP.map(link).join('')}</nav>
<div class="foot">${esc(o.host ?? '')}</div></aside>
<div class="col"><header class="top${o.trail?.length ? '' : ' solo'}">${MARK}<div class="crumb">${trail}<b>${esc(o.title)}</b></div>${o.live ? '<span class="live" title="This page refreshes itself every 30 seconds"><i></i>Live</span>' : ''}</header>
<main id="main">${o.body}</main></div></div><button class="up" type="button" aria-label="Back to the top">${icon('up')}</button><nav class="tabbar" aria-label="Sections">${TABS.map(tab).join('')}</nav><script>${SCRIPT}</script></body></html>`,
  {status: o.status ?? 200, headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff'}});
}
/** The page before a device has joined: the mark, one field, one button. */
export const joinPage = (warning: string, status: number) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Qoopia"><title>Qoopia</title><style>${CSS}
.join{min-height:100dvh;display:grid;place-items:center;padding:24px}.join .box{width:100%;max-width:360px}.join .brand{padding:0;margin-bottom:28px}.join p{color:var(--text-2);margin:8px 0 20px}.join form{display:flex;flex-direction:column;gap:10px}.join .field{height:44px;font-size:16px;letter-spacing:.06em;text-transform:uppercase}.join .btn{height:44px;font-size:15px}</style></head>
<body><div class="join"><div class="box"><div class="brand">${MARK}${WORD}</div><h1>Open your dashboard</h1>
<p>Enter the code from <b>Devices</b>, <b>Add device</b> on a phone or computer that is already signed in. A code works once, for ten minutes.</p>
${warning ? `<p class="bad">${esc(warning)}</p>` : ''}<form method="get" action="/status"><label class="faint" for="code">Device code</label>
<input class="field" id="code" name="code" placeholder="XXXX-XXXX" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required><button class="btn primary">Open dashboard</button></form></div></div></body></html>`,
  {status, headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY'}});
