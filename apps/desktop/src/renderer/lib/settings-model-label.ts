/** Use the provider's raw model ID so identical friendly names remain distinguishable. */
export function settingsModelLabel(model: { id: string; displayName?: string }) {
  const name = model.displayName?.trim();
  return name && name !== model.id ? `${name} (${model.id})` : model.id;
}
