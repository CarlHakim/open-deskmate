// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { MediaVisual, RichMediaLinks, answerImages } from '@/components/chat/rich/MediaVisuals';
import { RichContext } from '@/components/chat/rich/context';
import { mediaSource, linkedMedia } from '@/components/chat/rich/media/sources';
import { delimited, officePreview } from '@/components/chat/rich/media/documents';

const api = vi.hoisted(() => ({ readAnswerPreview: vi.fn() }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('displays native images with their answer and never inherits them from an earlier request', () => {
  const image = { type: 'image', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', label: 'New artwork' };
  const messages = [{ id: 'a', type: 'tool', attachments: [image, image] }, { id: 'b', type: 'assistant' },
    { type: 'user' }, { id: 'c', type: 'assistant' }] as any;
  expect(answerImages(messages, 'c')).toEqual([]);
  expect(answerImages(messages, 'b')).toHaveLength(1);
  render(<RichContext.Provider value={{ messages, mode: 'chat', display: 'automatic', incognito: false, taskId: 'task', session: 'session' }}>
    <RichMediaLinks content="Artwork" messageId="b" />
  </RichContext.Provider>);
  expect(screen.getByAltText('New artwork')).toHaveAttribute('src', image.data);
  expect(api.readAnswerPreview).not.toHaveBeenCalled();
});

it('requires a gesture before loading images and compares two gallery items', async () => {
  render(<MediaVisual data={{ type: 'image-comparison', before: 'https://test.invalid/a.png', after: 'https://test.invalid/b.png' }} />);
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  fireEvent.click(screen.getByText('Load comparison'));
  const range = await screen.findByRole('slider');
  expect(screen.getAllByRole('img')).toHaveLength(2);
  fireEvent.change(range, { target: { value: '40' } });
  expect(screen.getByAltText('After').style.clipPath).toContain('40%');
  fireEvent.click(screen.getByRole('button', { name: 'Before' }));
  expect(screen.getAllByRole('img')).toHaveLength(1);
});

it('rejects unsafe schemes and ignores fenced examples', () => {
  for (const raw of ['javascript:evil.png', 'data:image/svg+xml;base64,abc', 'file://server/path.png', '../a.pdf', '\\\\server\\a.png']) expect(mediaSource(raw)).toBeNull();
  const content = '[Test](file:///C:/test%20data.xlsx)\n\x60\x60\x60js\n![a](https://a.com/b.png)\n\x60\x60\x60';
  expect(linkedMedia(content)).toMatchObject([{ url: 'C:/test data.xlsx', kind: 'local' }]);
});

it('previews local files only after inspection, and keeps quoted CSV fields intact', async () => {
  api.readAnswerPreview.mockResolvedValue(new TextEncoder().encode('Name,Note\nAda,"Paris, FR"'));
  render(<RichMediaLinks content="[Report](report.csv)" />);
  fireEvent.click(screen.getByText('Inspect file'));
  expect(api.readAnswerPreview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Preview'));
  expect(await screen.findByText('Paris, FR')).toBeVisible();
  expect(delimited('"one\ntwo",2\r\n"x""y",3', ',')).toEqual([['one\ntwo', '2'], ['x"y', '3']]);
});

it('previews XML Office text, worksheet cells, slide order and ZIP listings, skipping embedded content', () => {
  const part = strToU8('<doc><p><t>Hello</t></p></doc>');
  const archive = zipSync({
    'ppt/slides/slide10.xml': part,
    'ppt/slides/slide2.xml': strToU8('<doc><p><t>Start</t></p></doc>'),
    'word/document.xml': part,
    'xl/worksheets/sheet1.xml': strToU8('<doc><row><c r="B2"><v>20</v></c></row></doc>'),
    'malware.exe': strToU8('ignored'),
  });
  expect(officePreview(archive, 'zip').pages[0].rows).toHaveLength(6);
  expect(officePreview(archive, 'pptx').pages[0].paragraphs?.[0].text).toBe('Start');
  expect(officePreview(archive, 'xlsx').pages[0].rows).toEqual([['', '20']]);
  expect(officePreview(archive, 'docx').pages[0].paragraphs?.[0].text).toBe('Hello');
  expect(() => officePreview(zipSync({ 'word/document.xml': strToU8('<!DOCTYPE doc><doc/>') }), 'docx')).toThrow();
});
