import { describe, it, expect, beforeEach } from 'vitest'
import { finderStorage } from './finderStorage'

describe('plate profile', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips a plate profile', () => {
    expect(finderStorage.getPlate()).toBeNull()
    finderStorage.setPlate({ dietary: ['pure_veg'], avoidAllergens: ['nuts'] })
    expect(finderStorage.getPlate()).toEqual({ dietary: ['pure_veg'], avoidAllergens: ['nuts'] })
  })

  it('clear() wipes the plate', () => {
    finderStorage.setPlate({ dietary: ['jain_available'], avoidAllergens: [] })
    finderStorage.clear()
    expect(finderStorage.getPlate()).toBeNull()
  })
})
