import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const manifest = require.resolve('opencode-ai/package.json');
// The pinned package installs its platform-native binary at the manifest's
// entry point, which currently has an .exe suffix even on Linux and macOS.
export const installedCli = path.resolve(path.dirname(manifest), require(manifest).bin.opencode);
export const installedCliVersion: string = require(manifest).version;
