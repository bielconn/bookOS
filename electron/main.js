const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');

let mainWindow = null;
let activeFolderWatcher = null;
let watchedFolderPath = null;
let watchedFilesSnapshot = new Map();
let watchDebounceTimer = null;
let watchRetryCount = 0;
const savingPaths = new Set();

function normFsPath(p) {
  return String(p || '').trim().toLowerCase().replace(/\//g, '\\').replace(/\\+$/, '');
}

function isIgnoredWatchFilename(filename) {
  if (!filename) return false;
  const s = String(filename);
  return /\.bookos_(tmp_[^\\/.]+(?:\.tmp)?|backup\.pdf)$/i.test(s) ||
    /\.(crdownload|part|tmp|opdownload)$/i.test(s);
}

function scanFolderFiles(folderPath) {
  const results = [];
  const stack = [folderPath];

  while (stack.length > 0) {
    const currentDir = stack.pop();
    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase().replace('.', '');
          if (ext === 'pdf' || ext === 'epub') {
            try {
              const stat = fs.statSync(fullPath);
              results.push({
                name: entry.name,
                path: fullPath,
                size: stat.size,
                last_modified: stat.mtimeMs,
                format: ext
              });
            } catch {
              // Ignore unreadable file
            }
          }
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }

  results.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  return results;
}

function isFileReadyForImport(filePath, size) {
  if (!size || size <= 0) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    fs.closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

function stopWatchingLibraryFolder() {
  if (watchDebounceTimer) {
    clearTimeout(watchDebounceTimer);
    watchDebounceTimer = null;
  }
  if (activeFolderWatcher) {
    try { activeFolderWatcher.close(); } catch {}
    activeFolderWatcher = null;
  }
  watchedFolderPath = null;
  watchedFilesSnapshot.clear();
  watchRetryCount = 0;
}

function scheduleWatchReconcile(delayMs = 350) {
  if (!watchedFolderPath) return;
  if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
  watchDebounceTimer = setTimeout(() => {
    watchDebounceTimer = null;
    reconcileWatchedFolder();
  }, delayMs);
}

function reconcileWatchedFolder() {
  if (!watchedFolderPath || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (!fs.existsSync(watchedFolderPath) || !fs.statSync(watchedFolderPath).isDirectory()) {
      return;
    }
  } catch {
    return;
  }

  const scanned = scanFolderFiles(watchedFolderPath);
  const readyFiles = [];
  let hasPendingNewFile = false;

  for (const f of scanned) {
    const key = normFsPath(f.path);
    const known = watchedFilesSnapshot.has(key);
    if (!known && !isFileReadyForImport(f.path, f.size)) {
      hasPendingNewFile = true;
      continue;
    }
    readyFiles.push(f);
  }

  let changed = readyFiles.length !== watchedFilesSnapshot.size;
  if (!changed) {
    for (const f of readyFiles) {
      const prev = watchedFilesSnapshot.get(normFsPath(f.path));
      if (!prev || prev.size !== f.size || Math.abs(prev.last_modified - f.last_modified) > 1000) {
        changed = true;
        break;
      }
    }
  }

  if (changed) {
    const nextMap = new Map();
    for (const f of readyFiles) {
      nextMap.set(normFsPath(f.path), { size: f.size, last_modified: f.last_modified });
    }
    watchedFilesSnapshot = nextMap;
    mainWindow.webContents.send('library-folder-sync', {
      folderPath: watchedFolderPath,
      files: readyFiles
    });
  }

  if (hasPendingNewFile && watchRetryCount < 20) {
    watchRetryCount++;
    scheduleWatchReconcile(500);
  } else {
    watchRetryCount = 0;
  }
}

function startWatchingLibraryFolder(folderPath) {
  if (!folderPath) {
    stopWatchingLibraryFolder();
    return false;
  }
  try {
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      return false;
    }
  } catch {
    return false;
  }

  if (activeFolderWatcher && normFsPath(watchedFolderPath) === normFsPath(folderPath)) {
    return true;
  }

  stopWatchingLibraryFolder();
  watchedFolderPath = folderPath;

  const initialFiles = scanFolderFiles(folderPath);
  for (const f of initialFiles) {
    watchedFilesSnapshot.set(normFsPath(f.path), { size: f.size, last_modified: f.last_modified });
  }

  try {
    activeFolderWatcher = fs.watch(folderPath, { recursive: true, persistent: false }, (eventType, filename) => {
      if (!watchedFolderPath) return;
      if (filename) {
        if (isIgnoredWatchFilename(filename)) return;
        const full = path.join(watchedFolderPath, String(filename));
        if (savingPaths.has(normFsPath(full))) return;
      }
      watchRetryCount = 0;
      scheduleWatchReconcile(350);
    });
    activeFolderWatcher.on('error', (err) => {
      console.warn('Watcher error:', err);
    });
    return true;
  } catch (err) {
    console.warn('Falha ao iniciar monitoramento da pasta:', err);
    stopWatchingLibraryFolder();
    return false;
  }
}

function extractBookArg(argv) {
  for (const raw of (argv || []).slice(1)) {
    if (!raw || typeof raw !== 'string' || raw.startsWith('-')) continue;
    const cleaned = raw.replace(/^"(.*)"$/, '$1').trim();
    if (!/\.(pdf|epub)$/i.test(cleaned)) continue;
    try {
      const resolved = path.resolve(cleaned);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {}
  }
  return null;
}

let pendingOpenFilePath = extractBookArg(process.argv);
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine) => {
    const filePath = extractBookArg(commandLine);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    if (filePath) {
      pendingOpenFilePath = filePath;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('open-external-book', filePath);
      }
    }
  });
}

