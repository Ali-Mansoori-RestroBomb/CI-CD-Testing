import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HubRecovery from '../HubRecovery.jsx';
import * as api from '../../../../api/hub.js';

vi.mock('../../../../api/hub.js');

/** A file input needs a real File; jsdom supports the constructor. */
const logFile = () => new File(['{"clientOpId":"c1"}\n'], 'oplog.jsonl', { type: 'application/json' });

describe('HubRecovery', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('says where the file lives, so an owner with a dead PC knows what to look for', () => {
    // The filename appears twice by design — named in the explanation and on the
    // button — so match the sentence that says where to find it, not the bare name.
    render(<HubRecovery />);
    expect(screen.getByText(/print agent/i)).toBeInTheDocument();
    expect(screen.getByText(/data directory/i)).toBeInTheDocument();
  });

  it('cannot be submitted until a file is chosen', () => {
    render(<HubRecovery />);
    expect(screen.getByRole('button', { name: /recover/i })).toBeDisabled();
  });

  it('uploads the chosen file and reports what came back', async () => {
    api.recoverHub.mockResolvedValue({ recovered: 3, alreadyPresent: 0, failed: 0, unreadable: 0, results: [] });
    render(<HubRecovery />);
    await userEvent.upload(screen.getByLabelText(/oplog\.jsonl file/i), logFile());
    await userEvent.click(screen.getByRole('button', { name: /recover/i }));
    await waitFor(() => expect(api.recoverHub).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Recovered 3 orders/)).toBeInTheDocument();
  });

  it('tells the owner plainly that a second upload recovered nothing new', async () => {
    // The property an anxious owner exercises first: they are not sure it worked, so
    // they upload again. The message has to say "already there", not look like a failure.
    api.recoverHub.mockResolvedValue({ recovered: 0, alreadyPresent: 3, failed: 0, unreadable: 0, results: [] });
    render(<HubRecovery />);
    await userEvent.upload(screen.getByLabelText(/oplog\.jsonl file/i), logFile());
    await userEvent.click(screen.getByRole('button', { name: /recover/i }));
    expect(await screen.findByText(/already there/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing was recovered twice/i)).toBeInTheDocument();
  });

  it('reports unreadable lines rather than hiding them', async () => {
    api.recoverHub.mockResolvedValue({ recovered: 2, alreadyPresent: 0, failed: 0, unreadable: 1, results: [] });
    render(<HubRecovery />);
    await userEvent.upload(screen.getByLabelText(/oplog\.jsonl file/i), logFile());
    await userEvent.click(screen.getByRole('button', { name: /recover/i }));
    expect(await screen.findByText(/could not be read/i)).toBeInTheDocument();
  });

  it('shows a refusal instead of pretending it worked', async () => {
    api.recoverHub.mockRejectedValue({ response: { data: { error: 'Offline hub is not enabled for this restaurant' } } });
    render(<HubRecovery />);
    await userEvent.upload(screen.getByLabelText(/oplog\.jsonl file/i), logFile());
    await userEvent.click(screen.getByRole('button', { name: /recover/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not enabled/i);
  });

  it('uses no emoji — this client has no icon library and the rule is inline svg only', () => {
    const { container } = render(<HubRecovery />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(/\p{Extended_Pictographic}/u.test(container.textContent)).toBe(false);
  });
});
