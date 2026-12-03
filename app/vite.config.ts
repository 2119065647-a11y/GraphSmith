import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ['@graphsmith/core', '@graphsmith/dom', '@graphsmith/codemirror', '@graphsmith/react'],
    include: ['mermaid', 'react', 'react-dom'],
  },
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: true,
  },
})
