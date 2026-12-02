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
        const dup = out.some(x => x.kind === 'note' && x.source === item.source && x.page === item.page && normalizeForCompare(x.text) === norm && normalizeForCompare(x.quote) === normalizeForCompare(item.quote));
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

  function attachQuotedNotes(items) {
    const marks = new Map();
    const markKey = (page, text) => page + ':' + normalizeForCompare(text).normalize('NFC');
    for (const item of items) {
      if (item.kind !== 'highlight') continue;
      const key = markKey(item.page, item.text);
      if (marks.has(key)) marks.set(key, null);
      else marks.set(key, item);
    }

    const result = [];
    for (const item of items) {
      const quote = item.kind === 'note' ? cleanHighlightText(item.quote, false) : '';
      if (!quote) {
        result.push(item);
        continue;
      }

      const key = markKey(item.page, quote);
      const mark = marks.get(key);
      if (mark) {
        if (!mark.note) mark.note = item.text;
        else if (!mark.note.split('\n\n').includes(item.text)) mark.note += '\n\n' + item.text;
        continue;
      }

      // Older quoted notes may have no separately saved highlight.
      const color = COLOR_META.yellow;
      const passage = {
        ...item,
        kind: 'highlight',
        source: 'quoted-note',
        color: color.hex,
        colorKey: color.key,
        colorLabel: color.label,
        text: quote,
        rawText: item.quote,
        quote: '',
        note: item.text
      };
      marks.set(key, passage);
      result.push(passage);
    }
    return result;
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
    const finalize = () => {
      const deduped = dedupeItems(rawItems);
      if (!opts.linkQuotedNotes) return buildExtractedResult(b, deduped, rawItems, outline);
      const link = items => attachQuotedNotes(items.map(item => ({ ...item })));
      return buildExtractedResult(b, dedupeItems(link(deduped)), link(rawItems), outline);
    };
    function addSavedPages() {
      for (const savedPage of b.marks || []) {
        const page = Number(savedPage);
        if (!Number.isInteger(page) || page < 1) continue;
        const unit = b.format === 'epub' ? 'Seção' : 'Página';
        rawItems.push({
          id: 'bm-' + order,
          kind: 'bookmark',
          source: 'bookmark',
          page,
          y: 1.08,
          color: '#79b9ff',
          colorKey: 'other',
          colorLabel: 'Marcador',
          text: unit + ' salva como referência (' + page + ')',
          rawText: '',
          note: '',
          _order: order++
        });
      }
    }
    function addPersonal(){for(const n of b.personalSummaries||[]){if(!n.text?.trim())continue;rawItems.push({id:'personal-'+order,kind:'note',source:'personal-summary',page:Number(n.page)||1,y:1.06,color:COLOR_META.note.hex,colorKey:'note',colorLabel:'Resumo pessoal',text:n.text,rawText:n.text,note:'',sectionTitle:n.title,sectionPage:Number(n.page)||1,_order:order++});}}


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
          quote: n.quote || '',
          note: '',
          _order: order++
        });
      }

      addPersonal();
      addSavedPages();
      rawItems.sort((a, c) => compareItems(a, c, cfiCompare));
      return finalize();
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
        quote: n.quote || '',
        note: '',
        _order: order++
      });
    }

    addSavedPages();
    addPersonal();
    rawItems.sort((a, c) => compareItems(a, c, null));
    for (const it of rawItems) {
      if(it.source === "personal-summary") continue;
      const sec = findSectionForPage(outline, it.page);
      it.sectionTitle = sec ? sec.title : '';
      it.sectionPage = sec ? sec.page : 0;
    }

    return finalize();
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
      if (it.kind === 'bookmark') {
        flushPara();
        blocks.push({ kind: 'para', parts: [{ sentence: it.text + '.', item: it }] });
        lastPage = it.page;
        continue;
      }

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

  const STOPWORDS = new Set([
    'a','o','as','os','um','uma','uns','umas','de','do','da','dos','das','em','no','na','nos','nas',
    'por','pelo','pela','pelos','pelas','para','com','sem','sob','sobre','entre','ate','até','apos','após',
    'e','ou','mas','porem','porém','contudo','todavia','entanto','porque','pois','como','quando','onde',
    'que','quem','qual','quais','cujo','cuja','se','caso','embora','conforme','segundo','enquanto',
    'nao','não','sim','ja','já','mais','menos','muito','muita','muitos','muitas','pouco','pouca','bem','mal',
    'tambem','também','ainda','sempre','nunca','tudo','nada','todo','toda','todos','todas','outro','outra',
    'outros','outras','mesmo','mesma','proprio','próprio','propria','própria','tal','tais','cada','algum',
    'alguma','alguns','algumas','nenhum','nenhuma','certo','certa','esse','essa','esses','essas','este',
    'esta','estes','estas','isso','isto','aquilo','aquele','aquela','aqueles','aquelas','ele','ela','eles',
    'elas','eu','tu','nos','nós','vos','vós','voce','você','voces','vocês','meu','minha','meus','minhas',
    'seu','sua','seus','suas','nosso','nossa','nossos','nossas','deles','delas','dele','dela','lhe','lhes',
    'ser','sao','são','eh','é','foi','era','eram','seja','sejam','seria','sera','será','for','forem','fosse',
    'estar','esta','está','estao','estão','estava','estavam','esteve','ter','tem','têm','tinha','tinham',
    'teve','haver','ha','há','havia','fazer','faz','fez','pode','podem','podia','poder','vai','vao','vão',
    'foi','sido','endo','ando','indo','ao','aos','à','às','num','numa','nuns','numas','dum','duma',
    'the','and','for','that','with','this','from','are','was','were','have','has','had','not','but','you',
    'can','could','would','should','will','all','when','what','where','which','who','whom','how','your',
    'their','there','these','those','about','more','most','into','only','also','then','than','some','such'
  ]);

  function cleanFootnoteArtifacts(text) {
    return String(text || '')
      .replace(/([.!?…]["”’')\]]?)\d{1,3}(?=\s|$)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function polishSummaryExcerpt(text) {
    let s = cleanFootnoteArtifacts(text);
    if (!s) return '';
    // Trim dangling trailing connector word when cut mid-clause without terminal punctuation
    if (!/[.!?…]["”’')\]]*$/.test(s)) {
      s = s.replace(/[,;:\-—–]+$/, '').trim();
      s = s.replace(/\s+\b(?:a|o|e|de|da|do|em|no|na|para|com|que|um|uma|uns|umas|por|como|se|é|ao|à)$/i, '').trim();
    }
    if (/^[a-záéíóúâêôãõç]/.test(s)) {
      s = s.charAt(0).toUpperCase() + s.slice(1);
    }
    return s;
  }

  function tokenizeContentWords(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  }

  function buildTermFreq(items) {
    const tf = new Map();
    for (const it of items) {
      const words = tokenizeContentWords(it.text + ' ' + (it.note || ''));
      const unique = new Set(words);
      for (const w of unique) tf.set(w, (tf.get(w) || 0) + 1);
    }
    return tf;
  }

  function extractTopKeywords(items, limit) {
    const maxItems = limit || 7;
    const unigramCount = new Map();
    const bigramCount = new Map();
    const bigramDisplay = new Map();
    const unigramDisplay = new Map();

    for (const it of items) {
      const rawTokens = String(it.text || '')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
      const docSeenUni = new Set();
      const docSeenBi = new Set();
      let prevNorm = '';
      let prevRaw = '';

      for (const raw of rawTokens) {
        const norm = raw.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
        const valid = norm.length >= 4 && !STOPWORDS.has(norm) && !/^\d+$/.test(norm);
        if (valid) {
          if (!docSeenUni.has(norm)) {
            unigramCount.set(norm, (unigramCount.get(norm) || 0) + 1);
            if (!unigramDisplay.has(norm)) unigramDisplay.set(norm, raw.toLowerCase());
            docSeenUni.add(norm);
          }
          if (prevNorm) {
            const bi = prevNorm + ' ' + norm;
            if (!docSeenBi.has(bi)) {
              bigramCount.set(bi, (bigramCount.get(bi) || 0) + 1);
              if (!bigramDisplay.has(bi)) bigramDisplay.set(bi, prevRaw.toLowerCase() + ' ' + raw.toLowerCase());
              docSeenBi.add(bi);
            }
          }
          prevNorm = norm;
          prevRaw = raw;
        } else {
          prevNorm = '';
          prevRaw = '';
        }
      }
    }

    const candidates = [];
    for (const [bi, count] of bigramCount.entries()) {
      if (count >= 2) {
        candidates.push({ key: bi, label: bigramDisplay.get(bi) || bi, score: count * 2.4, words: bi.split(' ') });
      }
    }
    for (const [uni, count] of unigramCount.entries()) {
      if (count >= 2) {
        candidates.push({ key: uni, label: unigramDisplay.get(uni) || uni, score: count, words: [uni] });
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    const chosen = [];
    const coveredWords = new Set();
    for (const c of candidates) {
      if (c.words.every(w => coveredWords.has(w))) continue;
      const cap = c.label.charAt(0).toUpperCase() + c.label.slice(1);
      chosen.push({ label: cap, count: Math.round(c.score / (c.words.length > 1 ? 2.4 : 1)) });
      for (const w of c.words) coveredWords.add(w);
      if (chosen.length >= maxItems) break;
    }
    return chosen;
  }

  function scoreItemSalience(item, tf) {
    const clean = cleanFootnoteArtifacts(item.text);
    let score = 0;

    if (item.kind === 'note' || item.note) score += 45;
    if (item.kind === 'highlight' && item.colorKey !== 'yellow') score += 16;

    const startsComplete = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ"“‘(\d]/.test(clean);
    const endsComplete = /[.!?…]["”’')\]]*$/.test(clean);
    const danglingEnd = /(?:[,;:\-—–]|\b(?:a|o|e|de|da|do|em|no|na|para|com|que|um|uma|por|como|se|é))$/i.test(clean);

    if (startsComplete && endsComplete) score += 26;
    else if (startsComplete) score += 8;
    else score -= 8;
    if (endsComplete) score += 12;
    else score -= 12;
    if (danglingEnd) score -= 18;

    const len = clean.length;
    if (len < 26) score -= 18;
    else if (len >= 55 && len <= 260) score += 14;
    else if (len > 260 && len <= 450) score += 6;

    if (/\b(?:segredo|significa|porque|portanto|descobri|teoria|conceito|princípio|chave|habilidade|permite|essencial|importante|efeito|lei|verdade|funciona|capacidade|conclusão|explica)\b/i.test(clean)) {
      score += 12;
    }

    const words = tokenizeContentWords(clean);
    let kwSum = 0;
    for (const w of new Set(words)) kwSum += Math.min(8, tf.get(w) || 1);
    score += kwSum / Math.sqrt(words.length + 2);

    return score;
  }

  function wordOverlapRatio(aWords, bWords) {
    if (!aWords.size || !bWords.size) return 0;
    let common = 0;
    for (const w of aWords) if (bWords.has(w)) common++;
    return common / Math.min(aWords.size, bWords.size);
  }

  function selectEssentialIndices(list, tf, targetRatio) {
    const n = list.length;
    if (n <= 2) return new Set(list.map((_, i) => i));

    const ratio = targetRatio || 0.4;
    const maxPick = Math.max(2, Math.min(5, Math.ceil(n * ratio)));
    const scored = list.map((item, idx) => ({
      idx,
      item,
      score: scoreItemSalience(item, tf),
      words: new Set(tokenizeContentWords(item.text))
    })).sort((a, b) => b.score - a.score);

    const chosen = new Set();
    const chosenWordSets = [];

    for (const cand of scored) {
      if (cand.item.kind === 'note' || cand.item.note) {
        chosen.add(cand.idx);
        chosenWordSets.push(cand.words);
      }
    }

    for (const cand of scored) {
      if (chosen.size >= maxPick) break;
      if (chosen.has(cand.idx)) continue;
      if (cand.score < -5 && chosen.size >= 1) continue;
      const redundant = chosenWordSets.some(ws => wordOverlapRatio(cand.words, ws) > 0.62);
      if (redundant && chosen.size >= 2) continue;
      chosen.add(cand.idx);
      chosenWordSets.push(cand.words);
    }

    if (!chosen.size && scored.length) chosen.add(scored[0].idx);
    return chosen;
  }

  function selectGlobalTakeaways(groups, tf, limit) {
    const maxPick = limit || 5;
    const pool = [];
    for (const g of groups) {
      let bestInGroup = null;
      for (const it of g.items) {
        if (it.kind === 'bookmark') continue;
        const clean = cleanFootnoteArtifacts(it.text);
        if (clean.length < 36 && !it.note) continue;
        const s = scoreItemSalience(it, tf);
        if (!bestInGroup || s > bestInGroup.score) {
          bestInGroup = { item: it, groupTitle: g.title, score: s, words: new Set(tokenizeContentWords(clean)) };
        }
      }
      if (bestInGroup) pool.push(bestInGroup);
    }
    pool.sort((a, b) => b.score - a.score);

    const out = [];
    for (const cand of pool) {
      if (out.some(x => wordOverlapRatio(cand.words, x.words) > 0.55)) continue;
      out.push(cand);
      if (out.length >= maxPick) break;
    }
    out.sort((a, b) => (a.item.page - b.item.page) || (a.item._order - b.item._order));
    return out;
  }

  function buildChapterSynthesis(list, tf, includePages, isEpub) {
    const candidates = list
      .filter(it => it.kind === 'highlight')
      .map(it => ({
        item: it,
        clean: cleanFootnoteArtifacts(it.text),
        score: scoreItemSalience(it, tf),
        words: new Set(tokenizeContentWords(it.text))
      }))
      .filter(c => c.clean.length >= 28)
      .sort((a, b) => b.score - a.score);

    if (!candidates.length) return '';
    const picked = [candidates[0]];
    if (candidates.length > 1 && candidates[0].clean.length < 180) {
      for (let i = 1; i < candidates.length; i++) {
        if (wordOverlapRatio(candidates[0].words, candidates[i].words) < 0.45) {
          picked.push(candidates[i]);
          break;
        }
      }
    }
    picked.sort((a, b) => (a.item.page - b.item.page) || (a.item._order - b.item._order));

    return picked.map(p => {
      let s = polishSummaryExcerpt(p.clean);
      if (!/[.!?…]["”’')\]]*$/.test(s)) s += '.';
      const loc = formatLocationLabel(p.item, isEpub, includePages);
      return loc ? `${s} (${loc})` : s;
    }).join(' ');
  }

  function buildLandingPageHtml(extracted, filtered, groups, stats, opts) {
    const book = extracted.book || {};
    const title = book.title || 'Livro';
    const author = book.author || '';
    const isEpub = book.format === 'epub';
    const unitLabel = isEpub ? 'Seções' : 'Páginas';
    const isEssentialDefault = opts.level !== 'full';

    const colorDisplay = {
      yellow: { label: 'Amarelo', stroke: '#eab308', tint: '#fefce8' },
      green: { label: 'Verde', stroke: '#16a34a', tint: '#f0fdf4' },
      blue: { label: 'Azul', stroke: '#2563eb', tint: '#eff6ff' },
      red: { label: 'Vermelho', stroke: '#dc2626', tint: '#fef2f2' },
      other: { label: 'Outros', stroke: '#a16207', tint: '#fafaf9' },
      note: { label: 'Notas', stroke: '#7c3aed', tint: '#f5f3ff' }
    };

    const tf = buildTermFreq(filtered);
    const keywords = extractTopKeywords(filtered, 7);
    const takeaways = selectGlobalTakeaways(groups, tf, 5);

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
      { key: 'green', label: 'Verde', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'green').length, dot: '#16a34a' },
      { key: 'blue', label: 'Azul', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'blue').length, dot: '#2563eb' },
      { key: 'red', label: 'Vermelho', count: filtered.filter(x => x.kind === 'highlight' && x.colorKey === 'red').length, dot: '#dc2626' },
      { key: 'note', label: 'Notas', count: filtered.filter(x => x.kind === 'note' || !!x.note).length, dot: '#7c3aed' }
    ].filter(b => b.key === 'all' || b.count > 0)
      .map(b => `<button type="button" class="lp-chip${b.key === 'all' ? ' is-on' : ''}" data-filter="${escHtml(b.key)}">${b.dot ? `<i style="background:${b.dot}"></i>` : ''}${escHtml(b.label)} <span>${b.count}</span></button>`)
      .join('');

    let essentialTotalCount = 0;
    const enrichedGroups = groups.map((g, idx) => {
      const essentialSet = selectEssentialIndices(g.items, tf, 0.38);
      essentialTotalCount += essentialSet.size;
      const synthesis = opts.groupBy !== 'flow' ? buildChapterSynthesis(g.items, tf, opts.includePages, isEpub) : '';
      return {
        idx,
        num: String(idx + 1).padStart(2, '0'),
        title: g.title,
        items: g.items,
        essentialSet,
        synthesis
      };
    });

    const sidebarNavHtml = enrichedGroups.length > 1
      ? `<div class="lp-nav-block">
          <div class="lp-side-label">Capítulos & Seções</div>
          <nav class="lp-toc-nav" aria-label="Sumário">
            ${enrichedGroups.map(g => `<button type="button" data-section="sec-${g.idx}" class="lp-toc-link"><span class="lp-num">${g.num}</span><span class="lp-toc-txt">${escHtml(g.title)}</span><span class="lp-toc-cnt">${g.essentialSet.size}/${g.items.length}</span></button>`).join('')}
          </nav>
        </div>`
      : '';

    const takeawaysHtml = takeaways.length > 1
      ? `<section class="lp-executive" id="sec-exec">
          <div class="lp-exec-head">
            <span class="lp-exec-eyebrow">Síntese executiva</span>
            <h2>Ideias centrais do livro</h2>
          </div>
          <ol class="lp-exec-list">
            ${takeaways.map(tk => {
              const loc = formatLocationLabel(tk.item, isEpub, opts.includePages);
              return `<li>
                <div class="lp-exec-text">${escHtml(polishSummaryExcerpt(tk.item.text))}</div>
                <div class="lp-exec-meta">${escHtml(tk.groupTitle)}${loc ? ' · ' + escHtml(loc) : ''}</div>
              </li>`;
            }).join('')}
          </ol>
        </section>`
      : '';

    const sectionsHtml = !filtered.length
      ? '<div class="lp-empty">Nenhuma marcação corresponde aos filtros selecionados.</div>'
      : enrichedGroups.map(g => {
          let bodyHtml = '';
          if (opts.groupBy === 'flow') {
            const blocks = buildFlowBlocks(g.items, isEpub, opts.includePages, opts.includeNotes);
            bodyHtml = '<div class="lp-flow-card">' + blocks.map(blk => {
              if (blk.kind === 'note') {
                const cKey = blk.item.kind === 'note' ? 'note' : blk.item.colorKey;
                return `<div class="lp-note lp-item" data-color="${escHtml(cKey)}" data-note="1" data-ess="1"><strong>Nota${blk.loc ? ' · ' + escHtml(blk.loc) : ''}:</strong> ${escHtml(blk.text)}</div>`;
              }
              return `<p class="lp-flow-p lp-item" data-color="all" data-ess="1">${blk.parts.map(pt => `<span class="lp-inline" data-color="${escHtml(pt.item.colorKey)}">${escHtml(cleanFootnoteArtifacts(pt.sentence))}</span>`).join(' ')}</p>`;
            }).join('') + '</div>';
          } else {
            const essentialItems = [];
            const extraItems = [];
            g.items.forEach((it, idx) => {
              const loc = formatLocationLabel(it, isEpub, opts.includePages);
              const cKey = it.kind === 'note' ? 'note' : (colorDisplay[it.colorKey] ? it.colorKey : 'other');
              const pal = colorDisplay[cKey] || colorDisplay.other;
              const isEss = g.essentialSet.has(idx);
              const noteHtml = opts.includeNotes && it.note
                ? `<div class="lp-note"><strong>Nota:</strong> ${escHtml(it.note)}</div>`
                : '';
              const displayTxt = isEss ? polishSummaryExcerpt(it.text) : cleanFootnoteArtifacts(it.text);
              const cardHtml = `<div class="lp-quote lp-item${isEss ? '' : ' is-extra'}" data-color="${escHtml(cKey)}" data-note="${it.kind === 'note' || it.note ? '1' : '0'}" data-ess="${isEss ? '1' : '0'}" style="--accent:${pal.stroke}">
                <div class="lp-quote-body">
                  <p>${escHtml(displayTxt)}</p>
                  ${noteHtml}
                </div>
                ${loc ? `<span class="lp-loc">${escHtml(loc)}</span>` : ''}
              </div>`;
              if (isEss) essentialItems.push(cardHtml);
              else extraItems.push(cardHtml);
            });

            const synthHtml = g.synthesis && g.items.length > 2
              ? `<div class="lp-ch-synth"><span>Em resumo</span><p>${escHtml(g.synthesis)}</p></div>`
              : '';

            const moreToggleHtml = extraItems.length
              ? `<div class="lp-more-wrap">
                  <button type="button" class="lp-more-btn" data-count="${extraItems.length}">+ Ver mais ${extraItems.length} ${extraItems.length === 1 ? 'trecho' : 'trechos'} deste capítulo</button>
                  <div class="lp-more-list is-collapsed">${extraItems.join('')}</div>
                </div>`
              : '';

            bodyHtml = `${synthHtml}<div class="lp-quote-sheet">${essentialItems.join('')}${moreToggleHtml}</div>`;
          }

          const countBadge = g.essentialSet.size < g.items.length
            ? `${g.essentialSet.size} essenciais · ${g.items.length} total`
            : `${g.items.length} ${g.items.length === 1 ? 'destaque' : 'destaques'}`;

          return `<section class="lp-section" id="sec-${g.idx}">
            <header class="lp-sec-head">
              <div class="lp-sec-title-row">
                <span class="lp-sec-num">${g.num}</span>
                <h2>${escHtml(g.title)}</h2>
              </div>
              <span class="lp-sec-count">${escHtml(countBadge)}</span>
            </header>
            ${bodyHtml}
          </section>`;
        }).join('');

    const safeCover = isSafeImageDataUrl(book.cover) ? book.cover.trim() : '';
    const coverHtml = safeCover
      ? `<div class="lp-cover"><img src="${escHtml(safeCover)}" alt="Capa de ${escHtml(title)}"></div>`
      : '';

    const keywordsHtml = keywords.length
      ? `<div class="lp-themes"><span>Temas-chave:</span>${keywords.map(k => `<button type="button" class="lp-theme-tag" data-kw="${escHtml(k.label)}">${escHtml(k.label)}</button>`).join('')}</div>`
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
.lp-shell{max-width:1140px;margin:0 auto;padding:24px 20px 56px;display:grid;grid-template-columns:265px minmax(0,1fr);gap:24px;align-items:start}
.lp-shell.no-side{grid-template-columns:minmax(0,1fr);max-width:860px}
.lp-side{position:sticky;top:16px;display:flex;flex-direction:column;gap:14px;max-height:calc(100vh - 32px)}
.lp-side-card{background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:14px}
.lp-side-label{font:700 11px/1.2 system-ui;text-transform:uppercase;letter-spacing:.06em;color:#64748b;margin-bottom:8px}
.lp-density{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#f1f5f9;padding:3px;border-radius:9px}
.lp-density button{border:0;background:transparent;color:#475569;font:600 12px/1.2 system-ui;padding:7px 8px;border-radius:7px;cursor:pointer}
.lp-density button.is-on{background:#ffffff;color:#0f172a;box-shadow:0 1px 3px rgba(15,23,42,.1)}
.lp-search{width:100%;height:34px;border:1px solid #cbd5e1;border-radius:8px;padding:0 10px;font:400 13px/1.2 system-ui;color:#0f172a;background:#fff;outline:none}
.lp-search:focus{border-color:#2563eb}
.lp-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:9px}
.lp-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid #e2e8f0;background:#f8fafc;color:#334155;border-radius:999px;padding:4px 9px;font:600 11.5px/1.1 system-ui;cursor:pointer}
.lp-chip:hover{border-color:#94a3b8;color:#0f172a}
.lp-chip.is-on{background:#0f172a;border-color:#0f172a;color:#fff}
.lp-chip i{width:7px;height:7px;border-radius:50%;display:inline-block}
.lp-chip span{opacity:.75;font-weight:500}
.lp-nav-block{background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:14px;overflow:hidden;display:flex;flex-direction:column;min-height:0}
.lp-toc-nav{display:flex;flex-direction:column;gap:3px;overflow-y:auto;max-height:46vh;padding-right:2px}
.lp-toc-link{width:100%;border:0;background:transparent;text-align:left;cursor:pointer;font-family:inherit;display:flex;align-items:center;gap:8px;text-decoration:none;color:#334155;padding:6px 7px;border-radius:8px;font-size:12.5px;line-height:1.3}
.lp-toc-link:hover{background:#f1f5f9;color:#0f172a}
.lp-num{flex:none;font:700 10.5px/1 system-ui;color:#64748b;background:#f1f5f9;padding:3px 6px;border-radius:6px}
.lp-toc-txt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lp-toc-cnt{flex:none;font-size:11px;color:#94a3b8}
.lp-print{width:100%;border:1px solid #cbd5e1;background:#ffffff;color:#0f172a;border-radius:10px;padding:9px 12px;font:600 12.5px/1.2 system-ui;cursor:pointer}
.lp-print:hover{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.lp-main{min-width:0;display:flex;flex-direction:column;gap:20px}
.lp-hero{background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:24px 26px;display:flex;gap:22px;align-items:center}
.lp-cover{flex:0 0 108px;width:108px;aspect-ratio:2/3;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;background:#f1f5f9;box-shadow:0 10px 24px rgba(15,23,42,.10)}
.lp-cover img{width:100%;height:100%;object-fit:cover;display:block}
.lp-hero-body{flex:1;min-width:0}
.lp-tags{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:9px}
.lp-tag{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font:600 11px/1.3 system-ui;background:#f1f5f9;color:#334155;border:1px solid #e2e8f0}
.lp-tag.is-done{background:#ecfdf5;color:#047857;border-color:#a7f3d0}
.lp-hero h1{margin:0;font:700 clamp(21px,2.8vw,28px)/1.2 Georgia,'Times New Roman',serif;color:#0f172a;letter-spacing:-.01em}
.lp-author{margin:4px 0 0;color:#475569;font-size:14.5px}
.lp-kpi-row{display:flex;flex-wrap:wrap;gap:18px;margin-top:14px;font-size:13px;color:#475569}
.lp-kpi-row strong{color:#0f172a;font-size:15px}
.lp-bar{display:flex;height:5px;border-radius:999px;overflow:hidden;background:#e2e8f0;margin-top:12px;gap:1px}
.lp-bar span{display:block;height:100%}
.lp-themes{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:13px}
.lp-themes>span{font:600 11.5px/1.2 system-ui;color:#64748b;margin-right:2px}
.lp-theme-tag{border:1px solid #dbeafe;background:#eff6ff;color:#1e40af;border-radius:999px;padding:3px 10px;font:600 11.5px/1.2 system-ui;cursor:pointer}
.lp-theme-tag:hover{background:#dbeafe}
.lp-executive{background:#ffffff;border:1px solid #cbd5e1;border-top:3px solid #0f172a;border-radius:14px;padding:20px 22px}
.lp-exec-eyebrow{display:inline-block;font:700 10.5px/1.2 system-ui;text-transform:uppercase;letter-spacing:.08em;color:#2563eb}
.lp-exec-head h2{margin:3px 0 14px;font:700 19px/1.25 Georgia,'Times New Roman',serif;color:#0f172a}
.lp-exec-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px;counter-reset:exec}
.lp-exec-list li{position:relative;padding-left:34px;counter-increment:exec}
.lp-exec-list li::before{content:counter(exec,decimal-leading-zero);position:absolute;left:0;top:2px;font:700 11px/1 system-ui;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;padding:4px 5px}
.lp-exec-text{font:400 15px/1.55 Georgia,'Times New Roman',serif;color:#0f172a}
.lp-exec-meta{margin-top:3px;font:500 11.5px/1.2 system-ui;color:#64748b}
.lp-section{display:flex;flex-direction:column;gap:10px}
.lp-sec-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:2px 2px 6px;border-bottom:1px solid #cbd5e1}
.lp-sec-title-row{display:flex;align-items:center;gap:10px;min-width:0}
.lp-sec-num{flex:none;font:700 11.5px/1 system-ui;color:#0f172a;background:#e2e8f0;padding:5px 8px;border-radius:7px}
.lp-sec-head h2{margin:0;font:700 17.5px/1.3 Georgia,'Times New Roman',serif;color:#0f172a}
.lp-sec-count{flex:none;font:600 11.5px/1.2 system-ui;color:#64748b;white-space:nowrap}
.lp-ch-synth{background:#f8fafc;border:1px solid #e2e8f0;border-left:3px solid #2563eb;border-radius:10px;padding:11px 14px}
.lp-ch-synth span{display:inline-block;font:700 10.5px/1.2 system-ui;text-transform:uppercase;letter-spacing:.06em;color:#2563eb;margin-bottom:3px}
.lp-ch-synth p{margin:0;font:400 14px/1.55 system-ui;color:#1e293b}
.lp-quote-sheet{background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden}
.lp-quote{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:13px 16px;border-left:4px solid var(--accent,#eab308);border-bottom:1px solid #f1f5f9}
.lp-quote:last-child{border-bottom:0}
.lp-quote-body{flex:1;min-width:0}
.lp-quote-body p{margin:0;font:400 15px/1.6 Georgia,'Times New Roman',serif;color:#111827}
.lp-loc{flex:none;margin-top:2px;font:600 11px/1.2 system-ui;color:#64748b;background:#f1f5f9;padding:3px 8px;border-radius:999px;white-space:nowrap}
.lp-note{margin-top:8px;padding:7px 10px;border-radius:8px;background:#f5f3ff;border:1px solid #ddd6fe;color:#4c1d95;font-size:13px}
.lp-more-wrap{border-top:1px solid #e2e8f0;background:#f8fafc}
.lp-more-btn{width:100%;border:0;background:transparent;color:#475569;padding:9px 14px;font:600 12px/1.2 system-ui;cursor:pointer;text-align:left}
.lp-more-btn:hover{color:#1d4ed8;background:#f1f5f9}
.lp-more-list.is-collapsed{display:none}
.lp-more-list .lp-quote{background:#ffffff}
.lp-flow-card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px 24px}
.lp-flow-p{margin:0 0 14px;font:400 15.5px/1.75 Georgia,'Times New Roman',serif;color:#111827;text-align:justify}
.lp-flow-p:last-child{margin-bottom:0}
.lp-empty{background:#fff;border:1px dashed #cbd5e1;border-radius:12px;padding:28px;text-align:center;color:#64748b}
.lp-footer{margin-top:8px;text-align:center;font-size:12px;color:#94a3b8}
.is-hidden{display:none!important}
@media(max-width:820px){.lp-shell{grid-template-columns:minmax(0,1fr);padding:16px 14px 40px}.lp-side{position:static;max-height:none}.lp-toc-nav{max-height:200px}.lp-hero{flex-direction:column;align-items:flex-start;padding:18px}.lp-cover{width:92px}}
@media print{body{background:#fff}.lp-side,.lp-more-btn,.lp-themes{display:none!important}.lp-more-list{display:block!important}.lp-shell{grid-template-columns:minmax(0,1fr);max-width:none;padding:0}.lp-hero,.lp-executive,.lp-quote{break-inside:avoid}}
</style>
</head>
<body>
<div class="lp-shell${enrichedGroups.length <= 1 ? ' no-side' : ''}">
  <aside class="lp-side">
    <div class="lp-side-card">
      <div class="lp-side-label">Modo de leitura</div>
      <div class="lp-density" id="lpDensity">
        <button type="button" data-mode="essential" class="${isEssentialDefault ? 'is-on' : ''}">Essencial (${essentialTotalCount})</button>
        <button type="button" data-mode="full" class="${!isEssentialDefault ? 'is-on' : ''}">Todas (${filtered.length})</button>
      </div>
      <div style="margin-top:10px">
        <input class="lp-search" id="lpSearch" type="search" placeholder="Buscar no resumo...">
      </div>
      <div class="lp-chips" id="lpChips">${filterBtns}</div>
    </div>
    ${sidebarNavHtml}
    <button type="button" class="lp-print" id="lpPrintBtn">Imprimir / Salvar PDF</button>
  </aside>
  <main class="lp-main">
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
        <div class="lp-kpi-row">
          <span><strong>${essentialTotalCount}</strong> pontos-chave (de ${stats.highlightCount})</span>
          ${stats.noteCount ? `<span><strong>${stats.noteCount}</strong> notas</span>` : ''}
          <span><strong>${stats.pagesCovered}</strong> ${escHtml(unitLabel.toLowerCase())}</span>
          ${enrichedGroups.length > 1 ? `<span><strong>${enrichedGroups.length}</strong> seções</span>` : ''}
        </div>
        ${barSegments ? `<div class="lp-bar" aria-label="Distribuição por cor">${barSegments}</div>` : ''}
        ${keywordsHtml}
      </div>
    </header>
    ${takeawaysHtml}
    <div id="lpContent" style="display:flex;flex-direction:column;gap:22px">${sectionsHtml}</div>
    <div class="lp-empty is-hidden" id="lpNoMatch">Nenhum trecho encontrado para este filtro.</div>
    <footer class="lp-footer">BookOS · Resumo estruturado localmente sem uso de IA</footer>
  </main>
</div>
<script>
(function(){
  var qEl = document.getElementById('lpSearch');
  var chips = Array.prototype.slice.call(document.querySelectorAll('#lpChips .lp-chip'));
  var densityBtns = Array.prototype.slice.call(document.querySelectorAll('#lpDensity button'));
  var moreBtns = Array.prototype.slice.call(document.querySelectorAll('.lp-more-btn'));
  var themeBtns = Array.prototype.slice.call(document.querySelectorAll('.lp-theme-tag'));
  var printBtn = document.getElementById('lpPrintBtn');
  var noMatch = document.getElementById('lpNoMatch');
  var execSec = document.getElementById('sec-exec');
  document.querySelectorAll('.lp-toc-link[data-section]').forEach(function(btn){btn.addEventListener('click',function(e){e.preventDefault();var target=document.getElementById(btn.getAttribute('data-section'));if(target)target.scrollIntoView({block:'start',behavior:'smooth'});});});
  var activeColor = 'all';
  var density = '${isEssentialDefault ? 'essential' : 'full'}';

  function applyFilters(){
    var q = (qEl && qEl.value || '').trim().toLowerCase();
    var showAllMode = density === 'full' || q !== '' || activeColor !== 'all';
    if (execSec) execSec.classList.toggle('is-hidden', q !== '' || activeColor !== 'all');

    moreBtns.forEach(function(btn){
      var list = btn.nextElementSibling;
      if (!list) return;
      if (showAllMode) {
        btn.classList.add('is-hidden');
        list.classList.remove('is-collapsed');
      } else {
        btn.classList.remove('is-hidden');
        var expanded = btn.getAttribute('data-open') === '1';
        list.classList.toggle('is-collapsed', !expanded);
      }
    });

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

  densityBtns.forEach(function(btn){
    btn.addEventListener('click', function(){
      density = btn.getAttribute('data-mode') || 'essential';
      densityBtns.forEach(function(b){ b.classList.toggle('is-on', b === btn); });
      applyFilters();
    });
  });

  moreBtns.forEach(function(btn){
    btn.addEventListener('click', function(){
      var open = btn.getAttribute('data-open') === '1';
      var count = btn.getAttribute('data-count') || '';
      btn.setAttribute('data-open', open ? '0' : '1');
      btn.textContent = open
        ? '+ Ver mais ' + count + ' trecho(s) deste capítulo'
        : '− Recolher trechos extras';
      applyFilters();
    });
  });

  themeBtns.forEach(function(btn){
    btn.addEventListener('click', function(){
      if (!qEl) return;
      var kw = btn.getAttribute('data-kw') || '';
      qEl.value = (qEl.value.trim().toLowerCase() === kw.toLowerCase()) ? '' : kw;
      applyFilters();
    });
  });

  if (qEl) qEl.addEventListener('input', applyFilters);
  chips.forEach(function(btn){
    btn.addEventListener('click', function(){
      activeColor = btn.getAttribute('data-filter') || 'all';
      chips.forEach(function(b){ b.classList.toggle('is-on', b === btn); });
      applyFilters();
    });
  });
  if (printBtn) printBtn.addEventListener('click', function(){ window.print(); });
  applyFilters();
})();
</script>
</body>
</html>`;
  }

  function buildCleanSummaryHtml(book, groups, opts) {
    const author = String(book.author || '').trim();
    let title = String(book.title || 'Livro').trim();
    for (const separator of [' - ', ' – ', ' — ']) {
      const suffix = separator + author;
      if (author && title.toLowerCase().endsWith(suffix.toLowerCase())) {
        title = title.slice(0, -suffix.length).trim() || title;
        break;
      }
    }
    const paragraphs = text => String(text || '').trim().split(/\n\s*\n/).filter(Boolean)
      .map(part => `<p>${escHtml(part).replace(/\r?\n/g, '<br>')}</p>`).join('');
    const location = item => {
      const label = formatLocationLabel(item, book.format === 'epub', opts.includePages);
      return label ? `<small>${escHtml(label)}</small>` : '';
    };
    const sections = groups.map(group => {
      const passages = [];
      const personalSummaries = [];
      const annotations = [];
      const bookmarks = [];
      for (const item of group.items) {
        if (item.kind === 'bookmark') {
          bookmarks.push(`<li>${escHtml(item.text)}</li>`);
        } else if (item.kind === 'note') {
          if (item.source === 'personal-summary') {
            const label = item.sectionTitle && item.sectionTitle !== group.title ? item.sectionTitle : '';
            personalSummaries.push(`<div class="reflection">${label ? `<h4>${escHtml(label)}</h4>` : ''}${paragraphs(item.text)}${location(item)}</div>`);
          } else {
            annotations.push(`<div class="reflection">${paragraphs(item.text)}${location(item)}</div>`);
          }
        } else {
          const color = COLOR_META[item.colorKey]?.hex || '#c9a125';
          const note = opts.includeNotes ? item.note : '';
          const lead = note ? `<div class="mark-lead">${paragraphs(note)}</div>` : '';
          passages.push(`<div class="marked-passage">${lead}<blockquote style="--mark:${color}">${paragraphs(item.text)}${location(item)}</blockquote></div>`);
        }
      }
      const showHeading = group.showHeadingInText && Array.isArray(group.items) &&
        !['Marcações em ordem de leitura', 'Resumo em leitura contínua'].includes(group.title);
      return `<section>${showHeading ? `<h2>${escHtml(group.title)}</h2>` : ''}${passages.join('')}${personalSummaries.length ? `<h3>Meu resumo</h3>${personalSummaries.join('')}` : ''}${annotations.length ? `<h3>Anotações</h3>${annotations.join('')}` : ''}${bookmarks.length ? `<h3>Salvos</h3><ul>${bookmarks.join('')}</ul>` : ''}</section>`;
    }).join('');

    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)}</title><style>
      :root{color-scheme:light;background:#f9f7f2;color:#111927;font:15px/1.65 "Segoe UI",system-ui,sans-serif}
      *{box-sizing:border-box}body{margin:0}main{max-width:820px;margin:auto;padding:22px clamp(16px,4vw,36px) 32px;overflow-wrap:anywhere}
      header{text-align:center;border-bottom:1px solid #dedbd4;padding:0 0 20px;margin-bottom:20px}
      h1{font-size:clamp(24px,5vw,38px);font-weight:650;line-height:1.18;letter-spacing:-.025em;margin:0}
      header p{color:#536174;margin:10px 0 0}section+section{margin-top:26px}h2,h3,h4{line-height:1.3;margin:0 0 10px;font-weight:650}
      h2{font-size:clamp(21px,3.5vw,27px)}h3{font-size:21px;margin-top:17px}h4{font-size:16px;margin-bottom:4px}
      p{margin:0 0 9px}p:last-child{margin-bottom:0}blockquote{margin:0 0 12px;padding:7px 0 7px 12px;border-left:3px solid var(--mark);font-style:italic}
      .marked-passage{margin:0 0 13px}.marked-passage blockquote{margin-bottom:0}.mark-lead{margin:0 0 4px 15px;color:#263951;font-size:13px;line-height:1.5;break-after:avoid}.mark-lead p{font-weight:600}.mark-lead p+p{margin-top:4px}
      small{display:block;color:#536174;font-size:12px;font-style:normal;margin-top:2px}.reflection+.reflection{margin-top:12px}ul{margin:0;padding-left:19px}.empty{color:#536174}
      @media print{@page{margin:18mm}:root{background:white;color:#111}main{max-width:none;padding:0}h2,h3,h4{break-after:avoid}blockquote{border-color:#737373}}
    </style></head><body><main><header><h1>${escHtml(title)}</h1>${author ? `<p>${escHtml(author)}</p>` : ''}</header>${sections || '<p class="empty">Nenhum item corresponde aos filtros selecionados.</p>'}</main></body></html>`;
  }


  function buildBookSummary(extracted, options) {
    const opts = Object.assign({
      colorFilter: 'all',
      groupBy: 'chapter',
      format: 'markdown',
      level: 'full',
      includePages: true,
      includeNotes: true,
      includeBookmarks: true,
      dedupe: true
    }, options || {});

    const baseItems = opts.dedupe ? (extracted.items || []) : (extracted.rawItems || extracted.items || []);
    const isEpub = extracted.book?.format === 'epub';
    const isMd = opts.format !== 'txt' && opts.format !== 'text';

    const filtered = baseItems.filter(it => {
      if (it.kind === 'bookmark' && !opts.includeBookmarks) return false;
      if (it.kind === 'note' && !opts.includeNotes && !(opts.cleanVisual && it.source === 'personal-summary')) return false;
      if (opts.colorFilter === 'all') return true;
      if (opts.colorFilter === 'notes') return it.kind === 'note' || !!it.note;
      return it.kind === 'highlight' && it.colorKey === opts.colorFilter;
    });

    const highlightCount = filtered.filter(x => x.kind === 'highlight').length;
    const noteCount = filtered.filter(x => x.kind === 'note' || !!x.note).length;
    const pagesSet = new Set(filtered.map(x => x.page).filter(Boolean));
    const colorCounts = computeColorCounts(baseItems, opts.includeBookmarks);
    const groups = groupFilteredItems(extracted, filtered, opts);
    const tf = buildTermFreq(filtered);
    const essentialGroups = (opts.cleanVisual || opts.groupBy !== 'flow')
      ? groups.map(g => {
          const ess = selectEssentialIndices(g.items, tf, 0.38);
          return { ...g, items: g.items.filter((item, idx) => item.kind !== 'highlight' || ess.has(idx)) };
        })
      : groups;
    const essentialCount = essentialGroups.reduce((sum, g) => sum + g.items.length, 0);
    const textGroups = opts.level === 'essential' ? essentialGroups : groups;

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
      if(it.source==='personal-summary'){lines.push((isMd?'**Resumo pessoal — ':'Resumo pessoal — ')+it.sectionTitle+(isMd?'**':'')+'\n'+it.text+'\n');return;}
      const cleanTxt = opts.level === 'essential' ? polishSummaryExcerpt(it.text) : cleanFootnoteArtifacts(it.text);
      const loc = formatLocationLabel(it, isEpub, opts.includePages);
      const locSuffix = loc ? ' (' + loc + ')' : '';
      if (it.kind === 'note') {
        if (isMd) lines.push('- **[Nota' + (loc ? ' · ' + loc : '') + ']** ' + cleanTxt);
        else lines.push('* [Nota' + (loc ? ' - ' + loc : '') + '] ' + cleanTxt);
        return;
      }
      if (it.kind === 'bookmark') {
        lines.push((isMd ? '- ' : '* ') + '[Marcador] ' + cleanTxt);
        return;
      }
      if (isMd) {
        lines.push('- ' + cleanTxt + (locSuffix ? ' *' + locSuffix.trim() + '*' : ''));
        if (opts.includeNotes && it.note) lines.push('  > **Nota:** ' + it.note);
      } else {
        lines.push('* ' + cleanTxt + locSuffix);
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
            lines.push(blk.parts.map(pt => cleanFootnoteArtifacts(pt.sentence)).join(' '));
            lines.push('');
          }
        }
      }
    } else {
      if (opts.level === 'essential') {
        const exec = selectGlobalTakeaways(groups, tf, 5);
        if (exec.length > 1) {
          lines.push(isMd ? '## Ideias centrais do livro' : '[IDEIAS CENTRAIS DO LIVRO]');
          exec.forEach((tk, i) => {
            const loc = formatLocationLabel(tk.item, isEpub, opts.includePages);
            lines.push((isMd ? `${i + 1}. ` : `${i + 1}) `) + polishSummaryExcerpt(tk.item.text) + (loc ? ` (${loc})` : ''));
          });
          lines.push('');
        }
      }
      for (const g of textGroups) {
        if (isMd) lines.push('## ' + g.title);
        else lines.push('[' + g.title + ']');
        for (const it of g.items) pushItemBullet(it);
        lines.push('');
      }
    }

    const html = opts.format === 'html'
      ? (opts.cleanVisual
        ? buildCleanSummaryHtml(extracted.book || {}, textGroups, opts)
        : buildLandingPageHtml(extracted, filtered, groups, { highlightCount, noteCount, pagesCovered: pagesSet.size, colorCounts }, opts))
      : '';

    return {
      text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n',
      html,
      itemCount: filtered.length,
      essentialCount,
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
      const dialog = modalEl;
      modalEl = null;
      dialog.close();
      dialog.remove();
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
    if (modalEl) {
      const dialog = modalEl;
      const previousFocus = document.activeElement;
      const field = document.createElement('textarea');
      field.value = text;
      field.readOnly = true;
      field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none';
      dialog.append(field);
      try {
        field.select();
        if (document.execCommand('copy')) {
          root.showToast?.('Resumo copiado.', 'success', 2600);
          return true;
        }
      } finally {
        field.remove();
        previousFocus?.focus();
      }
    }
    root.showToast?.('Não foi possível copiar o resumo.', 'error', 3600);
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
      if (typeof root.showToast === 'function') root.showToast('Resumo aberto no navegador.', 'success', 2600);
      return;
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function openBookSummary(bookOrId) {
    const state = getAppState();
    const b = bookOrId && typeof bookOrId === 'object' ? bookOrId
      : bookOrId ? state.books?.find(book => book.id === bookOrId) : state.active;
    if (!b) {
      root.showToast?.('Selecione um livro primeiro.', 'info', 2500);
      return;
    }

    closeSummaryModal();
    const dialog = document.createElement('dialog');
    modalEl = dialog;
    dialog.className = 'summary-reader';
    dialog.setAttribute('aria-labelledby', 'summaryReaderTitle');
    const icon = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    dialog.innerHTML = `
      <div class="summary-reader-shell">
        <header class="summary-reader-bar">
          <h2 id="summaryReaderTitle">${icon('<path d="M12 6c-2.5-2-6-2.5-9-1v13c3-1.5 6.5-1 9 1 2.5-2 6-2.5 9-1V5c-3-1.5-6.5-1-9 1v13"/>')}Resumo</h2>
          <div class="summary-reader-actions">
            <details class="summary-reader-menu">
              <summary title="Ajustes" aria-label="Ajustes">${icon('<path d="M4 7h7m4 0h5M4 17h3m4 0h9"/><circle cx="13" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>')}</summary>
              <div class="summary-reader-options">
                <label>Exibir<select id="sumLevel"><option value="essential">Essencial</option><option value="full">Completo</option></select></label>
                <label>Agrupar<select id="sumGroup"><option value="chapter">Por capítulo</option><option value="page">Por página</option><option value="color">Por cor</option><option value="flow">Ordem de leitura</option></select></label>
                <label>Filtrar<select id="sumColor"><option value="all">Todos os itens</option></select></label>
                <label><input id="sumPages" type="checkbox"> Mostrar localização</label>
                <label><input id="sumNotes" type="checkbox" checked> Incluir notas</label>
              </div>
            </details>
            <button type="button" id="sumClose" title="Fechar (Esc)" aria-label="Fechar" autofocus>${icon('<path d="m6 6 12 12M18 6 6 18"/>')}</button>
          </div>
        </header>
        <div id="sumStatus" class="summary-reader-status" role="status">Preparando o resumo…</div>
        <iframe id="summaryHtmlPreview" sandbox="allow-same-origin allow-modals" title="Resumo do livro" hidden></iframe>
        <footer class="summary-reader-actions">
          <button type="button" id="sumCopy" title="Copiar texto" aria-label="Copiar texto" disabled>${icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>')}</button>
          <button type="button" id="sumPrint" title="Imprimir ou salvar PDF" aria-label="Imprimir ou salvar PDF" disabled>${icon('<path d="M7 8V4h10v4M7 17H4a1 1 0 0 1-1-1v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a1 1 0 0 1-1 1h-3M7 14h10v6H7zM17 12h1"/>')}</button>
          <details class="summary-reader-menu">
            <summary title="Exportar" aria-label="Exportar">${icon('<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>')}</summary>
            <div class="summary-reader-options summary-reader-export">
              <button type="button" data-format="html" disabled>Salvar HTML</button>
              <button type="button" data-format="txt" disabled>Salvar TXT</button>
              <button type="button" data-format="markdown" disabled>Salvar Markdown</button>
              <button type="button" id="sumBrowser" disabled>Abrir no navegador</button>
            </div>
          </details>
        </footer>
      </div>`;

    const find = selector => dialog.querySelector(selector);
    const frame = find('#summaryHtmlPreview');
    const status = find('#sumStatus');
    const print = find('#sumPrint');
    const copy = find('#sumCopy');
    const browser = find('#sumBrowser');
    const level = find('#sumLevel');
    const group = find('#sumGroup');
    const color = find('#sumColor');
    const pages = find('#sumPages');
    const notes = find('#sumNotes');
    const exports = [...dialog.querySelectorAll('[data-format]')];
    const menus = [...dialog.querySelectorAll('.summary-reader-menu')];
    let extracted;
    let built;

    function summary(format) {
      return buildBookSummary(extracted, {
        format, cleanVisual: true, level: level.value, groupBy: group.value,
        colorFilter: color.value, includePages: pages.checked, includeNotes: notes.checked
      });
    }

    function refresh() {
      if (!extracted || modalEl !== dialog) return;
      built = summary('html');
      print.disabled = true;
      frame.srcdoc = built.html;
      frame.hidden = false;
      status.hidden = true;
      for (const button of [copy, browser, ...exports]) button.disabled = !built.itemCount;
    }

    const report = error => root.error?.(error);
    frame.addEventListener('load', () => {
      if (!built || frame.hidden || modalEl !== dialog) return;
      print.disabled = !built.itemCount;
      frame.contentDocument?.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeSummaryModal();
      });
    });
    find('#sumClose').onclick = closeSummaryModal;
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeSummaryModal(); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) closeSummaryModal();
      for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
    });
    for (const control of [level, group, color, pages, notes]) control.onchange = refresh;
    copy.onclick = () => copySummaryText(summary('txt').text);
    print.onclick = () => frame.contentWindow?.print();
    browser.onclick = () => openSummaryInBrowser(built.html, b.title).catch(report);
    for (const button of exports) {
      button.onclick = () => {
        button.closest('details').open = false;
        const format = button.dataset.format;
        exportSummaryFile(format === 'html' ? built : summary(format), b.title, format).catch(report);
      };
    }

    document.body.append(dialog);
    dialog.showModal();
    try {
      extracted = await extractBookAnnotations(b, {
        linkQuotedNotes: true,
        onProgress: (done, total) => {
          if (modalEl === dialog) status.textContent = `Lendo marcações (${done}/${total})…`;
        }
      });
      if (modalEl !== dialog) return;
      const counts = computeColorCounts(extracted.items, true);
      for (const [key, label] of [['yellow', 'Amarelo'], ['green', 'Verde'], ['blue', 'Azul'], ['red', 'Vermelho'], ['other', 'Outras cores'], ['notes', 'Notas']]) {
        if (counts[key]) color.add(new Option(label, key));
      }
      refresh();
    } catch (error) {
      if (modalEl === dialog) status.textContent = 'Erro ao extrair marcações. ' + (error?.message || error);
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
