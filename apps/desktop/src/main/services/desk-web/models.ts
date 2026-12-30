import { isPlan } from '../../opencode/runner-storage';
import { connectedSubscriptions } from '../../opencode/subscriptions';
import { listModelProviders } from '../model-providers';

// Match the Windows model picker. Resolve the local subscription catalogs
// again on submission so disconnected plans cannot be selected from stale UI.
// Only the subscription runner can supply models for a reserved plan ID.
export function webModelProviders() {
  const configured = listModelProviders().filter((provider) => !isPlan(provider.id));
  return [...configured, ...connectedSubscriptions()];
}

export function webModelCatalog() {
  return webModelProviders().flatMap((provider) =>
    provider.models.map((model) => ({
      provider: provider.id,
      model: model.fullId,
      name: model.displayName || model.id,
    }))
  );
}
