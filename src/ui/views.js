// Step views. Each view builds its shell once per visit and then patches parts,
// so scroll positions and the PDF preview survive re-renders.
import { PRESETS, safeRegex } from '../clean.js';
import { TRIMS, SHEETS, FONTS, resolveSettings } from '../settings.js';
import { planSignatures, sheetOrder } from '../impose/impose.js';
import { imagePlacement, pageGeometry } from '../typeset/generate.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function shell(view, name, html, bind) {
  if (view.dataset.view === name) return false;
  view.dataset.view = name;
  view.innerHTML = html;
  bind?.(view);
  return true;
}

const origUrls = new Map();
function origUrl(app, src) {
  if (!origUrls.has(src)) {
    const im = app.book.images[src];
    origUrls.set(src, im ? URL.createObjectURL(new Blob([im.data], { type: im.mime })) : '');
  }
  return origUrls.get(src);
}

function busyHtml(app) {
  return app.busy ? `<span class="row"><span class="spinner"></span> ${esc(app.busy)}</span>` : '';
}

// ---------------------------------------------------------------------------
// Forms

const F = (key, label, type, opts = {}) => ({ key, label, type, ...opts });

function fieldHtml(f, s) {
  const v = s[f.key];
  const attrs = `data-key="${f.key}" data-type="${f.type}"${f.rerender ? ' data-rerender="1"' : ''}`;
  if (f.type === 'check') return `<label class="field check"><input type="checkbox" ${attrs} ${v ? 'checked' : ''}/><span>${f.label}</span></label>`;
  let input;
  if (f.type === 'select') {
    input = `<select ${attrs}>${f.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
  } else if (f.type === 'number') {
    input = `<input type="number" ${attrs} value="${esc(v)}" step="${f.step ?? 1}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''}/>`;
  } else {
    input = `<input type="text" ${attrs} value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"/>`;
  }
  return `<label class="field"><span>${f.label}</span>${input}</label>${f.hint ? `<div class="hint">${f.hint}</div>` : ''}`;
}

function bindForm(root, actions, after) {
  root.addEventListener('change', e => {
    const el = e.target.closest('[data-key]');
    if (!el) return;
    const t = el.dataset.type;
    let v = t === 'check' ? el.checked : t === 'number' ? parseFloat(el.value) : el.value;
    if (t === 'select' && /^-?\d+(\.\d+)?$/.test(v)) v = +v;
    if (t === 'number' && Number.isNaN(v)) return;
    actions.setting(el.dataset.key, v, { rerender: !!el.dataset.rerender });
    after?.(el.dataset.key);
  });
}

// ---------------------------------------------------------------------------
// Welcome

function welcome(view, app, actions) {
  view.dataset.view = 'welcome';
  view.innerHTML = `<div class="welcome">
    <h1>Turn an ebook into a book you can bind.</h1>
    <p class="muted">Everything runs in your browser — the EPUB never leaves this computer.</p>
    <div class="drop">${app.busy ? busyHtml(app) : `<p><b>Drop a DRM-free .epub here</b> or</p>
      <label class="btn">Choose EPUB…<input type="file" accept=".epub" hidden id="welcomeFile"/></label>
      <p class="small muted" style="margin-top:18px">or try a sample:
        <button class="link" data-sample="samples/roosevelt-autobiography.epub">Roosevelt’s Autobiography</button> ·
        <button class="link" data-sample="samples/alice-rackham.epub">Alice (illustrated)</button></p>`}
    </div>
    <ol>
      <li>Remove front-matter junk, licences and anything else you don’t want printed.</li>
      <li>Check the detected chapters and their titles.</li>
      <li>Clean up and size the illustrations.</li>
      <li>Typeset: trim size, fonts, drop caps, running heads, contents page.</li>
      <li>Download the book PDF, or 2-up signatures ready to print, fold and sew.</li>
    </ol>
  </div>`;
  view.querySelector('#welcomeFile')?.addEventListener('change', e => e.target.files[0] && actions.open(e.target.files[0]));
  view.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => actions.openUrl(b.dataset.sample)));
}

// ---------------------------------------------------------------------------
// 1. Content

function content(view, app, actions) {
  shell(view, 'content', `<div class="split">
      <aside class="side" id="cSide"></aside>
      <section class="pane" id="cPane"><div class="legend">
        <span><i style="background:var(--danger)"></i>removed (click to toggle, shift-click for a range)</span>
        <span><i style="background:var(--chap)"></i>chapter start (¶ to toggle)</span>
      </div><div class="blocks" id="blocks"></div></section>
    </div>`, v => bindContent(v, app, actions));
  renderContentSide(view.querySelector('#cSide'), app);
  renderBlocks(view.querySelector('#blocks'), app);
}

