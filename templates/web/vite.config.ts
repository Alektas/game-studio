import { defineConfig } from 'vite';

// Относительные пути: сборка открывается из любой папки, в том числе из архива на itch.io.
export default defineConfig({ base: './' });
