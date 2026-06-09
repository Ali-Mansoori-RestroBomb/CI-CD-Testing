import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Mock useNavigate so navigation targets are assertable (MemoryRouter kept real).
const navigateMock = vi.fn()
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig()),
  useNavigate: () => navigateMock,
}))

// Mock ShareStorySheet (avoids canvas/qrcode); record last props.
const shareProps = { current: null }
vi.mock('./ShareStorySheet', () => ({
  default: (props) => {
    shareProps.current = props
    return props.open ? <div data-testid="share-sheet">share-sheet open</div> : null
  },
}))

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

  it('opens the Share-to-Story sheet with the pick when "share to story" is clicked', () => {
    shareProps.current = null
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.queryByTestId('share-sheet')).toBeNull()
    fireEvent.click(screen.getByText('↑ share to story'))
    expect(screen.getByTestId('share-sheet')).toBeInTheDocument()
    expect(shareProps.current.open).toBe(true)
    expect(shareProps.current.doc.slug).toBe('rasile')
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

describe('ConciergeCard — "not this" refinement', () => {
  it('calls onReject with the pick when "not this" is tapped', () => {
    const onReject = vi.fn()
    render(<MemoryRouter><ConciergeCard rec={rec} onReject={onReject} /></MemoryRouter>)
    fireEvent.click(screen.getByLabelText('Not this — show other options'))
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(onReject.mock.calls[0][0].slug).toBe('rasile')
  })

  it('does not render the "not this" action when no onReject is passed', () => {
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.queryByLabelText('Not this — show other options')).toBeNull()
  })
})

describe('ConciergeCard photo fallback', () => {
  it('renders the photo when photoUrl is present', () => {
    const r = { recId: 1, pick: { ...rec.pick, photoUrl: 'https://x/p.jpg' } }
    render(<MemoryRouter><ConciergeCard rec={r} /></MemoryRouter>)
    expect(screen.getByAltText('Rasile Amritsari Bite')).toHaveAttribute('src', 'https://x/p.jpg')
  })

  it('renders a gradient placeholder (no img) when photoUrl is missing', () => {
    const r = { recId: 1, pick: { ...rec.pick, photoUrl: null } }
    const { container } = render(<MemoryRouter><ConciergeCard rec={r} /></MemoryRouter>)
    expect(container.querySelector('img')).toBeNull()
    // place initial stands in for the missing photo
    expect(screen.getByText('R')).toBeInTheDocument()
  })

  it('swaps to the placeholder when the photo errors (expired Google URL)', () => {
    const r = { recId: 1, pick: { ...rec.pick, photoUrl: 'https://expired/gps-cs-s.jpg' } }
    const { container } = render(<MemoryRouter><ConciergeCard rec={r} /></MemoryRouter>)
    const img = screen.getByAltText('Rasile Amritsari Bite')
    fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('R')).toBeInTheDocument()
  })
})

describe('ConciergeCard paisa-vasool badge', () => {
  const valuePick = { ...rec.pick, priceBand: 'value' }

  it('renders the 🪙 paisa vasool badge when valueIntent is true and the pick is value-tier', () => {
    render(
      <MemoryRouter>
        <ConciergeCard rec={{ ...rec, valueIntent: true, pick: valuePick }} />
      </MemoryRouter>
    )
    expect(screen.getByTestId('paisa-vasool-badge')).toBeInTheDocument()
  })

  it('hides the badge when valueIntent is false', () => {
    render(
      <MemoryRouter>
        <ConciergeCard rec={{ ...rec, valueIntent: false, pick: valuePick }} />
      </MemoryRouter>
    )
    expect(screen.queryByTestId('paisa-vasool-badge')).toBeNull()
  })

  it('hides the badge when the pick is premium-tier even with valueIntent', () => {
    render(
      <MemoryRouter>
        <ConciergeCard rec={{ ...rec, valueIntent: true, pick: { ...rec.pick, priceBand: 'premium' } }} />
      </MemoryRouter>
    )
    expect(screen.queryByTestId('paisa-vasool-badge')).toBeNull()
  })
})

describe('ConciergeCard — stamps + tier label', () => {
  it('renders each provenance stamp when present', () => {
    const r = { ...rec, pick: { ...rec.pick, stamps: ['💎 hidden gem', '🔥 famous for biryani'] } }
    render(<MemoryRouter><ConciergeCard rec={r} /></MemoryRouter>)
    expect(screen.getByText('💎 hidden gem')).toBeInTheDocument()
    expect(screen.getByText('🔥 famous for biryani')).toBeInTheDocument()
  })

  it('renders no stamp badges when stamps are absent or empty', () => {
    render(<MemoryRouter><ConciergeCard rec={{ ...rec, pick: { ...rec.pick, stamps: [] } }} /></MemoryRouter>)
    expect(screen.queryByText(/hidden gem|famous for|crowd favorite/)).toBeNull()
  })

  it('renders the tier label when present and omits it otherwise', () => {
    const { rerender } = render(
      <MemoryRouter><ConciergeCard rec={{ ...rec, tierLabel: 'our top 5' }} /></MemoryRouter>,
    )
    expect(screen.getByText('our top 5')).toBeInTheDocument()
    rerender(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.queryByText('our top 5')).toBeNull()
  })
})

describe('ConciergeCard — ask the group', () => {
  it('opens the group flow pre-seeded with the pick\'s area', () => {
    navigateMock.mockReset()
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    fireEvent.click(screen.getByText('👥 ask the group'))
    expect(navigateMock).toHaveBeenCalledWith('/group/new', { state: { area: 'Mira Road' } })
  })
})

describe('ConciergeCard distance', () => {
  it('renders the distance line when distanceKm is present (near-me search)', () => {
    render(<MemoryRouter><ConciergeCard rec={{ ...rec, pick: { ...rec.pick, distanceKm: 1.2 } }} /></MemoryRouter>)
    expect(screen.getByText('📍 1.2 km away · ~14 min walk')).toBeInTheDocument()
  })

  it('omits the distance line when distanceKm is absent (area-only search)', () => {
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.queryByText(/km away|m away|right nearby/)).toBeNull()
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
