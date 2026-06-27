import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AIOffersCard from '../AIOffersCard.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

import axios from '../../../api/axiosInstance.js';

const SUGGESTION = {
  trigger: 'dead_hours',
  trigger_label: 'Dead hours',
  label: 'Slow hour special',
  type: 'percentage',
  value: 15,
  duration_minutes: 180,
  urgency: 'low',
  item_ids: ['abc123'],
  whatsapp_teaser: 'Slow hour? 15% off now!',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AIOffersCard — whatsapp_teaser', () => {
  it('shows the teaser text on the suggestion card', async () => {
    axios.get.mockResolvedValue({ data: { suggestions: [SUGGESTION] } });

    render(<AIOffersCard restaurantId="rest-1" />);

    await waitFor(() => {
      // The teaser is wrapped in curly quotes so use a flexible matcher
      expect(
        screen.getByText((content) => content.includes('Slow hour? 15% off now!'))
      ).toBeInTheDocument();
    });
  });

  it('shows Share on WhatsApp link after activating, with correct wa.me href', async () => {
    const user = userEvent.setup();

    axios.get.mockResolvedValue({ data: { suggestions: [SUGGESTION] } });
    axios.post.mockResolvedValue({
      data: {
        offer_id: 'offer-x',
        code: 'RB_AI_X',
        whatsapp_teaser: 'Slow hour? 15% off now!',
      },
    });

    render(<AIOffersCard restaurantId="rest-1" onActivated={vi.fn()} />);

    await waitFor(() => {
      expect(
        screen.getByText((c) => c.includes('Slow hour? 15% off now!'))
      ).toBeInTheDocument();
    });

    const activateBtn = screen.getByRole('button', { name: /activate/i });
    await user.click(activateBtn);

    await waitFor(() => {
      const link = screen.getByRole('link', { name: /share on whatsapp/i });
      expect(link).toBeInTheDocument();
      expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
      expect(link.getAttribute('href')).toContain(
        encodeURIComponent('Slow hour? 15% off now!')
      );
      expect(link.getAttribute('href')).toContain(encodeURIComponent('RB_AI_X'));
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    });
  });

  it('does not show Share on WhatsApp if no teaser returned from activate', async () => {
    const user = userEvent.setup();

    const noTeaserSuggestion = { ...SUGGESTION, whatsapp_teaser: '' };
    axios.get.mockResolvedValue({ data: { suggestions: [noTeaserSuggestion] } });
    axios.post.mockResolvedValue({
      data: { offer_id: 'offer-y', code: 'RB_AI_Y' },
    });

    render(<AIOffersCard restaurantId="rest-1" onActivated={vi.fn()} />);

    await waitFor(() => screen.getByRole('button', { name: /activate/i }));

    const activateBtn = screen.getByRole('button', { name: /activate/i });
    await user.click(activateBtn);

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /share on whatsapp/i })).toBeNull();
    });
  });
});
