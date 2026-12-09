/**
 * Vitest: AttractScreen + OrderTypeScreen — kiosk presentational components.
 * - AttractScreen: any tap starts the flow (onStart)
 * - OrderTypeScreen: renders only the order types enabled in config; tapping
 *   a tile reports the picked type ('dine_in' | 'takeaway')
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AttractScreen from '../screens/AttractScreen.jsx';
import OrderTypeScreen from '../screens/OrderTypeScreen.jsx';

describe('AttractScreen', () => {
  it('shows the restaurant name and calls onStart on any tap', () => {
    const onStart = vi.fn();
    render(<AttractScreen restaurant={{ name: 'Crunchiz 101' }} onStart={onStart} />);

    expect(screen.getByText('Crunchiz 101')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('kiosk-attract'));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe('OrderTypeScreen', () => {
  it('renders only enabled order types', () => {
    render(
      <OrderTypeScreen orderTypes={{ dineIn: true, takeaway: false }} onPick={vi.fn()} />
    );

    expect(screen.getByTestId('order-type-dine-in')).toBeInTheDocument();
    expect(screen.queryByTestId('order-type-takeaway')).toBeNull();
  });

  it('calls onPick with the correct value for each tile', () => {
    const onPick = vi.fn();
    render(
      <OrderTypeScreen orderTypes={{ dineIn: true, takeaway: true }} onPick={onPick} />
    );

    fireEvent.click(screen.getByTestId('order-type-dine-in'));
    expect(onPick).toHaveBeenCalledWith('dine_in');

    fireEvent.click(screen.getByTestId('order-type-takeaway'));
    expect(onPick).toHaveBeenCalledWith('takeaway');
  });
});