function getAppDataDir() {
  const dir = path.join(app.getPath('userData'), 'BookOSData');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getDefaultBooksFolder() {
  const home = process.env.USERPROFILE || process.env.HOME || 'C:\\Users\\user';
  const candidates = [
    path.join(home, 'Downloads', 'Pessoal', 'Livros PDF'),
    path.join(home, 'Downloads', 'Livros PDF')
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {}
  }
  return '';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b1220',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false // Permite carregar recursos locais e fontes PDF
    }
  });

  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, '..', 'frontend', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

// -------------------------------------------------------------
// IPC HANDLERS - EQUIVALENTES AOS COMANDOS NATIVOS RUST
// -------------------------------------------------------------

ipcMain.handle('get_default_books_folder', async () => {
  return getDefaultBooksFolder();
});

ipcMain.handle('pick_folder', async () => {
  const defaultInitial = getDefaultBooksFolder();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Selecione a pasta de livros do BookOS',
    defaultPath: defaultInitial || undefined,
    properties: ['openDirectory']
  });

  if (result.canceled || !result.filePaths.length) {
    return null;
  }
  return result.filePaths[0];
});

ipcMain.handle('scan_folder', async (event, { folderPath }) => {
  if (!folderPath || !fs.existsSync(folderPath)) {
    throw new Error('A pasta informada não existe ou não é um diretório válido.');
  }
  return scanFolderFiles(folderPath);
});

ipcMain.handle('watch_folder', async (event, { folderPath }) => {
  if (!folderPath) {
    stopWatchingLibraryFolder();
    return false;
  }
  return startWatchingLibraryFolder(folderPath);
});

ipcMain.handle('check_paths_exist', async (event, { paths }) => {
  const result = {};
  for (const p of Array.isArray(paths) ? paths : []) {
    if (!p || typeof p !== 'string') continue;
    try {
      result[p] = fs.existsSync(p);
    } catch {
      result[p] = false;
    }
  }
  return result;
});

