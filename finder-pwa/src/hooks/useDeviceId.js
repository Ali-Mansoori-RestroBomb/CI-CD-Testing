import { useState } from 'react'
import { finderStorage } from '../storage/finderStorage'

function uuidv4() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
        (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c/4).toString(16))
}

export function useDeviceId() {
  const [id] = useState(() => {
    let v = finderStorage.getDeviceId()
    if (!v) { v = uuidv4(); finderStorage.setDeviceId(v) }
    return v
  })
  return id
}
