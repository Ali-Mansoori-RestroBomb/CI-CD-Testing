import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { ContextBar } from './ContextBar'

describe('ContextBar — visible session memory', () => {
  it('renders one chip per set axis and skips empty ones', () => {
    render(<ContextBar axes={{ area: 'Mira Road', dietary: 'veg', mood: null }} />)
    expect(screen.getByText(/Mira Road/)).toBeInTheDocument()
    expect(screen.getByText(/veg/)).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })

  it('renders nothing when no axis is set', () => {
    const { container } = render(<ContextBar axes={{}} />)
    expect(container.firstChild).toBeNull()
  })

  it('tapping a chip calls onEdit with the axis and value', () => {
    const onEdit = vi.fn()
    render(<ContextBar axes={{ area: 'Bandra' }} onEdit={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: /change area/i }))
    expect(onEdit).toHaveBeenCalledWith('area', 'Bandra')
  })
})
