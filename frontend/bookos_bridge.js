// Electron bridge for the BookOS reader.
const isElectron = !!(window.bookOSApi && typeof window.bookOSApi.invoke === 'function');
async function universalInvoke(cmd, args = {}) {
    if (isElectron) return await window.bookOSApi.invoke(cmd, args);
    throw new Error('Runtime nativo Electron indisponível.');
}

window.isElectron = isElectron;
window.universalInvoke = universalInvoke;
console.log('BookOS Desktop native mode:', isElectron);

let appConfig = {
    library_folder: null,
    ignored_paths: [],
    books: []
};

const normPath = p => String(p || '').trim().toLowerCase().replace(/\//g, '\\').replace(/\\+$/, '');
const normBookTitle = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\.(pdf|epub)$/i, '');

function isPathInsideFolder(filePath, folderPath) {
    const f = normPath(filePath);
    const d = normPath(folderPath);
    if (!f || !d) return false;
    const prefix = d.endsWith('\\') ? d : d + '\\';
    return f.startsWith(prefix);
}

function markBooksRemovedFromApp(removedList = []) {
    if (!Array.isArray(removedList) || removedList.length === 0) return;
    const set = new Set((appConfig.ignored_paths || []).map(normPath).filter(Boolean));
    for (const b of removedList) {
        if (b?.path && (!appConfig.library_folder || isPathInsideFolder(b.path, appConfig.library_folder))) {
            set.add(normPath(b.path));
        }
    }
    appConfig.ignored_paths = Array.from(set);
}

function clearIgnoredBook(bookOrMeta) {
    if (!Array.isArray(appConfig.ignored_paths) || appConfig.ignored_paths.length === 0) return;
    const p = bookOrMeta?.path ? normPath(bookOrMeta.path) : '';
    const title = normBookTitle(bookOrMeta?.pdf?.name || bookOrMeta?.title || bookOrMeta?.name || '');
    const fmt = bookOrMeta?.format || (/\.epub$/i.test(bookOrMeta?.name || '') ? 'epub' : 'pdf');
    appConfig.ignored_paths = appConfig.ignored_paths.filter(raw => {
        const np = normPath(raw);
        if (p && np === p) return false;
        if (!p && title) {
            const fname = np.split('\\').pop() || '';
            const fFmt = /\.epub$/i.test(fname) ? 'epub' : 'pdf';
            if (fFmt === fmt && normBookTitle(fname) === title) return false;
        }
        return true;
    });
}

function mergeUniqueBy(arrA = [], arrB = [], keyFn) {
    const out = [];
    const seen = new Set();
    for (const item of [...arrA, ...arrB]) {
        const k = keyFn(item);
        if (!seen.has(k)) {
            seen.add(k);
            out.push(item);
        }
    }
    return out;
}

function bookScore(b) {
    return (b.completed ? 10000 : 0) +
           ((b.highlights?.length || 0) * 100) +
           ((b.notes?.length || 0) * 100) +
           ((b.epMarks?.length || 0) * 100) +
           ((b.marks?.length || 0) * 20) +
           (b.cover ? 10 : 0) +
           (Number(b.page) || 1);
}

function choosePreferredPathRecord(a, b, livePathSet) {
    const aNorm = a?.path ? normPath(a.path) : '';
    const bNorm = b?.path ? normPath(b.path) : '';
    if (livePathSet && livePathSet.size > 0) {
        const aLive = aNorm ? livePathSet.has(aNorm) : false;
        const bLive = bNorm ? livePathSet.has(bNorm) : false;
        if (aLive !== bLive) return aLive ? a : b;
    }
    if (appConfig.library_folder) {
        const aIn = aNorm ? isPathInsideFolder(aNorm, appConfig.library_folder) : false;
        const bIn = bNorm ? isPathInsideFolder(bNorm, appConfig.library_folder) : false;
        if (aIn !== bIn) return aIn ? a : b;
    }
    if (aNorm && !bNorm) return a;
    if (bNorm && !aNorm) return b;
    return bookScore(a) >= bookScore(b) ? a : b;
}

function mergeBookRecords(a, b, livePathSet = null) {
    const [primary, secondary] = bookScore(a) >= bookScore(b) ? [a, b] : [b, a];
    const pathHolder = choosePreferredPathRecord(a, b, livePathSet);
    const merged = {
        ...secondary,
        ...primary,
        path: (pathHolder && pathHolder.path) || primary.path || secondary.path,
        size: (pathHolder && pathHolder.path ? pathHolder.size : primary.size) || secondary.size,
        lastModified: (pathHolder && pathHolder.path ? pathHolder.lastModified : primary.lastModified) || secondary.lastModified,
        sourceKey: (pathHolder && pathHolder.path ? pathHolder.sourceKey : primary.sourceKey) || secondary.sourceKey,
        cover: primary.cover || secondary.cover,
        author: primary.author || secondary.author,
        total: Math.max(Number(primary.total) || 0, Number(secondary.total) || 0) || 1,
        completed: Boolean(primary.completed || secondary.completed),
        highlights: mergeUniqueBy(primary.highlights, secondary.highlights, h => `${h.page}|${h.color}|${h.text}|${JSON.stringify(h.rects || [])}`),
        notes: mergeUniqueBy(primary.notes, secondary.notes, n => `${n.page}|${n.text}`),
        marks: Array.from(new Set([...(primary.marks || []), ...(secondary.marks || [])])),
        epMarks: mergeUniqueBy(primary.epMarks, secondary.epMarks, m => `${m.cfi}|${m.text}|${m.note || ''}`)
    };
    if (!merged.completed) {
        merged.page = Math.max(Number(primary.page) || 1, Number(secondary.page) || 1);
    }
    return merged;
}

