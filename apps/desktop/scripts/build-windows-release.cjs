const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { version, build } = require('../package.json');

const appDir = path.resolve(__dirname, '..');

function run(script, args, env) {
  execFileSync(process.execPath, [path.join(__dirname, script), ...args], {
    cwd: appDir, env, stdio: 'inherit', windowsHide: true,
  });
}

async function verifyInstaller(stage, installer) {
  const manifest = fs.readFileSync(path.join(stage, 'latest.yml'), 'utf8');
  const field = name => manifest.match(new RegExp('^' + name + ': ([^\\r\\n]+)', 'm'))?.[1];
  const digest = createHash('sha512');
  for await (const chunk of fs.createReadStream(path.join(stage, installer))) digest.update(chunk);
  if (field('version') !== version || field('path') !== installer || field('sha512') !== digest.digest('base64')) {
    throw new Error('The Windows update manifest does not match the installer.');
  }
}

function removeScratch(directory) {
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  console.log('Removed release scratch folder ' + directory);
}

async function main() {
  const args = process.argv.slice(2);
  const portableOnly = args.length === 1 && args[0] === '--portable';
  if (args.length && !portableOnly) throw new Error('Expected no arguments or --portable.');

  const output = path.resolve(appDir, process.env.OPENDESKMATE_WINDOWS_RELEASE_DIR || build.directories.output);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeskmate-release-'));
  const installer = `OpenDeskmate-${version}-win-x64-installer.exe`;
  const portable = `OpenDeskmate-${version}-win-x64-portable.exe`;
  let copies;
  try {
    const temporary = path.join(stage, 'temp');
    fs.mkdirSync(temporary);
    const env = { ...process.env, TEMP: temporary, TMP: temporary };
    run('package.cjs', [
      '--win', ...(portableOnly ? ['portable'] : []), '--x64', '--publish', 'never',
      '--config.directories.output=' + stage,
    ], env);

    const unpacked = path.join(stage, 'win-unpacked');
    require('./bundle-mcp.cjs').verifyMcp(path.join(unpacked, 'resources', 'skills'),
      path.join(unpacked, 'OpenDeskmate.exe'), path.join(unpacked, 'resources', 'nodejs', 'x64', 'node.exe'));
    if (!portableOnly) {
      await verifyInstaller(stage, installer);
      run('smoke-windows-package.cjs', [
        path.join(stage, 'win-unpacked', 'OpenDeskmate.exe'), path.join(stage, 'installer-profile'), version, 'portable',
      ], env);
    }
    run('smoke-windows-package.cjs', [path.join(stage, portable), path.join(stage, 'portable-profile'), version, 'portable'], env);

    fs.mkdirSync(output, { recursive: true });
    copies = fs.mkdtempSync(path.join(output, '.verified-'));
    const artifacts = portableOnly ? [portable] : [installer, installer + '.blockmap', portable, 'latest.yml'];
    for (const artifact of artifacts) fs.copyFileSync(path.join(stage, artifact), path.join(copies, artifact));
    for (const artifact of artifacts) fs.renameSync(path.join(copies, artifact), path.join(output, artifact));
    console.log('Verified Windows packages saved to ' + output);
  } finally {
    try {
      if (copies) removeScratch(copies);
    } finally {
      removeScratch(stage);
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