ipcMain.handle('read_binary_file', async (event, { filePath }) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Arquivo não encontrado: ${filePath}`);
  }
  const buffer = await fs.promises.readFile(filePath);
  // Retorna como Uint8Array serializável pelo IPC
  return new Uint8Array(buffer);
});

ipcMain.handle('get_file_metadata', async (event, { filePath }) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Arquivo não encontrado: ${filePath}`);
  }
  const stat = await fs.promises.stat(filePath);
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  return {
    name: path.basename(filePath),
    path: filePath,
    size: stat.size,
    last_modified: stat.mtimeMs,
    format: ext
  };
});

ipcMain.handle('safe_save_pdf', async (event, { filePath, data, expectedModified }) => {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`O arquivo original não existe: ${filePath}`);
  }

  const stat = await fs.promises.stat(filePath);

  const parentDir = path.dirname(filePath);
  const parsed = path.parse(filePath);
  const backupPath = path.join(parentDir, `${parsed.name}.bookos_backup.pdf`);
  const tempPath = path.join(parentDir, `${parsed.name}.bookos_tmp_${crypto.randomUUID()}.tmp`);

  const buffer = Buffer.from(data);
  const normTarget = normFsPath(filePath);
  savingPaths.add(normTarget);

  try {
    // 1. Gravar no arquivo temporário no mesmo diretório
    await fs.promises.writeFile(tempPath, buffer);

    // 2. Fazer cópia de backup do original
    try {
      await fs.promises.copyFile(filePath, backupPath);
    } catch (backupErr) {
      if (fs.existsSync(tempPath)) {
        await fs.promises.unlink(tempPath).catch(() => {});
      }
      throw new Error(`Falha ao criar cópia de segurança antes do salvamento: ${backupErr.message}`);
    }

    // 3. Sobrescrever o arquivo original
    try {
      await fs.promises.writeFile(filePath, buffer);
      // Remover temporário
      if (fs.existsSync(tempPath)) {
        await fs.promises.unlink(tempPath).catch(() => {});
      }
      // Remover backup após sucesso
      if (fs.existsSync(backupPath)) {
        await fs.promises.unlink(backupPath).catch(() => {});
      }

      try {
        const afterStat = await fs.promises.stat(filePath);
        if (watchedFilesSnapshot.has(normTarget)) {
          watchedFilesSnapshot.set(normTarget, { size: afterStat.size, last_modified: afterStat.mtimeMs });
        }
      } catch {}

      return {
        success: true,
        path: filePath,
        backup_path: null,
        message: 'Anotações gravadas diretamente no PDF original com sucesso.'
      };
    } catch (writeErr) {
      // Restaurar original a partir do backup
      if (fs.existsSync(backupPath)) {
        await fs.promises.copyFile(backupPath, filePath).catch(() => {});
      }
      if (fs.existsSync(tempPath)) {
        await fs.promises.unlink(tempPath).catch(() => {});
      }
      throw new Error(`Não foi possível sobrescrever o PDF original (verifique se está aberto e bloqueado em outro programa): ${writeErr.message}`);
    }
  } finally {
    setTimeout(() => savingPaths.delete(normTarget), 1000);
  }
});

ipcMain.handle('save_versioned_copy', async (event, { filePath, data, version, page }) => {
  const parsed = path.parse(filePath);
  const filename = `${parsed.name} - V${String(version).padStart(2, '0')} - Pag ${page}.pdf`;
  const target = path.join(parsed.dir, filename);

  const buffer = Buffer.from(data);
  await fs.promises.writeFile(target, buffer);

  return {
    success: true,
    path: target,
    backup_path: null,
    message: `Cópia versionada exportada: ${filename}`
  };
});

ipcMain.handle('load_app_data', async () => {
  const dir = getAppDataDir();
  const file = path.join(dir, 'bookos_library.json');
  if (!fs.existsSync(file)) {
    return {
      library_folder: null,
      books: []
    };
  }
  const content = await fs.promises.readFile(file, 'utf8');
  try {
    return JSON.parse(content);
  } catch (e) {
    return {
      library_folder: null,
      books: []
    };
  }
});