async function collectLivePathSet(folderPath = null, filePathSet = null) {
    const live = new Set();
    if (filePathSet) {
        for (const p of filePathSet) live.add(normPath(p));
    }
    const candidates = books
        .map(b => b.path)
        .filter(p => p && (!folderPath || !filePathSet || !isPathInsideFolder(p, folderPath)));
    const unique = Array.from(new Set(candidates));
    if (isElectron && unique.length > 0) {
        try {
            const res = await universalInvoke('check_paths_exist', { paths: unique });
            if (res && typeof res === 'object') {
                for (const [rawPath, exists] of Object.entries(res)) {
                    if (exists) live.add(normPath(rawPath));
                }
                return live;
            }
        } catch {}
    }
    if (!folderPath || !filePathSet) {
        for (const p of unique) live.add(normPath(p));
    }
    return live;
}

function deduplicateBooks(livePathSet = null) {
    // Passo 1: unificar registros com exatamente o mesmo caminho normalizado
    const byPath = new Map();
    const withoutPath = [];
    for (const b of books) {
        if (b.path) {
            const pKey = normPath(b.path);
            if (byPath.has(pKey)) {
                byPath.set(pKey, mergeBookRecords(byPath.get(pKey), b, livePathSet));
            } else {
                byPath.set(pKey, b);
            }
        } else {
            withoutPath.push(b);
        }
    }

    // Passo 2: unificar registros sem caminho ou com caminho inexistente (ex: pasta movida)
    // com o registro vivo correspondente de mesmo formato e título
    const combined = [...byPath.values(), ...withoutPath];
    const byTitle = new Map();
    for (const b of combined) {
        const tKey = (b.format || 'pdf') + ':' + normBookTitle(b.pdf?.name || b.title);
        if (!byTitle.has(tKey)) byTitle.set(tKey, []);
        byTitle.get(tKey).push(b);
    }

    const deduped = [];
    for (const group of byTitle.values()) {
        if (group.length === 1) {
            deduped.push(group[0]);
            continue;
        }
        if (livePathSet) {
            const liveEntries = group.filter(b => b.path && livePathSet.has(normPath(b.path)));
            const nonLiveEntries = group.filter(b => !b.path || !livePathSet.has(normPath(b.path)));
            if (liveEntries.length === 0) {
                deduped.push(group.reduce((acc, cur) => mergeBookRecords(acc, cur, livePathSet)));
            } else {
                let primaryLive = liveEntries[0];
                for (const orphan of nonLiveEntries) {
                    primaryLive = mergeBookRecords(primaryLive, orphan, livePathSet);
                }
                deduped.push(primaryLive, ...liveEntries.slice(1));
            }
        } else {
            deduped.push(group.reduce((acc, cur) => mergeBookRecords(acc, cur, livePathSet)));
        }
    }

    const changed = deduped.length !== books.length;
    books = deduped;
    return changed;
}

function cloneSerializableBook(b) {
    const copy = { ...b };
    if (copy.pdf && typeof Blob !== 'undefined' && !(copy.pdf instanceof Blob)) {
        delete copy.pdf;
    }
    return copy;
}

async function syncIndexedDB() {
    if (typeof db === 'undefined' || !db) return;
    try {
        await new Promise((resolve) => {
            const t = db.transaction('books', 'readwrite');
            const store = t.objectStore('books');
            store.clear();
            for (const b of books) {
                store.put(cloneSerializableBook(b));
            }
            t.oncomplete = resolve;
            t.onerror = resolve;
            t.onabort = resolve;
        });
    } catch (e) {
        console.warn('Falha ao sincronizar IndexedDB:', e);
    }
}

