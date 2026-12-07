import { defineConfig } from "vite";
import uni from "@dcloudio/vite-plugin-uni";

export default defineConfig({
  plugins: [uni(),{name:'vault-chunk-paths',configResolved(config){
    // uni's external-package chunk names start with '..-' and become bare ESM imports.
    const output=config.build.rollupOptions.output;
    for(const entry of Array.isArray(output)?output:output?[output]:[])entry.chunkFileNames='assets/chunk-[name]-[hash].js';
  }}],
  css:{postcss:{plugins:[{postcssPlugin:'local-page-shadows',Declaration(declaration){
    if(declaration.prop==='background-image'&&/cdn\.dcloud\.net\.cn\/img\/shadow-/.test(declaration.value))declaration.value='none';
  }}]}},
  server:{proxy:{'/api':{target:process.env.SECRET_APP_DEV_API||'http://127.0.0.1:8000',changeOrigin:false}}},
});

