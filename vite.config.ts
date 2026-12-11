import { defineConfig } from 'vite';

// GitHub Pages 등 하위 경로에 올려도 동작하도록 상대 경로 사용
export default defineConfig({ base: './' });
