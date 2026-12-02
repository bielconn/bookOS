const fs = require('fs');
const path = require('path');
const resedit = require('resedit');

function patchWindowsExecutable(exePath, icoPath, version) {
  const exeBuf = fs.readFileSync(exePath);
  const icoBuf = fs.readFileSync(icoPath);

  const exe = resedit.NtExecutable.from(exeBuf);
  const res = resedit.NtExecutableResource.from(exe);
  const iconFile = resedit.Data.IconFile.from(icoBuf);

  resedit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    1033,
    iconFile.icons.map(item => item.data)
  );

  const verParts = String(version || '0.3.0').split('.').map(n => parseInt(n, 10) || 0);
  const [maj, min, pat, bld] = [verParts[0] || 0, verParts[1] || 3, verParts[2] || 0, verParts[3] || 0];
  const vis = resedit.Resource.VersionInfo.fromEntries(res.entries);
  if (vis.length > 0) {
    const vi = vis[0];
    vi.setFileVersion(maj, min, pat, bld, 1033);
    vi.setProductVersion(maj, min, pat, bld, 1033);
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        CompanyName: 'BookOS',
        FileDescription: 'BookOS',
        FileVersion: `${maj}.${min}.${pat}`,
        InternalName: 'BookOS',
        LegalCopyright: 'BookOS',
        OriginalFilename: 'BookOS.exe',
        ProductName: 'BookOS',
        ProductVersion: `${maj}.${min}.${pat}`
      }
    );
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.join(context.packager.projectDir, 'electron', 'assets', 'icon.ico');
  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) return;

  patchWindowsExecutable(exePath, icoPath, context.packager.appInfo.version);
  console.log('afterPack: patched icon & VersionInfo on', exePath);
};