async function nativeInit() {
    if (!isElectron) return false;
    try {
        const loaded = await universalInvoke('load_app_data');
        let initialLiveSet = null;
        if (loaded && typeof loaded === 'object') {
            appConfig = {
                library_folder: loaded.library_folder || null,
                ignored_paths: Array.isArray(loaded.ignored_paths) ? loaded.ignored_paths.map(normPath).filter(Boolean) : [],
                books: Array.isArray(loaded.books) ? loaded.books : []
            };
            const prePaths = Array.from(new Set([
                ...books.map(b => b.path).filter(Boolean),
                ...(Array.isArray(loaded.books) ? loaded.books.map(b => b.path).filter(Boolean) : [])
            ]));
            if (prePaths.length > 0) {
                try {
                    const existsMap = await universalInvoke('check_paths_exist', { paths: prePaths });
                    if (existsMap && typeof existsMap === 'object') {
                        initialLiveSet = new Set(
                            Object.entries(existsMap).filter(([, ok]) => !!ok).map(([p]) => normPath(p))
                        );
                    }
                } catch {}
            }
            if (Array.isArray(loaded.books) && loaded.books.length > 0) {
                if (books.length === 0) {
                    books = loaded.books;
                } else {
                    for (const lb of loaded.books) {
                        const existing = books.find(b =>
                            b.id === lb.id ||
                            (lb.path && b.path && normPath(b.path) === normPath(lb.path)) ||
                            ((lb.format || 'pdf') === (b.format || 'pdf') && normBookTitle(lb.pdf?.name || lb.title) === normBookTitle(b.pdf?.name || b.title))
                        );
                        if (existing) {
                            const merged = mergeBookRecords(existing, lb, initialLiveSet);
                            Object.assign(existing, merged);
                        } else {
                            books.push(lb);
                        }
                    }
                }
            }
        }

        if (!initialLiveSet) initialLiveSet = await collectLivePathSet();
        const dedupedOnLoad = deduplicateBooks(initialLiveSet);
        for (const b of books) {
            hydrateBook(b);
        }

        let folderExists = false;
        if (appConfig.library_folder) {
            try {
                const check = await universalInvoke('check_paths_exist', { paths: [appConfig.library_folder] });
                folderExists = check && typeof check === 'object' ? !!check[appConfig.library_folder] : true;
            } catch {
                folderExists = true;
            }
        }

        // Pasta padrão caso nenhuma exista ou a pasta anterior tenha sido movida
        if (!appConfig.library_folder || !folderExists) {
            const defFolder = await universalInvoke('get_default_books_folder');
            if (defFolder) {
                appConfig.library_folder = defFolder;
                await nativeSaveConfig();
                folderExists = true;
            }
        }
        
        // Se temos pasta vinculada válida, escanear e iniciar monitoramento em tempo real
        if (appConfig.library_folder && folderExists) {
            await nativeScanAndSync(appConfig.library_folder);
        }
        if (dedupedOnLoad) {
            await nativeSaveConfig();
        }
        await syncIndexedDB();
        return true;
    } catch (e) {
        console.error('Erro na inicialização nativa:', e);
        return false;
    }
}

function hydrateBook(b) {
    if (!b.highlights) b.highlights = [];
    if (!b.notes) b.notes = [];
    if (!b.marks) b.marks = [];
    if (!b.epMarks) b.epMarks = [];
    b.completed = !!b.completed;
    
    if (!b.path) return;
    // Objeto mock de File/Blob para satisfazer as chamadas existentes do index.html (ex: arrayBuffer())
    b.pdf = {
        name: b.title + (b.format === 'epub' ? '.epub' : '.pdf'),
        size: b.size || 0,
        lastModified: b.lastModified || Date.now(),
        arrayBuffer: async () => {
            if (isElectron && b.path) {
                try {
                    const rawBytes = await universalInvoke('read_binary_file', { filePath: b.path });
                    return new Uint8Array(rawBytes).buffer;
                } catch (e) {
                    console.warn('Falha ao ler arquivo nativo no caminho', b.path, e);
                }
            }
            if (b.pdf && typeof b.pdf.slice === 'function') {
                return await new Response(b.pdf).arrayBuffer();
            }
            throw new Error('Arquivo de livro indisponível.');
        }
    };
}

async function nativeSaveConfig() {
    if (!isElectron) return;
    try {
        const payload = {
            library_folder: appConfig.library_folder,
            ignored_paths: Array.from(new Set((appConfig.ignored_paths || []).map(normPath).filter(Boolean))),
            books: books.map(b => ({
                id: b.id,
                title: b.title,
                path: b.path,
                format: b.format,
                size: b.size,
                lastModified: b.lastModified,
                sourceKey: b.sourceKey,
                page: b.page,
                total: b.total,
                author: b.author,
                cover: b.cover,
                zoomV13: b.zoomV13,
                readZoom: b.readZoom,
                readStrength: b.readStrength,
                readFocus: b.readFocus,
                readImmersive: b.readImmersive,
                completed: !!b.completed,
                exportVersion: b.exportVersion,
                highlights: b.highlights || [],
                notes: b.notes || [],
                marks: b.marks || [],
                cfi: b.cfi,
                epFont: b.epFont,
                epMarks: b.epMarks || []
            }))
        };
        await universalInvoke('save_app_data', { data: payload });
    } catch (e) {
        console.warn('Erro ao salvar AppData nativo:', e);
    }
}

let folderSyncChain = Promise.resolve();
let noticeSyncTimer = null;

function reconcileLibraryWithFiles(folderPath, files, { fromWatcher = false } = {}) {
    const task = folderSyncChain.then(() => runReconcileLibraryWithFiles(folderPath, files, { fromWatcher }));
    folderSyncChain = task.catch(() => {});
    return task;
}

