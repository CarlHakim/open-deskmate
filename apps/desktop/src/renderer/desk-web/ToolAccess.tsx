import { LockKeyhole, ChevronRight, CircleCheck } from 'lucide-react';
import {
  webBuildAccess,
  webPermissions,
  fullAgentGrants,
  type WebSession,
  type WebBuildView,
  type WebToolAccess,
} from '@shared/types/desk-web';

export function ToolRequirements({ access }: { access: WebToolAccess }) {
  return (
    <div className="od-access-help">
      <strong>{access.label} is locked on this device</strong>
      <p>Required permissions · {access.missing.map((key) => webPermissions[key]).join(' · ')}</p>
      {access.id === 'terminal' && (
        <p>A Windows shell needs trusted access. Use the project console to inspect this folder without a shell.</p>
      )}
      <AccessPath />
    </div>
  );
}

export function AccessPath() {
  return (
    <small>
      On Windows, open Settings → OpenDeskMate Web → Access next to this
      device. Choose a profile and shared projects, then save permissions.
    </small>
  );
}

export function BuildAccess({
  session,
  choose,
  selection,
  show,
  hasProjects,
}: {
  session: WebSession;
  choose?: (view: WebBuildView) => void;
  selection?: string;
  show?: WebBuildView;
  hasProjects?: boolean;
}) {
  const tools = webBuildAccess(session.grants);
  const writable = session.grants.includes('build') && session.grants.includes('files');
  const unrestricted = fullAgentGrants.every((key) => session.grants.includes(key));
  const order = show ? [...tools.filter((t) => t.id === show), ...tools.filter((t) => t.id !== show)] : tools;
  return (
    <section className="od-access">
      <strong>
        {session.name} · {session.profile}
      </strong>
      <p>
        {!writable
          ? 'Starting a Build needs both Build and file access. Sharing all projects alone only changes which projects you can see.'
          : unrestricted
            ? 'The agent can use desktop tools subject to PC policy.'
            : 'The agent can inspect this project' +
              (session.grants.includes('edit') ? ' and edit its files' : '') +
              '. It cannot run arbitrary commands on the PC.'}
      </p>
      {choose && (
        <small>
          {selection
            ? 'Project · ' + selection
            : hasProjects === false
              ? 'No shared project is available for this agent. Choose another agent or share a project on Windows.'
              : 'Choose a tool, then select a shared project.'}
        </small>
      )}
      {order.map((item) => {
        const locked = item.mode === 'locked';
        const label = item.id === 'terminal' && item.mode === 'project' ? 'Project console' : item.label;
        const icon = locked ? <LockKeyhole /> : choose ? <ChevronRight /> : <CircleCheck />;
        const body = (
          <>
            <span>
              <strong>{label}</strong>
              <small>{item.description}</small>
              {locked && <small>Needs · {item.missing.map((k) => webPermissions[k]).join(' · ')}</small>}
            </span>
            {icon}
          </>
        );
        return choose && !locked ? (
          <button className="od-access-item" key={item.id} aria-label={label} onClick={() => choose(item.id)}>
            {body}
          </button>
        ) : (
          <div className={'od-access-item' + (locked ? ' locked' : '')} key={item.id}>
            {body}
          </div>
        );
      })}
      {writable && !unrestricted && (
        <small>
          The controls above use your browser’s permissions. The agent has its own limits. Start a new run to use
          updated permissions.
        </small>
      )}
      <AccessPath />
    </section>
  );
}
