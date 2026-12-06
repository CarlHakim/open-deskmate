/**
 * Download Node.js standalone binaries for bundling with the Electron app.
 *
 * Downloads Node.js v22.23.5 for:
 * - macOS x64
 * - macOS arm64
 * - Windows x64
 *
 * Usage: node scripts/download-nodejs.cjs
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NODE_VERSION = '22.23.5';
const BASE_URL = `https://nodejs.org/dist/v${NODE_VERSION}`;

const PLATFORMS = [
  {
    name: 'darwin-x64',
    file: `node-v${NODE_VERSION}-darwin-x64.tar.gz`,
    sha256: 'c53383238206b9ae4db23c5d8a63645e2e753bec8ab51a49cc81939aa64e9422',
  },
  {
    name: 'darwin-arm64',
    file: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`,
    sha256: 'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d',
  },
  {
    name: 'win32-x64',
    file: `node-v${NODE_VERSION}-win-x64.zip`,
    sha256: '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3',
  },
];

const RESOURCES_DIR = path.join(__dirname, '..', 'resources', 'nodejs');

/**
 * Download a file from URL with progress reporting
 */
function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    console.log(`Downloading: ${url}`);

    const file = fs.createWriteStream(destPath);

    https.get(url, (response) => {
      // Handle redirects
      if (response.statusCode === 302 || response.statusCode === 301) {
        file.close();
        fs.unlinkSync(destPath);
        return downloadFile(response.headers.location, destPath).then(resolve).catch(reject);
      }

      if (response.statusCode !== 200) {
        file.close();
        fs.unlinkSync(destPath);
        reject(new Error(`Failed to download: HTTP ${response.statusCode}`));
        return;
      }

      const totalSize = parseInt(response.headers['content-length'], 10);
      let downloadedSize = 0;
      let lastPercent = 0;

      response.on('data', (chunk) => {
        downloadedSize += chunk.length;
        const percent = Math.floor((downloadedSize / totalSize) * 100);
        if (percent >= lastPercent + 10) {
          process.stdout.write(`  ${percent}%`);
          lastPercent = percent;
        }
      });

      response.pipe(file);

      file.on('finish', () => {
        file.close();
        console.log(' Done');
        resolve();
      });
    }).on('error', (err) => {
      file.close();
      fs.unlinkSync(destPath);
      reject(err);
    });
  });
}

/**
 * Verify SHA256 checksum of a file
 */
function verifyChecksum(filePath, expectedHash) {
  console.log('  Verifying checksum...');
  const fileBuffer = fs.readFileSync(filePath);
  const hashSum = crypto.createHash('sha256');
  hashSum.update(fileBuffer);
  const actualHash = hashSum.digest('hex');

  if (actualHash !== expectedHash) {
    throw new Error(`Checksum mismatch!\n  Expected: ${expectedHash}\n  Got: ${actualHash}`);
  }
  console.log('  Checksum verified');
}

/**
 * Extract archive to destination
 * Uses execFileSync with array arguments to avoid command injection
 */
function extractArchive(archivePath, destDir) {
  console.log(`  Extracting to ${destDir}...`);

  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const { execFileSync } = require('child_process');

  // Windows and macOS both ship bsdtar, which detects ZIP and gzip archives.
  execFileSync('tar', ['-xf', archivePath, '-C', destDir], { stdio: 'inherit' });

  console.log('  Extraction complete');
}

/**
 * Main download and setup function
 */
async function main() {
  console.log(`\nNode.js v${NODE_VERSION} Binary Downloader`);
  console.log('='.repeat(50));

  // Create resources directory
  if (!fs.existsSync(RESOURCES_DIR)) {
    fs.mkdirSync(RESOURCES_DIR, { recursive: true });
  }

  // Create temp directory for downloads
  const tempDir = path.join(RESOURCES_DIR, '.temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const isLinux = process.platform === 'linux';

  const platforms =
    process.env.ALL_PLATFORMS === '1'
      ? PLATFORMS
      : PLATFORMS.filter((platform) => {
          if (isWin) return platform.name === 'win32-x64';
          if (isMac) return platform.name.startsWith('darwin-');
          if (isLinux) return platform.name.startsWith('linux-');
          return false;
        });

  for (const platform of platforms) {
    console.log(`\nProcessing ${platform.name}...`);

    const archivePath = path.join(tempDir, platform.file);
    const destDir = path.join(RESOURCES_DIR, platform.name);

    // Check if already extracted
    const extractedDir = path.join(destDir, platform.file.replace(/\.(tar\.gz|zip)$/, ''));
    if (fs.existsSync(extractedDir)) {
      console.log(`  Already exists: ${extractedDir}`);
      continue;
    }

    // Download if not cached
    if (!fs.existsSync(archivePath)) {
      const url = `${BASE_URL}/${platform.file}`;
      await downloadFile(url, archivePath);
    } else {
      console.log(`  Using cached: ${archivePath}`);
    }

    // Verify checksum
    verifyChecksum(archivePath, platform.sha256);

    // Extract
    extractArchive(archivePath, destDir);
    if (!fs.existsSync(extractedDir)) {
      throw new Error(`Node.js archive did not create ${extractedDir}`);
    }
  }

  // Clean up temp directory
  console.log('\nCleaning up temp files...');
  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log('\nAll Node.js binaries downloaded successfully!');
  console.log(`Location: ${RESOURCES_DIR}`);

  // List what was downloaded
  console.log('\nDirectory structure:');
  for (const platform of platforms) {
    const destDir = path.join(RESOURCES_DIR, platform.name);
    if (fs.existsSync(destDir)) {
      const contents = fs.readdirSync(destDir);
      console.log(`  ${platform.name}/`);
      contents.forEach(item => console.log(`    ${item}/`));
    }
  }
}

main().catch((err) => {
  console.error('\nError:', err.message);
  process.exit(1);
});
