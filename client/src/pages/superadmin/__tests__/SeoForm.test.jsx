import { describe, test, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SeoForm, { EMPTY_SEO } from '../SeoForm.jsx';

const DEFAULTS = { metaTitle: 'Default title', metaDescription: 'Default description' };

function Harness({ initial = {}, onSpy = () => {}, ...props }) {
  const [value, setValue] = useState({ ...EMPTY_SEO, ...initial });
  return <SeoForm value={value} onChange={(v) => { setValue(v); onSpy(v); }} path="/pricing" defaults={DEFAULTS} {...props} />;
}

describe('SeoForm', () => {
  test('shows each field with its value', () => {
    render(<Harness initial={{ metaTitle: 'Pricing page', canonical: 'https://restrobomb.com/pricing' }} />);
    expect(screen.getByLabelText(/^meta title/i)).toHaveValue('Pricing page');
    expect(screen.getByLabelText(/canonical url/i)).toHaveValue('https://restrobomb.com/pricing');
  });

  test('blank fields show the code default as a placeholder', () => {
    render(<Harness />);
    expect(screen.getByLabelText(/^meta title/i)).toHaveAttribute('placeholder', 'Default title');
    expect(screen.getByLabelText(/canonical url/i)).toHaveAttribute('placeholder', 'https://restrobomb.com/pricing');
  });

  test('counts characters against the search-result limits', () => {
    render(<Harness initial={{ metaTitle: 'Twelve chars' }} />);
    expect(screen.getByText('12 / 60')).toBeInTheDocument();
    expect(screen.getByText('19 / 160')).toBeInTheDocument(); // the default description, used when blank
  });

  test('typing sends the whole SEO object', async () => {
    const spy = vi.fn();
    render(<Harness onSpy={spy} />);
    await userEvent.type(screen.getByLabelText(/social title/i), 'Hi');
    expect(spy).toHaveBeenLastCalledWith({ ...EMPTY_SEO, ogTitle: 'Hi' });
  });

  test('noindex is a checkbox', async () => {
    const spy = vi.fn();
    render(<Harness onSpy={spy} />);
    await userEvent.click(screen.getByLabelText(/hide from search engines/i));
    expect(spy).toHaveBeenLastCalledWith({ ...EMPTY_SEO, noindex: true });
  });

  test('the Google preview shows the title with the brand suffix and the page URL', () => {
    render(<Harness initial={{ metaTitle: 'Pricing page' }} />);
    expect(screen.getByText('Pricing page | RestroBomb')).toBeInTheDocument();
    expect(screen.getByText('restrobomb.com/pricing')).toBeInTheDocument();
  });

  test('problems appear under their field', () => {
    render(<Harness problems={[{ field: 'canonical', message: 'Canonical must be on restrobomb.com.' }]} />);
    expect(screen.getByText('Canonical must be on restrobomb.com.')).toBeInTheDocument();
  });

  test('disabled disables every input', () => {
    render(<Harness disabled />);
    for (const input of screen.getAllByRole('textbox')) expect(input).toBeDisabled();
    expect(screen.getByLabelText(/hide from search engines/i)).toBeDisabled();
  });

  test('the upload control only appears when an uploader is given', () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryByText(/upload social image/i)).not.toBeInTheDocument();
    unmount();
    render(<Harness uploadImage={vi.fn()} />);
    expect(screen.getByText(/upload social image/i)).toBeInTheDocument();
  });
});
