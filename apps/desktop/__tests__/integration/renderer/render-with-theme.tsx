import type { ReactElement } from 'react';
import { render as renderComponent, type RenderOptions } from '@testing-library/react';
import { ThemeProvider } from '@/contexts/ThemeContext';

export function render(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return renderComponent(ui, { ...options, wrapper: ThemeProvider });
}