async function runReconcileLibraryWithFiles(folderPath, files, { fromWatcher = false } = {}) {
    let added = 0;
    let linked = 0;
    let removed = 0;
    let updated = 0;
    let activeWasRemoved = false;

    const normalize = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\.(pdf|epub)$/i, '');
    const fileList = Array.isArray(files) ? files : [];
    const filePathSet = new Set(fileList.map(f => normPath(f.path)).filter(Boolean));

    // Prune ignored_paths entries whose physical files no longer exist in the watched folder
    const prevIgnored = Array.isArray(appConfig.ignored_paths) ? appConfig.ignored_paths : [];
    const nextIgnored = [];
    for (const rawIp of prevIgnored) {
        const np = normPath(rawIp);
        if (!np) continue;
        if (isPathInsideFolder(np, folderPath) && !filePathSet.has(np)) {
            continue;
        }
        nextIgnored.push(np);
    }
    const ignoredChanged = nextIgnored.length !== prevIgnored.length;
    appConfig.ignored_paths = Array.from(new Set(nextIgnored));
    const ignoredSet = new Set(appConfig.ignored_paths);

    // 0. Remover da coleção apenas os livros que pertenciam a esta pasta e foram removidos do disco
    const keptBooks = [];
    for (const b of books) {
        if (b.path && isPathInsideFolder(b.path, folderPath) && !filePathSet.has(normPath(b.path))) {
            removed++;
            if (typeof active !== 'undefined' && active && active.id === b.id) {
                activeWasRemoved = true;
            }
            continue;
        }
        keptBooks.push(b);
    }
    if (removed > 0) {
        books = keptBooks;
    }

    const livePathSet = await collectLivePathSet(folderPath, filePathSet);

    // 1. Re-vincular livros sem caminho OU cujo caminho antigo não existe mais (ex: pasta movida)
    for (const b of books) {
        const bNormPath = b.path ? normPath(b.path) : '';
        const isDeadOrMissingPath = !bNormPath || !livePathSet.has(bNormPath);
        if (isDeadOrMissingPath) {
            const bTitle = normalize(b.pdf?.name || b.title);
            const matches = fileList.filter(f => !ignoredSet.has(normPath(f.path)) && f.format === b.format && normalize(f.name) === bTitle);
            const match = matches.length === 1 ? matches[0] : null;
            if (match) {
                b.path = match.path;
                b.size = match.size;
                b.lastModified = match.last_modified;
                b.sourceKey = match.path + '|' + match.size + '|' + match.last_modified;
                hydrateBook(b);
                livePathSet.add(normPath(match.path));
                linked++;
            }
        }
    }

    // 2. Adicionar novos livros encontrados na pasta que ainda não estão na coleção (respeitando removidos no app)
    for (const f of fileList) {
        const fNormPath = normPath(f.path);
        if (ignoredSet.has(fNormPath)) continue;

        const fNorm = normalize(f.name);
        let existing = books.find(b => b.path && normPath(b.path) === fNormPath);
        if (!existing) {
            const titleMatches = books.filter(b => (!b.path || !livePathSet.has(normPath(b.path))) && b.format === f.format && normalize(b.pdf?.name || b.title) === fNorm);
            if (titleMatches.length >= 1 && fileList.filter(x => x.format === f.format && normalize(x.name) === fNorm).length === 1) {
                titleMatches.sort((a, b) => bookScore(b) - bookScore(a));
                existing = titleMatches[0];
            }
        }

        if (!existing) {
            const newBook = {
                id: 'book_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                title: f.name.replace(/\.(pdf|epub)$/i, ''),
                format: f.format,
                path: f.path,
                size: f.size,
                lastModified: f.last_modified,
                sourceKey: f.path + '|' + f.size + '|' + f.last_modified,
                page: 1,
                total: 1,
                completed: false,
                notes: [],
                marks: [],
                highlights: [],
                epMarks: []
            };
            hydrateBook(newBook);
            books.push(newBook);
            livePathSet.add(fNormPath);
            added++;
            generateCoverSilently(newBook);
        } else if (!existing.path || normPath(existing.path) !== fNormPath) {
            existing.path = f.path;
            existing.size = f.size;
            existing.lastModified = f.last_modified;
            existing.sourceKey = f.path + '|' + f.size + '|' + f.last_modified;
            hydrateBook(existing);
            livePathSet.add(fNormPath);
            linked++;
        } else if (existing.size !== f.size || Math.abs((existing.lastModified || 0) - f.last_modified) > 1000) {
            existing.size = f.size;
            existing.lastModified = f.last_modified;
            hydrateBook(existing);
            updated++;
        }
    }

    const deduped = deduplicateBooks(livePathSet);

    // Garantir que todos os livros sem capa tenham capa gerada
    for (const b of books) {
        if (!b.cover && b.path) {
            generateCoverSilently(b);
        }
    }

    const folderChanged = normPath(appConfig.library_folder) !== normPath(folderPath);
    appConfig.library_folder = folderPath;

    const hasChanges = added > 0 || linked > 0 || removed > 0 || updated > 0 || deduped || ignoredChanged || folderChanged || !fromWatcher;
    if (hasChanges) {
        await nativeSaveConfig();
        await syncIndexedDB();
    }

    const isReading = typeof active !== 'undefined' && !!active;
    if (!fromWatcher) {
        if (!isReading && typeof home === 'function') {
            home();
        }
    } else if (added > 0 || linked > 0 || removed > 0) {
        if (!isReading && typeof window.refreshBookOSLibraryGrid === 'function') {
            window.refreshBookOSLibraryGrid(true);
        }
    }

    const notify = (msg) => {
        if (!msg) return;
        if (!isReading && typeof status !== 'undefined' && status) {
            status.textContent = msg;
            clearTimeout(noticeSyncTimer);
            noticeSyncTimer = setTimeout(() => {
                if (status.textContent === msg) status.textContent = '';
            }, 3500);
        }
        if (fromWatcher && typeof showToast === 'function') {
            showToast(msg, 'info');
        }
    };

    if (fromWatcher) {
        if (activeWasRemoved) {
            notify('O arquivo do livro atual foi removido da pasta.');
        } else if (added > 0 && removed > 0) {
            notify(`${added} livro(s) adicionado(s) e ${removed} removido(s) da pasta.`);
        } else if (added > 0) {
            notify(added === 1 ? '1 novo livro adicionado da pasta.' : `${added} novos livros adicionados da pasta.`);
        } else if (removed > 0) {
            notify(removed === 1 ? '1 livro removido da pasta.' : `${removed} livros removidos da pasta.`);
        }
    } else if (added > 0 || linked > 0 || removed > 0) {
        const parts = [];
        if (added > 0) parts.push(`${added} novos livros`);
        if (linked > 0) parts.push(`${linked} vinculados`);
        if (removed > 0) parts.push(`${removed} removidos da pasta`);
        notify(parts.join(', ') + '.');
    } else if (!isReading && typeof status !== 'undefined' && status && status.textContent === 'Verificando pasta de livros...') {
        status.textContent = '';
    }

    return { added, linked, removed };
}