function findRegex(app) {
  const q = app.ui.find.trim();
  if (!q) return null;
  return q.startsWith('/') && q.lastIndexOf('/') > 0
    ? safeRegex(q.slice(1, q.lastIndexOf('/')), q.slice(q.lastIndexOf('/') + 1) || 'i')
    : safeRegex(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

function renderContentSide(side, app) {
  const { removed, chapters } = app.derived;
  const re = findRegex(app);
  const matches = re ? app.book.blocks.filter(b => re.test(b.text)).length : 0;
  side.innerHTML = `
    <div class="stats">
      <div class="stat"><b>${app.book.blocks.length - removed.size}</b><span class="small muted">blocks kept</span></div>
      <div class="stat"><b>${removed.size}</b><span class="small muted">removed</span></div>
      <div class="stat"><b>${chapters.length}</b><span class="small muted">chapters</span></div>
    </div>
    <h3>Automatic clean-up</h3>
    ${PRESETS.map(p => `<label class="field check"><input type="checkbox" data-preset="${p.key}" ${app.edits.presets[p.key] ? 'checked' : ''}/><span>${p.label}</span></label>`).join('')}
    <h3>Find</h3>
    <div class="find"><input type="text" id="findInput" placeholder="text or /regex/" value="${esc(app.ui.find)}"/></div>
    ${re ? `<div class="hint">${matches} matching block${matches === 1 ? '' : 's'}</div>
      <label class="field check"><input type="checkbox" id="findOnly" ${app.ui.findOnly ? 'checked' : ''}/><span>Show matches only</span></label>
      <div class="row"><button class="ghost" data-addrule="block">Remove matches</button><button class="ghost" data-addrule="section" title="Removes each matching heading and everything up to the next heading of the same level">Remove matching sections</button></div>` : '<div class="hint">Search, then turn the search into a removal rule.</div>'}
    <h3>Removal rules</h3>
    ${app.edits.rules.length ? app.edits.rules.map((r, i) => `<div class="rule">
        <input type="checkbox" data-rule-en="${i}" ${r.enabled ? 'checked' : ''} title="Enabled"/>
        <input type="text" data-rule-pat="${i}" value="${esc(r.pattern)}" class="${safeRegex(r.pattern) ? '' : 'bad'}"/>
        <select data-rule-scope="${i}"><option value="block" ${r.scope === 'block' ? 'selected' : ''}>block</option><option value="section" ${r.scope === 'section' ? 'selected' : ''}>section</option></select>
        <button class="ghost" data-rule-del="${i}" title="Delete rule">✕</button></div>`).join('') : '<div class="hint">None yet.</div>'}
    <button class="ghost" data-addrule="empty">+ Add rule</button>
    <h3>Manual edits</h3>
    <div class="hint">${Object.keys(app.edits.manual).length} block toggles · ${Object.keys(app.edits.chapters).length} chapter overrides</div>
    ${Object.keys(app.edits.manual).length ? '<button class="ghost" id="clearManual">Clear manual block toggles</button>' : ''}
  `;
}

function renderBlocks(el, app) {
  const { removed, chapters, consumed } = app.derived;
  const chap = new Map(chapters.map(c => [c.id, c]));
  const re = findRegex(app);
  const blocks = app.book.blocks;
  const html = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const isMatch = re && re.test(b.text);
    if (app.ui.findOnly && re && !isMatch) continue;
    // Collapse long runs of removed blocks
    if (removed.has(b.id) && !app.ui.findOnly) {
      let j = i;
      while (j + 1 < blocks.length && removed.has(blocks[j + 1].id)) j++;
      if (j - i >= 3 && !app.ui.expanded.has(b.id)) {
        const reasons = [...new Set(blocks.slice(i, j + 1).map(x => removed.get(x.id)))].join(', ');
        html.push(`<div class="grp" data-grp="${b.id}">▸ ${j - i + 1} removed blocks — ${esc(reasons)} <span class="muted">(click to show)</span></div>`);
        i = j;
        continue;
      }
      if (j - i >= 3 && app.ui.expanded.has(b.id)) html.push(`<div class="grp" data-grp="${b.id}">▾ hide ${j - i + 1} removed blocks</div>`);
    }
    const c = chap.get(b.id);
    const cls = ['blk', 'k-' + b.kind, removed.has(b.id) && 'removed', c && 'chap', consumed.has(b.id) && 'sub', b.center && 'center', b.quote && 'quote', isMatch && 'match'].filter(Boolean).join(' ');
    let body;
    if (b.kind === 'img') body = `<img class="thumb" loading="lazy" src="${origUrl(app, b.src)}" alt=""/>${b.caption ? `<i>${esc(b.caption.map(n => typeof n === 'string' ? n : '').join('') || 'caption')}</i>` : ''}`;
    else if (b.kind === 'hr') body = '<span class="muted">— scene break / rule —</span>';
    else body = (b.kind === 'h' ? `<span class="muted small">H${b.level} </span>` : '') + esc(b.kind === 'pre' ? b.text : b.text.slice(0, 600));
    const tag = c ? `<span class="tag">Chapter: ${esc(c.title)}${c.subtitle ? ' · ' + esc(c.subtitle) : ''}</span>` : consumed.has(b.id) ? '<span class="tag">↳ chapter subtitle</span>' : '';
    html.push(`<div class="${cls}" data-id="${b.id}"><button class="flag" data-flag="${b.id}" title="${c ? 'Not a chapter start' : 'Make this a chapter start'}">¶</button><div class="txt">${tag}${body}</div><span class="why">${removed.has(b.id) ? esc(removed.get(b.id)) : ''}</span></div>`);
  }
  el.innerHTML = html.join('');
}

function bindContent(view, app, actions) {
  const side = view.querySelector('#cSide');
  side.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.preset) actions.edit(ed => { ed.presets[t.dataset.preset] = t.checked; });
    else if (t.id === 'findOnly') { app.ui.findOnly = t.checked; actions.render(); }
    else if (t.dataset.ruleEn) actions.edit(ed => { ed.rules[+t.dataset.ruleEn].enabled = t.checked; });
    else if (t.dataset.rulePat) actions.edit(ed => { ed.rules[+t.dataset.rulePat].pattern = t.value; });
    else if (t.dataset.ruleScope) actions.edit(ed => { ed.rules[+t.dataset.ruleScope].scope = t.value; });
  });
  let findTimer;
  side.addEventListener('input', e => {
    if (e.target.id !== 'findInput') return;
    clearTimeout(findTimer);
    findTimer = setTimeout(() => {
      app.ui.find = e.target.value;
      const pos = e.target.selectionStart;
      actions.render();
      const inp = side.querySelector('#findInput');
      inp.focus(); inp.setSelectionRange(pos, pos);
      side.closest('.split').querySelector('.blk.match')?.scrollIntoView({ block: 'center' });
    }, 250);
  });
  side.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.addrule) {
      const q = app.ui.find.trim();
      const pattern = t.dataset.addrule === 'empty' ? '' : q.startsWith('/') ? q.slice(1, q.lastIndexOf('/')) : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      actions.edit(ed => ed.rules.push({ id: Date.now(), pattern, flags: 'i', scope: t.dataset.addrule === 'section' ? 'section' : 'block', enabled: true }));
    } else if (t.dataset.ruleDel) actions.edit(ed => ed.rules.splice(+t.dataset.ruleDel, 1));
    else if (t.id === 'clearManual') actions.edit(ed => { ed.manual = {}; });
  });

  view.querySelector('#blocks').addEventListener('click', e => {
    const flag = e.target.closest('[data-flag]');
    if (flag) {
      const id = flag.dataset.flag;
      const isChap = app.derived.chapters.some(c => c.id === id);
      actions.edit(ed => {
        const ov = ed.chapters[id] || {};
        if (isChap) ed.chapters[id] = { ...ov, on: false };
        else if (ov.on === false) { delete ov.on; ed.chapters[id] = ov; }
        else ed.chapters[id] = { ...ov, on: true };
        if (!Object.keys(ed.chapters[id]).length) delete ed.chapters[id];
      });
      return;
    }
    const grp = e.target.closest('[data-grp]');
    if (grp) {
      const id = grp.dataset.grp;
      app.ui.expanded.has(id) ? app.ui.expanded.delete(id) : app.ui.expanded.add(id);
      actions.render();
      return;
    }
    const blk = e.target.closest('.blk');
    if (!blk) return;
    const id = blk.dataset.id;
    const target = !app.derived.removed.has(id); // new state: removed?
    const ids = [id];
    if (e.shiftKey && app.ui.lastClicked) {
      const idx = app.book.blocks.findIndex(b => b.id === id);
      const last = app.book.blocks.findIndex(b => b.id === app.ui.lastClicked);
      const [a, z] = idx < last ? [idx, last] : [last, idx];
      ids.splice(0, 1, ...app.book.blocks.slice(a, z + 1).map(b => b.id));
      window.getSelection()?.removeAllRanges();
    }
    app.ui.lastClicked = id;
    actions.edit(ed => {
      for (const bid of ids) {
        const reason = app.derived.removed.get(bid);
        if (target) { if (ed.manual[bid] === false) delete ed.manual[bid]; if (!app.derived.removed.has(bid) || ed.manual[bid] === undefined) ed.manual[bid] = true; }
        else if (reason === 'manual') delete ed.manual[bid];
        else ed.manual[bid] = false;
      }
    });
  });
}

