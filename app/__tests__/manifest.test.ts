import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import manifest from '../manifest'

const readIcon = (src: string) =>
  readFileSync(path.join(process.cwd(), 'public', src))

describe('web app manifest', () => {
  it('meets the install criteria', () => {
    // https://web.dev/articles/install-criteria
    expect(manifest()).toMatchObject({
      short_name: 'Morphic',
      start_url: '/',
      display: 'standalone'
    })
    expect(manifest().icons?.map(icon => icon.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512'])
    )
  })

  it('declares icons that exist at the declared size', () => {
    const { icons } = manifest()
    expect(icons).toBeDefined()

    for (const { src, sizes } of icons ?? []) {
      const png = readIcon(src)
      // The IHDR chunk holds the width and height at bytes 16 to 23.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(
        sizes?.split('x').map(Number)
      )
    }
  })
})
