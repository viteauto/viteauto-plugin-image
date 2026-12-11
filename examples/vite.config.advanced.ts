import { defineConfig } from 'vite'
import { image } from 'viteauto-plugin-image'

export default defineConfig({
  plugins: [
    image({
      quality: { jpg: 84, jpeg: 84, png: 100, webp: 80, avif: 60 },
      convert: { to: ['webp', 'avif'], naming: 'append' },
      sizes: [320, 640, 960, 1280],
      lqip: { width: 24, quality: 30 },
      rewriteHtml: true,
      include: ['**/*.{png,jpg,jpeg,webp}'],
      exclude: ['**/icons/**', '**/*.gif'],
      cacheFile: '.viteauto-image-cache.json',
      verbose: true,
    }),
  ],
})
