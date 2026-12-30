import { expect, test } from '../fixtures';

test('desktop shortcuts open distinct settings and a saved port leaves the live endpoint intact', async ({ window }) => {
  const gateway = () => window.evaluate(() => window.accomplish.getGatewayConfig());
  const before = await gateway();
  const live = new URL(before.status.localUrl);
  expect(live.hostname).toBe('127.0.0.1');
  expect(live.port).not.toBe('18888');
  expect(before.config.tailscaleMode).toBe('off');
  const tools = window.getByRole('navigation', { name: 'Chat tools' });
  const dialog = window.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });

  await tools.getByRole('button', { name: 'OpenDeskMate Web' }).click();
  await button('Enable preview').click();
  await expect(dialog.getByText(live.origin + '/web/', { exact: true })).toBeVisible();
  await button('Gateway & Security').click();
  const port = dialog.getByLabel('Gateway port');
  await expect(port).toBeEnabled();
  const next = live.port === '27421' ? '27422' : '27421';
  await port.fill(next);
  await button('Save port').click();
  await expect(dialog.getByText('Restart OpenDeskMate to use port ' + next, { exact: false })).toBeVisible();
  const after = await gateway();
  expect(after.status.localUrl).toBe(before.status.localUrl);
  expect(after.config).toEqual({ ...before.config, port: Number(next) });
  await button('Security log').click();
  await expect(dialog.getByText('Gateway port changed', { exact: true })).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await tools.getByRole('button', { name: 'Automations' }).click();
  await button('Webhooks & triggers').click();
  await expect(dialog.getByText(live.origin + '/tasks', { exact: true })).toBeVisible();
  await button('Run history').click();
  await expect(dialog.getByText('No recorded runs yet.')).toBeVisible();
  await button('Templates').click();
  await expect(dialog.getByText('Morning briefing', { exact: true })).toBeVisible();
  expect(await window.evaluate(() => window.accomplish.listSchedules())).toHaveLength(0);
});
