// customer-pwa/src/pages/customer/__tests__/morePageFocus.test.jsx
// #321 Bugs 1 and 2 — the delivery More tab.
//
// Bug 1: `CardRow` was declared inside MorePage's render body, so every render
// produced a new component identity, React remounted the whole subtree, and the
// <input> being typed into was destroyed along with the caret. The customer had
// to tap the field again after EVERY character.
//
// The test that catches it types more than one character and checks the same DOM
// node is still focused. A single keystroke, or asserting on value alone, passes
// against the broken version — which is why this bug survived.
//
// Bug 2: the context exposed `menuChatOpen` but never `setMenuChatOpen`, so the
// Ask AI tap called `undefined(...)`.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

let ctx;
vi.mock('../../../context/CustomerSessionContext.jsx', () => ({
  useCustomerSession: () => ctx,
}));
vi.mock('../../../components/menu/GroupOrderJoin.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/DeliverySection.jsx', () => ({ default: () => null }));

import MorePage from '../MorePage.jsx';

function makeCtx(over = {}) {
  const noop = () => {};
  return {
    deliveryOnly: true, menu: {}, orderType: 'delivery', setOrderType: noop,
    deliveryAddress: '', deliveryLandmark: '', setDeliveryAddress: noop, setDeliveryLandmark: noop,
    deliveryPhone: '', setDeliveryPhone: noop, deliveryPinCode: '', setDeliveryPinCode: noop,
    deliveryCoords: null, setDeliveryCoords: noop, deliveryFeeInfo: null, deliveryCheckLoading: false,
    saveAddressChecked: false, setSaveAddressChecked: noop, savedAddresses: [],
    selectSavedAddress: noop, deleteSavedAddress: noop, minOrderValue: 0,
    groupStarting: false, groupJoinCodeInput: '', setGroupJoinCodeInput: noop,
    groupJoinError: '', setGroupJoinError: noop, handleStartGroup: noop, handleJoinByCode: noop,
    handleLeaveGroup: noop, copyJoinLink: noop, isGroupOrder: false, isGroupStarter: false,
    joinCode: '', groupMemberCount: 0, setMenuChatOpen: vi.fn(),
    customerName: '', setCustomerName: noop, customerPhone: '', setCustomerPhone: noop,
    ...over,
  };
}

beforeEach(() => { ctx = makeCtx(); });

describe('#321 Bug 1 — the caret survives typing', () => {
  it('CardRow is declared at module scope, not during render', async () => {
    // The structural guarantee, checked against the source: a component declared
    // inside the page body would be indented. The behavioural test below is the
    // real one, but this says WHY in a way a future edit cannot miss.
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/pages/customer/MorePage.jsx', 'utf8');
    expect(/^function CardRow\(/m.test(src)).toBe(true);
    expect(/^\s+const CardRow = /m.test(src)).toBe(false);
  });

  it('keeps focus on the same node across several keystrokes', () => {
    const setCustomerName = vi.fn();
    ctx = makeCtx({ setCustomerName });
    const { rerender } = render(<MorePage />);
    const input = screen.getByPlaceholderText(/your name/i);
    input.focus();
    const firstNode = document.activeElement;

    for (const ch of ['A', 'As', 'Ash']) {
      fireEvent.change(input, { target: { value: ch } });
      ctx = makeCtx({ customerName: ch, setCustomerName });
      rerender(<MorePage />);
    }

    // Same element object, still focused. Under the old in-render CardRow the
    // node was replaced on each rerender and focus moved to <body>.
    expect(screen.getByPlaceholderText(/your name/i)).toBe(firstNode);
    expect(document.activeElement).toBe(firstNode);
  });
});

describe('#321 Bug 2 — Ask AI opens the chat', () => {
  it('calls setMenuChatOpen(true) on tap', () => {
    render(<MorePage />);
    fireEvent.click(screen.getByText('Ask AI'));
    expect(ctx.setMenuChatOpen).toHaveBeenCalledWith(true);
  });
});
