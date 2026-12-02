(function (root) {
  'use strict';

  const COLOR_META = {
    yellow: { key: 'yellow', label: 'Amarelo', hex: '#ffdf35' },
    green: { key: 'green', label: 'Verde', hex: '#65dc78' },
    blue: { key: 'blue', label: 'Azul', hex: '#55aaff' },
    red: { key: 'red', label: 'Vermelho', hex: '#ff5757' },
    other: { key: 'other', label: 'Outra cor', hex: '#e8c64d' },
    note: { key: 'note', label: 'Notas', hex: '#a78bfa' }
  };

  function parseHexRgb(hex) {
    if (typeof hex !== 'string') return null;
    const m = hex.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i);
    if (!m) return null;
    let s = m[1];
    if (s.length === 3) s = s.split('').map(c => c + c).join('');
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16)
    ];
  }

  function classifyColor(hex, kind) {
    if (kind === 'note') return COLOR_META.note;
    const norm = String(hex || '').trim().toLowerCase();
    if (norm === '#ffdf35') return COLOR_META.yellow;
    if (norm === '#65dc78') return COLOR_META.green;
    if (norm === '#55aaff') return COLOR_META.blue;
    if (norm === '#ff5757') return COLOR_META.red;

    const rgb = parseHexRgb(norm);
    if (!rgb) return COLOR_META.other;
    const [r, g, b] = rgb;
    const palette = [
      { meta: COLOR_META.yellow, rgb: [255, 223, 53] },
      { meta: COLOR_META.green, rgb: [101, 220, 120] },
      { meta: COLOR_META.blue, rgb: [85, 170, 255] },
      { meta: COLOR_META.red, rgb: [255, 87, 87] }
    ];
    let best = COLOR_META.other;
    let bestDist = Infinity;
    for (const p of palette) {
      const dr = r - p.rgb[0];
      const dg = g - p.rgb[1];
      const db = b - p.rgb[2];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        best = p.meta;
      }
    }
    return bestDist <= 28000 ? best : COLOR_META.other;
  }

  function cleanHighlightText(raw, preserveParagraphs) {
    let text = String(raw || '').replace(/\r\n?/g, '\n');
    // Join hyphenated words broken across lines (e.g. "com-\nportamento" -> "comportamento").
    text = text.replace(/([\p{L}\p{N}])-\s*\n\s*([\p{L}\p{N}])/gu, '$1$2');
    if (preserveParagraphs) {
      text = text
        .split(/\n{2,}/)
        .map(p => p.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n\n');
      return text;
    }
    return text
      .replace(/[ \t]*\n[ \t]*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeForCompare(text) {
    return cleanHighlightText(text, false)
      .toLowerCase()
      .replace(/^[\s"'“”‘’.,;:!?()[\]—–-]+|[\s"'“”‘’.,;:!?()[\]—–-]+$/g, '');
  }

  function minRectY(rects) {
    if (!Array.isArray(rects) || !rects.length) return 1.0;
    let min = Infinity;
    for (const r of rects) {
      if (r && Number.isFinite(r.y) && r.y < min) min = r.y;
    }
    return Number.isFinite(min) ? min : 1.0;
  }

  function compareItems(a, b, cfiCompare) {
    if (a.cfi && b.cfi && typeof cfiCompare === 'function') {
      try {
        const c = cfiCompare(a.cfi, b.cfi);
        if (c !== 0) return c;
      } catch {}
    }
    const pa = Number(a.page) || 0;
    const pb = Number(b.page) || 0;
    if (pa !== pb) return pa - pb;
    const ya = Number.isFinite(a.y) ? a.y : 1.0;
    const yb = Number.isFinite(b.y) ? b.y : 1.0;
    if (Math.abs(ya - yb) > 0.002) return ya - yb;
    const orderA = Number.isFinite(a._order) ? a._order : 0;
    const orderB = Number.isFinite(b._order) ? b._order : 0;
    return orderA - orderB;
  }

  function dedupeItems(items) {
    const out = [];
    for (const item of items) {
      if (!item || !item.text) continue;
      if (item.kind === 'bookmark') {
        const exists = out.some(x => x.kind === 'bookmark' && x.page === item.page);
        if (!exists) out.push(item);
        continue;
      }
      if (item.kind === 'note') {
        const norm = normalizeForCompare(item.text);
        const dup = out.some(x => x.kind === 'note' && x.page === item.page && normalizeForCompare(x.text) === norm);
        if (!dup) out.push(item);
        continue;
      }

      const norm = normalizeForCompare(item.text);
      if (!norm) continue;

      let replacedOrSkipped = false;
      for (let i = 0; i < out.length; i++) {
        const prev = out[i];
        if (prev.kind !== 'highlight') continue;
        const sameLoc = item.cfi && prev.cfi ? item.cfi === prev.cfi : prev.page === item.page;
        if (!sameLoc) continue;
        const prevNorm = normalizeForCompare(prev.text);
        if (!prevNorm) continue;

        if (prevNorm === norm) {
          // Prefer user highlight over embedded, or item with note.
          if ((item.note && !prev.note) || (item.source === 'user' && prev.source === 'embedded')) {
            out[i] = { ...item, note: item.note || prev.note };
          }
          replacedOrSkipped = true;
          break;
        }

        const closeY = Math.abs((item.y ?? 0) - (prev.y ?? 0)) < 0.09 || item.source === 'embedded' || prev.source === 'embedded';
        if (prevNorm.includes(norm) && !item.note && (closeY || norm.length >= 16)) {
          replacedOrSkipped = true;
          break;
        }
        if (norm.includes(prevNorm) && !prev.note && (closeY || prevNorm.length >= 16)) {
          out[i] = item;
          replacedOrSkipped = true;
          break;
        }
      }
      if (!replacedOrSkipped) out.push(item);
    }
    return out;
  }

  function findSectionForPage(outline, page) {
    if (!Array.isArray(outline) || !outline.length || !page) return null;
    let best = null;
    for (const sec of outline) {
      if (sec.page <= page) best = sec;
      else break;
    }
    return best;
  }

  async function extractPdfOutline(doc) {
    if (!doc || typeof doc.getOutline !== 'function') return [];
    let outline;
    try {
      outline = await doc.getOutline();
    } catch {
      return [];
    }
    if (!Array.isArray(outline) || !outline.length) return [];

    const flat = [];
    async function walk(items, level) {
      for (const item of items || []) {
        let page = null;
        try {
          const dest = typeof item.dest === 'string'
            ? await doc.getDestination(item.dest)
            : item.dest;
          if (dest && dest[0] !== undefined && dest[0] !== null) {
            page = 1 + (typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]));
          }
        } catch {}
        const title = cleanHighlightText(item.title || '', false);
        if (title && page && Number.isFinite(page)) {
          flat.push({ title, page, level });
        }
        if (Array.isArray(item.items) && item.items.length) {
          await walk(item.items, level + 1);
        }
      }
    }
    await walk(outline, 1);
    flat.sort((a, b) => a.page - b.page || a.level - b.level);
    return flat;
  }

  function joinPdfTextItems(items) {
    let out = '';
    let prev = null;
    for (const it of items || []) {
      const str = String(it.str || '');
      if (!str) {
        if (it.hasEOL && out && !out.endsWith('\n')) out += '\n';
        continue;
      }
      const x = it.transform?.[4] ?? 0;
      const y = it.transform?.[5] ?? 0;
      const w = it.width ?? 0;
      const h = it.height || Math.abs(it.transform?.[3] || 10) || 10;
      if (prev) {
        const sameLine = Math.abs(y - prev.y) < Math.max(h, prev.h) * 0.45 && x >= prev.x - 2;
        if (!sameLine) {
          if (!out.endsWith('\n') && !out.endsWith(' ')) out += '\n';
        } else {
          const gap = x - (prev.x + prev.w);
          const needSpace = gap > Math.max(1.2, Math.min(h, prev.h) * 0.16);
          if (needSpace && !/\s$/.test(out) && !/^\s/.test(str)) out += ' ';
        }
      }
      out += str;
      if (it.hasEOL && !out.endsWith('\n')) out += '\n';
      prev = { x, y, w, h };
    }
    return cleanHighlightText(out, false);
  }

  function repairSnippetFromPage(snippet, pageText) {
    const clean = cleanHighlightText(snippet, false);
    if (!clean || !pageText) return clean;
    const idx = pageText.indexOf(clean);
    if (idx < 0) return clean;
    let start = idx;
    if (start > 0 && /\p{L}/u.test(pageText[start - 1])) {
      while (start > 0 && /[\p{L}\p{N}]/u.test(pageText[start - 1])) start--;
    }
    let end = idx + clean.length;
    if (end < pageText.length && !/[.,;:!?\u2026\u201D\u2019)\]]$/.test(clean) && /\p{L}/u.test(pageText[end])) {
      while (end < pageText.length && /\p{L}/u.test(pageText[end])) end++;
    }
    return pageText.slice(start, end);
  }

  function extractTextForAnnotation(a, tcItems, fullPageText) {
    const boxes = [];
    if (Array.isArray(a.quadPoints) && a.quadPoints.length >= 8) {
      for (let i = 0; i + 7 < a.quadPoints.length; i += 8) {
        const xs = [a.quadPoints[i], a.quadPoints[i + 2], a.quadPoints[i + 4], a.quadPoints[i + 6]];
        const ys = [a.quadPoints[i + 1], a.quadPoints[i + 3], a.quadPoints[i + 5], a.quadPoints[i + 7]];
        boxes.push([Math.min(...xs) - 2, Math.min(...ys), Math.max(...xs) + 2, Math.max(...ys)]);
      }
    } else if (a.rect && a.rect.length >= 4) {
      const r = a.rect;
      boxes.push([Math.min(r[0], r[2]) - 2, Math.min(r[1], r[3]), Math.max(r[0], r[2]) + 2, Math.max(r[1], r[3])]);
    }
    const hits = (tcItems || []).filter(t => {
      if (!t.str) return false;
      const tx0 = t.transform?.[4] ?? 0;
      const ty0 = t.transform?.[5] ?? 0;
      const tx1 = tx0 + (t.width || 0);
      const ty1 = ty0 + Math.max(t.height || 8, 8);
      const tyMid = (ty0 + ty1) / 2;
      return boxes.some(b => tx0 < b[2] && tx1 > b[0] && tyMid >= b[1] && tyMid <= b[3]);
    });
    const joined = joinPdfTextItems(hits);
    return repairSnippetFromPage(joined, fullPageText);
  }

  async function scanPdfDocument(doc, onProgress, pageTextCache) {
    const embedded = [];
    const total = doc.numPages || 0;
    const wanted = new Set(['Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Text', 'FreeText']);

    for (let i = 1; i <= total; i++) {
      if (typeof onProgress === 'function' && (i === 1 || i % 10 === 0 || i === total)) {
        onProgress(i, total);
      }
      try {
        const p = await doc.getPage(i);
        const anns = await p.getAnnotations();
        const relevant = (anns || []).filter(a => wanted.has(a.subtype));
        if (!relevant.length) continue;

        const vp = p.getViewport({ scale: 1 });
        const pageH = vp.height || 1;
        let tc = null;
        let fullPageText = pageTextCache?.get(i) || '';

        for (const a of relevant) {
          const r = a.rect;
          if (!r || r.length < 4) continue;
          let text = a.contentsObj?.str || a.contents || '';
          if (!text) {
            if (!tc) {
              tc = await p.getTextContent();
              if (!fullPageText) {
                fullPageText = joinPdfTextItems(tc.items);
                if (pageTextCache) pageTextCache.set(i, fullPageText);
              }
            }
            text = extractTextForAnnotation(a, tc.items, fullPageText);
          }
          const c = a.color;
          const color = c && c.length >= 3
            ? '#' + Array.from(c).slice(0, 3).map(x => Math.round(x).toString(16).padStart(2, '0')).join('')
            : '#e8c64d';
          const yNorm = Math.max(0, Math.min(1, 1 - (Math.max(r[1], r[3]) / pageH)));
          const cleaned = cleanHighlightText(text, false);
          if (!cleaned) continue;
          embedded.push({
            page: i,
            y: yNorm,
            color,
            text: cleaned,
            kind: a.subtype,
            id: a.id || ''
          });
        }
      } catch (e) {
        console.warn('Erro ao ler anotações da página ' + i, e);
      }
    }
    return embedded;
  }

  async function repairPdfHighlights(doc, b, pageTextCache) {
    if (!doc || !b || !Array.isArray(b.highlights) || !b.highlights.length) return false;
    const cache = pageTextCache || new Map();
    const pages = new Set(b.highlights.map(h => Number(h.page)).filter(Boolean));
    for (const pg of pages) {
      if (cache.has(pg)) continue;
      try {
        const p = await doc.getPage(pg);
        const tc = await p.getTextContent();
        cache.set(pg, joinPdfTextItems(tc.items));
      } catch {}
    }
    let changed = false;
    for (const h of b.highlights) {
      const pgText = cache.get(Number(h.page));
      if (!pgText || !h.text) continue;
      const cleaned = cleanHighlightText(h.text, false);
      const repaired = repairSnippetFromPage(cleaned, pgText);
      if (repaired && repaired !== cleaned) {
        h.text = repaired;
        changed = true;
      }
    }
    return changed;
  }

  function getAppState() {
    if (typeof root.getBookOSState === 'function') {
      try {
        return root.getBookOSState() || {};
      } catch {}
    }
    return { books: root.books, active: root.active, pdfDoc: root.pdfDoc };
  }

  async function extractBookAnnotations(b, options) {
    const opts = options || {};
    if (!b) throw new Error('Livro não encontrado.');

    const rawItems = [];
    let outline = [];
    let order = 0;

    if (b.format === 'epub') {
      const cfiCompare = typeof root.ePub?.CFI === 'function'
        ? (a, c) => new root.ePub.CFI().compare(a, c)
        : null;

      for (const h of b.epMarks || []) {
        const text = cleanHighlightText(h.text, false);
        const note = cleanHighlightText(h.note, true);
        if (!text && !note) continue;
        const cMeta = classifyColor(h.color, 'highlight');
        rawItems.push({
          id: 'ep-' + order,
          kind: 'highlight',
          source: 'epub',
          page: Number(h.page) || 0,
          y: order,
          cfi: h.cfi || '',
          color: h.color || cMeta.hex,
          colorKey: cMeta.key,
          colorLabel: cMeta.label,
          text: text || note,
          rawText: h.text || '',
          note: text ? note : '',
          _order: order++
        });
      }

      for (const n of b.notes || []) {
        const text = cleanHighlightText(n.text, true);
        if (!text) continue;
        rawItems.push({
          id: 'epn-' + order,
          kind: 'note',
          source: 'note',
          page: Number(n.page) || 1,
          y: 1.05,
          color: COLOR_META.note.hex,
          colorKey: 'note',
          colorLabel: 'Nota',
          text,
          rawText: n.text || '',
          note: '',
          _order: order++
        });
      }

      rawItems.sort((a, c) => compareItems(a, c, cfiCompare));
      const deduped = dedupeItems(rawItems);
      return buildExtractedResult(b, deduped, rawItems, outline);
    }

    // PDF book
    const pageTextCache = new Map();
    const state = getAppState();
    let docToUse = null;
    let tempDoc = null;
    try {
      if (state.active === b && state.pdfDoc) {
        docToUse = state.pdfDoc;
      } else if (b.pdf && typeof b.pdf.arrayBuffer === 'function' && root.pdfjsLib) {
        root.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
        const data = new Uint8Array(await b.pdf.arrayBuffer());
        tempDoc = await root.pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
        docToUse = tempDoc;
      }

      if (docToUse) {
        outline = await extractPdfOutline(docToUse);
        if (!Array.isArray(b.embedded) || !b.embedded.length || tempDoc || opts.rescanEmbedded) {
          const scanned = await scanPdfDocument(docToUse, opts.onProgress, pageTextCache);
          if (scanned.length) b.embedded = scanned;
        }
        const repaired = await repairPdfHighlights(docToUse, b, pageTextCache);
        if (repaired && typeof root.save === 'function') {
          try { await root.save(b); } catch {}
        }
      }
    } finally {
      if (tempDoc && typeof tempDoc.destroy === 'function') {
        try { await tempDoc.destroy(); } catch {}
      }
    }

    for (const h of b.highlights || []) {
      const text = cleanHighlightText(h.text, false);
      if (!text) continue;
      const cMeta = classifyColor(h.color, 'highlight');
      rawItems.push({
        id: 'hl-' + order,
        kind: 'highlight',
        source: 'user',
        page: Number(h.page) || 1,
        y: minRectY(h.rects),
        color: h.color || cMeta.hex,
        colorKey: cMeta.key,
        colorLabel: cMeta.label,
        text,
        rawText: h.text || '',
        note: cleanHighlightText(h.note || '', true),
        _order: order++
      });
    }

    for (const e of b.embedded || []) {
      const text = cleanHighlightText(e.text, false);
      if (!text) continue;
      const isTextNote = e.kind === 'Text' || e.kind === 'FreeText';
      const cMeta = classifyColor(e.color, isTextNote ? 'note' : 'highlight');
      rawItems.push({
        id: 'emb-' + order,
        kind: isTextNote ? 'note' : 'highlight',
        source: 'embedded',
        page: Number(e.page) || 1,
        y: Number.isFinite(e.y) ? e.y : 0.99,
        color: e.color || cMeta.hex,
        colorKey: cMeta.key,
        colorLabel: cMeta.label,
        text,
        rawText: e.text || '',
        note: '',
        _order: order++
      });
    }

    for (const n of b.notes || []) {
      const text = cleanHighlightText(n.text, true);
      if (!text) continue;
      rawItems.push({
        id: 'note-' + order,
        kind: 'note',
        source: 'note',
        page: Number(n.page) || 1,
        y: 1.05,
        color: COLOR_META.note.hex,
        colorKey: 'note',
        colorLabel: 'Nota',
        text,
        rawText: n.text || '',
        note: '',
        _order: order++
      });
    }

    for (const p of b.marks || []) {
      const pg = Number(p) || 0;
      if (!pg) continue;
      rawItems.push({
        id: 'bm-' + order,
        kind: 'bookmark',
        source: 'bookmark',
        page: pg,
        y: 1.08,
        color: '#79b9ff',
        colorKey: 'other',
        colorLabel: 'Marcador',
        text: 'Página marcada como referência (' + pg + ')',
        rawText: '',
        note: '',
        _order: order++
      });
    }

    rawItems.sort((a, c) => compareItems(a, c, null));
    for (const it of rawItems) {
      const sec = findSectionForPage(outline, it.page);
      it.sectionTitle = sec ? sec.title : '';
      it.sectionPage = sec ? sec.page : 0;
    }

    const deduped = dedupeItems(rawItems);
    return buildExtractedResult(b, deduped, rawItems, outline);
  }

  function isSafeImageDataUrl(val) {
    return typeof val === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(val.trim());
  }

  function buildExtractedResult(book, dedupedItems, rawItems, outline) {
    return {
      book: {
        id: book.id,
        title: book.title || 'Sem título',
        author: book.author || '',
        format: book.format || 'pdf',
        total: book.total || 0,
        completed: !!book.completed,
        cover: isSafeImageDataUrl(book.cover) ? book.cover.trim() : ''
      },
      outline: outline || [],
      items: dedupedItems,
      rawItems: rawItems
    };
  }

  function computeColorCounts(items, includeBookmarks) {
    const counts = { all: 0, yellow: 0, green: 0, blue: 0, red: 0, other: 0, notes: 0 };
    for (const it of items) {
      if (it.kind === 'bookmark' && !includeBookmarks) continue;
      counts.all++;
      if (it.kind === 'note' || it.note) counts.notes++;
      if (it.kind === 'highlight') {
        if (counts[it.colorKey] !== undefined) counts[it.colorKey]++;
        else counts.other++;
      }
    }
    return counts;
  }

  function formatLocationLabel(item, isEpub, includePages) {
    if (!includePages) return '';
    if (isEpub) {
      return item.page > 0 ? 'Seção ' + item.page : '';
    }
    return item.page > 0 ? 'p. ' + item.page : '';
  }

  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[m]));
  }

  function groupFilteredItems(extracted, filtered, opts) {
    const isEpub = extracted.book?.format === 'epub';
    const groups = [];

    if (opts.groupBy === 'flow') {
      const buckets = new Map();
      for (const it of filtered) {
        const key = it.sectionTitle || 'Trechos selecionados';
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(it);
      }
      const multipleSections = buckets.size > 1 || (buckets.size === 1 && !buckets.has('Trechos selecionados'));
      for (const [secTitle, list] of buckets.entries()) {
        groups.push({
          title: multipleSections ? secTitle : 'Resumo em leitura contínua',
          showHeadingInText: multipleSections,
          items: list
        });
      }
      return groups;
    }

    if (opts.groupBy === 'page') {
      const buckets = new Map();
      for (const it of filtered) {
        const key = it.page > 0 ? (isEpub ? 'Seção ' + it.page : 'Página ' + it.page) : 'Sem página';
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(it);
      }
      for (const [pgLabel, list] of buckets.entries()) {
        const sec = list.find(x => x.sectionTitle)?.sectionTitle;
        groups.push({
          title: sec ? pgLabel + ' — ' + sec : pgLabel,
          showHeadingInText: true,
          items: list
        });
      }
      return groups;
    }

    if (opts.groupBy === 'color') {
      const orderKeys = ['yellow', 'green', 'blue', 'red', 'other', 'note'];
      const buckets = new Map();
      for (const k of orderKeys) buckets.set(k, []);
      for (const it of filtered) {
        const k = it.kind === 'note' ? 'note' : (buckets.has(it.colorKey) ? it.colorKey : 'other');
        buckets.get(k).push(it);
      }
      for (const k of orderKeys) {
        const list = buckets.get(k);
        if (!list.length) continue;
        const label = COLOR_META[k]?.label || 'Outros';
        groups.push({
          title: label + ' (' + list.length + ')',
          showHeadingInText: true,
          items: list
        });
      }
      return groups;
    }

    const buckets = new Map();
    for (const it of filtered) {
      const key = it.sectionTitle || (extracted.outline?.length ? 'Início / Pré-textuais' : 'Marcações em ordem de leitura');
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(it);
    }
    for (const [secTitle, list] of buckets.entries()) {
      groups.push({
        title: secTitle,
        showHeadingInText: true,
        items: list
      });
    }
    return groups;
  }

  function buildFlowBlocks(list, isEpub, includePages, includeNotes) {
    const blocks = [];
    let paragraph = [];
    let lastPage = null;

    const flushPara = () => {
      if (!paragraph.length) return;
      blocks.push({ kind: 'para', parts: paragraph });
      paragraph = [];
    };

    for (const it of list) {
      if (it.kind === 'note') {
        flushPara();
        blocks.push({ kind: 'note', text: it.text, loc: formatLocationLabel(it, isEpub, includePages), item: it });
        lastPage = it.page;
        continue;
      }
      if (it.kind === 'bookmark') continue;

      if (lastPage !== null && it.page - lastPage > 2 && paragraph.length >= 2) {
        flushPara();
      }
      const loc = formatLocationLabel(it, isEpub, includePages);
      let sentence = it.text;
      if (!/[.!?…]["”’')\]]*$/.test(sentence)) sentence += '.';
      if (loc) sentence += ' (' + loc + ')';
      paragraph.push({ sentence, item: it });

      if (includeNotes && it.note) {
        flushPara();
        blocks.push({ kind: 'note', text: it.note, loc: '', item: it });
      } else if (paragraph.length >= 4) {
        flushPara();
      }
      lastPage = it.page;
    }
    flushPara();
    return blocks;
  }

  function buildLandingPageHtml(extracted, filtered, groups, stats, opts) {
    const book = extracted.book || {};
    const title = book.title || 'Livro';
    const author = book.author || '';
    const isEpub = book.format === 'epub';
    const unitLabel = isEpub ? 'Seções' : 'Páginas';
    const colorDisplay = {
      yellow: { label: 'Amarelo', stroke: '#eab308', bg: '#fefce8' },
      green: { label: 'Verde', stroke: '#22c55e', bg: '#f0fdf4' },
      blue: { label: 'Azul', stroke: '#3b82f6', bg: '#eff6ff' },
      red: { label: 'Vermelho', stroke: '#ef4444', bg: '#fef2f2' },
      other: { label: 'Outros', stroke: '#a16207', bg: '#fafaf9' },
      note: { label: 'Notas', stroke: '#8b5cf6', bg: '#f5f3ff' }
    };

    const totalHighlights = Math.max(1, stats.highlightCount);
    const barSegments = ['yellow', 'green', 'blue', 'red', 'other']
      .filter(k => (stats.colorCounts[k] || 0) > 0)
      .map(k => {
        const pct = ((stats.colorCounts[k] / totalHighlights) * 100).toFixed(2);
        return `<span title="${escHtml(colorDisplay[k].label)}: ${stats.colorCounts[k]}" style="width:${pct}%;background:${colorDisplay[k].stroke}"></span>`;
      }).join('');

    const filterBtns = [
      { key: 'all', label: 'Todas', count: filtered.length, dot: '' },
      { key: 'yellow', label: 'Amarelo', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'yellow').length, dot: '#eab308' },
      { key: 'green', label: 'Verde', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'green').length, dot: '#22c55e' },
      { key: 'blue', label: 'Azul', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'blue').length, dot: '#3b82f6' },
      { key: 'red', label: 'Vermelho', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'red').length, dot: '#ef4444' },
      { key: 'note', label: 'Notas', count: filtered.filter(x => x.kind === 'note' || !!x.note).length, dot: '#8b5cf6' }
    ].filter(b => b.key === 'all' || b.count > 0)
      .map(b => `<button type="button" class="lp-chip${b.key === 'all' ? ' is-on' : ''}" data-filter="${escHtml(b.key)}">${b.dot ? `<i style="background:${b.dot}"></i>` : ''}${escHtml(b.label)} <span>${b.count}</span></button>`)
      .join('');

    const tocHtml = groups.length > 1
      ? `<nav class="lp-toc" aria-label="Índice do resumo"><div class="lp-toc-title">Índice (${groups.length} seções)</div><div class="lp-toc-list">${groups.map((g, idx) => `<a href="#sec-${idx}">${escHtml(g.title)} <span>${g.items.length}</span></a>`).join('')}</div></nav>`
      : '';

    const sectionsHtml = !filtered.length
      ? '<div class="lp-empty">Nenhuma marcação corresponde aos filtros selecionados.</div>'
      : groups.map((g, idx) => {
          let bodyHtml = '';
          if (opts.groupBy === 'flow') {
            const blocks = buildFlowBlocks(g.items, isEpub, opts.includePages, opts.includeNotes);
            bodyHtml = '<div class="lp-flow-card">' + blocks.map(blk => {
              if (blk.kind === 'note') {
                const cKey = blk.item.kind === 'note' ? 'note' : blk.item.colorKey;
                return `<div class="lp-note lp-item" data-color="${escHtml(cKey)}" data-note="1"><strong>Nota${blk.loc ? ' · ' + escHtml(blk.loc) : ''}:</strong> ${escHtml(blk.text)}</div>`;
              }
              return `<p class="lp-flow-p lp-item" data-color="all">${blk.parts.map(pt => `<span class="lp-inline" data-color="${escHtml(pt.item.colorKey)}">${escHtml(pt.sentence)}</span>`).join(' ')}</p>`;
            }).join('') + '</div>';
          } else {
            bodyHtml = '<div class="lp-cards">' + g.items.map(it => {
              const loc = formatLocationLabel(it, isEpub, opts.includePages);
              const cKey = it.kind === 'note' ? 'note' : (colorDisplay[it.colorKey] ? it.colorKey : 'other');
              const pal = colorDisplay[cKey] || colorDisplay.other;
              const badge = it.kind === 'note' ? 'Nota' : (it.kind === 'bookmark' ? 'Marcador' : pal.label);
              const noteHtml = opts.includeNotes && it.note
                ? `<div class="lp-note"><strong>Nota:</strong> ${escHtml(it.note)}</div>`
                : '';
              return `<article class="lp-card lp-item" data-color="${escHtml(cKey)}" data-note="${it.kind === 'note' || it.note ? '1' : '0'}" style="--accent:${pal.stroke};--tint:${pal.bg}">
                <div class="lp-card-top">
                  <span class="lp-badge"><i style="background:${pal.stroke}"></i>${escHtml(badge)}</span>
                  ${loc ? `<span class="lp-loc">${escHtml(loc)}</span>` : ''}
                </div>
                <blockquote>${escHtml(it.text)}</blockquote>
                ${noteHtml}
              </article>`;
            }).join('') + '</div>';
          }
          return `<section class="lp-section" id="sec-${idx}">
            <header class="lp-sec-head">
              <h2>${escHtml(g.title)}</h2>
              <span>${g.items.length} ${g.items.length === 1 ? 'item' : 'itens'}</span>
            </header>
            ${bodyHtml}
          </section>`;
        }).join('');

    const safeCover = isSafeImageDataUrl(book.cover) ? book.cover.trim() : '';
    const coverHtml = safeCover
      ? `<div class="lp-cover"><img src="${escHtml(safeCover)}" alt="Capa de ${escHtml(title)}"></div>`
      : '';

    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Resumo — ${escHtml(title)}</title>
