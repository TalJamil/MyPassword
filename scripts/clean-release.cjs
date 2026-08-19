const fs = require('fs');
const path = require('path');

// Leaves `release/` holding exactly one thing: the installer to hand to a user.
//
// electron-builder also drops `builder-debug.yml` and the `win-unpacked/`
// staging directory next to it. Both are build intermediates, and having three
// entries in the output folder invites shipping the wrong one. `win-unpacked` is
// regenerated from scratch on every build, so nothing is lost by removing it.
module.exports = async function (context) {
  const outDir = context.outDir ?? path.resolve(__dirname, '..', 'release');
  const keep = new Set(
    (context.artifactPaths ?? []).map((p) => path.basename(p)).filter((name) => name.endsWith('.exe')),
  );

  for (const entry of fs.readdirSync(outDir)) {
    if (keep.has(entry)) continue;
    fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
    console.log(`  • removed build intermediate ${entry}`);
  }

  const remaining = fs.readdirSync(outDir);
  console.log(`  • release output: ${remaining.join(', ') || '(empty)'}`);
};
