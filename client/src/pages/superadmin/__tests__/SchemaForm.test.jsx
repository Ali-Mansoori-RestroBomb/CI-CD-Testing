import { describe, test, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SchemaForm, { labelFor, pathString, emptyValue } from '../SchemaForm.jsx';

// The shape GET /pages/:id sends: plain JSON descriptors.
const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: { type: 'group', fields: { title: { type: 'text', max: 20, optional: false }, heroImage: { type: 'image', optional: true } } },
    faqs: { type: 'list', min: 1, max: 3, fixed: false, item: { type: 'group', fields: { q: { type: 'text', max: 40, optional: false }, a: { type: 'textarea', max: 100, optional: false } } } },
    tabs: { type: 'list', min: 0, max: null, fixed: true, item: { type: 'group', fields: { frame: { type: 'locked' }, label: { type: 'text', max: 20, optional: false } } } },
    cards: { type: 'list', min: 0, max: null, fixed: false, item: { type: 'group', fields: { id: { type: 'locked' }, title: { type: 'text', max: 30, optional: false } } } },
  },
};
const LIVE = {
  hero: { title: 'Hello', heroImage: '' },
  faqs: [{ q: 'Why?', a: 'Because.' }, { q: 'How?', a: 'Like so.' }],
  tabs: [{ frame: 'kds/1', label: 'Tickets' }],
  cards: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
};

function Harness({ onChange = () => {}, ...props }) {
  const [value, setValue] = useState(LIVE);
  return <SchemaForm schema={SCHEMA} value={value} onChange={(v) => { setValue(v); onChange(v); }} {...props} />;
}
const group = (name) => screen.getByRole('group', { name });
const last = (fn) => fn.mock.calls.at(-1)[0];

describe('SchemaForm', () => {
  test('text fields show their value and a counter against their limit', () => {
    render(<Harness />);
    expect(within(group('Hero')).getByLabelText('Title')).toHaveValue('Hello');
    expect(screen.getByText('5 / 20')).toBeInTheDocument();
  });

  test('an edit hands back the whole content with only that value changed', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const title = within(group('Hero')).getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Hi');
    expect(last(onChange).hero.title).toBe('Hi');
    expect(last(onChange).faqs).toEqual(LIVE.faqs);
    expect(last(onChange).tabs).toEqual(LIVE.tabs);
  });

  test('a free list can grow, reorder and shrink', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Faqs' }));
    expect(last(onChange).faqs).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Move Faqs 1 down' }));
    expect(last(onChange).faqs.map((f) => f.q)).toEqual(['How?', 'Why?', '']);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Faqs 3' }));
    expect(last(onChange).faqs).toHaveLength(2);
  });

  test('a free list at its maximum offers no Add', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Faqs' }));
    expect(screen.queryByRole('button', { name: 'Add to Faqs' })).toBeNull();
  });

  test('a fixed list edits wording only: no add, remove or move', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Add to Tabs' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tabs 1/ })).toBeNull();
    expect(within(group('Tabs 1')).getByLabelText('Label')).toHaveValue('Tickets');
  });

  test('a locked value is shown and never offered as an input', () => {
    render(<Harness />);
    expect(screen.getByText('kds/1')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('kds/1')).toBeNull();
  });

  test('a free list whose items point at code can be trimmed but not grown', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Add to Cards' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Cards 1' })).toBeInTheDocument();
  });

  test('an uploaded image fills the image field', async () => {
    const uploadImage = vi.fn().mockResolvedValue('https://cdn.example.com/hero.png');
    render(<Harness uploadImage={uploadImage} />);
    await userEvent.upload(screen.getByLabelText(/upload an image/i), new File(['x'], 'hero.png', { type: 'image/png' }));
    await waitFor(() => expect(within(group('Hero')).getByLabelText('Hero image (optional)')).toHaveValue('https://cdn.example.com/hero.png'));
    expect(uploadImage).toHaveBeenCalledTimes(1);
  });

  test('a problem shows under the field it names', () => {
    render(<Harness problems={[{ rule: 'required', field: 'content.faqs[1].a', message: 'faqs[1].a is required' }]} />);
    expect(within(group('Faqs 2')).getByText('faqs[1].a is required')).toBeInTheDocument();
  });

  test('disabled disables every input and list control', () => {
    render(<Harness disabled />);
    for (const box of screen.getAllByRole('textbox')) expect(box).toBeDisabled();
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });

  test('the page\'s tokens are listed', () => {
    render(<Harness />);
    expect(screen.getByText(/\{priceFrom\}/)).toBeInTheDocument();
  });
});

describe('SchemaForm helpers', () => {
  test('labelFor, pathString and emptyValue', () => {
    expect(labelFor('titleAccent')).toBe('Title accent');
    expect(labelFor('faqs')).toBe('Faqs');
    expect(pathString(['faqs', 2, 'q'])).toBe('faqs[2].q');
    expect(pathString(['hero'])).toBe('hero');
    expect(emptyValue(SCHEMA.fields.faqs.item)).toEqual({ q: '', a: '' });
    expect(emptyValue(SCHEMA.fields.faqs)).toEqual([]);
  });
});

describe('SchemaForm — comparison cells', () => {
  const CELLS = { key: 'm', version: 1, tokens: [], fields: { cells: { type: 'list', min: 0, max: null, fixed: false, item: { type: 'cell', max: 30 } } } };

  function CellHarness({ onChange = () => {} }) {
    const [value, setValue] = useState({ cells: [true, false, 'Up to 10'] });
    return <SchemaForm schema={CELLS} value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
  }

  test('each cell shows included, not included, or its amount', () => {
    render(<CellHarness />);
    expect(screen.getByLabelText('Cells 1')).toHaveValue('yes');
    expect(screen.getByLabelText('Cells 2')).toHaveValue('no');
    expect(screen.getByLabelText('Cells 3')).toHaveValue('text');
    expect(screen.getByLabelText('Cells 3 amount')).toHaveValue('Up to 10');
    expect(screen.queryByLabelText('Cells 1 amount')).toBeNull();
  });

  test('switching a cell hands back true, false or its text', async () => {
    const onChange = vi.fn();
    render(<CellHarness onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Cells 1'), 'no');
    expect(last(onChange).cells[0]).toBe(false);
    await userEvent.selectOptions(screen.getByLabelText('Cells 2'), 'text');
    expect(last(onChange).cells[1]).toBe('');
    await userEvent.type(screen.getByLabelText('Cells 2 amount'), 'Unlimited');
    expect(last(onChange).cells[1]).toBe('Unlimited');
  });

  test('a new cell starts as not included', async () => {
    const onChange = vi.fn();
    render(<CellHarness onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Cells' }));
    expect(last(onChange).cells).toEqual([true, false, 'Up to 10', false]);
    expect(emptyValue({ type: 'cell', max: 30 })).toBe(false);
  });
});