async function nativeScanAndSync(folderPath) {
    try {
        if (typeof active === 'undefined' || !active) {
            status.textContent = 'Verificando pasta de livros...';
        }
        if (isElectron) {
            await universalInvoke('watch_folder', { folderPath }).catch(() => {});
        }
        const files = await universalInvoke('scan_folder', { folderPath });
        return await reconcileLibraryWithFiles(folderPath, files, { fromWatcher: false });
    } catch (e) {
        error(e);
    }
}

async function extractEpubCoverBytes(rawBytes) {
    if (!window.JSZip) {
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'vendor/jszip.min.js';
            s.onload = resolve;
            s.onerror = () => reject(new Error('JSZip indisponível'));
            document.head.append(s);
        });
    }
    const zip = await window.JSZip.loadAsync(rawBytes);

    let opfPath = '';
    const container = await zip.file('META-INF/container.xml')?.async('text');
    if (container) {
        const m = container.match(/full-path=["']([^"']+)["']/i);
        if (m) opfPath = m[1];
    }
    const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';
    const opf = opfPath ? await zip.file(opfPath)?.async('text') : null;

    let coverHref = null;
    if (opf) {
        let m = opf.match(/<item[^>]+properties=["'][^"']*cover-image[^"']*["'][^>]+href=["']([^"']+)["']/i) ||
                opf.match(/<item[^>]+href=["']([^"']+)["'][^>]+properties=["'][^"']*cover-image[^"']*["']/i);
        if (m) coverHref = m[1];

        if (!coverHref) {
            const metaCover = opf.match(/<meta[^>]+name=["']cover["'][^>]+content=["']([^"']+)["']/i) ||
                             opf.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']cover["']/i);
            if (metaCover) {
                const coverId = metaCover[1];
                const itemM = opf.match(new RegExp('<item[^>]+id=["\']' + coverId + '["\'][^>]+href=["\']([^"\']+)["\']', 'i')) ||
                              opf.match(new RegExp('<item[^>]+href=["\']([^"\']+)["\'][^>]+id=["\']' + coverId + '["\']', 'i'));
                if (itemM) coverHref = itemM[1];
            }
        }

        if (!coverHref) {
            const itemM = opf.match(/<item[^>]+id=["'](?:cover|cover-image|capa)["'][^>]+href=["']([^"']+)["']/i) ||
                          opf.match(/<item[^>]+href=["']([^"']+)["'][^>]+id=["'](?:cover|cover-image|capa)["']/i);
            if (itemM) coverHref = itemM[1];
        }

        if (!coverHref) {
            const itemM = opf.match(/<item[^>]+href=["']([^"']*(?:cover|capa)[^"']*\.(?:jpe?g|png|webp))["']/i);
            if (itemM) coverHref = itemM[1];
        }
    }

    let finalZipPath = coverHref ? (coverHref.startsWith('/') ? coverHref.slice(1) : opfDir + coverHref) : null;
    if (finalZipPath) {
        finalZipPath = decodeURIComponent(finalZipPath);
    }

    if (!finalZipPath || !zip.file(finalZipPath)) {
        const fileNames = Object.keys(zip.files);
        const candidate = fileNames.find(n => /(?:^|\/)(?:cover|capa)\.(?:jpe?g|png|webp)$/i.test(n)) ||
                          fileNames.find(n => /\.(?:jpe?g|png|webp)$/i.test(n));
        if (candidate) finalZipPath = candidate;
    }

    if (finalZipPath && zip.file(finalZipPath)) {
        const b64 = await zip.file(finalZipPath).async('base64');
        const ext = finalZipPath.split('.').pop().toLowerCase();
        const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');
        return 'data:' + mime + ';base64,' + b64;
    }
    return null;
}

async function generateCoverSilently(b) {
    if (b.cover) return;
    try {
        if (b.format === 'pdf' && window.pdfjsLib) {
            if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
                pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
            }
            const rawBytes = await universalInvoke('read_binary_file', { filePath: b.path });
            const doc = await pdfjsLib.getDocument({
                data: new Uint8Array(rawBytes),
                isEvalSupported: false
            }).promise;
            b.total = doc.numPages;
            try { b.author = (await doc.getMetadata()).info?.Author || ''; } catch {}
            const p = await doc.getPage(1);
            const v = p.getViewport({ scale: Math.min(2, 640 / p.getViewport({ scale: 1 }).width, 900 / p.getViewport({ scale: 1 }).height) });
            const c = document.createElement('canvas');
            c.width = v.width;
            c.height = v.height;
            await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
            b.cover = c.toDataURL('image/jpeg', 0.92);
            await doc.destroy();
            await nativeSaveConfig();
            await syncIndexedDB();
            window.refreshBookOSLibraryGrid?.(true);
        } else if (b.format === 'epub') {
            const rawBytes = await universalInvoke('read_binary_file', { filePath: b.path });
            let coverDataUrl = await extractEpubCoverBytes(new Uint8Array(rawBytes));
            
            if (window.ePub) {
                try {
                    const book = ePub(new Uint8Array(rawBytes).buffer);
                    await book.ready;
                    b.total = book.spine.length;
                    try { b.author = (await book.loaded.metadata).creator || ''; } catch {}
                    if (!coverDataUrl) {
                        const cover = await book.coverUrl();
                        if (cover) {
                            const blob = await (await fetch(cover)).blob();
                            coverDataUrl = await new Promise((r, j) => {
                                const fr = new FileReader();
                                fr.onload = () => r(fr.result);
                                fr.onerror = j;
                                fr.readAsDataURL(blob);
                            });
                        }
                    }
                    book.destroy();
                } catch (errEp) {
                    console.warn('Erro ao carregar epub.js para metadados:', errEp);
                }
            }
            if (coverDataUrl) {
                b.cover = coverDataUrl;
                await nativeSaveConfig();
                await syncIndexedDB();
                window.refreshBookOSLibraryGrid?.(true);
            }
        }
    } catch (e) {
        console.warn('Capa não gerada para', b.title, e);
    }
}

// Resolução inteligente e resiliente do caminho do PDF original
async function nativeResolveOriginal(b) {
    if (b.path) return b.path;
    
    const folder = appConfig.library_folder || await universalInvoke('get_default_books_folder');
    if (!folder) throw new Error('Vincule a pasta dos PDFs na biblioteca.');
    
    const files = await universalInvoke('scan_folder', { folderPath: folder });
    const normalize = s => String(s || '').normalize('NFC').trim().toLowerCase().replace(/\.pdf$/i, '');
    const targetTitle = normalize(b.pdf?.name || b.title);
    
    // 1. Busca por correspondência exata de título
    let candidates = files.filter(f => f.format === 'pdf' && normalize(f.name) === targetTitle);
    
    if (candidates.length !== 1) throw new Error('PDF original não identificado de forma única: '+b.title);
    const f = candidates[0];
    if (b.pdf instanceof Blob) {
      const old=new Uint8Array(await b.pdf.arrayBuffer());
      const disk=new Uint8Array(await universalInvoke('read_binary_file',{filePath:f.path}));
      if(old.length!==disk.length||!old.every((v,i)=>v===disk[i])) throw new Error('O PDF em disco difere da cópia local; não foi sobrescrito.');
    }
    b.path = f.path;
    b.size = f.size;
    b.lastModified = f.last_modified;
    appConfig.library_folder = folder;
    hydrateBook(b);
    await nativeSaveConfig();
    return b.path;
}

// Salvar anotações nativas bidirecionais diretamente no PDF (Ctrl + S)
async function nativeSavePDFAnnotations(b, exportCopy=false) {
    if (!b || b.format !== 'pdf') throw new Error('Livro inválido ou formato não é PDF.');
    if (!b.path) await nativeResolveOriginal(b);
    
    status.textContent = 'Gravando anotações no arquivo original...';
    
    if (!window.PDFLib) {
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'vendor/pdf-lib.min.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Exportador PDF indisponível.'));
            document.head.append(script);
        });
    }

    const { PDFDocument, PDFName, PDFString, PDFArray, PDFDict, PDFHexString } = window.PDFLib;
    
    // Ler os bytes mais recentes do arquivo original no disco
    const before = await universalInvoke('get_file_metadata',{filePath:b.path});
    const rawBytes = await universalInvoke('read_binary_file', { filePath: b.path });
    const doc = await PDFDocument.load(new Uint8Array(rawBytes));
    const pages = doc.getPages();
    
    // Prefixo único estável para identificação bidirecional
    const PREFIX = 'BookOS-';
    function generateAnnotId(kind, index, page) {
        return `${PREFIX}P${page}-${kind}-${index}`;
    }

    // Processar anotações página a página
    for (let pIdx = 0; pIdx < pages.length; pIdx++) {
        const pageNum = pIdx + 1;
        const page = pages[pIdx];
        const annotsRef = page.node.lookup(PDFName.of('Annots'));
        
        // Preservar anotações externas criadas no PDF-XChange, Adobe Acrobat, etc.
        let preserved = [];
        if (annotsRef instanceof PDFArray) {
            for (let i = 0; i < annotsRef.size(); i++) {
                const annotObj = annotsRef.lookup(i);
                if (annotObj instanceof PDFDict) {
                    const nmObj = annotObj.lookup(PDFName.of('NM'));
                    const nm = nmObj instanceof PDFString || nmObj instanceof PDFHexString ? nmObj.decodeText() : '';
                    if (!nm.startsWith(PREFIX)) {
                        preserved.push(annotsRef.get(i));
                    }
                } else {
                    preserved.push(annotsRef.get(i));
                }
            }
        }

        const newAnnots = doc.context.obj(preserved);

        // 1. Inserir Destaques (Highlights) do BookOS nesta página com QuadPoints no padrão PDF 1.7 / PDF-XChange
        const pageHighlights = (b.highlights || []).filter(h => h.page === pageNum);
        for (let hIdx = 0; hIdx < pageHighlights.length; hIdx++) {
            const h = pageHighlights[hIdx];
            const vp = (await pdfDoc.getPage(pageNum)).getViewport({ scale: 1 });
            const col = (h.color || '#ffff00').replace('#', '');
            const rgb = [0, 2, 4].map(i => parseInt(col.slice(i, i + 2), 16) / 255);
            
            for (const r of h.rects) {
                // Pontos nos 4 cantos em coordenadas PDF:
                // [r.x, r.y] -> Top-Left no HTML
                // [r.x + r.w, r.y] -> Top-Right no HTML
                // [r.x, r.y + r.h] -> Bottom-Left no HTML
                // [r.x + r.w, r.y + r.h] -> Bottom-Right no HTML
                const pTL = vp.convertToPdfPoint(r.x * vp.width, r.y * vp.height);
                const pTR = vp.convertToPdfPoint((r.x + r.w) * vp.width, r.y * vp.height);
                const pBL = vp.convertToPdfPoint(r.x * vp.width, (r.y + r.h) * vp.height);
                const pBR = vp.convertToPdfPoint((r.x + r.w) * vp.width, (r.y + r.h) * vp.height);
                
                const xs = [pTL[0], pTR[0], pBL[0], pBR[0]];
                const ys = [pTL[1], pTR[1], pBL[1], pBR[1]];
                const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
                
                // QuadPoints no padrão ISO 32000-1 para PDF-XChange / leitores compatíveis:
                // p1 (top-left), p2 (top-right), p3 (bottom-left), p4 (bottom-right)
                const quadPoints = [
                    pTL[0], pTL[1],
                    pTR[0], pTR[1],
                    pBL[0], pBL[1],
                    pBR[0], pBR[1]
                ];
                
                const annotDict = {
                    Type: 'Annot',
                    Subtype: 'Highlight',
                    Rect: rect,
                    QuadPoints: quadPoints,
                    C: rgb,
                    CA: 0.45,
                    F: 4,
                    NM: PDFString.of(generateAnnotId('hl', `${hIdx}-${Math.round(r.x * 1000)}`, pageNum)),
                    Contents: PDFHexString.fromText(h.text || ''),
                    T: PDFHexString.fromText('BookOS'),
                    M: PDFString.of(new Date().toISOString())
                };
                
                const ref = doc.context.register(doc.context.obj(annotDict));
                newAnnots.push(ref);
            }
        }

        // 2. Inserir Notas de Texto (Sticky Notes) do BookOS nesta página
        const pageNotes = (b.notes || []).filter(n => n.page === pageNum);
        for (let nIdx = 0; nIdx < pageNotes.length; nIdx++) {
            const n = pageNotes[nIdx];
            const box = page.getCropBox() || page.getMediaBox();
            const rect = [
                box.x + 16 + (nIdx * 24),
                box.y + box.height - 40,
                box.x + 36 + (nIdx * 24),
                box.y + box.height - 20
            ];
            
            const annotDict = {
                Type: 'Annot',
                Subtype: 'Text',
                Rect: rect,
                Contents: PDFHexString.fromText(n.text || ''),
                Name: 'Comment',
                C: [1, 0.85, 0.2],
                F: 4,
                NM: PDFString.of(generateAnnotId('note', nIdx, pageNum)),
                T: PDFHexString.fromText('BookOS'),
                M: PDFString.of(new Date().toISOString())
            };
            
            const ref = doc.context.register(doc.context.obj(annotDict));
            newAnnots.push(ref);
        }

        page.node.set(PDFName.of('Annots'), newAnnots);
    }

    const modifiedBytes = await doc.save({ useObjectStreams: false });
    
    // Substituição segura no mesmo volume através do comando nativo Rust
    if(exportCopy){const version=(Number(b.exportVersion)||0)+1;const result=await universalInvoke('save_versioned_copy',{filePath:b.path,data:Array.from(modifiedBytes),version,page:b.page||1});if(!result.success)throw Error(result.message);b.exportVersion=version;await nativeSaveConfig();status.textContent=result.message;return true;}
    const result = await universalInvoke('safe_save_pdf', {
        filePath: b.path,
        data: Array.from(modifiedBytes),
        expectedModified: before.last_modified
    });

    if (result.success) {
        const meta = await universalInvoke('get_file_metadata', { filePath: b.path });
        b.lastModified = meta.last_modified;
        b.size = meta.size;
        await nativeSaveConfig();
        const msg = '✓ Anotações gravadas com sucesso no arquivo original!';
        status.textContent = msg;
        if (typeof showToast === 'function') showToast(msg);
        console.log('BookOS: Anotações gravadas com sucesso em', b.path);
        setTimeout(() => { if (status.textContent.includes('gravadas')) status.textContent = ''; }, 4000);
        return true;
    } else {
        throw new Error(result.message);
    }
}

// Exportar cópia versionada (Ctrl + Shift + S)
async function nativeExportVersionedCopy(b) {
    if (!b || b.format !== 'pdf') throw new Error('Formato não suportado para exportação.');
    if (!b.path) await nativeResolveOriginal(b);

    if (!window.PDFLib) {
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'vendor/pdf-lib.min.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Exportador PDF indisponível.'));
            document.head.append(script);
        });
    }

    const { PDFDocument } = window.PDFLib;
    const rawBytes = await universalInvoke('read_binary_file', { filePath: b.path });
    const doc = await PDFDocument.load(new Uint8Array(rawBytes), { ignoreEncryption: true });

    const version = (Number(b.exportVersion) || 0) + 1;
    const pageNumber = b.page || 1;
    const label = 'V' + String(version).padStart(2, '0');
    
    const keywords = doc.getKeywords();
    doc.setKeywords([keywords || '', 'BookOS ' + label, 'Pagina ' + pageNumber].filter(Boolean));
    const modifiedBytes = await doc.save({ useObjectStreams: false });

    const result = await universalInvoke('save_versioned_copy', {
        filePath: b.path,
        data: Array.from(modifiedBytes),
        version: version,
        page: pageNumber
    });

    if (result.success) {
        b.exportVersion = version;
        await nativeSaveConfig();
        status.textContent = '✓ ' + result.message;
        setTimeout(() => { if (status.textContent.includes('exportada')) status.textContent = ''; }, 4000);
        return true;
    } else {
        throw new Error(result.message);
    }
}

