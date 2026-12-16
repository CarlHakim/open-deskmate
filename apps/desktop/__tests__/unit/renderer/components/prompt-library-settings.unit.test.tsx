// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PromptLibrarySettingsPanel from '@/components/layout/PromptLibrarySettingsPanel';
import { useSavedPromptsStore } from '@/stores/savedPromptsStore';
import { BUILD_RECIPES } from '@/lib/build-recipes';

vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => null }));

const button = (name: string) => screen.getByRole('button', { name });
const original = { id: 'one', title: 'Review', category: 'Build', content: 'Inspect changes', icon: 'RV', color: '#123456' };
const prompts = () => useSavedPromptsStore.getState().prompts;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('open-deskmate-saved-prompts', JSON.stringify([original]));
  render(<PromptLibrarySettingsPanel />);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('preserves legacy metadata, cancels edits, and saves an updated prompt', () => {
  const input = screen.getByPlaceholderText('Prompt content');
  fireEvent.change(input, { target: { value: 'Discard me' } });
  fireEvent.click(button('Cancel'));
  expect((input as HTMLTextAreaElement).value).toBe(original.content);
  fireEvent.change(input, { target: { value: 'New content' } });
  fireEvent.click(button('Save prompt'));
  expect(prompts()).toHaveLength(1);
  expect(prompts()[0]).toMatchObject({ ...original, content: 'New content' });
});

it('turns a filtered bundled recipe into an independent saved prompt', () => {
  fireEvent.click(button('Bundled recipes'));
  const recipe = BUILD_RECIPES[2];
  fireEvent.change(screen.getByLabelText('Filter by category'), { target: { value: recipe.category } });
  fireEvent.change(screen.getByLabelText('Search prompts and recipes'), { target: { value: recipe.title } });
  expect(within(screen.getByLabelText('Recipe list')).getAllByRole('button')).toHaveLength(1);
  expect((screen.getByPlaceholderText('Prompt content') as HTMLTextAreaElement).readOnly).toBe(true);
  fireEvent.click(button('Save as prompt'));
  expect(prompts()).toHaveLength(2);
  expect(prompts().find(item => item.id !== original.id)).toMatchObject({
    title: 'Recipe: ' + recipe.title, category: recipe.category, content: recipe.prompt, description: recipe.description,
  });
});

it('keeps unsaved changes when switching tabs and when discard is declined', () => {
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.change(screen.getByPlaceholderText('Prompt content'), { target: { value: 'Unfinished' } });
  fireEvent.click(button('Bundled recipes'));
  fireEvent.click(button('Save as prompt'));
  fireEvent.click(button('Saved prompts'));
  expect(screen.getByDisplayValue('Unfinished')).toBeTruthy();
  expect(prompts()).toHaveLength(1);
});

it('creates with a fallback title and custom colour, then confirms deletion', () => {
  fireEvent.click(button('New prompt'));
  fireEvent.change(screen.getByPlaceholderText('Prompt content'), { target: { value: 'Release notes\nDescribe updates' } });
  fireEvent.change(screen.getByLabelText('Prompt card color'), { target: { value: '#112233' } });
  fireEvent.click(button('Save prompt'));
  expect(prompts().find(item => item.id !== original.id)).toMatchObject({ title: 'Release notes', color: '#112233' });
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(button('Delete'));
  expect(prompts()).toHaveLength(2);
  fireEvent.click(button('Delete'));
  expect(prompts()).toHaveLength(1);
  expect(prompts()[0]).toMatchObject(original);
});
