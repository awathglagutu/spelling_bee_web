/// <reference types="vite/client" />

declare module 'virtual:char-images' {
  /** original image path -> { lg, sm } light copies (empty while developing) */
  const map: Record<string, { lg?: string; sm?: string }>;
  export default map;
}
