(() => {
  const data = JSON.parse(document.getElementById('spec-data').textContent);
  const live = location.protocol === 'http:' || location.protocol === 'https:';
  const tree = document.getElementById('tree');
  const meta = document.getElementById('meta');
  const tools = document.getElementById('tools');
  const crumbs = document.getElementById('crumbs');
  const toastEl = document.getElementById('toast');

  const STRINGS = {
    en: {
      writing: 'writing…', stale: 'stale', staleTitle: 'Source files changed since this was written',
      staleRulesTitle: 'Written under older rules, when documentation could count as proof; rewrite it from the code', na: 'n/a',
      hideText: 'hide text', showText: 'show text',
      hideTextTitle: 'Fold this text away, keep the sub-items', showTextTitle: 'Show the text again',
      stubTitle: 'Not written yet: click to write', collapse: 'Collapse', expand: 'Expand',
      rewrite: 'Rewrite', rewriteStale: 'Rewrite from current code', rewriteTitle: 'Write this item again from the code',
      change: 'Request change', changeTitle: 'Describe a change and copy it, with this item\'s context, into a coding session',
      changePlaceholder: 'What to change (optional). It is copied together with this item\'s context, ready to paste into a coding session such as Claude Code.',
      copyChange: 'Copy change', copied: 'Copied: paste it into your coding session', copyFailed: 'Could not copy to the clipboard',
      ask: 'Ask', askTitle: 'Ask a question about this item; the answer is checked against the code',
      askPlaceholder: 'A question about this item. Ctrl+Enter sends it.', send: 'Ask', thinking: 'thinking…',
      askNote: 'Answers come from the code and never change the spec. Kept until this tab is closed.',
      clearChat: 'Clear', interrupted: 'No answer: the page was reloaded while waiting.',
      seeAlso: 'See also', referencedBy: 'Referenced by', sources: (n) => `Sources (${n})`,
      collapseAll: 'Collapse all', collapseAllTitle: 'Close every open item',
      outline: 'Outline', outlineOn: 'Outline mode is on: text is folded, only structure shows. Click to show text again.',
      outlineOff: 'Fold all text away and show only the structure',
      written: (a, b) => `${a} of ${b} written`, staleCount: (n) => `${n} stale`, cost: (c) => `≈ $${c} of model time`,
      live: 'live', static: 'static copy — run lazyspec to write more',
      staticToast: 'This is a static copy. Run lazyspec in the project to write this part.',
      buildAll: 'Write all', buildAllTitle: 'Write every unwritten item at once, and the items they create, until nothing is left. Spends a lot of quota.',
      buildAllConfirm: (n, limit) => `Write the WHOLE spec at once?\n\n${n} item(s) are not written yet, and each written item adds new ones, so this can be dozens or hundreds of model calls (about 20 s and $0.1 each with sonnet). They all come out of your Claude quota.\n\nAt most ${limit} items per run; written items are not rewritten. You can stop at any time: items already being written will finish.`,
      buildAllRunning: (w, left) => `Stop · ${w} written, ${left} left`, buildAllStopping: 'Stopping…',
      buildAllStopTitle: 'Stop after the items being written now',
      buildAllDone: (w, f, c) => `Write all finished: ${w} written${f ? `, ${f} failed` : ''}, ≈ $${c}`,
      buildAllStopped: (w) => `Write all stopped: ${w} written`,
      buildAllLimit: (w) => `Write all paused after ${w} items: press it again to go on`,
      pause: 'Pause', pauseTitle: 'Start no new items; the ones being written finish', resume: 'Resume',
      resumeTitle: 'Go on writing', pausedLabel: (w, left) => `Stop · paused, ${w} written, ${left} left`,
      pausing: (n) => `Pausing · ${n} finishing`,
      quotaPausedTitle: 'The quota ran out, so writing paused. Resume once it resets.',
      quotaPausedToast: 'The Claude quota ran out: Write all is paused. Resume once it resets.',
      quota: 'Quota', quotaUnknown: 'Quota: ?', quotaChecking: 'Quota: checking…', quotaOut: 'out',
      quotaWindows: { five_hour: '5 h', seven_day: 'week', seven_day_opus: 'week Opus', seven_day_sonnet: 'week Sonnet' },
      quotaTitle: (lines, at) => `Claude subscription quota, as the last call reported it${at ? ` (${at})` : ''}:\n${lines}\n\nClick to check now: one tiny Haiku call.`,
      quotaResets: (when) => `resets ${when}`,
    },
    ru: {
      writing: 'пишется…', stale: 'устарело', staleTitle: 'Исходные файлы изменились после того, как это было написано',
      staleRulesTitle: 'Написано по старым правилам, когда документация могла считаться доказательством; перепиши по коду', na: 'неприменимо',
      hideText: 'скрыть текст', showText: 'показать текст',
      hideTextTitle: 'Свернуть текст, подпункты остаются', showTextTitle: 'Снова показать текст',
      stubTitle: 'Ещё не написано: нажми, чтобы написать', collapse: 'Свернуть', expand: 'Развернуть',
      rewrite: 'Переписать', rewriteStale: 'Переписать по текущему коду', rewriteTitle: 'Написать этот пункт заново по коду',
      change: 'Правка', changeTitle: 'Описать правку и скопировать её вместе с контекстом пункта в сессию работы над кодом',
      changePlaceholder: 'Что поменять (необязательно). Текст скопируется вместе с контекстом пункта, его можно вставить в сессию работы над кодом, например в Claude Code.',
      copyChange: 'Скопировать правку', copied: 'Скопировано: вставь в сессию работы над кодом', copyFailed: 'Не удалось скопировать в буфер обмена',
      ask: 'Спросить', askTitle: 'Задать вопрос про этот пункт; ответ сверяется с кодом',
      askPlaceholder: 'Вопрос про этот пункт. Ctrl+Enter — отправить.', send: 'Спросить', thinking: 'думаю…',
      askNote: 'Ответы берутся из кода и не меняют спеку. Хранятся до закрытия вкладки.',
      clearChat: 'Очистить', interrupted: 'Ответа нет: страницу перезагрузили во время ожидания.',
      seeAlso: 'См. также', referencedBy: 'Ссылаются сюда', sources: (n) => `Источники (${n})`,
      collapseAll: 'Свернуть всё', collapseAllTitle: 'Закрыть все открытые пункты',
      outline: 'Структура', outlineOn: 'Режим структуры: текст свёрнут, видны только заголовки. Нажми, чтобы вернуть текст.',
      outlineOff: 'Свернуть весь текст и показать только структуру',
      written: (a, b) => `написано ${a} из ${b}`, staleCount: (n) => `устарело: ${n}`, cost: (c) => `≈ $${c} на модель`,
      live: 'на связи', static: 'статичная копия — запусти lazyspec, чтобы дописать',
      staticToast: 'Это статичная копия. Запусти lazyspec в проекте, чтобы написать этот пункт.',
      buildAll: 'Написать всё', buildAllTitle: 'Написать разом все ненаписанные пункты и те, что появятся по ходу, пока не останется ни одного. Тратит много квоты.',
      buildAllConfirm: (n, limit) => `Написать ВСЮ спеку разом?\n\nНе написано пунктов: ${n}. Каждый написанный пункт добавляет новые, так что это могут быть десятки и сотни вызовов модели (на sonnet около 20 с и $0.1 каждый). Всё это тратит квоту Claude.\n\nЗа один запуск не больше ${limit} пунктов; уже написанные не переписываются. Остановить можно в любой момент: пункты, которые уже пишутся, допишутся.`,
      buildAllRunning: (w, left) => `Стоп · написано ${w}, осталось ${left}`, buildAllStopping: 'Останавливаю…',
      buildAllStopTitle: 'Остановить после пунктов, которые пишутся сейчас',
      buildAllDone: (w, f, c) => `«Написать всё» закончено: написано ${w}${f ? `, с ошибкой ${f}` : ''}, ≈ $${c}`,
      buildAllStopped: (w) => `«Написать всё» остановлено: написано ${w}`,
      buildAllLimit: (w) => `«Написать всё» на паузе после ${w} пунктов: нажми ещё раз, чтобы продолжить`,
      pause: 'Пауза', pauseTitle: 'Не начинать новые пункты; те, что пишутся, допишутся', resume: 'Продолжить',
      resumeTitle: 'Писать дальше', pausedLabel: (w, left) => `Стоп · пауза, написано ${w}, осталось ${left}`,
      pausing: (n) => `Пауза · дописываются ${n}`,
      quotaPausedTitle: 'Квота кончилась, поэтому запись на паузе. Продолжи, когда она сбросится.',
      quotaPausedToast: 'Квота Claude кончилась: «Написать всё» на паузе. Продолжи, когда она сбросится.',
      quota: 'Квота', quotaUnknown: 'Квота: ?', quotaChecking: 'Квота: проверяю…', quotaOut: 'кончилась',
      quotaWindows: { five_hour: '5 ч', seven_day: 'неделя', seven_day_opus: 'неделя Opus', seven_day_sonnet: 'неделя Sonnet' },
      quotaTitle: (lines, at) => `Квота подписки Claude по последнему вызову${at ? ` (${at})` : ''}:\n${lines}\n\nНажми, чтобы проверить сейчас: один крошечный вызов Haiku.`,
      quotaResets: (when) => `сброс ${when}`,
    },
  };
  let strings = STRINGS[data.language] || STRINGS.en;
  function t(key, ...args) {
    const v = strings[key] ?? STRINGS.en[key];
    return typeof v === 'function' ? v(...args) : v;
  }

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
  // Per-item work that never touches the spec: which panel is open under an
  // item ("change" or "ask"), the change draft, the Ask conversation and its
  // unsent question. Lives in the tab's session only.
  const workKey = `lazyspec-work:${data.project}`;
  const work = Object.assign({ panels: {}, drafts: {}, chats: {}, questions: {} },
    JSON.parse(sessionStorage.getItem(workKey) || '{}'));
  for (const id of Object.keys(work.chats)) {
    // A question still waiting when the page was reloaded has no answer coming.
    work.chats[id] = work.chats[id].map((turn) => (turn.a || turn.error ? turn : { ...turn, error: 'interrupted' }));
  }
  const asking = new Set();

  function persist() {
    sessionStorage.setItem(storageKey, JSON.stringify([...open]));
    sessionStorage.setItem(textKey, JSON.stringify({ outline, hidden: [...textHidden], shown: [...textShown] }));
    sessionStorage.setItem(workKey, JSON.stringify(work));
  }

  function isTextHidden(id) {
    return outline ? !textShown.has(id) : textHidden.has(id);
  }

  function applySnapshot(snap) {
    roots = snap.roots;
    nodes = new Map(snap.nodes.map((n) => [n.id, n]));
    serverPending = new Set(snap.pending || []);
    strings = STRINGS[snap.language] || STRINGS.en;
    const wasRunning = Boolean(build && build.running);
    const wasQuotaPaused = Boolean(build && build.pauseReason === 'quota');
    build = snap.build || null;
    quota = snap.quota || null;
    if (!wasQuotaPaused && build && build.pauseReason === 'quota') toast(t('quotaPausedToast'), 8000);
    if (snap.buildLimit) buildLimit = snap.buildLimit;
    if (wasRunning && build && !build.running) {
      const w = build.written;
      toast(build.reason === 'stopped' ? t('buildAllStopped', w)
        : build.reason === 'limit' ? t('buildAllLimit', w)
          : t('buildAllDone', w, build.failed, (build.costUsd || 0).toFixed(2)), 6000);
    }
    if ((build && build.running) || (quota && quota.probing)) schedulePoll();
  }

  // While "Write all" runs, the page follows its progress.
  let build = data.build || null;
  let buildLimit = data.buildLimit || 200;
  let quota = data.quota || null;
  let pollTimer = null;
  function schedulePoll() {
    if (pollTimer) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      await refresh();
      render();
    }, 2000);
  }

  async function postBuild(path) {
    try {
      const res = await fetch(path, { method: 'POST' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || res.statusText);
      applySnapshot(body);
    } catch (e) {
      toast(String(e.message || e));
    }
    render();
  }

  function buildAllButtons() {
    if (!live) return [];
    if (build && build.running) {
      const quotaPaused = build.pauseReason === 'quota';
      const pause = build.paused
        ? el('button', {
          class: 'danger', title: quotaPaused ? t('quotaPausedTitle') : t('resumeTitle'),
          onclick: () => postBuild('/api/build-all/resume'),
          ...(build.stopping ? { disabled: '' } : {}),
        }, build.inFlight ? t('pausing', build.inFlight) : `▶\uFE0E ${t('resume')}`)
        : el('button', {
          class: 'danger', title: t('pauseTitle'),
          onclick: () => postBuild('/api/build-all/pause'),
          ...(build.stopping ? { disabled: '' } : {}),
        }, `‖ ${t('pause')}`);
      const stop = el('button', {
        class: 'danger on', title: t('buildAllStopTitle'),
        onclick: () => postBuild('/api/build-all/stop'),
        ...(build.stopping ? { disabled: '' } : {}),
      }, build.stopping ? t('buildAllStopping')
        : build.paused ? t('pausedLabel', build.written, build.left) : t('buildAllRunning', build.written, build.left));
      return [pause, stop];
    }
    const left = [...nodes.values()].filter((n) => n.status === 'stub').length;
    return [el('button', {
      class: 'danger', title: t('buildAllTitle'),
      onclick: () => {
        if (window.confirm(t('buildAllConfirm', left, buildLimit))) postBuild('/api/build-all');
      },
      ...(left ? {} : { disabled: '' }),
    }, `⚠ ${t('buildAll')}`)];
  }

  // The subscription quota as the last Claude call reported it.
  function renderQuota() {
    const box = document.getElementById('quota');
    if (!box) return;
    if (!live) { box.replaceChildren(); return; }
    const windows = (quota && quota.windows) || [];
    const pct = (w) => (typeof w.utilization === 'number' ? Math.round(w.utilization <= 1 ? w.utilization * 100 : w.utilization) : null);
    const name = (w) => (strings.quotaWindows || STRINGS.en.quotaWindows)[w.name] || w.name.replace(/_/g, ' ');
    const out = quota && quota.status === 'rejected';
    const worst = Math.max(0, ...windows.map((w) => pct(w) ?? 0));
    const level = out || worst >= 90 ? 'q-out' : worst >= 75 ? 'q-high' : worst >= 50 ? 'q-mid' : 'q-low';
    const when = (sec) => new Date(sec * 1000).toLocaleString(document.documentElement.lang || undefined,
      { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    const parts = windows.map((w) => el('span', { class: 'q-win' },
      `${name(w)} `,
      el('span', { class: 'q-bar' }, el('span', { style: `width:${Math.min(100, pct(w) ?? 0)}%` })),
      ` ${pct(w) == null ? '?' : `${pct(w)}%`}`));
    let label;
    if (quota && quota.probing && !windows.length) label = [t('quotaChecking')];
    else if (!windows.length) label = [t('quotaUnknown')];
    else label = [`${t('quota')}${out ? ` · ${t('quotaOut')}` : ''}`, ...parts];
    const lines = windows.map((w) => `${name(w)}: ${pct(w) == null ? '?' : `${pct(w)}%`}${w.resetsAt ? `, ${t('quotaResets', when(w.resetsAt))}` : ''}`).join('\n');
    const at = quota && quota.updatedAt ? new Date(quota.updatedAt).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }) : '';
    box.replaceChildren(el('button', {
      class: `${level}${quota && quota.probing ? ' probing' : ''}`,
      title: t('quotaTitle', lines || '?', at),
      onclick: () => postBuild('/api/quota/refresh'),
    }, ...label));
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
    if (busy.has(id) || serverPending.has(id)) badges.push(el('span', { class: 'badge busy' }, t('writing')));
    if (n.stale) badges.push(el('span', { class: 'badge stale', title: n.staleReason === 'rules' ? t('staleRulesTitle') : t('staleTitle') }, t('stale')));
    if (n.status === 'na') badges.push(el('span', { class: 'badge na' }, t('na')));

    const kidIds = (n.children || []).filter((c) => nodes.has(c));
    const showText = isOpen && !isTextHidden(id);
    const textToggle = isOpen
      ? el('button', {
        class: 'texttoggle',
        title: showText ? t('hideTextTitle') : t('showTextTitle'),
        onclick: () => toggleText(id),
      }, showText ? t('hideText') : t('showText'))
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
      body.append(renderActions(n));
      const panel = work.panels[id];
      if (panel === 'change') body.append(renderChangePanel(id));
      if (panel === 'ask' && live) body.append(renderAskPanel(id));
      const links = (n.links || []).map((l) => chip(l.id, l.why)).filter(Boolean);
      if (links.length) body.append(el('div', { class: 'rel' }, el('span', { class: 'label' }, t('seeAlso')), ...links));
      const back = backlinks(id).map((b) => chip(b)).filter(Boolean);
      if (back.length) body.append(el('div', { class: 'rel' }, el('span', { class: 'label' }, t('referencedBy')), ...back));
      if (n.sources && n.sources.length) {
        body.append(el('details', { class: 'src' },
          el('summary', {}, t('sources', n.sources.length)),
          ...n.sources.map((s) => el('code', {}, s))));
      }
    }
    const kids = kidIds.map(renderNode).filter(Boolean);
    if (kids.length) body.append(el('div', { class: 'kids' }, ...kids));
    if (body.childElementCount) node.append(body);
    return node;
  }

  function renderActions(n) {
    const id = n.id;
    const panel = work.panels[id];
    const togglePanel = (kind) => {
      if (work.panels[id] === kind) delete work.panels[id];
      else work.panels[id] = kind;
      persist();
      renderKeepingRow(id);
      const field = document.querySelector(`[data-focus="${kind}:${CSS.escape(id)}"]`);
      if (field && work.panels[id]) field.focus();
    };
    const buttons = [];
    if (live) {
      buttons.push(el('button', { class: n.stale ? 'stale' : '', title: t('rewriteTitle'), onclick: () => expand(id, true) },
        n.stale ? t('rewriteStale') : t('rewrite')));
    }
    buttons.push(el('button', { class: panel === 'change' ? 'on' : '', title: t('changeTitle'), onclick: () => togglePanel('change') },
      t('change')));
    if (live) {
      buttons.push(el('button', { class: panel === 'ask' ? 'on' : '', title: t('askTitle'), onclick: () => togglePanel('ask') },
        t('ask')));
    }
    return el('div', { class: 'actions' }, ...buttons);
  }

  function textField(kind, id, store, placeholder, onSubmit) {
    const field = el('textarea', {
      class: 'field',
      rows: '3',
      placeholder,
      'data-focus': `${kind}:${id}`,
      oninput: (e) => {
        store[id] = e.target.value;
        persist();
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          onSubmit();
        }
      },
    });
    field.value = store[id] || '';
    return field;
  }

  // "Request change": lazyspec only prepares the prompt. The change itself is
  // made in the code, elsewhere; the item turns stale and can be rewritten.
  function renderChangePanel(id) {
    const copy = async () => {
      const ok = await copyText(changePrompt(nodes, id, work.drafts[id]));
      toast(ok ? t('copied') : t('copyFailed'));
    };
    return el('div', { class: 'panel' },
      textField('change', id, work.drafts, t('changePlaceholder'), copy),
      el('div', { class: 'panel-actions' }, el('button', { class: 'primary', onclick: copy }, t('copyChange'))));
  }

  function renderAskPanel(id) {
    const chat = work.chats[id] || [];
    const turns = chat.map((turn) => el('div', { class: 'turn' },
      el('div', { class: 'q' }, turn.q),
      turn.a ? renderDescription(turn.a)
        : turn.error ? el('div', { class: 'error' }, turn.error === 'interrupted' ? t('interrupted') : turn.error)
          : el('div', { class: 'thinking' }, t('thinking'))));
    const busyNow = asking.has(id);
    const send = () => ask(id);
    const actions = [el('button', { class: 'primary', onclick: send, ...(busyNow ? { disabled: '' } : {}) }, t('send'))];
    if (chat.length && !busyNow) {
      actions.push(el('button', { onclick: () => { delete work.chats[id]; persist(); renderKeepingRow(id); } }, t('clearChat')));
    }
    actions.push(el('span', { class: 'note' }, t('askNote')));
    return el('div', { class: 'panel' },
      ...turns,
      textField('ask', id, work.questions, t('askPlaceholder'), send),
      el('div', { class: 'panel-actions' }, ...actions));
  }

  async function ask(id) {
    const question = (work.questions[id] || '').trim();
    if (!question || asking.has(id)) return;
    const chat = work.chats[id] || (work.chats[id] = []);
    const history = chat.filter((turn) => turn.a).map(({ q, a }) => ({ q, a }));
    const turn = { q: question };
    chat.push(turn);
    work.questions[id] = '';
    asking.add(id);
    persist();
    render();
    try {
      const res = await fetch(`/api/ask/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, history }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || res.statusText);
      turn.a = body.answer || '…';
    } catch (e) {
      turn.error = String(e.message || e);
    } finally {
      asking.delete(id);
      persist();
      render();
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard API unavailable (e.g. some file:// pages): fall back.
    }
    const area = el('textarea', { style: 'position:fixed;top:0;left:0;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  // ▸ / ▾ for written nodes, + for nodes that would be written on click.
  function chevron(n, isOpen) {
    if (n.status === 'stub') {
      return el('button', { class: 'tog stub', title: t('stubTitle'), onclick: () => onTitle(n.id) }, '+');
    }
    return el('button', {
      class: 'tog',
      title: isOpen ? t('collapse') : t('expand'),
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
      btn(t('collapseAll'), t('collapseAllTitle'), () => {
        open.clear();
        persist();
        render();
        window.scrollTo(0, 0);
      }, anyOpen ? {} : { disabled: '' }),
      btn(t('outline'), outline ? t('outlineOn') : t('outlineOff'), () => {
        outline = !outline;
        textHidden.clear();
        textShown.clear();
        persist();
        render();
      }, { class: outline ? 'on' : '', 'aria-pressed': String(outline) }),
      ...buildAllButtons(),
    );
  }

  // Re-rendering rebuilds the tree; keep the caret in a text field being typed in.
  function render() {
    const active = document.activeElement;
    const focusKey = active && active.dataset ? active.dataset.focus : null;
    const selection = focusKey && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    tree.replaceChildren(...roots.map(renderNode).filter(Boolean));
    if (focusKey) {
      const again = tree.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`);
      if (again) {
        again.focus({ preventScroll: true });
        if (selection) again.setSelectionRange(...selection);
      }
    }
    renderMeta();
    renderQuota();
    renderTools();
    renderCrumbs();
  }

  function renderMeta() {
    const all = [...nodes.values()];
    const expanded = all.filter((n) => n.status !== 'stub').length;
    const stale = all.filter((n) => n.stale).length;
    const cost = all.reduce((s, n) => s + ((n.meta && n.meta.costUsd) || 0), 0);
    const parts = [t('written', expanded, all.length)];
    if (stale) parts.push(t('staleCount', stale));
    if (cost) parts.push(t('cost', cost.toFixed(2)));
    meta.replaceChildren(parts.join(' · '), ' · ',
      live ? el('span', { class: 'live' }, t('live')) : t('static'));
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

  function toast(text, ms = 2600) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  async function expand(id, force) {
    if (!live) { toast(t('staticToast')); return; }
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