<style>
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:#f8fafc;color:#0f172a;font:400 15px/1.6 'Segoe UI',system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
.lp-wrap{max-width:920px;margin:0 auto;padding:28px 20px 56px}
.lp-hero{background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:26px;display:flex;gap:24px;align-items:center}
.lp-cover{flex:0 0 116px;width:116px;aspect-ratio:2/3;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;background:#f1f5f9}
.lp-cover img{width:100%;height:100%;object-fit:cover;display:block}
.lp-hero-body{flex:1;min-width:0}
.lp-tags{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.lp-tag{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font:600 11px/1.3 system-ui;letter-spacing:.3px;background:#f1f5f9;color:#334155;border:1px solid #e2e8f0}
.lp-tag.is-done{background:#ecfdf5;color:#047857;border-color:#a7f3d0}
.lp-hero h1{margin:0;font:700 clamp(21px,3vw,29px)/1.2 Georgia,'Times New Roman',serif;color:#0f172a}
.lp-author{margin:6px 0 0;color:#475569;font-size:14.5px}
.lp-stats{display:flex;flex-wrap:wrap;gap:12px;margin-top:18px}
.lp-stat{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:8px 14px;min-width:100px}
.lp-stat strong{display:block;font-size:19px;font-weight:700;color:#0f172a;line-height:1.15}
.lp-stat span{font-size:11.5px;color:#64748b}
.lp-bar{display:flex;height:6px;border-radius:999px;overflow:hidden;background:#e2e8f0;margin-top:14px;gap:1px}
.lp-bar span{display:block;height:100%}
.lp-toolbar{position:sticky;top:10px;z-index:20;margin-top:18px;background:rgba(255,255,255,.96);border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}
.lp-search{flex:1 1 200px;min-width:160px;height:34px;border:1px solid #cbd5e1;border-radius:8px;padding:0 11px;font:400 13px/1.2 system-ui;color:#0f172a;background:#fff;outline:none}
.lp-search:focus{border-color:#3b82f6}
.lp-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.lp-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:5px 10px;font:600 12px/1.1 system-ui;cursor:pointer}
.lp-chip:hover{border-color:#64748b;color:#0f172a}
.lp-chip.is-on{background:#0f172a;border-color:#0f172a;color:#fff}
.lp-chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
.lp-chip span{opacity:.75;font-weight:500}
.lp-print{border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;border-radius:8px;padding:6px 12px;font:600 12px/1.2 system-ui;cursor:pointer}
.lp-print:hover{border-color:#3b82f6;background:#eff6ff}
.lp-toc{margin-top:18px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px}
.lp-toc-title{font:700 12px/1.2 system-ui;text-transform:uppercase;letter-spacing:.5px;color:#64748b;margin-bottom:10px}
.lp-toc-list{display:flex;flex-wrap:wrap;gap:6px}
.lp-toc-list a{display:inline-flex;align-items:center;gap:6px;text-decoration:none;color:#1e293b;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:4px 10px;font-size:12.5px}
.lp-toc-list a:hover{border-color:#3b82f6;color:#1d4ed8}
.lp-toc-list a span{font-size:11px;color:#64748b}
.lp-section{margin-top:26px}
.lp-sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding-bottom:8px;margin-bottom:12px;border-bottom:2px solid #e2e8f0}
.lp-sec-head h2{margin:0;font:700 18px/1.3 Georgia,'Times New Roman',serif;color:#0f172a}
.lp-sec-head span{font-size:12px;color:#64748b;white-space:nowrap}
.lp-cards{display:flex;flex-direction:column;gap:10px}
.lp-card{background:#fff;border:1px solid #e2e8f0;border-left:4px solid var(--accent,#eab308);border-radius:10px;padding:14px 16px}
.lp-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px}
.lp-badge{display:inline-flex;align-items:center;gap:5px;font:600 11px/1.2 system-ui;color:#475569}
.lp-badge i{width:8px;height:8px;border-radius:50%;display:inline-block}
.lp-loc{font:600 11.5px/1.2 system-ui;color:#475569;background:#f1f5f9;padding:2px 8px;border-radius:999px}
.lp-card blockquote{margin:0;font:400 15.5px/1.62 Georgia,'Times New Roman',serif;color:#111827}
.lp-note{margin-top:10px;padding:8px 11px;border-radius:8px;background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;font-size:13.5px}
.lp-flow-card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px 24px}
.lp-flow-p{margin:0 0 14px;font:400 16px/1.75 Georgia,'Times New Roman',serif;color:#111827;text-align:justify}
.lp-flow-p:last-child{margin-bottom:0}
.lp-empty{margin-top:24px;background:#fff;border:1px dashed #cbd5e1;border-radius:12px;padding:28px;text-align:center;color:#64748b}
.lp-footer{margin-top:36px;text-align:center;font-size:12px;color:#64748b}
.is-hidden{display:none!important}
@media(max-width:640px){.lp-hero{flex-direction:column;align-items:flex-start;padding:18px}.lp-cover{width:96px;flex-basis:auto}}
@media print{body{background:#fff}.lp-toolbar,.lp-print{display:none!important}.lp-wrap{max-width:none;padding:0}.lp-card,.lp-flow-card,.lp-hero{break-inside:avoid}}
</style>
</head>
<body>
<main class="lp-wrap">
  <header class="lp-hero">
    ${coverHtml}
    <div class="lp-hero-body">
      <div class="lp-tags">
        <span class="lp-tag">${escHtml((book.format || 'pdf').toUpperCase())}</span>
        ${book.completed ? '<span class="lp-tag is-done">✓ Concluído</span>' : ''}
        <span class="lp-tag">Resumo local sem IA</span>
      </div>
      <h1>${escHtml(title)}</h1>
      ${author ? `<p class="lp-author">${escHtml(author)}</p>` : ''}
      <div class="lp-stats">
        <div class="lp-stat"><strong>${stats.highlightCount}</strong><span>Destaques</span></div>
        <div class="lp-stat"><strong>${stats.noteCount}</strong><span>Notas</span></div>
        <div class="lp-stat"><strong>${stats.pagesCovered}</strong><span>${escHtml(unitLabel)}</span></div>
      </div>
      ${barSegments ? `<div class="lp-bar" aria-label="Distribuição por cor">${barSegments}</div>` : ''}
    </div>
  </header>
  <div class="lp-toolbar">
    <input class="lp-search" id="lpSearch" type="search" placeholder="Filtrar palavras no resumo...">
    <div class="lp-chips" id="lpChips">${filterBtns}</div>
    <button type="button" class="lp-print" id="lpPrintBtn">Imprimir / PDF</button>
  </div>
  ${tocHtml}
  <div id="lpContent">${sectionsHtml}</div>
  <div class="lp-empty is-hidden" id="lpNoMatch">Nenhum trecho encontrado para este filtro.</div>
  <footer class="lp-footer">BookOS · Resumo gerado localmente sem uso de IA</footer>
</main>
<script>
(function(){
  var qEl = document.getElementById('lpSearch');
  var chips = Array.prototype.slice.call(document.querySelectorAll('#lpChips .lp-chip'));
  var printBtn = document.getElementById('lpPrintBtn');
  var noMatch = document.getElementById('lpNoMatch');
  var activeColor = 'all';
  function applyFilters(){
    var q = (qEl && qEl.value || '').trim().toLowerCase();
    var sections = Array.prototype.slice.call(document.querySelectorAll('.lp-section'));
    var visibleTotal = 0;
    sections.forEach(function(sec){
      var items = Array.prototype.slice.call(sec.querySelectorAll('.lp-item'));
      var visibleInSec = 0;
      items.forEach(function(it){
        var c = it.getAttribute('data-color') || '';
        var hasNote = it.getAttribute('data-note') === '1';
        var colorOk = activeColor === 'all' || (activeColor === 'note' ? hasNote : (c === activeColor || c === 'all'));
        var textOk = !q || (it.textContent || '').toLowerCase().indexOf(q) !== -1;
        var show = colorOk && textOk;
        it.classList.toggle('is-hidden', !show);
        if (show) { visibleInSec++; visibleTotal++; }
      });
      sec.classList.toggle('is-hidden', visibleInSec === 0);
    });
    if (noMatch) noMatch.classList.toggle('is-hidden', visibleTotal > 0 || !sections.length);
  }
  if (qEl) qEl.addEventListener('input', applyFilters);
  chips.forEach(function(btn){
    btn.addEventListener('click', function(){
      activeColor = btn.getAttribute('data-filter') || 'all';
      chips.forEach(function(b){ b.classList.toggle('is-on', b === btn); });
      applyFilters();
    });
  });
  if (printBtn) printBtn.addEventListener('click', function(){ window.print(); });
})();
</script>
</body>
</html>`;
  }

  function buildBookSummary(extracted, options) {
    const opts = Object.assign({
      colorFilter: 'all',
      groupBy: 'chapter',
      format: 'markdown',
      includePages: true,
      includeNotes: true,
      includeBookmarks: false,
      dedupe: true
    }, options || {});

    const baseItems = opts.dedupe ? (extracted.items || []) : (extracted.rawItems || extracted.items || []);
    const isEpub = extracted.book?.format === 'epub';
    const isMd = opts.format !== 'txt' && opts.format !== 'text';

    const filtered = baseItems.filter(it => {
      if (it.kind === 'bookmark' && !opts.includeBookmarks) return false;
      if (it.kind === 'note' && !opts.includeNotes) return false;
      if (opts.colorFilter === 'all') return true;
      if (opts.colorFilter === 'notes') return it.kind === 'note' || !!it.note;
      return it.kind === 'highlight' && it.colorKey === opts.colorFilter;
    });

    const highlightCount = filtered.filter(x => x.kind === 'highlight').length;
    const noteCount = filtered.filter(x => x.kind === 'note' || !!x.note).length;
    const pagesSet = new Set(filtered.map(x => x.page).filter(Boolean));
    const colorCounts = computeColorCounts(baseItems, opts.includeBookmarks);
    const groups = groupFilteredItems(extracted, filtered, opts);

    const lines = [];
    const title = extracted.book?.title || 'Livro';
    const author = extracted.book?.author || '';

    if (isMd) {
      lines.push('# Resumo das marcações — ' + title);
      if (author) lines.push('**Autor:** ' + author);
      lines.push('**Estatísticas:** ' + highlightCount + ' destaque(s)' +
        (noteCount ? ' · ' + noteCount + ' nota(s)' : '') +
        (pagesSet.size ? ' · ' + pagesSet.size + (isEpub ? ' seção(ões)' : ' página(s)') : ''));
      lines.push('');
      lines.push('---');
      lines.push('');
    } else {
      lines.push('RESUMO DAS MARCAÇÕES — ' + title.toUpperCase());
      if (author) lines.push('Autor: ' + author);
      lines.push('Estatísticas: ' + highlightCount + ' destaque(s)' +
        (noteCount ? ' | ' + noteCount + ' nota(s)' : '') +
        (pagesSet.size ? ' | ' + pagesSet.size + (isEpub ? ' seção(ões)' : ' página(s)') : ''));
      lines.push('='.repeat(Math.min(72, Math.max(24, title.length + 24))));
      lines.push('');
    }

    function pushItemBullet(it) {
      const loc = formatLocationLabel(it, isEpub, opts.includePages);
      const locSuffix = loc ? ' (' + loc + ')' : '';
      if (it.kind === 'note') {
        if (isMd) lines.push('- **[Nota' + (loc ? ' · ' + loc : '') + ']** ' + it.text);
        else lines.push('* [Nota' + (loc ? ' - ' + loc : '') + '] ' + it.text);
        return;
      }
      if (it.kind === 'bookmark') {
        lines.push((isMd ? '- ' : '* ') + '[Marcador] ' + it.text);
        return;
      }
      if (isMd) {
        lines.push('- ' + it.text + (locSuffix ? ' *' + locSuffix.trim() + '*' : ''));
        if (opts.includeNotes && it.note) lines.push('  > **Nota:** ' + it.note);
      } else {
        lines.push('* ' + it.text + locSuffix);
        if (opts.includeNotes && it.note) lines.push('  Nota: ' + it.note);
      }
    }

    if (!filtered.length) {
      lines.push('Nenhuma marcação corresponde aos filtros selecionados.');
    } else if (opts.groupBy === 'flow') {
      for (const g of groups) {
        if (g.showHeadingInText) {
          if (isMd) lines.push('## ' + g.title);
          else lines.push(g.title.toUpperCase());
          lines.push('');
        }
        const blocks = buildFlowBlocks(g.items, isEpub, opts.includePages, opts.includeNotes);
        for (const blk of blocks) {
          if (blk.kind === 'note') {
            lines.push((isMd ? '> **Nota' : '[Nota') + (blk.loc ? ' (' + blk.loc + ')' : '') + (isMd ? ':** ' : ']: ') + blk.text);
            lines.push('');
          } else {
            lines.push(blk.parts.map(pt => pt.sentence).join(' '));
            lines.push('');
          }
        }
      }
    } else {
      for (const g of groups) {
        if (isMd) lines.push('## ' + g.title);
        else lines.push('[' + g.title + ']');
        for (const it of g.items) pushItemBullet(it);
        lines.push('');
      }
    }

    const html = opts.format === 'html'
      ? buildLandingPageHtml(extracted, filtered, groups, { highlightCount, noteCount, pagesCovered: pagesSet.size, colorCounts }, opts)
      : '';

    return {
      text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n',
      html,
      itemCount: filtered.length,
      highlightCount,
      noteCount,
      pagesCovered: pagesSet.size,
      colorCounts
    };
  }

  function slugFileName(title, format) {
    const base = String(title || 'livro')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'livro';
    const ext = format === 'html' ? 'html' : ((format === 'txt' || format === 'text') ? 'txt' : 'md');
    return 'resumo-' + base + '.' + ext;
  }

  let modalEl = null;

  function closeSummaryModal() {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
    }
  }

  async function copySummaryText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        if (typeof root.showToast === 'function') root.showToast('Resumo copiado para a área de transferência.', 'success', 2600);
        return true;
      }
    } catch {}
    const ta = modalEl?.querySelector('#summaryPreview');
    if (ta) {
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      if (ok && typeof root.showToast === 'function') {
        root.showToast('Resumo copiado para a área de transferência.', 'success', 2600);
        return true;
      }
    }
    if (typeof root.showToast === 'function') root.showToast('Não foi possível copiar automaticamente. Use Ctrl+C no campo de texto.', 'error', 3600);
    return false;
  }

  async function exportSummaryFile(built, title, format) {
    const isHtml = format === 'html';
    const content = isHtml ? (built.html || '') : (built.text || '');
    const defaultFileName = slugFileName(title, format);
    if (root.isElectron && typeof root.universalInvoke === 'function') {
      const res = await root.universalInvoke('save_summary_file', {
        content,
        defaultFileName,
        format
      });
      if (res && !res.canceled) {
        if (typeof root.showToast === 'function') root.showToast('Resumo salvo com sucesso.', 'success', 3000);
      }
      return;
    }
    const mime = isHtml
      ? 'text/html;charset=utf-8'
      : ((format === 'txt' || format === 'text') ? 'text/plain;charset=utf-8' : 'text/markdown;charset=utf-8');
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = defaultFileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    if (typeof root.showToast === 'function') root.showToast('Download do resumo iniciado.', 'success', 2600);
  }

  async function openSummaryInBrowser(html, title) {
    const defaultFileName = slugFileName(title, 'html');
    if (root.isElectron && typeof root.universalInvoke === 'function') {
      await root.universalInvoke('open_summary_html', { html, defaultFileName });
      if (typeof root.showToast === 'function') root.showToast('Landing Page aberta no navegador.', 'success', 2600);
      return;
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function openBookSummary(bookOrId) {
    const state = getAppState();
    const list = Array.isArray(state.books) ? state.books : [];
    const b = (bookOrId && typeof bookOrId === 'object')
      ? bookOrId
      : (bookOrId ? list.find(x => x.id === bookOrId) : state.active);
    if (!b) {
      if (typeof root.showToast === 'function') root.showToast('Selecione um livro primeiro.', 'info', 2500);
      return;
    }

    closeSummaryModal();
    const esc = typeof root.esc === 'function'
      ? root.esc
      : (s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])));

    modalEl = document.createElement('div');
    modalEl.className = 'summary-backdrop';
    modalEl.innerHTML = `
      <div class="summary-modal" role="dialog" aria-modal="true" aria-label="Resumo das marcações">
        <div class="summary-head">
          <div>
            <h2>Resumo das marcações</h2>
            <p class="summary-sub">${esc(b.title)}${b.author ? ' · ' + esc(b.author) : ''}</p>
          </div>
          <button type="button" class="summary-close" title="Fechar (Esc)" aria-label="Fechar">×</button>
        </div>
        <div class="summary-controls">
          <label>Organizar por
            <select id="sumGroup">
              <option value="chapter">Por capítulo / tópicos</option>
              <option value="page">Por página</option>
              <option value="color">Por cor</option>
              <option value="flow">Resumo corrido</option>
            </select>
          </label>
          <label>Formato
            <select id="sumFormat">
              <option value="markdown">Markdown (.md)</option>
              <option value="txt">Texto simples (.txt)</option>
              <option value="html">Landing Page (.html)</option>
            </select>
          </label>
          <label class="sum-check"><input id="sumPages" type="checkbox" checked> Páginas</label>
          <label class="sum-check"><input id="sumNotes" type="checkbox" checked> Notas</label>
          <label class="sum-check"><input id="sumDedupe" type="checkbox" checked> Sem duplicadas</label>
        </div>
        <div class="summary-colors" id="sumColors"></div>
        <div class="summary-stats" id="sumStats">Extraindo marcações localmente...</div>
        <textarea id="summaryPreview" readonly spellcheck="false" placeholder="Carregando marcações..."></textarea>
        <iframe id="summaryHtmlPreview" sandbox="allow-scripts" title="Prévia da Landing Page" hidden></iframe>
        <div class="summary-foot">
          <button type="button" id="sumOpenBrowserBtn" hidden>Abrir no navegador</button>
          <button type="button" id="sumCopyBtn" class="sum-primary" disabled>Copiar resumo</button>
          <button type="button" id="sumExportBtn" disabled>Salvar arquivo (.md)</button>
        </div>
      </div>`;

    document.body.append(modalEl);

    const onKeyDown = e => {
      if (e.key === 'Escape') {
        closeSummaryModal();
        document.removeEventListener('keydown', onKeyDown);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    const destroyModal = () => {
      document.removeEventListener('keydown', onKeyDown);
      closeSummaryModal();
    };
    modalEl.querySelector('.summary-close').onclick = destroyModal;
    modalEl.addEventListener('click', e => {
      if (e.target === modalEl) destroyModal();
    });

    const modalCard = modalEl.querySelector('.summary-modal');
    const statsEl = modalEl.querySelector('#sumStats');
    const previewEl = modalEl.querySelector('#summaryPreview');
    const htmlFrameEl = modalEl.querySelector('#summaryHtmlPreview');
    const colorsEl = modalEl.querySelector('#sumColors');
    const openBrowserBtn = modalEl.querySelector('#sumOpenBrowserBtn');
    const copyBtn = modalEl.querySelector('#sumCopyBtn');
    const exportBtn = modalEl.querySelector('#sumExportBtn');
    const groupSel = modalEl.querySelector('#sumGroup');
    const formatSel = modalEl.querySelector('#sumFormat');
    const pagesChk = modalEl.querySelector('#sumPages');
    const notesChk = modalEl.querySelector('#sumNotes');
    const dedupeChk = modalEl.querySelector('#sumDedupe');

    let colorFilter = 'all';
    let extracted = null;
    let currentBuilt = null;

    function renderColorButtons(counts) {
      const defs = [
        { key: 'all', label: 'Todas', dot: '' },
        { key: 'yellow', label: 'Amarelo', dot: '#ffdf35' },
        { key: 'green', label: 'Verde', dot: '#65dc78' },
        { key: 'blue', label: 'Azul', dot: '#55aaff' },
        { key: 'red', label: 'Vermelho', dot: '#ff5757' },
        { key: 'notes', label: 'Com notas', dot: '#a78bfa' }
      ];
      colorsEl.replaceChildren();
      for (const d of defs) {
        const count = counts[d.key] || 0;
        if (d.key !== 'all' && count === 0) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sum-chip' + (colorFilter === d.key ? ' is-on' : '');
        btn.innerHTML = (d.dot ? `<i style="background:${d.dot}"></i>` : '') + `${esc(d.label)} <span>${count}</span>`;
        btn.onclick = () => {
          colorFilter = d.key;
          refreshSummary();
        };
        colorsEl.append(btn);
      }
    }

    function refreshSummary() {
      if (!extracted) return;
      const fmt = formatSel.value;
      const isHtml = fmt === 'html';
      currentBuilt = buildBookSummary(extracted, {
        colorFilter,
        groupBy: groupSel.value,
        format: fmt,
        includePages: pagesChk.checked,
        includeNotes: notesChk.checked,
        dedupe: dedupeChk.checked
      });
      renderColorButtons(currentBuilt.colorCounts);
      previewEl.value = currentBuilt.text;
      previewEl.hidden = isHtml;
      htmlFrameEl.hidden = !isHtml;
      modalCard.classList.toggle('is-landing', isHtml);
      if (isHtml) {
        htmlFrameEl.srcdoc = currentBuilt.html || '';
      } else {
        htmlFrameEl.removeAttribute('srcdoc');
      }
      const hasContent = currentBuilt.itemCount > 0;
      copyBtn.disabled = !hasContent;
      exportBtn.disabled = !hasContent;
      openBrowserBtn.hidden = !isHtml;
      openBrowserBtn.disabled = !hasContent;
      exportBtn.textContent = isHtml
        ? 'Salvar Landing Page (.html)'
        : (fmt === 'txt' ? 'Salvar arquivo (.txt)' : 'Salvar arquivo (.md)');
      statsEl.textContent = hasContent
        ? `${currentBuilt.highlightCount} destaque(s) · ${currentBuilt.noteCount} nota(s) · ${currentBuilt.pagesCovered} ${extracted.book.format === 'epub' ? 'seção(ões)' : 'página(s)'}`
        : 'Nenhuma marcação encontrada neste livro ainda.';
    }

    groupSel.onchange = refreshSummary;
    formatSel.onchange = refreshSummary;
    pagesChk.onchange = refreshSummary;
    notesChk.onchange = refreshSummary;
    dedupeChk.onchange = refreshSummary;
    openBrowserBtn.onclick = () => currentBuilt?.html && openSummaryInBrowser(currentBuilt.html, b.title).catch(e => {
      if (typeof root.error === 'function') root.error(e);
    });
    copyBtn.onclick = () => currentBuilt && copySummaryText(currentBuilt.text);
    exportBtn.onclick = () => currentBuilt && exportSummaryFile(currentBuilt, b.title, formatSel.value).catch(e => {
      if (typeof root.error === 'function') root.error(e);
    });

    try {
      extracted = await extractBookAnnotations(b, {
        onProgress: (done, total) => {
          if (modalEl) statsEl.textContent = `Lendo marcações do arquivo (${done}/${total})...`;
        }
      });
      if (!modalEl) return;
      refreshSummary();
    } catch (e) {
      if (modalEl) {
        statsEl.textContent = 'Erro ao extrair marcações: ' + (e?.message || e);
      }
    }
  }

  const api = {
    classifyColor,
    cleanHighlightText,
    joinPdfTextItems,
    repairSnippetFromPage,
    extractTextForAnnotation,
    repairPdfHighlights,
    normalizeForCompare,
    dedupeItems,
    extractPdfOutline,
    extractBookAnnotations,
    buildBookSummary,
    buildLandingPageHtml,
    slugFileName,
    openBookSummary,
    closeSummaryModal
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.BookOSSummary = api;
    window.openBookSummary = openBookSummary;
  }
})(typeof window !== 'undefined' ? window : globalThis);
