import { describe, it, expect, vi, afterEach } from 'vitest'
import { isVoiceSupported, startDictation } from './voice.js'

// A minimal stand-in for a SpeechRecognition instance. Tests grab the live
// instance off `lastRec` to drive its event handlers manually.
let lastRec = null
function makeMockSR() {
  return class MockSR {
    constructor() {
      this.lang = ''
      this.interimResults = false
      this.continuous = true
      this.maxAlternatives = 0
      this.onresult = null
      this.onerror = null
      this.onend = null
      this.start = vi.fn()
      this.stop = vi.fn()
      lastRec = this
    }
  }
}

afterEach(() => {
  delete window.SpeechRecognition
  delete window.webkitSpeechRecognition
  lastRec = null
})

describe('isVoiceSupported', () => {
  it('is false when neither SR constructor is on window', () => {
    delete window.SpeechRecognition
    delete window.webkitSpeechRecognition
    expect(isVoiceSupported()).toBe(false)
  })

  it('is true when SpeechRecognition is present', () => {
    window.SpeechRecognition = makeMockSR()
    expect(isVoiceSupported()).toBe(true)
  })

  it('is true when only the webkit-prefixed constructor is present', () => {
    window.webkitSpeechRecognition = makeMockSR()
    expect(isVoiceSupported()).toBe(true)
  })
})

describe('startDictation', () => {
  it('returns null when speech recognition is unsupported', () => {
    delete window.SpeechRecognition
    delete window.webkitSpeechRecognition
    expect(startDictation({})).toBeNull()
  })

  it('returns a stop fn and wires lang/interim/continuous when supported', () => {
    window.SpeechRecognition = makeMockSR()
    const stop = startDictation({})
    expect(typeof stop).toBe('function')
    expect(lastRec.start).toHaveBeenCalledTimes(1)
    expect(lastRec.lang).toBe('en-IN')
    expect(lastRec.interimResults).toBe(true)
    expect(lastRec.continuous).toBe(false)
  })

  it('fires onResult with the running transcript (final + interim, trimmed)', () => {
    window.SpeechRecognition = makeMockSR()
    const onResult = vi.fn()
    startDictation({ onResult })
    // interim chunk first, then a final chunk — onResult sees the accumulation.
    lastRec.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'best ' }, isFinal: false }] })
    expect(onResult).toHaveBeenLastCalledWith('best')
    lastRec.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'best biryani' }, isFinal: true }] })
    expect(onResult).toHaveBeenLastCalledWith('best biryani')
  })

  it('passes the final transcript to onEnd and respects a custom lang', () => {
    window.SpeechRecognition = makeMockSR()
    const onEnd = vi.fn()
    startDictation({ onEnd, lang: 'hi-IN' })
    expect(lastRec.lang).toBe('hi-IN')
    lastRec.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'rooftop' }, isFinal: true }] })
    lastRec.onend()
    expect(onEnd).toHaveBeenCalledWith('rooftop')
  })

  it('the returned stop fn calls rec.stop()', () => {
    window.SpeechRecognition = makeMockSR()
    const stop = startDictation({})
    stop()
    expect(lastRec.stop).toHaveBeenCalledTimes(1)
  })

  it('forwards errors to onError', () => {
    window.SpeechRecognition = makeMockSR()
    const onError = vi.fn()
    startDictation({ onError })
    const err = { error: 'no-speech' }
    lastRec.onerror(err)
    expect(onError).toHaveBeenCalledWith(err)
  })

  it('returns null when start() throws (e.g. already running)', () => {
    class Throwing {
      constructor() { lastRec = this }
      start() { throw new Error('already started') }
      stop() {}
    }
    window.SpeechRecognition = Throwing
    expect(startDictation({})).toBeNull()
  })
})
