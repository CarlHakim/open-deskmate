import { app } from 'electron';
import { writeFile } from 'node:fs/promises';
import { runBuildUiInteractionTestFromTool } from '../../../../../src/main/services/build-mode/runtime-tools';

async function run() {
  await app.whenReady();
  const result = await runBuildUiInteractionTestFromTool('fixture', '.', [
    { type: 'expect_text', text: 'Showing your whole log.' },
    { type: 'type', selector: '#history-search', value: 'Coffee' },
    { type: 'expect_text', text: '1 filter active' },
    { type: 'click', role: 'button', text: 'Clear filters' },
    { type: 'expect_text', text: 'Showing your whole log.' },
    { type: 'click', selector: '#annual-column' },
    { type: 'expect_text', text: 'Annual growth +702k' },
  ]);
  await writeFile(process.env.BUILD_UI_TEST_RESULT!, JSON.stringify(result));
}

// Closing the preview must not quit Electron while the result file is still being written.
app.on('window-all-closed', () => {});

void run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => app.quit());
