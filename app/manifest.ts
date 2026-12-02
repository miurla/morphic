import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Morphic',
    short_name: 'Morphic',
    description:
      'A fully open-source AI-powered answer engine with a generative UI.',
    start_url: '/',
    display: 'standalone',
    // Black, like the mark: the app launches without a white flash in the
    // dark theme.
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      // The mark as is, its circle with transparent margins, for where the
      // icon is shown whole.
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      // Launchers cut an opaque icon to their own shape, which stands in for
      // the mark's circle: black to the edges, with only the eyes drawn.
      {
        src: '/icons/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable'
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable'
      }
    ]
  }
}
