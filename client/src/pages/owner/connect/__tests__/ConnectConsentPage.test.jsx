import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { test, expect } from 'vitest';
import ConnectConsentPage from '../ConnectConsentPage.jsx';

test('renders the consent landing with step indicator', () => {
  render(<MemoryRouter><ConnectConsentPage /></MemoryRouter>);
  expect(screen.getByText(/Connect your existing POS/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 1 of 2/i)).toBeInTheDocument();
});
