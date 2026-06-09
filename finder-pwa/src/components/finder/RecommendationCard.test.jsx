import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { RecommendationCard } from './RecommendationCard'

const basePick = {
  slug: 'rasile',
  name: 'Rasile Amritsari Bite',
  area: 'Mira Road',
  cuisines: ['North Indian'],
  priceBand: 'value',
  perHeadInr: 400,
  rating: 4.3,
  reviewCount: 210,
}

const baseProps = {
  why: 'most-loved-per-rupee in Mira Road',
  confidence: 'public-only',
}

describe('RecommendationCard paisa-vasool badge', () => {
  it('renders the 🪙 paisa vasool badge when valueIntent is true and the pick is value-tier', () => {
    render(<RecommendationCard {...baseProps} pick={basePick} valueIntent />)
    expect(screen.getByTestId('paisa-vasool-badge')).toBeInTheDocument()
  })

  it('renders the badge for a mid-tier pick too', () => {
    render(
      <RecommendationCard {...baseProps} pick={{ ...basePick, priceBand: 'mid' }} valueIntent />
    )
    expect(screen.getByTestId('paisa-vasool-badge')).toBeInTheDocument()
  })

  it('hides the badge when valueIntent is false', () => {
    render(<RecommendationCard {...baseProps} pick={basePick} valueIntent={false} />)
    expect(screen.queryByTestId('paisa-vasool-badge')).toBeNull()
  })

  it('hides the badge for a premium pick even when valueIntent is true', () => {
    render(
      <RecommendationCard {...baseProps} pick={{ ...basePick, priceBand: 'premium' }} valueIntent />
    )
    expect(screen.queryByTestId('paisa-vasool-badge')).toBeNull()
  })
})

describe('RecommendationCard — provenance stamps', () => {
  it('renders each stamp when present', () => {
    render(
      <RecommendationCard {...baseProps} pick={{ ...basePick, stamps: ['💎 hidden gem', '❤️ crowd favorite'] }} />
    )
    expect(screen.getByText('💎 hidden gem')).toBeInTheDocument()
    expect(screen.getByText('❤️ crowd favorite')).toBeInTheDocument()
  })

  it('renders no stamps when absent', () => {
    render(<RecommendationCard {...baseProps} pick={basePick} />)
    expect(screen.queryByText(/hidden gem|crowd favorite|famous for/)).toBeNull()
  })
})
