// Tests for the smart-pattern ConsentRoute (DPDP single-accept + manage preferences).
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ConsentRoute from './ConsentRoute'
import { getConsent, clearConsent } from '../lib/consent'

beforeEach(() => { localStorage.clear() })

function renderConsent(onDone = vi.fn()) {
  render(
    <MemoryRouter>
      <ConsentRoute onDone={onDone} />
    </MemoryRouter>
  )
  return onDone
}

describe('ConsentRoute — single accept', () => {
  it('renders "Accept & continue" button', () => {
    renderConsent()
    expect(screen.getByRole('button', { name: /accept.*continue/i })).toBeInTheDocument()
  })

  it('"Accept & continue" grants all four purposes and calls onDone', () => {
    const onDone = renderConsent()
    fireEvent.click(screen.getByRole('button', { name: /accept.*continue/i }))

    const c = getConsent()
    expect(c.ai).toBe(true)
    expect(c.location).toBe(true)
    expect(c.analytics).toBe(true)
    expect(c.improve_ai).toBe(true)
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('shows the three disclosure items (search text, location, anonymous usage)', () => {
    renderConsent()
    expect(screen.getByText(/your search text/i)).toBeInTheDocument()
    expect(screen.getByText(/your location/i)).toBeInTheDocument()
    expect(screen.getByText(/anonymous usage/i)).toBeInTheDocument()
  })

  it('links to /privacy and /terms', () => {
    renderConsent()
    expect(screen.getByRole('link', { name: /privacy policy/i })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: /terms/i })).toHaveAttribute('href', '/terms')
  })
})

describe('ConsentRoute — manage preferences', () => {
  it('does NOT show the four toggles by default', () => {
    renderConsent()
    expect(screen.queryByRole('checkbox', { name: /ai-powered search/i })).toBeNull()
  })

  it('"Manage preferences" button reveals the four toggles', () => {
    renderConsent()
    fireEvent.click(screen.getByRole('button', { name: /manage preferences/i }))
    expect(screen.getByLabelText(/ai-powered search/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/use my location/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/anonymous analytics/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/help improve our ai/i)).toBeInTheDocument()
  })

  it('"Save & continue" persists toggled choices and calls onDone', () => {
    const onDone = renderConsent()
    fireEvent.click(screen.getByRole('button', { name: /manage preferences/i }))

    // Turn off AI and improve_ai
    fireEvent.click(screen.getByLabelText(/ai-powered search/i))
    fireEvent.click(screen.getByLabelText(/help improve our ai/i))

    fireEvent.click(screen.getByRole('button', { name: /save.*continue/i }))

    const c = getConsent()
    expect(c.ai).toBe(false)
    expect(c.improve_ai).toBe(false)
    expect(c.location).toBe(true)   // left on
    expect(c.analytics).toBe(true)  // left on
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('hides "Accept & continue" while manage panel is open (only "Save & continue" shown)', () => {
    renderConsent()
    fireEvent.click(screen.getByRole('button', { name: /manage preferences/i }))
    expect(screen.queryByRole('button', { name: /accept.*continue/i })).toBeNull()
    expect(screen.getByRole('button', { name: /save.*continue/i })).toBeInTheDocument()
  })

  it('collapsing the panel brings "Accept & continue" back', () => {
    renderConsent()
    fireEvent.click(screen.getByRole('button', { name: /manage preferences/i }))
    fireEvent.click(screen.getByRole('button', { name: /hide preferences/i }))
    expect(screen.getByRole('button', { name: /accept.*continue/i })).toBeInTheDocument()
  })
})
