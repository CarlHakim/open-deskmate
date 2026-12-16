// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ChatOutputRequest from '@/components/chat/ChatOutputRequest';

it('combines an ordinary file choice with an optional answer schema only when explicitly applied', () => {
  const onChange = vi.fn();
  render(<ChatOutputRequest folder="C:/workspace" onChange={onChange}/>);
  fireEvent.click(screen.getByRole('button',{name:'Verify an output'}));
  fireEvent.change(screen.getByLabelText('Output file in the selected folder'),{target:{value:'docs/release.md'}});
  fireEvent.change(screen.getByLabelText('File operation'),{target:{value:'update'}});
  fireEvent.click(screen.getByRole('button',{name:'Add another file'}));
  fireEvent.change(screen.getByLabelText('Output file in the selected folder'),{target:{value:'docs/table.csv'}});
  fireEvent.change(screen.getByLabelText('File operation'),{target:{value:'create'}});
  fireEvent.change(screen.getByLabelText(/JSON schema/),{target:{value:'{"type":"boolean","const":true}'}});
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Apply to this message'}));
  expect(onChange).toHaveBeenCalledExactlyOnceWith({id:expect.any(String),files:[
    {path:'docs/release.md',operation:'update'}, {path:'docs/table.csv',operation:'create'}
  ],answerSchema:{type:'boolean',const:true}});
});
