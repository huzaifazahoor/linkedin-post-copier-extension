// Adds a "Copy" button to every LinkedIn post and copies it as markdown.
// Handles normal posts, plain reposts, and reposts with the reposter's own thoughts.

const CARD_SEL = '[role="listitem"][componentkey^="update-card-focus"]';
const TEXT_SEL = '[data-testid="expandable-text-box"]';
const AGE_RE = /^\d+\s?(s|m|h|d|w|mo|y|yr|yrs)$/i;

function inComments(el) {
  return !!el.closest('[componentkey^="commentsSectionContainer"], [componentkey*="replaceableComment"]');
}

function clean(s) {
  return (s || '').replace(/[ ]/g, ' ').replace(/[​]/g, '').replace(/\s+/g, ' ').trim();
}

// "https://www.linkedin.com/in/burke-jeff/" -> "/in/burke-jeff"
function profilePath(href) {
  try {
    return new URL(href, location.origin).pathname.replace(/\/+$/, '');
  } catch (e) {
    return '';
  }
}

// Turns the post text box into markdown. Keeps line breaks and real bold text.
function textToMd(box) {
  const walk = node => {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return '';
    const tag = node.tagName;
    if (tag === 'BR') return '\n';
    if (tag === 'BUTTON') return '';
    const inner = [...node.childNodes].map(walk).join('');
    const inBox = sel => {
      const hit = node.parentElement && node.parentElement.closest(sel);
      return !!hit && box.contains(hit);
    };
    if ((tag === 'STRONG' || tag === 'B') && !inBox('a') && !inBox('strong, b')) {
      const t = inner.trim();
      return t ? `**${t}**` : '';
    }
    return inner;
  };
  return walk(box)
    .replace(/ /g, ' ')
    .replace(/​/g, '')
    .replace(/\s*\(edited\)\s*$/, '')
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').replace(/ ([,.!?;:])(?=\s|$)/g, '$1').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Reads name, profile path and tagline from an author block (role="group").
function readAuthor(group) {
  const row1 = group.children[0];
  const row2 = group.children[1];
  const link = row1 && row1.querySelector('a[href]');
  const nameEl = row1 && row1.querySelector('p');
  let tagline = '';
  let age = '';
  if (row2) {
    const links = [...row2.querySelectorAll('a')].map(a => clean(a.textContent)).filter(Boolean);
    age = links.find(t => AGE_RE.test(t)) || '';
    const last = links[links.length - 1];
    if (last && !AGE_RE.test(last)) tagline = last;
  }
  return {
    name: clean(nameEl ? nameEl.textContent : ''),
    path: link ? profilePath(link.getAttribute('href')) : '',
    tagline,
    age
  };
}

function authorLine(a, suffix) {
  let s = `**${a.name || 'Unknown'}**`;
  if (a.path) s += ` (${a.path})`;
  if (suffix) s += ` ${suffix}`;
  if (a.age) s += ` · ${a.age}`;
  if (a.tagline) s += ` · ${a.tagline}`;
  return s;
}

function quote(md) {
  return md.split('\n').map(l => (l ? `> ${l}` : '>')).join('\n');
}

// Builds the markdown for one post card.
function cardToMd(card) {
  // Author blocks and text boxes in page order, skipping comments.
  const nodes = [...card.querySelectorAll(`[role="group"], ${TEXT_SEL}`)].filter(n => !inComments(n));
  const sections = [];
  for (const n of nodes) {
    if (n.getAttribute('role') === 'group') {
      sections.push({ author: readAuthor(n), text: '' });
    } else if (sections.length && !sections[sections.length - 1].text) {
      sections[sections.length - 1].text = textToMd(n);
    }
  }
  if (!sections.length) return '';

  const block = (s, suffix) => [authorLine(s.author, suffix), s.text].filter(Boolean).join('\n\n');

  // Repost with the reposter's own thoughts: two author blocks.
  if (sections.length >= 2) {
    return `${block(sections[0])}\n\n${quote(block(sections[1]))}`;
  }

  // Plain repost: header says "X reposted this" above the original post.
  const header = [...card.querySelectorAll('p')].find(
    p => !p.closest('[role="group"]') && !inComments(p) && /reposted this\s*$/.test(clean(p.textContent))
  );
  if (header) {
    const a = header.querySelector('a[href]');
    const reposter = {
      name: clean(a ? a.textContent : header.textContent.replace(/reposted this\s*$/, '')),
      path: a ? profilePath(a.getAttribute('href')) : '',
      tagline: '',
      age: ''
    };
    return `${authorLine(reposter, 'reposted')}\n\n${quote(block(sections[0]))}`;
  }

  return block(sections[0]);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.left = '-9999px';
    document.body.appendChild(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    box.remove();
    return ok;
  }
}

function flash(btn, label, cls) {
  btn.textContent = label;
  btn.classList.add(cls);
  setTimeout(() => {
    btn.textContent = 'Copy';
    btn.classList.remove(cls);
  }, 1500);
}

// Adds a plain button. No listener per button, no reading of the post until click.
function addButton(card) {
  card.setAttribute('data-lcp', '1');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lcp-btn';
  btn.textContent = 'Copy';
  const send = card.querySelector('[aria-label="Send"]');
  if (send) return send.after(btn);
  const menu = card.querySelector('button[aria-label^="Open control menu"]');
  if (menu) return menu.before(btn);
  card.prepend(btn);
}

// One click handler for the whole page. Post text is read only here.
async function onClick(e) {
  const btn = e.target.closest && e.target.closest('.lcp-btn');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const card = btn.closest(CARD_SEL);
  const md = card ? cardToMd(card) : '';
  if (!md) return flash(btn, 'No text', 'lcp-err');
  const ok = await copyText(md);
  flash(btn, ok ? 'Copied' : 'Failed', ok ? 'lcp-ok' : 'lcp-err');
}

// Only touches posts that don't have a button yet.
function scan() {
  pending = false;
  document.querySelectorAll(`${CARD_SEL}:not([data-lcp])`).forEach(addButton);
}

let pending = false;
const idle = globalThis.requestIdleCallback || (fn => setTimeout(fn, 200));
function schedule() {
  if (pending) return;
  pending = true;
  idle(scan, { timeout: 1000 });
}

if (typeof module !== "undefined") {
  module.exports = { cardToMd, CARD_SEL };
} else {
  document.addEventListener('click', onClick, true);
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
