import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

/** Adresse de l'API FastAPI ; surchargeable pour viser une autre instance. */
const CIBLE_API = process.env.VITE_API_PROXY ?? 'http://localhost:8000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      // L'API n'installe aucun en-tête CORS : un appel direct du
      // navigateur vers le port 8000 serait refusé par la politique
      // d'origine. Le proxy relaie côté serveur de développement, où
      // cette politique ne s'applique pas — le front reste donc
      // branchable sans toucher au backend.
      '/api': {
        target: CIBLE_API,
        changeOrigin: true,
        rewrite: (chemin) => chemin.replace(/^\/api/, ''),
      },
    },
  },
})