ipcMain.handle('save_app_data', async (event, { data }) => {
  const dir = getAppDataDir();
  const file = path.join(dir, 'bookos_library.json');
  await fs.promises.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  return true;
});

ipcMain.handle('export_backup', async (event, { destinationPath }) => {
  const dir = getAppDataDir();
  const sourceFile = path.join(dir, 'bookos_library.json');
  if (!fs.existsSync(sourceFile)) {
    throw new Error('Nenhum dado salvo para exportar.');
  }

  let dest = destinationPath;
  if (!dest) {
    const home = process.env.USERPROFILE || process.env.HOME || 'C:\\Users\\user';
    dest = path.join(home, 'Downloads', 'BookOS_Backup.json');
  }

  await fs.promises.copyFile(sourceFile, dest);
  return dest;
});

ipcMain.handle('import_backup', async (event, { sourcePath }) => {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new Error('Arquivo de backup não encontrado.');
  }
  const content = await fs.promises.readFile(sourcePath, 'utf8');
  const val = JSON.parse(content);
  const dir = getAppDataDir();
  const file = path.join(dir, 'bookos_library.json');
  await fs.promises.writeFile(file, JSON.stringify(val, null, 2), 'utf8');
  return val;
});

ipcMain.handle('save_summary_file', async (event, { content, defaultFileName, format }) => {
  const isText = format === 'txt' || format === 'text';
  const isHtml = format === 'html';
  const ext = isHtml ? 'html' : (isText ? 'txt' : 'md');
  const safeName = String(defaultFileName || `resumo.${ext}`).replace(/[<>:"/\\|?*]+/g, '_');
  const filters = isHtml
    ? [{ name: 'Landing Page (.html)', extensions: ['html'] }, { name: 'Markdown (.md)', extensions: ['md'] }, { name: 'Texto (.txt)', extensions: ['txt'] }]
    : isText
      ? [{ name: 'Texto (.txt)', extensions: ['txt'] }, { name: 'Markdown (.md)', extensions: ['md'] }, { name: 'Landing Page (.html)', extensions: ['html'] }]
      : [{ name: 'Markdown (.md)', extensions: ['md'] }, { name: 'Texto (.txt)', extensions: ['txt'] }, { name: 'Landing Page (.html)', extensions: ['html'] }];
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Salvar resumo das marcações',
    defaultPath: safeName,
    filters
  });
  if (res.canceled || !res.filePath) {
    return { canceled: true };
  }
  await fs.promises.writeFile(res.filePath, String(content || ''), 'utf8');
  return { canceled: false, path: res.filePath };
});

ipcMain.handle('open_summary_html', async (event, { html, defaultFileName }) => {
  const rawName = String(defaultFileName || 'resumo.html').replace(/[<>:"/\\|?*]+/g, '_');
  const fileName = rawName.toLowerCase().endsWith('.html') ? rawName : rawName + '.html';
  const tempPath = path.join(app.getPath('temp'), fileName);
  await fs.promises.writeFile(tempPath, String(html || ''), 'utf8');
  const errMsg = await shell.openPath(tempPath);
  if (errMsg) {
    throw new Error(errMsg);
  }
  return { path: tempPath };
});

ipcMain.handle('consume_pending_open_file', () => {
  const filePath = pendingOpenFilePath;
  pendingOpenFilePath = null;
  return filePath;
});

ipcMain.handle('open_default_apps_settings', async () => {
  await shell.openExternal('ms-settings:defaultapps');
  return true;
});

// -------------------------------------------------------------
// APP LIFECYCLE
// -------------------------------------------------------------

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  stopWatchingLibraryFolder();
});

app.on('window-all-closed', () => {
  stopWatchingLibraryFolder();
  if (process.platform !== 'darwin') app.quit();
});
