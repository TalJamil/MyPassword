const path = require('path');
const { rcedit } = require('rcedit');
const { version } = require('../package.json');

// electron-builder is configured with `signAndEditExecutable: false` (no code
// signing certificate), which also skips its own resource editing — so the icon
// and version metadata are stamped onto MyPassword.exe here instead.
//
// The version is read from package.json rather than written out again, so the
// version shown in the exe's Properties dialog cannot drift away from the real
// one, which is what happened while it was hardcoded.
module.exports = async function (context) {
  const exePath = path.join(context.appOutDir, 'MyPassword.exe');
  const icoPath = path.resolve(__dirname, '..', 'electron', 'icon.ico');

  console.log(`  • stamping icon and version ${version} onto`, exePath);

  await rcedit(exePath, {
    icon: icoPath,
    'version-string': {
      ProductName: 'MyPassword',
      FileDescription: 'MyPassword - Password Manager',
      CompanyName: 'MyPassword',
      InternalName: 'MyPassword',
      OriginalFilename: 'MyPassword.exe',
      LegalCopyright: `© ${new Date().getFullYear()} MyPassword`,
    },
    'product-version': version,
    'file-version': version,
  });

  console.log('  • icon and version applied successfully');
};
