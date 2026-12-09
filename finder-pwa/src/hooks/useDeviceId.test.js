import { renderHook } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { useDeviceId } from './useDeviceId'

describe('useDeviceId', () => {
  beforeEach(() => localStorage.clear())

  it('generates and persists a uuid on first call', () => {
    const { result, rerender } = renderHook(() => useDeviceId())
    const first = result.current
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    rerender()
    expect(result.current).toBe(first)
  })

  it('reuses an existing device id from localStorage', () => {
    localStorage.setItem('finder_device_id', 'cafef00d-cafe-cafe-cafe-cafef00dcafe')
    const { result } = renderHook(() => useDeviceId())
    expect(result.current).toBe('cafef00d-cafe-cafe-cafe-cafef00dcafe')
  })
})
