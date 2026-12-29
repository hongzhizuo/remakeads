import {build} from 'esbuild';
await build({entryPoints:['source/engine-entry.ts'],bundle:true,platform:'node',format:'esm',target:'node22',outfile:'skills/remakeads/scripts/engine.mjs',legalComments:'eof'});
