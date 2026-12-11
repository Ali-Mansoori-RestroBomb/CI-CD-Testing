import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChipRow } from './ChipRow'

describe('ChipRow', () => {
  it('renders nothing when there are no chips', () => {
    const { container } = render(<ChipRow chips={[]} onTap={() => {}} />)
    expect(container.firstChild).toBeNull()
  })
  it('renders chips and calls onTap with the chip text', () => {
    const onTap = vi.fn()
    render(<ChipRow chips={['Dal Makhani', 'Pasta']} onTap={onTap} />)
    fireEvent.click(screen.getByText('Pasta'))
    expect(onTap).toHaveBeenCalledWith('Pasta')
  })
  it('disables taps while streaming', () => {
    const onTap = vi.fn()
    render(<ChipRow chips={['x']} onTap={onTap} disabled />)
    fireEvent.click(screen.getByText('x'))
    expect(onTap).not.toHaveBeenCalled()
  })
})
