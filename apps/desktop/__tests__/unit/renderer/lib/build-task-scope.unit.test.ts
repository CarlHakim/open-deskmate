import { expect, it } from 'vitest';
import { inferBuildDeliverables, needsBuildScopeReview } from '@/lib/build-task-scope';

it('holds open-ended requests at the approval step and keeps requests for advice conversational', () => {
  for (const prompt of ['Improve this app', 'Look at the app and do some improvements', 'Make it better.',
    'Scan the project and implement some improvements']) expect(needsBuildScopeReview(prompt)).toBe(true);
  for (const prompt of ['List improvements for this app', 'How would you improve this app?',
    'Update report.json using inputs.csv', 'Improve this app without making any changes']) expect(needsBuildScopeReview(prompt)).toBe(false);
});

it('extracts only explicit output filenames and distinguishes creation, modification and verification', () => {
  expect(inferBuildDeliverables('Create "out/summary report.json" and details.csv using inputs.csv; then update README.md.')).toEqual([
    { path: 'out/summary report.json', operation: 'create', format: 'json' },
    { path: 'details.csv', operation: 'create', format: 'csv' },
    { path: 'README.md', operation: 'update' },
  ]);
  expect(inferBuildDeliverables('Verify src/manifest.json')).toEqual([{ path: 'src/manifest.json', operation: 'verify', format: 'json' }]);
  expect(inferBuildDeliverables('Do not update README.md. Read inputs.json to explain its contents.')).toEqual([]);
  expect(inferBuildDeliverables('Create ../outside.txt')).toEqual([]);
});
