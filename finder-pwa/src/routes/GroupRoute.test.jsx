import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

// ── Mocks ──────────────────────────────────────────────────────────────
const getMock = vi.fn()
const postMock = vi.fn()
vi.mock('../hooks/useFinderAPI', () => ({
  useFinderAPI: () => ({ get: getMock, post: postMock }),
}))
vi.mock('../hooks/useDeviceId', () => ({ useDeviceId: () => 'me-device' }))
vi.mock('../lib/groupSocket', () => ({
  createGroupSocket: () => ({
    send: vi.fn(), touch: vi.fn(),
    onMessage: vi.fn(), onUpdated: vi.fn(), close: vi.fn(),
  }),
}))
vi.mock('../lib/track', () => ({ track: vi.fn() }))

import GroupRoute from './GroupRoute.jsx'

function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/group/ABC-DEF']}>
      <Routes>
        <Route path="/group/:code" element={<GroupRoute />} />
      </Routes>
    </MemoryRouter>,
  )
}

const baseGroup = {
  shortCode: 'ABC-DEF', creatorDeviceId: 'host-device', area: 'Bandra',
  occasion: 'friends', members: [], votes: {},
  pendingRequests: { reopen: [], resolve: [] }, messages: [],
  status: 'collecting', finalPick: null, solved: null,
}

beforeEach(() => {
  getMock.mockReset()
  postMock.mockReset()
})

describe('GroupRoute', () => {
  it('shows the join form when the device is not a member', async () => {
    getMock.mockResolvedValue({ ...baseGroup, members: [{ deviceId: 'host-device', username: 'Host' }] })
    renderAt()
    await waitFor(() => expect(screen.getByText('join the group →')).toBeInTheDocument())
    // PrefsForm fields are present in the join flow
    expect(screen.getByText('your name')).toBeInTheDocument()
  })

  it('shows the room when the device is a member', async () => {
    getMock.mockResolvedValue({
      ...baseGroup,
      members: [{ deviceId: 'me-device', username: 'Me', dietary: [], allergens: [] }],
    })
    renderAt()
    // Member → room: chat + member count render, not the join CTA
    await waitFor(() => expect(screen.getByText('chat')).toBeInTheDocument())
    expect(screen.queryByText('join the group →')).toBeNull()
    expect(screen.getByText('1 joined')).toBeInTheDocument()
  })

  it('renders a friendly not-found screen on 404', async () => {
    getMock.mockRejectedValue(new Error('group not found'))
    renderAt()
    await waitFor(() => expect(screen.getByText('group not found')).toBeInTheDocument())
  })
})
