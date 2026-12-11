import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../hooks/useFinderAPI', () => ({
  useFinderAPI: () => ({ get: vi.fn(), post: vi.fn() }),
}))
vi.mock('../lib/track', () => ({ track: vi.fn() }))

import GroupNewRoute from './GroupNewRoute.jsx'

const areaInput = () => screen.getByPlaceholderText(/bandra, andheri/i)

function renderWith(state) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/group/new', state }]}>
      <GroupNewRoute />
    </MemoryRouter>,
  )
}

beforeEach(() => { /* mocks are fresh per import scope */ })

describe('GroupNewRoute — area pre-fill from a pick', () => {
  it('pre-fills the area when arriving with router state (from "ask the group")', () => {
    renderWith({ area: 'Bandra West' })
    expect(areaInput()).toHaveValue('Bandra West')
  })

  it('starts empty when opened directly (no router state)', () => {
    renderWith(undefined)
    expect(areaInput()).toHaveValue('')
  })
})
