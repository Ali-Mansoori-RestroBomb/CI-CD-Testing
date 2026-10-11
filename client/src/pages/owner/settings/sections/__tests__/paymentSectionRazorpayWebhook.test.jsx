import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(), patch: vi.fn(), defaults: { baseURL: 'https://app.restrobomb.com/api/v1' } },
}));
vi.mock('../../../../../config/plans.js', () => ({ hasPlanFeature: () => true }));

import axios from '../../../../../api/axiosInstance.js';
import PaymentSection, { razorpayWebhookUrl } from '../PaymentSection.jsx';

const cfg = (over = {}) => ({
  onlinePaymentsEnabled: true, dineInPaymentMode: 'post_pay', codEnabled: true, activeGateway: 'razorpay',
  razorpay: { keyId: 'rzp_live_x', keySecretSet: true, webhookSecretSet: false, ...over },
  cashfree: {}, phonepe: {}, paytm: {},
});

describe('razorpayWebhookUrl', () => {
  it('builds <origin>/api/v1/webhooks/razorpay/<id> from the API base', () => {
    expect(razorpayWebhookUrl('https://app.restrobomb.com/api/v1', 'abc123'))
      .toBe('https://app.restrobomb.com/api/v1/webhooks/razorpay/abc123');
    expect(razorpayWebhookUrl('https://app.restrobomb.com/api/v1/', 'abc123'))
      .toBe('https://app.restrobomb.com/api/v1/webhooks/razorpay/abc123');
  });
});

describe('PaymentSection — Razorpay webhook', () => {
  beforeEach(() => {
    axios.get.mockReset(); axios.patch.mockReset();
  });

  it('shows the webhook URL with the restaurant id', async () => {
    axios.get.mockResolvedValue({ data: cfg() });
    render(<PaymentSection restaurant={{ _id: 'rest42' }} refetch={vi.fn()} notify={vi.fn()} />);
    const url = await screen.findByLabelText(/webhook url/i);
    expect(url.value).toMatch(/\/api\/v1\/webhooks\/razorpay\/rest42$/);
    expect(url).toHaveAttribute('readonly');
    expect(screen.getByText(/payment\.captured and order\.paid/i)).toBeInTheDocument();
  });

  it('sends webhookSecret only when typed', async () => {
    axios.get.mockResolvedValue({ data: cfg() });
    axios.patch.mockResolvedValue({ data: cfg({ webhookSecretSet: true }) });
    render(<PaymentSection restaurant={{ _id: 'rest42' }} refetch={vi.fn()} notify={vi.fn()} />);
    await screen.findByLabelText(/webhook url/i);

    fireEvent.click(screen.getByRole('button', { name: /save payment settings/i }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledTimes(1));
    expect(axios.patch.mock.calls[0][1].razorpay).not.toHaveProperty('webhookSecret');

    fireEvent.change(screen.getByLabelText(/webhook secret/i), { target: { value: 'whsec_1' } });
    fireEvent.click(screen.getByRole('button', { name: /save payment settings/i }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledTimes(2));
    expect(axios.patch.mock.calls[1][1].razorpay.webhookSecret).toBe('whsec_1');
  });

  it('placeholder says keep existing once a secret is set', async () => {
    axios.get.mockResolvedValue({ data: cfg({ webhookSecretSet: true }) });
    render(<PaymentSection restaurant={{ _id: 'rest42' }} refetch={vi.fn()} notify={vi.fn()} />);
    const input = await screen.findByLabelText(/webhook secret/i);
    expect(input.placeholder).toMatch(/leave blank to keep existing/i);
  });
});
