import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ConciergeCard } from './ConciergeCard'

const rec = {
  recId: 7,
  pick: {
    slug: 'rasile', name: 'Rasile Amritsari Bite', area: 'Mira Road',
    cuisines: ['North Indian'], perHeadInr: 400, rating: 4.3, reviewCount: 210,
    signatureDishes: ['Dal Makhani', 'Kulcha'], whyLine: 'known for Dal Makhani, 4.3★ in Mira Road',
    bookingUrls: { tel: 'tel:0123', directions: 'https://maps', zomato_search: 'https://zomato' },
  },
}

describe('ConciergeCard', () => {
  it('renders name, dishes, why, rating and the action row', () => {
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.getByText('Rasile Amritsari Bite')).toBeInTheDocument()
    expect(screen.getByText(/Dal Makhani · Kulcha/)).toBeInTheDocument()
    expect(screen.getByText(/known for Dal Makhani/)).toBeInTheDocument()
    expect(screen.getByText(/⭐ 4.3 \(210\)/)).toBeInTheDocument()
    expect(screen.getByText('☎ Call').closest('a')).toHaveAttribute('href', 'tel:0123')
    expect(screen.getByText('🍽 Zomato').closest('a')).toHaveAttribute('href', 'https://zomato')
  })

  it('hides action buttons whose URL is missing and renders nothing without a pick', () => {
    const r2 = { recId: 1, pick: { ...rec.pick, bookingUrls: { tel: 'tel:9' } } }
    const { rerender, container } = render(<MemoryRouter><ConciergeCard rec={r2} /></MemoryRouter>)
    expect(screen.getByText('☎ Call')).toBeInTheDocument()
    expect(screen.queryByText('🍽 Zomato')).toBeNull()
    rerender(<MemoryRouter><ConciergeCard rec={{}} /></MemoryRouter>)
    expect(container.querySelector('img,button')).toBeNull()
  })
})

describe('ConciergeCard alternates', () => {
  const withAlts = {
    recId: 7,
    pick: rec.pick,
    backups: [
      { slug: 'kareem', name: "Kareem's", rating: 4.5, reason: 'fancier' },
      { slug: 'urban', name: 'Urban Dhaba', rating: 4.1, reason: 'cheaper' },
    ],
  }
  it('renders up to 3 alternates with their reason and links to /r/:slug', () => {
    render(<MemoryRouter><ConciergeCard rec={withAlts} /></MemoryRouter>)
    expect(screen.getByText(/Kareem's/)).toBeInTheDocument()
    expect(screen.getByText(/fancier/)).toBeInTheDocument()
    expect(screen.getByText(/Urban Dhaba/).closest('a')).toHaveAttribute('href', '/r/urban')
  })
  it('renders no strip when there are no backups', () => {
    render(<MemoryRouter><ConciergeCard rec={{ recId: 1, pick: rec.pick, backups: [] }} /></MemoryRouter>)
    expect(screen.queryByText(/also worth a look/i)).toBeNull()
  })
})
