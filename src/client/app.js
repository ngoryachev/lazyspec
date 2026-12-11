(() => {
  const data = JSON.parse(document.getElementById('spec-data').textContent);
  const live = location.protocol === 'http:' || location.protocol === 'https:';
  const tree = document.getElementById('tree');
  const meta = document.getElementById('meta');
  const tools = document.getElementById('tools');
  const crumbs = document.getElementById('crumbs');
  const toastEl = document.getElementById('toast');

  let roots = data.roots;
  let nodes = new Map(data.nodes.map((n) => [n.id, n]));
  const busy = new Set();
  let serverPending = new Set();
  const errors = new Map();
  const storageKey = `lazyspec-open:${data.project}`;
  const textKey = `lazyspec-text:${data.project}`;
  const open = new Set(JSON.parse(sessionStorage.getItem(storageKey) || '[]'));
  // Text folding. Normal mode: `textHidden` lists open items whose own text is
  // folded away (sub-items stay). Outline mode: all text is folded, and
  // `textShown` lists the exceptions.
  const savedText = JSON.parse(sessionStorage.getItem(textKey) || '{}');
  let outline = Boolean(savedText.outline);
  const textHidden = new Set(savedText.hidden || []);
  const textShown = new Set(savedText.shown || []);

  function persist() {
    sessionStorage.setItem(storageKey, JSON.stringify([...open]));
    sessionStorage.setItem(textKey, JSON.stringify({ outline, hidden: [...textHidden], shown: [...textShown] }));
  }

  function isTextHidden(id) {
    return outline ? !textShown.has(id) : textHidden.has(id);
  }

  function applySnapshot(snap) {
    roots = snap.roots;
    nodes = new Map(snap.nodes.map((n) => [n.id, n]));
    serverPending = new Set(snap.pending || []);
  }

  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function inline(s) {
    return escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[\[([a-z0-9-]+)\]\]/g, (m, id) => {
        const n = nodes.get(id);
        return n ? `<a href="#${id}">${escapeHtml(n.title)}</a>` : escapeHtml(id);
      });
  }

  // Tiny markdown subset: paragraphs, nested "- " bullets, `code`, **bold**, [[id]].
  function renderDescription(text) {
    const div = el('div', { class: 'desc' });
    let html = '';
    const indents = []; // open <ul> levels, by indentation width
    let para = [];
    const flush = () => {
      if (para.length) html += `<p>${inline(para.join(' '))}</p>`;
      para = [];
    };
    const closeLists = (toIndent) => {
      while (indents.length && indents[indents.length - 1] > toIndent) {
        indents.pop();
        html += '</li></ul>';
      }
    };
    for (const raw of (text || '').split('\n')) {
      const bullet = raw.match(/^(\s*)[-*•]\s+(.*)$/);
      if (bullet) {
        flush();
        const indent = bullet[1].replace(/\t/g, '    ').length;
        closeLists(indent);
        if (!indents.length || indent > indents[indents.length - 1]) {
          indents.push(indent);
          html += '<ul><li>';
        } else {
          html += '</li><li>';
        }
        html += inline(bullet[2]);
        continue;
      }
      closeLists(-1);
      const line = raw.trim();
      if (!line) flush();
      else para.push(line);
    }
    flush();
    closeLists(-1);
    div.innerHTML = html;
    return div;
  }

  function chip(id, why) {
    const n = nodes.get(id);
    if (!n) return null;
    return el('a', { class: 'chip', href: `#${id}`, title: why || n.summary || '' },
      el('span', { class: 'n' }, n.number), n.title);
  }

  function backlinks(id) {
    const out = [];
    for (const n of nodes.values()) {
      if (n.links && n.links.some((l) => l.id === id)) out.push(n.id);
    }
    return out;
  }

  function renderNode(id) {
    const n = nodes.get(id);
    if (!n) return null;
    const isOpen = open.has(id) && n.status !== 'stub';
    const badges = [];
    if (busy.has(id) || serverPending.has(id)) badges.push(el('span', { class: 'badge busy' }, 'writing…'));
    if (n.stale) badges.push(el('span', { class: 'badge stale', title: 'Source files changed since this was written' }, 'stale'));
    if (n.status === 'na') badges.push(el('span', { class: 'badge na' }, 'n/a'));

    const kidIds = (n.children || []).filter((c) => nodes.has(c));
    const showText = isOpen && !isTextHidden(id);
    const textToggle = isOpen
      ? el('button', {
        class: 'texttoggle',
        title: showText ? 'Fold this text away, keep the sub-items' : 'Show the text again',
        onclick: () => toggleText(id),
      }, showText ? 'hide text' : 'show text')
      : null;

    const head = el('div', { class: 'head' },
      el('button', { class: 'title', onclick: () => onTitle(id) }, n.title),
      ...badges,
      textToggle,
      n.summary && !showText ? el('div', { class: 'sum' }, n.summary) : null);
    const node = el('div', { class: 'node', id, 'data-status': n.status },
      el('div', { class: 'row' }, chevron(n, isOpen), el('span', { class: 'num' }, n.number), head));

    if (errors.has(id)) node.append(el('div', { class: 'error' }, errors.get(id)));
    if (!isOpen) return node;

    const body = el('div', { class: 'body' });
    if (showText) {
      body.append(renderDescription(n.description));
      if (live) {
        body.append(el('div', { class: 'actions' },
          el('button', { class: n.stale ? 'stale' : '', onclick: () => expand(id, true) },
            n.stale ? 'Rewrite from current code' : 'Rewrite')));
      }
      const links = (n.links || []).map((l) => chip(l.id, l.why)).filter(Boolean);
      if (links.length) body.append(el('div', { class: 'rel' }, el('span', { class: 'label' }, 'See also'), ...links));
      const back = backlinks(id).map((b) => chip(b)).filter(Boolean);
      if (back.length) body.append(el('div', { class: 'rel' }, el('span', { class: 'label' }, 'Referenced by'), ...back));
      if (n.sources && n.sources.length) {
        body.append(el('details', { class: 'src' },
          el('summary', {}, `Sources (${n.sources.length})`),
          ...n.sources.map((s) => el('code', {}, s))));
      }
    }
    const kids = kidIds.map(renderNode).filter(Boolean);
    if (kids.length) body.append(el('div', { class: 'kids' }, ...kids));
    if (body.childElementCount) node.append(body);
    return node;
  }

  // ▸ / ▾ for written nodes, + for nodes that would be written on click.
  function chevron(n, isOpen) {
    if (n.status === 'stub') {
      return el('button', { class: 'tog stub', title: 'Not written yet: click to write', onclick: () => onTitle(n.id) }, '+');
    }
    return el('button', {
      class: 'tog',
      title: isOpen ? 'Collapse' : 'Expand',
      'aria-expanded': String(isOpen),
      onclick: () => onTitle(n.id),
    }, isOpen ? '▾' : '▸');
  }

  function toggleText(id) {
    const set = outline ? textShown : textHidden;
    if (set.has(id)) set.delete(id);
    else set.add(id);
    persist();
    renderKeepingRow(id);
  }

  // Re-render without the clicked row jumping out of view.
  function renderKeepingRow(id) {
    const before = document.getElementById(id);
    const top = before ? before.getBoundingClientRect().top : null;
    render();
    const after = document.getElementById(id);
    if (after && top != null) {
      window.scrollBy(0, after.getBoundingClientRect().top - top);
    }
  }

  function renderTools() {
    const anyOpen = [...open].some((id) => nodes.has(id));
    const btn = (label, title, onclick, extra) => el('button', { title, onclick, ...extra }, label);
    tools.replaceChildren(
      btn('Collapse all', 'Close every open item', () => {
        open.clear();
        persist();
        render();
        window.scrollTo(0, 0);
      }, anyOpen ? {} : { disabled: '' }),
      btn('Outline', outline ? 'Outline mode is on: text is folded, only structure shows. Click to show text again.'
        : 'Fold all text away and show only the structure', () => {
        outline = !outline;
        textHidden.clear();
        textShown.clear();
        persist();
        render();
      }, { class: outline ? 'on' : '', 'aria-pressed': String(outline) }),
    );
  }

  function render() {
    tree.replaceChildren(...roots.map(renderNode).filter(Boolean));
    renderMeta();
    renderTools();
    renderCrumbs();
  }

  function renderMeta() {
    const all = [...nodes.values()];
    const expanded = all.filter((n) => n.status !== 'stub').length;
    const stale = all.filter((n) => n.stale).length;
    const cost = all.reduce((s, n) => s + ((n.meta && n.meta.costUsd) || 0), 0);
    const parts = [`${expanded} of ${all.length} written`];
    if (stale) parts.push(`${stale} stale`);
    if (cost) parts.push(`≈ $${cost.toFixed(2)} of model time`);
    meta.replaceChildren(parts.join(' · '), ' · ',
      live ? el('span', { class: 'live' }, 'live') : 'static copy — run lazyspec to write more');
  }

  function ancestry(id) {
    const chain = [];
    let cur = nodes.get(id);
    while (cur) {
      chain.unshift(cur);
      cur = cur.parent ? nodes.get(cur.parent) : null;
    }
    return chain;
  }

  function renderCrumbs() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!nodes.has(id)) { crumbs.replaceChildren(); return; }
    const parts = [];
    ancestry(id).forEach((n, i) => {
      if (i) parts.push(' › ');
      parts.push(el('a', { href: `#${n.id}` }, `${n.number} ${n.title}`));
    });
    crumbs.replaceChildren(...parts);
  }

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  async function expand(id, force) {
    if (!live) { toast('This is a static copy. Run lazyspec in the project to write this part.'); return; }
    if (busy.has(id)) return;
    busy.add(id);
    errors.delete(id);
    render();
    try {
      const res = await fetch(`/api/expand/${encodeURIComponent(id)}${force ? '?force=1' : ''}`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || res.statusText);
      busy.delete(id);
      applySnapshot(body);
      open.add(id);
      persist();
    } catch (e) {
      errors.set(id, String(e.message || e));
    } finally {
      busy.delete(id);
      render();
    }
  }

  function onTitle(id) {
    const n = nodes.get(id);
    if (n.status === 'stub') { expand(id, false); return; }
    if (open.has(id)) {
      open.delete(id);
    } else {
      open.add(id);
      textHidden.delete(id); // reopening shows the text again (outside outline mode)
    }
    persist();
    renderKeepingRow(id);
  }

  function focusHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    const n = nodes.get(id);
    if (!n) { renderCrumbs(); return; }
    for (const a of ancestry(id).slice(0, -1)) open.add(a.id);
    if (n.status !== 'stub') open.add(id);
    persist();
    render();
    const row = document.getElementById(id);
    if (row) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const r = row.querySelector('.row');
      r.classList.add('flash');
      setTimeout(() => r.classList.remove('flash'), 1200);
    }
    if (n.status === 'stub' && live) expand(id, false);
  }

  window.addEventListener('hashchange', focusHash);

  async function refresh() {
    if (!live) return;
    try {
      const res = await fetch('/api/nodes');
      if (res.ok) applySnapshot(await res.json());
    } catch {
      // Server gone: keep showing what we have.
    }
  }

  refresh().then(() => (location.hash ? focusHash() : render()));
})();
