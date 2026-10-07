import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import PhotoPicker from '../PhotoPicker.jsx';

// jsdom has no object URLs.
globalThis.URL.createObjectURL = globalThis.URL.createObjectURL || vi.fn(() => 'blob:x');
globalThis.URL.revokeObjectURL = globalThis.URL.revokeObjectURL || vi.fn();

function Harness({ max }) {
  const [files, setFiles] = useState([]);
  return <PhotoPicker files={files} onChange={setFiles} max={max} />;
}
const img = (n) => new File([n], `${n}.jpg`, { type: 'image/jpeg' });

describe('PhotoPicker (9T-24, 9T-25)', () => {
  it('offers the camera directly AND a plain file chooser', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: /take photo/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /choose file/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/take photo/i, { selector: 'input' })).toHaveAttribute('capture', 'environment');
    expect(screen.getByLabelText(/choose file/i, { selector: 'input' })).not.toHaveAttribute('capture');
  });

  it('collects several photos and lets a wrong one be removed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.upload(screen.getByLabelText(/take photo/i, { selector: 'input' }), img('a'));
    await user.upload(screen.getByLabelText(/choose file/i, { selector: 'input' }), [img('b'), img('c')]);
    expect(screen.getAllByRole('img')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: /remove photo 2/i }));
    expect(screen.getAllByRole('img')).toHaveLength(2);
  });

  it('stops at the cap', async () => {
    const user = userEvent.setup();
    render(<Harness max={2} />);
    await user.upload(screen.getByLabelText(/choose file/i, { selector: 'input' }), [img('a'), img('b'), img('c')]);
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /take photo/i })).toBeDisabled();
  });
});
