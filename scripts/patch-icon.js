const fs = require('fs');
const path = require('path');
const JSZip = require('../frontend/vendor/jszip.min.js');
const resedit = require('resedit');

function patchExeBuffer(exeBuf, icoBuf) {
    const exe = resedit.NtExecutable.from(exeBuf);
    const res = resedit.NtExecutableResource.from(exe);
    const iconFile = resedit.Data.IconFile.from(icoBuf);
    
    resedit.Resource.IconGroupEntry.replaceIconsForResource(
        res.entries,
        1,
        1033,
        iconFile.icons.map(item => item.data)
    );
    res.outputResource(exe);
    return Buffer.from(exe.generate());
}

async function run() {
    const icoPath = path.join(__dirname, '..', 'electron', 'assets', 'icon.ico');
    const icoBuf = fs.readFileSync(icoPath);

    // 1. Patch node_modules/electron/dist/electron.exe
    const nodeModulesElectron = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
    if (fs.existsSync(nodeModulesElectron)) {
        const patched = patchExeBuffer(fs.readFileSync(nodeModulesElectron), icoBuf);
        fs.writeFileSync(nodeModulesElectron, patched);
        console.log('Patched node_modules electron.exe');
    }

    // 2. Patch Electron cache zip
    const cacheDir = path.join(process.env.LOCALAPPDATA || '', 'electron', 'Cache');
    if (fs.existsSync(cacheDir)) {
        const files = fs.readdirSync(cacheDir).filter(f => f.endsWith('.zip'));
        for (const f of files) {
            const zipPath = path.join(cacheDir, f);
            try {
                const zipBuf = fs.readFileSync(zipPath);
                const zip = await JSZip.loadAsync(zipBuf);
                if (zip.file('electron.exe')) {
                    const exeBuf = await zip.file('electron.exe').async('nodebuffer');
                    const patchedExe = patchExeBuffer(exeBuf, icoBuf);
                    zip.file('electron.exe', patchedExe);
                    const newZipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
                    fs.writeFileSync(zipPath, newZipBuf);
                    console.log('Patched cache zip:', f);
                }
            } catch (e) {
                console.warn('Could not patch cache zip:', f, e.message);
            }
        }
    }
}

run().catch(console.error);
