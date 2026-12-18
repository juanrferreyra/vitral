/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL del Worker de salas en producción, ej. https://vitral-rooms.<subdominio>.workers.dev */
  readonly VITE_ROOMS_URL?: string;
}
