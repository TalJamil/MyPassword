const path = require('path');
const { rcedit } = require('rcedit');

module.exports = async function (context) {
  const exePath = path.join(context.appOutDir, 'MyPassword.exe');
  const icoPath = path.resolve(__dirname, '..', 'electron', 'icon.ico');

  console.log('  • applying custom icon to', exePath);

  await rcedit(exePath, {
    icon: icoPath,
    'version-string': {
      ProductName: 'MyPassword',
      FileDescription: 'MyPassword - Password Manager',
      CompanyName: 'MyPassword',
      InternalName: 'MyPassword',
      OriginalFilename: 'MyPassword.exe',
    },
    'product-version': '1.1.0',
    'file-version': '1.1.0',
  });

  console.log('  • custom icon applied successfully');
};
