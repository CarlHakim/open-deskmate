// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentSelector } from '@renderer/desk-web/AgentSelector';
import type { WebCall } from '@renderer/desk-web/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ada = { id: 'ada', name: 'Ada Watson' };
const jo = { id: 'jo', name: 'Jo', avatarImageId: 'jo-v1' };
const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const trigger = () => screen.getByRole('combobox', { name: 'Select agent' });
const option = (name: string) => screen.getByRole('option', { name });

it('shows the selected desktop default icon, loading alternative portraits only on open', async () => {
  const call = vi.fn().mockResolvedValue(image);
  const select = vi.fn();
  const props = { agents: [ada, jo], agentId: ada.id, call, select };
  const view = render(<AgentSelector {...props} disabled={false} />);
  const picker = trigger();
  expect(picker).toHaveTextContent(ada.name);
  expect(picker).toHaveAttribute('aria-expanded', 'false');
  await waitFor(() => expect(view.container.querySelector('.od-picker .od-avatar svg')).toBeInTheDocument(), {
    timeout: 10000,
  });
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(picker);
  expect(screen.getByRole('listbox')).toHaveAttribute('id', picker.getAttribute('aria-controls'));
  expect(option(ada.name)).toHaveAttribute('aria-selected', 'true');
  await waitFor(() => expect(option(ada.name).querySelector('.od-avatar svg')).toBeInTheDocument());
  expect(await within(option(jo.name)).findByAltText('')).toHaveAttribute('src', image);
  expect(call).toHaveBeenCalledWith('agent.avatar', { agentId: 'jo', avatarImageId: 'jo-v1' });
  fireEvent.click(option(jo.name));
  expect(select).toHaveBeenCalledWith('jo');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(picker).toHaveFocus();
  fireEvent.click(picker);
  view.rerender(<AgentSelector {...props} disabled />);
  expect(picker).toBeDisabled();
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('shares portraits between the trigger and the list, including while switching agents', async () => {
  const call = vi.fn().mockResolvedValue(image);
  const agents = [jo, { ...ada, avatarImageId: 'ada-v1' }];
  function Picker() {
    const [active, setActive] = useState(jo.id);
    return <AgentSelector agentId={active} agents={agents} call={call} select={setActive} disabled={false} />;
  }
  render(<Picker />);
  expect(call).toHaveBeenCalledTimes(1);
  fireEvent.click(trigger());
  await waitFor(() => expect(screen.getAllByAltText('')).toHaveLength(3));
  expect(call).toHaveBeenCalledTimes(2);
  fireEvent.click(option(ada.name));
  expect(trigger()).toHaveTextContent(ada.name);
  await within(trigger()).findByAltText('');
  expect(call).toHaveBeenCalledTimes(2);
});

it('supports arrows, Home and End, typing, Escape, Tab and selection without stealing focus', async () => {
  const select = vi.fn();
  const agents = [ada, { id: 'alice', name: 'Alice' }, { id: 'zoe', name: 'Zoe' }];
  render(<AgentSelector agentId="ada" agents={agents} call={vi.fn()} select={select} disabled={false} />);
  const picker = trigger();
  const key = (key: string) => fireEvent.keyDown(picker, { key });
  const active = () => document.getElementById(picker.getAttribute('aria-activedescendant') || '');
  picker.focus();
  key('ArrowDown');
  expect(active()).toBe(option(ada.name));
  key('End');
  expect(active()).toBe(option('Zoe'));
  key('Home');
  key('ArrowDown');
  expect(active()).toBe(option('Alice'));
  key('Escape');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(picker).toHaveFocus();
  key(' ');
  key('Tab');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(select).not.toHaveBeenCalled();
  key('Enter');
  key('z');
  expect(active()).toBe(option('Zoe'));
  key('ArrowUp');
  key('Enter');
  expect(select).toHaveBeenCalledOnce();
  expect(select).toHaveBeenCalledWith('alice');
  expect(picker).toHaveFocus();
  await waitFor(() => expect(picker.querySelector('svg:not(.lucide)')).toBeInTheDocument());
});

it('keeps a long menu inside a narrow viewport and dismisses outside without changing agents', async () => {
  const select = vi.fn();
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('innerHeight', 300);
  const view = render(
    <AgentSelector agentId="ada" agents={[ada]} call={vi.fn()} select={select} disabled={false} />
  );
  const picker = trigger();
  vi.spyOn(picker, 'getBoundingClientRect').mockReturnValue({ left: 250, bottom: 45, width: 65 } as DOMRect);
  fireEvent.click(picker);
  const list = screen.getByRole('listbox');
  expect(view.container.contains(list)).toBe(false);
  expect(parseFloat(list.style.left) + parseFloat(list.style.width)).toBeLessThan(320);
  expect(parseFloat(list.style.top) + parseFloat(list.style.maxHeight)).toBeLessThan(300);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(picker);
  fireEvent.click(option(ada.name));
  expect(select).not.toHaveBeenCalled();
  await waitFor(() => expect(picker.querySelector('.od-avatar svg')).toBeInTheDocument());
});

it('renders builder, preset and gallery avatars before the matching option names', async () => {
  const agents = [
    { ...ada, avatar: 'builder:v1:long:goatee:wizard:hoodie:glasses', avatarColor: '#4db6ac' },
    { id: 'n', name: 'Nina', avatar: 'Android' },
    { id: 'j', name: 'James', avatar: 'character:v1:ai-wizard' },
  ];
  render(<AgentSelector agentId="ada" agents={agents} call={vi.fn()} select={vi.fn()} disabled={false} />);
  fireEvent.click(trigger());
  const builder = option(ada.name).firstElementChild!;
  await waitFor(() => expect(builder.querySelector('circle')).toHaveAttribute('fill', '#4db6ac'));
  await waitFor(() => expect(option('Nina').firstElementChild?.querySelector('svg')).toBeInTheDocument());
  const art = await within(option('James')).findByAltText('');
  expect(art.getAttribute('src')).toContain('ai-wizard');
});

it('fetches just the selected image, ignores obsolete responses and drops removed images', async () => {
  let resolve!: (src: string) => void;
  const late = new Promise<string>((done) => {
    resolve = done;
  });
  const call = vi.fn().mockReturnValueOnce(late).mockResolvedValue(image);
  const props = {
    agents: [{ ...ada, avatarImageId: 'ada-v1' }, jo],
    call,
    disabled: false,
    select: vi.fn(),
  };
  const view = render(<AgentSelector {...props} agentId="ada" />);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith('agent.avatar', { agentId: 'ada', avatarImageId: 'ada-v1' });
  view.rerender(<AgentSelector {...props} agentId="jo" />);
  const portrait = await screen.findByAltText('');
  expect(portrait).toHaveAttribute('src', image);
  await act(async () => resolve('data:image/png;base64,AAAA'));
  expect(view.container.querySelector('img')).toHaveAttribute('src', image);
  view.rerender(<AgentSelector {...props} agentId="jo" agents={[{ ...jo }]} />);
  expect(call).toHaveBeenCalledTimes(2);
  view.rerender(<AgentSelector {...props} agentId="jo" agents={[{ ...jo, avatarImageId: undefined }]} />);
  expect(view.container.querySelector('img')).toBeNull();
  await waitFor(() => expect(view.container.querySelector('.od-avatar svg')).toBeInTheDocument());
});

it('uses desktop gallery artwork and falls back to the initial if it cannot load', async () => {
  const call = vi.fn();
  const agent = { ...ada, avatar: 'character:v1:ai-wizard' };
  const view = render(
    <AgentSelector agentId="ada" agents={[agent]} call={call} select={vi.fn()} disabled={false} />
  );
  const picture = await screen.findByAltText('');
  expect(picture.getAttribute('src')).toContain('ai-wizard');
  fireEvent.error(picture);
  expect(view.container.querySelector('.od-avatar')).toHaveTextContent('A');
  expect(call).not.toHaveBeenCalled();
});

it.each(['https://example.invalid/avatar', 'data:image/svg+xml;base64,AAAA', null])(
  'falls back to the configured desktop icon and color for a rejected or unsafe photo (%s)',
  async (source) => {
    const call = vi.fn(async () => {
      if (!source) throw Error('Image changed');
      return source;
    }) as WebCall;
    const agent = { ...jo, avatar: 'Robot', avatarColor: '#4db6ac' };
    const view = render(
      <AgentSelector agentId="jo" agents={[agent]} call={call} select={vi.fn()} disabled={false} />
    );
    await waitFor(() => expect(view.container.querySelector('.od-avatar svg [fill="#4db6ac"]')).toBeTruthy());
    expect(view.container.querySelector('img')).toBeNull();
  }
);
