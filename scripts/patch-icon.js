const fs = require('fs');
const resedit = require('resedit');

function patchExe(exePath, icoPath) {
    if (!fs.existsSync(exePath)) {
        console.warn('Target exe does not exist:', exePath);
        return;
    }
    const buf = fs.readFileSync(exePath);
    const exe = resedit.NtExecutable.from(buf);
    const res = resedit.NtExecutableResource.from(exe);
    const iconFile = resedit.Data.IconFile.from(fs.readFileSync(icoPath));
    
    resedit.Resource.IconGroupEntry.replaceIconsForResource(
        res.entries,
        1,
        1033,
        iconFile.icons.map(item => item.data)
    );
    res.outputResource(exe);
    const patchedBuf = Buffer.from(exe.generate());
    fs.writeFileSync(exePath, patchedBuf);
    console.log('Successfully patched icon for:', exePath);
}

patchExe('node_modules/electron/dist/electron.exe', 'electron/assets/icon.ico');
