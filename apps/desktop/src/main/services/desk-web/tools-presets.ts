import { randomUUID } from 'node:crypto';
import type { BuildProjectPreset, BuildProjectPresetInput } from '@accomplish/shared';
import { stringField } from './context';
import { projectPath } from './project-path';

const fields = [
  'startCommand',
  'buildCommand',
  'runCommand',
  'testCommand',
  'typecheckCommand',
  'lintCommand',
] as const;
const protectedVariable =
  /^(?:PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|PSMODULEPATH|NODE_OPTIONS|NODE_PATH|ELECTRON_.*|GIT_.*|__PROTO__|CONSTRUCTOR|PROTOTYPE)$/i;

function protectedCommand(value: string, preset: BuildProjectPreset) {
  return (
    /(?:password|secret|token|key|auth|credential)[\w-]*\s*(?:[=:]|\s)|:\/\/[^/\s]+@/i.test(value) ||
    preset.envProfiles.some((e) =>
      Object.values(e.variables).some((secret) => secret.length >= 4 && value.includes(secret))
    )
  );
}

// Keep configured values out of the web logs if a script echoes its environment.
// The trusted shell itself still has the permissions of the Windows account.
export function maskOutput(presets: BuildProjectPreset[]) {
  const protectedValues = new Set<string>();
  for (const preset of presets) {
    for (const profile of preset.envProfiles) {
      for (const [name, value] of Object.entries(profile.variables)) {
        if (value && (value.length >= 4 || /password|secret|token|key|auth|credential/i.test(name)))
          protectedValues.add(value);
      }
    }
    for (const field of fields) {
      const command = preset.commands[field];
      if (command && protectedCommand(command, preset)) protectedValues.add(command);
    }
  }
  const values = [...protectedValues].sort((a, b) => b.length - a.length);
  return (line: string) => {
    for (const value of values) line = line.replaceAll(value, '[hidden]');
    return line;
  };
}

export function browserPreset(preset: BuildProjectPreset) {
  const commands: Record<string, string> = {};
  const locked: string[] = [];
  const entries = preset.commands.startEntries || [];
  const grouped =
    entries.length > 1 || entries.some((e) => e.workspaceRelativePath && e.workspaceRelativePath !== '.');
  for (const key of fields) {
    const value = preset.commands[key] || '';
    if ((key === 'startCommand' && grouped) || protectedCommand(value, preset)) locked.push(key);
    else commands[key] = value;
  }
  return {
    id: preset.id,
    name: preset.name,
    updatedAt: preset.updatedAt,
    commands,
    locked,
    grouped,
    activeEnvProfileId: preset.activeEnvProfileId,
    profiles: preset.envProfiles.map((p) => ({ id: p.id, name: p.name, keys: Object.keys(p.variables) })),
  };
}

export function savePresetInput(
  agentId: string,
  relative: string,
  previous: BuildProjectPreset | undefined,
  input: Record<string, unknown>
): BuildProjectPresetInput {
  if (relative.length > 300) throw Error('Use a shorter path for presets.');
  const commands = { ...previous?.commands };
  const locked = previous ? browserPreset(previous).locked : [];
  for (const key of fields) {
    if (input[key] === undefined || locked.includes(key)) continue;
    const value = stringField(input[key], 4096, true).trim() || undefined;
    if (key === 'startCommand' && commands[key] !== value) delete commands.startEntries;
    commands[key] = value;
  }
  const profiles = structuredClone(previous?.envProfiles || []);
  let activeEnvProfileId = previous?.activeEnvProfileId;
  if (input.profile) {
    const id = stringField(input.profile, 80);
    if (!profiles.some((p) => p.id === id)) throw Error('Choose a saved environment.');
    activeEnvProfileId = id;
  }
  if (input.newProfile) {
    const name = stringField(input.newProfile, 80).trim();
    if (profiles.length >= 30 || profiles.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      throw Error('Choose a new profile name.');
    activeEnvProfileId = randomUUID();
    profiles.push({ id: activeEnvProfileId, name, variables: {} });
  }
  if (input.variable || input.replacement) {
    const profile = profiles.find((p) => p.id === activeEnvProfileId);
    if (!profile) throw Error('Choose or create an environment first.');
    const key = stringField(input.variable, 128).trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || protectedVariable.test(key))
      throw Error('Manage system environment variables on the PC.');
    if (Object.hasOwn(profile.variables, key) && input.replace !== key)
      throw Error('Confirm the variable replacement.');
    profile.variables[key] = stringField(input.replacement, 8192);
  }
  return {
    id: previous?.id,
    name: stringField(input.name, 120),
    agentId,
    workspaceRelativePath: relative,
    commands,
    envProfiles: profiles,
    activeEnvProfileId,
  };
}

export function startEntries(root: string, preset: BuildProjectPreset | undefined) {
  return preset?.commands.startEntries?.map((e) => {
    const folder = e.workspaceRelativePath?.replaceAll('\\', '/');
    if (folder && folder !== '.') projectPath(root, folder);
    return { ...e, workspaceRelativePath: folder };
  });
}
