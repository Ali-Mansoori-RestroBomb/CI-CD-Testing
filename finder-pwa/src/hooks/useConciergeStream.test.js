import { describe, it, expect } from 'vitest'
import { parseSse } from './useConciergeStream'

describe('parseSse', () => {
  it('parses event/data frames', () => {
    const buf = 'event: status\ndata: {"state":"thinking"}\n\nevent: token\ndata: {"text":"hi"}\n\n'
    const { events, rest } = parseSse(buf)
    expect(events).toEqual([
      { event: 'status', data: { state: 'thinking' } },
      { event: 'token', data: { text: 'hi' } },
    ])
    expect(rest).toBe('')
  })
  it('keeps an incomplete trailing frame in rest', () => {
    const { events, rest } = parseSse('event: token\ndata: {"text":"hi"}\n\nevent: done\ndata: {}')
    expect(events.length).toBe(1)
    expect(rest).toContain('done')
  })
  it('parses CRLF (\\r\\n) framing that sse-starlette emits', () => {
    // The real server frames with \r\n\r\n — parseSse must normalise it.
    const buf = 'event: card\r\ndata: {"pick":{"slug":"x"}}\r\n\r\nevent: token\r\ndata: {"text":"hi"}\r\n\r\n'
    const { events, rest } = parseSse(buf)
    expect(events).toEqual([
      { event: 'card', data: { pick: { slug: 'x' } } },
      { event: 'token', data: { text: 'hi' } },
    ])
    expect(rest).toBe('')
  })
})
