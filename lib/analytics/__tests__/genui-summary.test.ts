import { describe, expect, it } from 'vitest'

import { summarizeGenui } from '@/lib/analytics/genui-summary'

const imageBlock = [
  '```spec',
  '{"op":"add","path":"/root","value":"grid"}',
  '{"op":"add","path":"/elements/grid","value":{"type":"Grid","props":{"columns":2},"children":["img1","img2"]}}',
  '{"op":"add","path":"/elements/img1","value":{"type":"Image","props":{"src":"https://example.com/a.jpg"},"children":[]}}',
  '{"op":"add","path":"/elements/img2","value":{"type":"Image","props":{"src":"https://example.com/b.jpg"},"children":[]}}',
  '```'
].join('\n')

const relatedBlock = [
  '```spec',
  '{"op":"add","path":"/root","value":"main"}',
  '{"op":"add","path":"/elements/main","value":{"type":"Stack","props":{},"children":["q1"]}}',
  '{"op":"add","path":"/elements/q1","value":{"type":"Button","props":{"text":"Q1","variant":"link"},"children":[]}}',
  '```'
].join('\n')

describe('summarizeGenui', () => {
  it('returns null when there are no spec blocks', () => {
    expect(summarizeGenui('just some markdown text')).toBeNull()
  })

  it('counts images in content blocks and excludes the related block', () => {
    const text = `Here are some photos.\n\n${imageBlock}\n\nMore text.\n\n${relatedBlock}`
    const summary = summarizeGenui(text)

    expect(summary).toEqual({
      blockCount: 2,
      contentBlockCount: 1,
      imageCount: 2,
      hasImage: true,
      hasRelated: true,
      componentTypes: ['Grid', 'Image']
    })
  })

  it('reports no image when only a related block is present', () => {
    const summary = summarizeGenui(`Answer.\n\n${relatedBlock}`)

    expect(summary).toMatchObject({
      blockCount: 1,
      contentBlockCount: 0,
      imageCount: 0,
      hasImage: false,
      hasRelated: true
    })
  })
})

describe('summarizeGenui on an unclosed fence', () => {
  // A fence that never closes, after a run of newlines, made the old
  // `\s*\n` prefix try every split of that run: quadratic in its length.
  // Both sizes do the same total characters of work, so a linear scan gives
  // a ratio near 1 while the quadratic regex gives ~10.
  function perCharWork(n: number): number {
    const input = `\`\`\`spec${'\n'.repeat(n)}x`
    const reps = Math.ceil(200_000 / n)
    let best = Infinity
    for (let sample = 0; sample < 5; sample++) {
      const start = performance.now()
      for (let i = 0; i < reps; i++) summarizeGenui(input)
      best = Math.min(best, performance.now() - start)
    }
    return best
  }

  it('scales linearly with the newlines after the fence', () => {
    perCharWork(2_000)
    const small = perCharWork(2_000)
    const large = perCharWork(20_000)
    expect(large / Math.max(small, 0.05)).toBeLessThan(5)
  })
})
