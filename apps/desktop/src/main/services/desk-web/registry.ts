import Store from 'electron-store';
import { DeviceRegistry, emptyRegistry, type RegistryState } from './devices';
import type { WebAdminRequest } from '@shared/types/desk-web';
import { desktopPlans, scopeAction } from './scope-reviews';

let instance: DeviceRegistry | undefined;
export function registry() {
  if (!instance) {
    const store = new Store<{ registry: RegistryState }>({
      name: 'web-devices',
      defaults: { registry: emptyRegistry() },
    });
    instance = new DeviceRegistry(store.get('registry'), (next) => store.set('registry', next));
  }
  return instance;
}

export async function administerWeb(input: WebAdminRequest) {
  const { availableProjects } = await import('./workspaces');
  const devices = registry();
  const projects =
    devices.enabled || input.op === 'enable' ? availableProjects().map(({ root: _root, ...p }) => p) : [];
  let startedTaskId: string | undefined;
  const decision = input.op === 'runPlan' || input.op === 'dismissPlan';
  if (decision) {
    if (!devices.enabled) throw Error('OpenDeskMate Web is disabled.');
    const result = (await scopeAction(undefined, input.op === 'runPlan' ? 'scope.run' : 'scope.dismiss', {
      id: input.id,
      confirm: true,
    })) as { taskId?: string };
    startedTaskId = result.taskId;
    devices.audit('PC', input.op);
  }
  return { ...devices.admin(decision ? { op: 'status' } : input, projects), plans: desktopPlans(), startedTaskId };
}
