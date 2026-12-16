import { build } from 'esbuild';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Load the desktop's pure data definitions, without starting Electron or accessing any accounts.
const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');
mkdirSync(resolve(here, '.cache'), { recursive: true });
await build({
  stdin: {
    contents: `
    export {APP_CONNECTOR_EXTENSION_CATALOG as apps} from './packages/shared/src/types/app-connectors.ts';
    export {GATEWAY_CONNECTOR_EXTENSION_CATALOG as messaging} from './packages/shared/src/types/gateway-connectors.ts';
    export {listAppConnectorActions} from './apps/desktop/src/main/services/app-connector-catalog.ts';
    export {listMessagingActions} from './apps/desktop/src/main/services/messaging-catalog.ts';
    export {guides} from './apps/desktop/src/renderer/components/layout/messaging-settings.ts';
  `,
    resolveDir: root,
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: resolve(here, '.cache/catalog.mjs'),
  alias: {
    '@accomplish/shared': resolve(root, 'packages/shared/src/types/gateway-connectors.ts'),
    zod: resolve(here, 'node_modules/zod'),
  },
  plugins: [
    {
      name: 'static-catalog',
      setup(ctx) {
        ctx.onLoad({ filter: /messaging-settings\.ts$/ }, ({ path }) => {
          const text = readFileSync(path, 'utf8');
          const block = text.match(/const worker = [\s\S]+?(?=export const fieldLabels)/);
          if (!block) throw Error('Could not locate messaging setup guides');
          return { contents: block[0], loader: 'ts' };
        });
        ctx.onResolve({ filter: /^\.\/connector-bridge-runtime$/ }, () => ({
          path: 'bridge',
          namespace: 'offline',
        }));
        ctx.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents:
            "export function getConnectorBridgeRuntimeBaseUrl(){throw Error('Live bridge unavailable during documentation build')}",
        }));
      },
    },
  ],
});
const { apps, messaging, guides, listAppConnectorActions, listMessagingActions } = await import(
  './.cache/catalog.mjs'
);
export const catalog = [
  ...apps.map((item) => ({ ...item, kind: 'apps', actions: listAppConnectorActions(item.id) })),
  ...messaging.map((item) => {
    const standard = listMessagingActions(item.id);
    // Show capabilities conditional on the optional built-in bridge configuration separately.
    const all = listMessagingActions(item.id, {
      id: item.id,
      metadata: {
        whatsapp_phone_number_id: '123',
        signal_sender: 'example',
        nextcloud_api_base_url: 'https://example.org',
      },
    });
    return {
      ...item,
      kind: 'messaging',
      guide: guides[item.id],
      actions: all.map((a) => ({ ...a, conditional: !standard.some((s) => s.action === a.action) })),
    };
  }),
].sort((a, b) => a.name.localeCompare(b.name, 'en'));