// ---------------------------------------------------------------------------
// 2. Chapters

function chapters(view, app, actions) {
  shell(view, 'chapters', `<div class="split"><aside class="side" id="chSide"></aside><section class="pane" id="chPane"></section></div>`, v => {
    v.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.detect) actions.edit(ed => { ed.detect[t.dataset.detect] = t.type === 'checkbox' ? t.checked : t.value; });
      else if (t.dataset.ctitle || t.dataset.csub) {
        const id = t.dataset.ctitle || t.dataset.csub;
        actions.edit(ed => { ed.chapters[id] = { ...(ed.chapters[id] || {}), [t.dataset.ctitle ? 'title' : 'subtitle']: t.value }; });
      }
    });
    v.addEventListener('click', e => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.cdel) actions.edit(ed => { ed.chapters[t.dataset.cdel] = { ...(ed.chapters[t.dataset.cdel] || {}), on: false }; });
      if (t.dataset.creset) actions.edit(ed => { const o = ed.chapters[t.dataset.creset]; if (o) { delete o.title; delete o.subtitle; } });
      if (t.dataset.goto) {
        app.tab = 'content'; actions.render();
        setTimeout(() => document.querySelector(`.blk[data-id="${t.dataset.goto}"]`)?.scrollIntoView({ block: 'center' }), 30);
      }
      if (t.id === 'restoreChapters') actions.edit(ed => { ed.chapters = {}; });
    });
  });
  const d = app.edits.detect;
  view.querySelector('#chSide').innerHTML = `
    <h3>Detection</h3>
    <label class="field"><span>Chapter heading level</span><select data-detect="level">
      ${[['auto', 'Automatic'], ['1', 'H1'], ['2', 'H2'], ['3', 'H3'], ['4', 'H4']].map(([v, l]) => `<option value="${v}" ${String(d.level) === v ? 'selected' : ''}>${l}</option>`).join('')}
    </select></label>
    <div class="hint">Detected: ${app.derived.level === 'p' ? 'paragraph-styled chapter headings' : app.derived.level ? 'H' + app.derived.level + ' headings' : 'nothing — flag chapter starts manually'}.</div>
    <label class="field check"><input type="checkbox" data-detect="mergeSubtitle" ${d.mergeSubtitle !== false ? 'checked' : ''}/><span>Merge the heading after “Chapter I” as its subtitle</span></label>
    <label class="field check"><input type="checkbox" data-detect="titleCase" ${d.titleCase !== false ? 'checked' : ''}/><span>Convert ALL-CAPS titles to Title Case</span></label>
    <h3>Tips</h3>
    <div class="hint">Use ¶ next to any block in the Content step to add or remove a chapter start. Titles here can be edited; they appear on the chapter opening page, the contents page and the running heads.</div>
    ${Object.keys(app.edits.chapters).length ? '<button class="ghost" id="restoreChapters">Undo all chapter overrides</button>' : ''}`;
  const rows = app.derived.chapters.map((c, i) => {
    const b = app.book.blocks.find(x => x.id === c.id);
    const ov = app.edits.chapters[c.id] || {};
    return `<tr>
      <td class="muted">${i + 1}</td>
      <td><input data-ctitle="${c.id}" value="${esc(c.title)}"/></td>
      <td><input data-csub="${c.id}" value="${esc(c.subtitle)}" placeholder="(none)"/></td>
      <td class="start" title="${esc(b?.text)}">${esc(b?.text)}</td>
      <td class="row" style="flex-wrap:nowrap">
        <button class="ghost" data-goto="${c.id}" title="Show in content">↗</button>
        ${ov.title != null || ov.subtitle != null ? `<button class="ghost" data-creset="${c.id}" title="Revert title edits">↺</button>` : ''}
        <button class="ghost" data-cdel="${c.id}" title="Not a chapter">✕</button>
      </td></tr>`;
  }).join('');
  view.querySelector('#chPane').innerHTML = app.derived.chapters.length
    ? `<table class="chap-table"><thead><tr><th>#</th><th>Title</th><th>Subtitle</th><th>Starts at</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="muted">No chapters found. Flag chapter starts with ¶ in the Content step, or pick a heading level.</p>';
}

// ---------------------------------------------------------------------------
// 3. Images

const IMG_FIELDS = [
  F('imgTrim', 'Trim empty borders', 'check'),
  F('imgEnhance', 'Auto-levels (fix faded / grey scans)', 'check'),
  F('imgGray', 'Convert to grayscale', 'check'),
  F('imgUpscale', 'Upscale small images to print resolution', 'check'),
  F('targetDpi', 'Target resolution (dpi)', 'number', { step: 50, min: 150, max: 600 }),
  F('sourceDpi', 'Natural size: source pixels per inch', 'number', { step: 10, min: 50, max: 600, hint: 'Lower = images print larger. Most ebooks assume ~100.' }),
  F('imageFloat', 'Let inline images float to the top/bottom of a page (avoids gaps)', 'check'),
  F('plateThreshold', 'Full-page plate when taller than (fraction of text height)', 'number', { step: 0.05, min: 0.2, max: 1 }),
];

function images(view, app, actions) {
  shell(view, 'images', `<div class="split"><aside class="side" id="imSide"></aside><section class="pane"><div id="imStatus" class="hint"></div><div class="img-grid" id="imGrid"></div></section></div>`, v => {
    bindForm(v.querySelector('#imSide'), actions, () => processAndRender(view, app, actions));
    v.querySelector('#imGrid').addEventListener('change', e => {
      const t = e.target;
      const src = t.closest('[data-src]')?.dataset.src;
      if (!src) return;
      actions.edit(ed => {
        const ov = { ...(ed.images[src] || {}) };
        if (t.dataset.f === 'mode') ov.mode = t.value;
        if (t.dataset.f === 'scale') ov.scale = +t.value || undefined;
        if (t.dataset.f === 'caption') ov.caption = t.value;
        if (t.dataset.f === 'raw') ov.raw = t.checked;
        ed.images[src] = ov;
      });
      if (t.dataset.f === 'raw') processAndRender(view, app, actions);
    });
    v.querySelector('#imGrid').addEventListener('click', e => {
      const img = e.target.closest('.frame img');
      if (!img) return;
      const showOrig = img.dataset.showing !== 'orig';
      img.src = showOrig ? img.dataset.orig : img.dataset.proc;
      img.dataset.showing = showOrig ? 'orig' : 'proc';
      img.closest('.img-card').querySelector('.which').textContent = showOrig ? 'original' : 'processed';
    });
    processAndRender(view, app, actions);
  });
  view.querySelector('#imSide').innerHTML = `<h3>Clean-up (all images)</h3>${IMG_FIELDS.slice(0, 5).map(f => fieldHtml(f, app.settings)).join('')}
    <h3>Placement</h3>${IMG_FIELDS.slice(5).map(f => fieldHtml(f, app.settings)).join('')}
    <div class="hint">Click an image to compare original and processed. Small decorative initials that sit before a paragraph are merged into the text automatically.</div>`;
  renderImageGrid(view, app);
}

async function processAndRender(view, app, actions) {
  const status = view.querySelector('#imStatus');
  try {
    await actions.ensureImages((i, n) => { if (status) status.textContent = `Processing image ${i} of ${n}…`; });
  } catch (e) { if (status) status.textContent = 'Image processing failed: ' + e.message; }
  if (view.dataset.view === 'images') renderImageGrid(view, app);
}

function renderImageGrid(view, app) {
  const grid = view.querySelector('#imGrid');
  const status = view.querySelector('#imStatus');
  const s = resolveSettings(app.settings);
  const seen = new Set();
  const cards = [];
  for (const b of app.book.blocks) {
    if (b.kind !== 'img' || seen.has(b.src) || app.derived.removed.has(b.id)) continue;
    seen.add(b.src);
    const ov = app.edits.images[b.src] || {};
    const proc = app.images.get(actions_imageKey(app, b.src, ov));
    const place = proc ? imagePlacement(proc, s, ov) : null;
    const capText = ov.caption ?? (b.caption ? b.caption.map(function t(n) { return typeof n === 'string' ? n : n.c ? n.c.map(t).join('') : ' '; }).join('') : '');
    cards.push(`<div class="img-card ${ov.mode === 'remove' ? 'off' : ''}" data-src="${esc(b.src)}">
      <div class="frame"><img src="${proc ? proc.url : origUrl(app, b.src)}" data-proc="${proc ? proc.url : ''}" data-orig="${origUrl(app, b.src)}" data-showing="proc" alt="${esc(b.alt)}"/></div>
      <div class="meta"><b>${esc(b.src.split('/').pop())}</b><br/>
        ${proc ? `${proc.origW}×${proc.origH} → ${proc.w}×${proc.h}px · ${esc(proc.notes.join(', ') || 'unchanged')}<br/>
        Prints ${place.mode === 'plate' ? 'as a full-page plate' : `${place.width} mm wide`} · <span class="which">processed</span>` : 'processing…'}</div>
      <label class="field"><span>Placement</span><select data-f="mode">
        ${[['auto', 'Automatic'], ['inline', 'In text'], ['plate', 'Full page'], ['remove', 'Leave out']].map(([v, l]) => `<option value="${v}" ${(ov.mode || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>Size</span><select data-f="scale">
        ${[['', 'Natural'], ['1', 'Full width'], ['0.75', '75%'], ['0.5', '50%'], ['0.33', '33%']].map(([v, l]) => `<option value="${v}" ${String(ov.scale ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <input type="text" data-f="caption" value="${esc(capText)}" placeholder="Caption (optional)"/>
      <label class="field check"><input type="checkbox" data-f="raw" ${ov.raw ? 'checked' : ''}/><span class="small">Use original, skip processing</span></label>
    </div>`);
  }
  grid.innerHTML = cards.join('');
  if (status) status.textContent = cards.length ? `${cards.length} image${cards.length === 1 ? '' : 's'} in the book. Text width ${pageGeometry(s).textW.toFixed(0)} mm.` : 'This book has no images (or all are removed).';
}

// late-bound to avoid an import cycle with main.js
let actions_imageKey = () => '';
export function setImageKeyFn(fn) { actions_imageKey = (app, src, ov) => fn(src, ov); }

// ---------------------------------------------------------------------------
// 4. Typeset

const LAYOUT_SECTIONS = s => [
  ['Book', [
    F('title', 'Title', 'text', { placeholder: 'from EPUB' }),
    F('subtitle', 'Subtitle', 'text', { placeholder: 'optional' }),
    F('author', 'Author', 'text', { placeholder: 'from EPUB' }),
    F('colophon', 'Note on title verso', 'text', { placeholder: 'e.g. Bound by hand, 2026' }),
  ]],
  ['Page', [
    F('trim', 'Trim size', 'select', { options: Object.entries(TRIMS).map(([k, v]) => [k, v.label]), rerender: true }),
    ...(s.trim === 'custom' ? [F('trimW', 'Width (mm)', 'number', { step: 0.5 }), F('trimH', 'Height (mm)', 'number', { step: 0.5 })] : []),
    F('mInside', 'Inside margin / gutter (mm)', 'number', { step: 0.5 }),
    F('mOutside', 'Outside margin (mm)', 'number', { step: 0.5 }),
    F('mTop', 'Top margin (mm)', 'number', { step: 0.5 }),
    F('mBottom', 'Bottom margin (mm)', 'number', { step: 0.5 }),
  ]],
  ['Type', [
    F('font', 'Typeface', 'select', { options: FONTS.map(f => [f.family, f.family]) }),
    F('fontSize', 'Size (pt)', 'number', { step: 0.25, min: 7, max: 16 }),
    F('leading', 'Line spacing (em)', 'number', { step: 0.02, min: 0.3, max: 1.4 }),
    F('indent', 'Paragraphs', 'select', { options: [['indent', 'Indented'], ['block', 'Spaced blocks']] }),
    F('justify', 'Justify', 'check'),
    F('hyphenate', 'Hyphenate', 'check'),
    F('oldstyle', 'Old-style figures', 'check'),
    F('smartQuotes', 'Curly quotes', 'check'),
    F('smartDashes', 'Em dashes (--) and ellipses (...)', 'check'),
  ]],
  ['Chapters', [
    F('chapterStyle', 'Heading style', 'select', { options: [['classic', 'Classic (centred)'], ['modern', 'Modern (left, ruled)'], ['simple', 'Simple (bold)']] }),
    F('sink', 'Sink: space above heading (% of page)', 'number', { step: 1, min: 0, max: 50 }),
    F('chapterRecto', 'Start chapters on right-hand pages', 'check'),
    F('dropCap', 'First letter', 'select', { options: [['drop', 'Drop cap'], ['raised', 'Raised initial'], ['none', 'Normal']] }),
    F('dropLines', 'Drop cap height (lines)', 'number', { min: 2, max: 5 }),
    F('capFont', 'Initial typeface', 'select', { options: FONTS.map(f => [f.family, f.family]) }),
    F('leadSmallCaps', 'Opening words in small caps', 'number', { min: 0, max: 8, hint: 'Number of words. 0 = off.' }),
    F('sceneBreak', 'Scene-break ornament', 'select', { options: [['⁂', '⁂'], ['* * *', '* * *'], ['❧', '❧'], ['§', '§'], [' ', '(blank line)']] }),
  ]],
  ['Furniture', [
    F('folio', 'Page numbers', 'select', { options: [['bottom-center', 'Bottom centre'], ['bottom-outer', 'Bottom outside'], ['top-outer', 'Top outside']] }),
    F('runningHeads', 'Running heads (book title / chapter)', 'check'),
    F('halfTitle', 'Half-title page', 'check'),
    F('titlePage', 'Title page', 'check'),
    F('toc', 'Contents page', 'check'),
    F('tocTitle', 'Contents heading', 'text'),
  ]],
];

function layout(view, app, actions) {
  const isNew = shell(view, 'layout', `<div class="split">
      <aside class="side" id="lSide"></aside>
      <section class="preview"><div class="preview-bar" id="lBar"></div><div id="lDiag"></div><div id="lFrame" style="flex:1;display:flex"></div></section>
    </div>`, v => {
    bindForm(v.querySelector('#lSide'), actions, () => renderLayoutBar(view, app));
  });
  if (isNew || view.querySelector('#lSide').dataset.trim !== app.settings.trim) {
    const side = view.querySelector('#lSide');
    side.dataset.trim = app.settings.trim;
    side.innerHTML = LAYOUT_SECTIONS(app.settings).map(([h, fs]) => `<h3>${h}</h3>${fs.map(f => fieldHtml(f, app.settings)).join('')}`).join('');
  }
  renderLayoutBar(view, app);
  renderFrame(view.querySelector('#lFrame'), app.pdfUrl, 'Press “Typeset” to build the book. A 500-page book takes 5–20 seconds.');
  const bar = view.querySelector('#lBar');
  if (!bar.dataset.bound) {
    bar.dataset.bound = 1;
    bar.addEventListener('click', e => { if (e.target.closest('#typesetBtn')) actions.typeset(); });
  }
}

function renderLayoutBar(view, app) {
  const s = resolveSettings(app.settings);
  view.querySelector('#lBar').innerHTML = `
    <button class="primary" id="typesetBtn" ${app.busy ? 'disabled' : ''}>${app.pdf ? 'Re-typeset' : 'Typeset'}</button>
    ${busyHtml(app) || (app.pdf ? `<span class="small ${app.pdfStale ? '' : 'muted'}">${app.pdfStale ? '⚠ Settings changed since last typeset · ' : ''}${app.pdfPages} pages · ${(app.typesetMs / 1000).toFixed(1)} s</span>
      <a class="small" href="${app.pdfUrl}" download="book.pdf">Download book PDF</a>` : '')}
    <span class="small muted" style="margin-left:auto">${s.trimW}×${s.trimH} mm · text block ${pageGeometry(s).textW.toFixed(0)}×${pageGeometry(s).textH.toFixed(0)} mm</span>`;
  const diag = view.querySelector('#lDiag');
  diag.innerHTML = app.diagnostics.length ? `<div class="diag">${app.diagnostics.map(d => esc(`${d.severity}: ${d.message}${d.path ? ` (${d.path} ${d.range || ''})` : ''}`)).join('\n')}</div>` : '';
}

function renderFrame(slot, url, emptyMsg) {
  if (slot.dataset.url === (url || '')) return;
  slot.dataset.url = url || '';
  slot.innerHTML = url ? `<iframe src="${url}" title="PDF preview"></iframe>` : `<div class="empty">${emptyMsg}</div>`;
}

// ---------------------------------------------------------------------------
// 5. Print & export

const PRINT_FIELDS = s => [
  F('blankFront', 'Blank pages at the front', 'number', { min: 0, max: 20 }),
  F('blankBack', 'Blank pages at the back', 'number', { min: 0, max: 20 }),
  F('output', 'Output', 'select', { options: [['signatures', 'Signatures, 2 pages per sheet side'], ['book', 'Single PDF in reading order']], rerender: true }),
  ...(s.output === 'signatures' ? [
    F('sigPages', 'Pages per signature', 'select', { options: [[4, '4 (1 sheet, folio)'], [8, '8 (2 sheets)'], [12, '12 (3 sheets)'], [16, '16 (4 sheets)'], [20, '20 (5 sheets)'], [24, '24 (6 sheets)'], [32, '32 (8 sheets)']], rerender: true }),
    F('shortLast', 'Allow a shorter last signature (fewer blanks)', 'check', { rerender: true }),
    F('sheet', 'Paper', 'select', { options: Object.entries(SHEETS).map(([k, v]) => [k, v.label]), rerender: true }),
    F('scaleToFit', 'Scale pages up to fill the sheet', 'check'),
    F('creep', 'Creep compensation (mm per sheet)', 'number', { step: 0.05, min: 0, max: 1, hint: 'Shifts inner sheets’ pages toward the fold. ~0.1 mm for 80 gsm paper.' }),
    F('rotateBacks', 'Rotate back sides 180° (long-edge duplex)', 'check', { hint: 'Leave off if your printer flips on the short edge.' }),
    F('foldMarks', 'Fold marks', 'check'),
    F('collation', 'Collation marks on the spine', 'check', { hint: 'A stepped black mark per signature — gathered correctly, they form a diagonal.' }),
    F('split', 'Files', 'select', { options: [['combined', 'One PDF, all signatures'], ['perSignature', 'One PDF per signature (+ zip)']] }),
  ] : []),
];

function print(view, app, actions) {
  shell(view, 'print', `<div class="split">
      <aside class="side" id="pSide"></aside>
      <section class="preview"><div class="preview-bar" id="pBar"></div><div id="pFrame" style="flex:1;display:flex"></div></section>
    </div>`, v => {
    bindForm(v.querySelector('#pSide'), actions, () => { app.print = null; renderPrintInfo(view, app); });
    v.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'buildPrint') actions.buildPrint();
      if (b.id === 'dlEpub') actions.downloadEpub();
      if (b.id === 'dlTypst') actions.downloadTypst();
    });
  });
  const side = view.querySelector('#pSide');
  const sig = `${app.settings.output}|${app.settings.sigPages}|${app.settings.shortLast}|${app.settings.sheet}`;
  if (side.dataset.sig !== sig) {
    side.dataset.sig = sig;
    side.innerHTML = `<h3>Print</h3>${PRINT_FIELDS(app.settings).map(f => fieldHtml(f, app.settings)).join('')}
      <div id="pInfo"></div>
      <h3>Export</h3>
      <div class="row"><button class="ghost" id="dlEpub">Clean EPUB</button><button class="ghost" id="dlTypst">Typst source (.zip)</button></div>
      <div class="hint">The clean EPUB has your removals, chapters and image fixes — handy for e-readers or other tools.</div>`;
  }
  renderPrintInfo(view, app);
  const shown = app.print?.files.find(f => !f.zip)?.url || (app.settings.output === 'book' ? null : null);
  renderFrame(view.querySelector('#pFrame'), shown, app.pdf ? 'Press “Build print files” to impose the pages.' : 'The book hasn’t been typeset yet — “Build print files” will typeset it first.');
}

function renderPrintInfo(view, app) {
  const s = app.settings;
  const info = view.querySelector('#pInfo');
  let html = '';
  if (app.pdf && !app.pdfStale) {
    const plan = planSignatures(app.pdfPages, s);
    if (s.output === 'signatures') {
      const sheets = plan.signatures.reduce((a, x) => a + x.size / 4, 0);
      const sheet = SHEETS[s.sheet];
      const t = resolveSettings(s);
      const fits = t.trimW * 2 <= Math.max(sheet.w, sheet.h) + 0.5 && t.trimH <= Math.min(sheet.w, sheet.h) + 0.5;
      html += `<h3>Plan</h3><div class="small">${app.pdfPages} book pages + ${s.blankFront + s.blankBack} blank + ${plan.padded} padding = <b>${plan.sequence.length} pages</b> in <b>${plan.signatures.length} signatures</b> on <b>${sheets} sheets</b> (${sheets * 2} printed sides).</div>
        ${fits ? '' : `<div class="warn">Two ${t.trimW}×${t.trimH} mm pages don’t fit side by side on ${sheet.label}; they’ll be scaled down. Pick bigger paper or a smaller trim size.</div>`}
        <div class="sheet-diagram">${(() => { const [a, b, c, d] = sheetOrder(Math.min(s.sigPages, plan.signatures[0]?.size || s.sigPages), 0); return `
          <div><div class="sheetbox"><span>${a + 1}</span><span>${b + 1}</span></div><div class="cap">sheet 1 front</div></div>
          <div><div class="sheetbox"><span>${c + 1}</span><span>${d + 1}</span></div><div class="cap">sheet 1 back</div></div>`; })()}</div>
        <details><summary class="small">Signature list</summary><table class="plan"><tr><th>Sig.</th><th>Pages</th><th>Sheets</th></tr>
        ${plan.signatures.map((g, i) => `<tr><td>${i + 1}</td><td>${g.start + 1}–${g.start + g.size}</td><td>${g.size / 4}</td></tr>`).join('')}</table></details>`;
    } else {
      html += `<h3>Plan</h3><div class="small">${plan.sequence.length} pages in reading order.</div>`;
    }
  }
  html += `<div class="row" style="margin-top:10px"><button class="primary" id="buildPrint" ${app.busy ? 'disabled' : ''}>Build print files</button>${busyHtml(app)}</div>`;
  if (app.print) {
    html += app.print.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('');
    html += `<div class="downloads">${app.print.files.map(f => `<a href="${f.url}" download="${esc(f.name)}">⬇ ${esc(f.name)}</a> <span class="small muted">${(f.size / 1e6).toFixed(1)} MB</span>`).join('')}</div>
      <div class="hint">Print double-sided. Fold each sheet in half, nest the sheets of a signature in order, and stack the signatures for sewing.</div>`;
  }
  info.innerHTML = html;
}

export const views = { welcome, content, chapters, images, layout, print };
