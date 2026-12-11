import { defineConfig } from 'vite'
import { image } from 'viteauto-plugin-image'

// Safe profile: compress in place + strip EXIF / ICC / GPS. Everything else is off.
export default defineConfig({
  plugins: [image()],
})
