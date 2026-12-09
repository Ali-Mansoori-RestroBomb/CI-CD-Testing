import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// ── Mocks ──────────────────────────────────────────────────────────────
const toBlobMock = vi.fn(async () => new Blob(['png'], { type: 'image/png' }))
const renderCardMock = vi.fn(async () => {})
vi.mock('../../lib/storyCard', () => ({
  toBlob: (...a) => toBlobMock(...a),
  render: (...a) => renderCardMock(...a),
  vibeOf: () => 'friends',
  VIBE_GRADIENTS: { friends: ['#000', '#c4ff00'] },
}))

const trackMock = vi.fn()
vi.mock('../../lib/track', () => ({ track: (...a) => trackMock(...a) }))

import { ShareStorySheet } from './ShareStorySheet'

const fakeDoc = {
  slug: 'rasile',
  name: 'Rasile Amritsari Bite',
  area: 'Mira Road',
  google: { rating: 4.3, photoUrls: ['https://img.example/1.jpg'] },
  attributes: { ambience: 'romantic candlelit' },
}

let originalShare, originalCanShare

beforeEach(() => {
  toBlobMock.mockClear()
  renderCardMock.mockClear()
  trackMock.mockClear()
  originalShare = navigator.share
  originalCanShare = navigator.canShare
  global.URL.createObjectURL = vi.fn(() => 'blob:fake')
  global.URL.revokeObjectURL = vi.fn()
  // a real fetch spy so we can assert NO network call happens
  global.fetch = vi.fn()
})

afterEach(() => {
  navigator.share = originalShare
  navigator.canShare = originalCanShare
  vi.restoreAllMocks()
})

describe('ShareStorySheet', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<ShareStorySheet open={false} doc={fakeDoc} onClose={() => {}} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders the preview canvas + the 8 vibe chips + actions when open', () => {
    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    expect(screen.getByTestId('story-preview')).toBeInTheDocument()
    expect(screen.getAllByTestId('story-tag')).toHaveLength(8)
    expect(screen.getByText('share to story →')).toBeInTheDocument()
    expect(screen.getByText('download')).toBeInTheDocument()
  })

  it('derives a romantic default tag from ambience and lets the user change it', () => {
    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    const romantic = screen.getByRole('button', { pressed: true })
    expect(romantic).toHaveTextContent('romantic top tier')

    const brunch = screen.getByText('brunch goals')
    fireEvent.click(brunch)
    expect(brunch.closest('button')).toHaveAttribute('aria-pressed', 'true')
  })

  it('Share → navigator.share with a File when canShare is true', async () => {
    navigator.canShare = vi.fn(() => true)
    navigator.share = vi.fn(async () => {})

    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    fireEvent.click(screen.getByText('share to story →'))

    await waitFor(() => expect(navigator.share).toHaveBeenCalled())
    const arg = navigator.share.mock.calls[0][0]
    expect(arg.files[0]).toBeInstanceOf(File)
    expect(arg.files[0].name).toBe('restrobomb-vibe.png')
    expect(trackMock).toHaveBeenCalledWith('story_share', expect.objectContaining({ slug: 'rasile', method: 'native' }))
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('Share → download fallback when canShare is false', async () => {
    navigator.canShare = vi.fn(() => false)
    navigator.share = vi.fn()

    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    fireEvent.click(screen.getByText('share to story →'))

    await waitFor(() => expect(global.URL.createObjectURL).toHaveBeenCalled())
    expect(navigator.share).not.toHaveBeenCalled()
    expect(trackMock).toHaveBeenCalledWith('story_share', expect.objectContaining({ slug: 'rasile', method: 'download' }))
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('swallows a user-cancelled share (AbortError) without surfacing an error', async () => {
    navigator.canShare = vi.fn(() => true)
    const abort = Object.assign(new Error('cancel'), { name: 'AbortError' })
    navigator.share = vi.fn(async () => { throw abort })

    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    fireEvent.click(screen.getByText('share to story →'))

    await waitFor(() => expect(navigator.share).toHaveBeenCalled())
    // no track for native (it was cancelled) and no friendly error shown
    expect(trackMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/couldn’t build/)).toBeNull()
  })

  it('Download button always builds + downloads a PNG, no network', async () => {
    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    fireEvent.click(screen.getByText('download'))

    await waitFor(() => expect(toBlobMock).toHaveBeenCalled())
    expect(global.URL.createObjectURL).toHaveBeenCalled()
    expect(trackMock).toHaveBeenCalledWith('story_share', expect.objectContaining({ method: 'download' }))
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('shows a friendly error + keeps download available when toBlob rejects', async () => {
    toBlobMock.mockRejectedValueOnce(new Error('boom'))
    render(<ShareStorySheet open doc={fakeDoc} onClose={() => {}} />)
    fireEvent.click(screen.getByText('share to story →'))

    await waitFor(() => expect(screen.getByText(/couldn’t build/)).toBeInTheDocument())
    expect(screen.getByText('download')).toBeInTheDocument()
  })

  it('backdrop click closes the sheet', () => {
    const onClose = vi.fn()
    render(<ShareStorySheet open doc={fakeDoc} onClose={onClose} />)
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalled()
  })
})
