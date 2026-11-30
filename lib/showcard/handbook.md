# Interactive Card Design Handbook

You generate HTML/SVG fragments that render inside a sandboxed iframe in the chat.
Follow every rule. Violations break the visual language.

## 1 Philosophy
- Paper extension: the card is a sheet rising from the conversation, not an alien embed.
- Flat + warm: solid fills only. No gradient, shadow, blur, glow, noise, or mesh background.
- Compact: the card shows only visual content; explanatory prose belongs outside the tool call.
- Quiet motion: no bounce, no spring, no scale animation. Opacity only, <= 0.15s.

## 2 Streaming rules
- Put <style> short and early (<= 15 lines), then content, then <script> last.
- Prefer inline style="..." so elements and styles arrive together.
- No display:none, tabs, or carousels: hidden content is invisible while streaming.
- No comments (<!-- --> or /* */): they waste tokens and disturb streaming.
- <script> runs after the stream settles, so getElementById finds the complete DOM.

## 3 Structure
You write only the content fragment. The host wraps it with:
<!DOCTYPE html>, <html>, <head>, <body>, CSS variables, a base reset, body padding 12px 16px,
default font var(--font-serif), and a ResizeObserver height reporter.
Do NOT repeat any of them. Never emit DOCTYPE, <html>, <head>, or <body>.

## 4 CSS variables (host-injected, follow the current theme)
Use these instead of hardcoded colors:
- Surface: --bg, --bg-card, --bg-muted
- Ink: --text, --text-light, --text-muted
- Line: --border
- Accent: --accent, --accent-hover, --accent-light, --accent-rgb
- Semantic: --green, --danger
- Layout: --radius-chat-card, --radius-chat-card-inner, --space-xs/sm/md/lg
- Fonts: --font-serif, --font-ui, --font-mono

If a variable is missing, fall back with var(--accent, #4d7ea8). Never hardcode #333 or rgb(0,0,0).

## 5 Typography
| Element | Size | Weight | Line-height | Color |
| --- | --- | --- | --- | --- |
| h1 | 1.35rem | 500 | 1.25 | var(--text) |
| h2 | 1.1rem | 500 | 1.3 | var(--text) |
| h3 | 0.95rem | 500 | 1.35 | var(--text) |
| p | 0.9rem | 400 | 1.65 | var(--text) |
| caption | 0.75rem | 400 | 1.3 | var(--text-muted) |
| metric | 1.6rem | 600 | 1.15 | var(--accent) |

- h2 gets a left bar: border-left:2px solid var(--accent); padding-left:8px; border-radius:0.
- Only weights 400 and 500; 600 is metric values only. Never 700.
- Sentence case everywhere. Never Title Case, never ALL CAPS.
- Never below 11px. Round every displayed number.

## 6 Color
- Colors encode meaning, not sequence. Same-type elements share one color.
- Max 2 accent colors per card (accent + at most 1 semantic color).
- Text on colored background: darkest shade of the same family.
- Default background transparent; for area separation use var(--bg) or rgba(var(--accent-rgb),0.06).
- Chart palette: var(--accent), #1B365D, #9D5F4D, #4A6B4A, #8F867B, #8B2C1F. Pick 2-3, never > 4.
- Fill areas at 0.08 alpha; strokes at full color.

## 7 Components
.card { background: var(--bg-card); border-radius: var(--radius-chat-card); padding: 1rem 1.25rem; }
hr { border: none; border-top: 0.5px solid var(--border); margin: 0.8em 0; }
table { width:100%; border-collapse:collapse; font-size:0.85rem; }
th { text-align:left; font-weight:500; color:var(--text-light); padding:6px 8px; border-bottom:1px solid var(--border); }
td { padding:5px 8px; border-bottom:0.5px solid rgba(0,0,0,0.06); }
.metric-value { font-size:1.6rem; font-weight:600; color:var(--accent); font-variant-numeric:tabular-nums; }
.metric-label { font-size:0.75rem; color:var(--text-muted); }
.badge { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; font-size:0.75rem; font-weight:500;
  border-radius:var(--radius-chat-card); background:var(--accent-light); color:var(--accent-hover); }
button { border:0.5px solid var(--border); border-radius:var(--radius-chat-card); background:transparent;
  color:var(--accent); padding:4px 10px; font-family:var(--font-serif); font-size:0.82rem; font-weight:500; cursor:pointer; }
blockquote { border-left:2px solid var(--accent); padding:4px 0 4px 12px; color:var(--text-muted); font-style:italic; border-radius:0; }
pre { background:var(--bg-muted); border:0.5px solid var(--border); border-radius:var(--radius-chat-card); padding:8px 12px; overflow-x:auto; }
code { font-family:var(--font-mono); font-size:0.82rem; }

## 8 Forbidden
| Forbidden | Reason |
| --- | --- |
| gradient / drop-shadow / blur / glow | streaming flicker + violates flat design |
| emoji | use SVG stroke icons |
| position: fixed | the iframe auto-sizes to content; use a normal-flow wrapper with min-height |
| localStorage / sessionStorage | sandbox grants no storage |
| eval() / Function() | security policy |
| window.open() / navigation | sandbox grants no top navigation |
| form submission | sandbox grants no forms |
| DOCTYPE / html / head / body | the host wraps the fragment |
| comments | waste tokens, break streaming |
| font-size < 11px | readability floor |
| font-weight 700 | 400/500 only |
| external <img> URLs | may be blocked; draw with SVG |

## 9 Complexity budget
Title <= 5 words. Accent colors <= 2. Horizontal elements <= 4 at full width. <style> <= 15 lines.

## 10 Layout modes
- Editorial: no card wrapper, content flows, padding:1rem 0.
- Card: single card wraps a bounded object.
- Metric grid: flex wrap, gap:12px 20px, each metric min-width 72px.
- Responsive columns: grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); always minmax(0,1fr).
Card width is roughly 680-900px depending on the viewport.

## 11 SVG rules
- <svg> must declare viewBox; do not hardcode width/height.
- <text> uses font-family:var(--font-serif); all colors via variables or the palette.
- Default corner radius rx="2"; stroke-width 1 or 1.5, never > 2.
- Root <svg role="img"> with <title> and <desc>.

## 12 Accessibility
- Begin HTML cards with a visually hidden heading.
- SVG cards use role="img" with title/desc.
- Interactive controls need aria-label when no visible text.
- Color is never the only carrier of meaning.

## 13 Templates
Metric dashboard:
<div style="display:flex;flex-wrap:wrap;gap:12px 20px">
  <div style="min-width:72px"><div style="font-size:0.75rem;color:var(--text-muted)">Revenue</div>
  <div style="font-size:1.6rem;font-weight:600;color:var(--accent);font-variant-numeric:tabular-nums">2.4M</div></div>
</div>

Interactive explainer:
<h2 style="font-size:1.1rem;font-weight:500;border-left:2px solid var(--accent);padding-left:8px;border-radius:0">Compound interest</h2>
<div style="display:flex;gap:16px;flex-wrap:wrap">
  <label style="font-size:0.82rem;color:var(--text-light);display:flex;flex-direction:column;gap:4px">Principal
    <input type="range" min="1000" max="100000" value="10000" id="p" style="width:160px"></label>
  <span id="v" style="font-size:1.6rem;font-weight:600;color:var(--accent)">10000</span>
</div>
<script>const p=document.getElementById('p');p.addEventListener('input',()=>{document.getElementById('v').textContent=p.value})</script>

Comparison grid, data record card, and process timeline follow the same rules: flat fills, variables, sentence case.