let externalOpenQueue = null;

async function openBookFromPath(filePath) {
    if (!isElectron || !filePath) return false;
    if (typeof openBook !== 'function' || typeof books === 'undefined' || !Array.isArray(books)) {
        externalOpenQueue = filePath;
        return false;
    }
    try {
        const meta = await universalInvoke('get_file_metadata', { filePath });
        if (!meta || !meta.path) return false;
        clearIgnoredBook(meta);
        const ext = meta.format === 'epub' ? 'epub' : 'pdf';
        const targetNorm = normPath(meta.path);
        const titleNorm = normBookTitle(meta.name);
        let b = books.find(x =>
            (x.path && normPath(x.path) === targetNorm) ||
            ((x.format || 'pdf') === ext && normBookTitle(x.pdf?.name || x.title) === titleNorm && Number(x.size || 0) === Number(meta.size || 0))
        );
        if (b) {
            b.path = meta.path;
            b.size = meta.size;
            b.lastModified = meta.last_modified;
            hydrateBook(b);
        } else {
            b = {
                id: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random()),
                title: meta.name.replace(/\.(pdf|epub)$/i, ''),
                format: ext,
                path: meta.path,
                size: meta.size,
                lastModified: meta.last_modified,
                sourceKey: meta.name + '|' + meta.size + '|' + meta.last_modified,
                page: 1,
                completed: false,
                notes: [],
                marks: [],
                highlights: [],
                epMarks: []
            };
            hydrateBook(b);
            books.push(b);
        }
        await nativeSaveConfig();
        await syncIndexedDB();
        await openBook(b.id);
        return true;
    } catch (e) {
        console.error('Erro ao abrir arquivo externo:', e);
        if (typeof error === 'function') error(e);
        return false;
    }
}

