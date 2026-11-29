const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');

let mainWindow = null;

function getAppDataDir() {
  const dir = path.join(app.getPath('userData'), 'BookOSData');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getDefaultBooksFolder() {
  const home = process.env.USERPROFILE || process.env.HOME || 'C:\\Users\\user';
  const defaultPath = path.join(home, 'Downloads', 'Livros PDF');
  if (fs.existsSync(defaultPath)) {
    return defaultPath;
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
            } catch (statErr) {
              // Ignore unreadable file
            }
          }
        }
      }
    } catch (readErr) {
      // Ignore unreadable directory
    }
  }

  results.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  return results;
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

// -------------------------------------------------------------
// SISTEMA DE ATUALIZAÇÃO AUTOMÁTICA
// -------------------------------------------------------------

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'BookOS-Updater' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(fetchJson(res.headers.location));
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`GitHub HTTP ${res.statusCode}`));
      }
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

ipcMain.handle('check_bookos_update', async () => {
  try {
    const release = await fetchJson('https://api.github.com/repos/bielconn/bookOS-atualizacoes/releases/latest');
    const tag = release.tag_name || '';
    const version = tag.replace(/^v/, '');
    const currentVersion = app.getVersion();

    const asset = Array.isArray(release.assets) && release.assets.find(x => 
      x.name && (x.name.endsWith('-x64-setup.exe') || x.name.endsWith('_x64-setup.exe') || x.name.endsWith('.exe'))
    );

    return {
      update_available: version !== currentVersion,
      version: version,
      current_version: currentVersion,
      asset_name: asset ? asset.name : null,
      size: asset ? asset.size : null
    };
  } catch (e) {
    throw new Error(`Falha ao verificar atualização: ${e.message}`);
  }
});

ipcMain.handle('download_bookos_update', async () => {
  const release = await fetchJson('https://api.github.com/repos/bielconn/bookOS-atualizacoes/releases/latest');
  const asset = Array.isArray(release.assets) && release.assets.find(x => 
    x.name && (x.name.endsWith('-x64-setup.exe') || x.name.endsWith('_x64-setup.exe') || x.name.endsWith('.exe'))
  );

  if (!asset || !asset.browser_download_url) {
    throw new Error('Instalador Windows x64 não encontrado na release.');
  }

  const name = asset.name;
  const url = asset.browser_download_url;
  const tempDir = app.getPath('temp');
  const installerPath = path.join(tempDir, `BookOS-Update-${name}`);

  return new Promise((resolve, reject) => {
    function downloadFile(targetUrl) {
      https.get(targetUrl, { headers: { 'User-Agent': 'BookOS-Updater' } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return downloadFile(res.headers.location);
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`Falha no download: HTTP ${res.statusCode}`));
        }

        const total = parseInt(res.headers['content-length'] || asset.size || 0, 10);
        let downloaded = 0;
        const outStream = fs.createWriteStream(installerPath);

        res.on('data', chunk => {
          downloaded += chunk.length;
          const percent = total > 0 ? Math.min(100, Math.round((downloaded * 100) / total)) : 0;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('bookos-update-progress', { downloaded, total, percent });
          }
        });

        res.pipe(outStream);

        outStream.on('finish', () => {
          outStream.close(() => resolve(installerPath));
        });

        outStream.on('error', err => {
          fs.unlink(installerPath, () => {});
          reject(err);
        });
      }).on('error', reject);
    }

    downloadFile(url);
  });
});

ipcMain.handle('install_bookos_update', async (event, { installerPath }) => {
  if (!installerPath || !fs.existsSync(installerPath)) {
    throw new Error('Instalador não encontrado no sistema.');
  }

  const child = spawn(installerPath, ['/S', '/UPDATE', '/R'], {
    detached: true,
    stdio: 'ignore'
  });
  child.unref();

  setTimeout(() => {
    app.exit(0);
  }, 800);
  return true;
});

// -------------------------------------------------------------
// APP LIFECYCLE
// -------------------------------------------------------------

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
