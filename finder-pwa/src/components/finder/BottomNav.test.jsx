import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const trackMock = vi.fn()
vi.mock('../../lib/track', () => ({ track: (...a) => trackMock(...a) }))

import { BottomNav, NAV_PATHS } from './BottomNav'

const renderAt = (path) =>
  render(<MemoryRouter initialEntries={[path]}><BottomNav /></MemoryRouter>)

beforeEach(() => trackMock.mockReset())

describe('BottomNav', () => {
  it('exposes the four tab paths', () => {
    expect(NAV_PATHS).toEqual(['/', '/find', '/group/new', '/me'])
  })

  it('renders four tabs pointing at the right routes', () => {
    renderAt('/')
    expect(screen.getByText('home').closest('a')).toHaveAttribute('href', '/')
    expect(screen.getByText('steps').closest('a')).toHaveAttribute('href', '/find')
    expect(screen.getByText('group').closest('a')).toHaveAttribute('href', '/group/new')
    expect(screen.getByText('you').closest('a')).toHaveAttribute('href', '/me')
  })

  it('marks the current tab with aria-current', () => {
    renderAt('/group/new')
    expect(screen.getByText('group').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('home').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('home is active only on exactly "/" (not a sub-path)', () => {
    renderAt('/find')
    expect(screen.getByText('home').closest('a')).not.toHaveAttribute('aria-current')
    expect(screen.getByText('steps').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('tracks group_start (source bottom_nav) when the group tab is tapped', () => {
    renderAt('/')
    fireEvent.click(screen.getByText('group'))
    expect(trackMock).toHaveBeenCalledWith('group_start', { source: 'bottom_nav' })
  })
})