async function consumePendingOpenBook(peekPathOnly) {
    if (!isElectron) return null;
    try {
        const p = externalOpenQueue || await universalInvoke('consume_pending_open_file');
        externalOpenQueue = null;
        if (!p) return null;
        if (peekPathOnly) return p;
        await openBookFromPath(p);
        return p;
    } catch (e) {
        console.warn('Falha ao verificar arquivo pendente:', e);
        return null;
    }
}

async function openDefaultPdfSettings() {
    if (!isElectron) return false;
    try {
        return await universalInvoke('open_default_apps_settings');
    } catch (e) {
        if (typeof error === 'function') error(e);
        return false;
    }
}

if (isElectron && window.bookOSApi && typeof window.bookOSApi.on === 'function') {
    window.bookOSApi.on('open-external-book', filePath => {
        if (filePath) openBookFromPath(filePath);
    });
    window.bookOSApi.on('library-folder-sync', payload => {
        if (payload && payload.folderPath && Array.isArray(payload.files)) {
            if (appConfig.library_folder && normPath(payload.folderPath) !== normPath(appConfig.library_folder)) return;
            reconcileLibraryWithFiles(payload.folderPath, payload.files, { fromWatcher: true });
        }
    });
}

// Exportação explícita para o escopo global (window)
window.nativeInit = nativeInit;
window.nativeSaveConfig = nativeSaveConfig;
window.nativeScanAndSync = nativeScanAndSync;
window.nativeResolveOriginal = nativeResolveOriginal;
window.nativeSavePDFAnnotations = nativeSavePDFAnnotations;
window.nativeExportVersionedCopy = b=>nativeSavePDFAnnotations(b,true);
window.cloneSerializableBook = cloneSerializableBook;
window.deduplicateBooks = deduplicateBooks;
window.openBookFromPath = openBookFromPath;
window.consumePendingOpenBook = consumePendingOpenBook;
window.openDefaultPdfSettings = openDefaultPdfSettings;
window.markBooksRemovedFromApp = markBooksRemovedFromApp;
window.clearIgnoredBook = clearIgnoredBook;
window.reconcileLibraryWithFiles = reconcileLibraryWithFiles;
