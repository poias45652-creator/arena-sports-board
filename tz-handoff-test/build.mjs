import {build} from 'esbuild';
import {mkdir,copyFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import '../tz-login-bookmark/build.mjs';
import '../tz-login-bookmark/mobile-build.mjs';

const root=new URL('./',import.meta.url),dist=new URL('./dist/',root);
await rm(dist,{recursive:true,force:true});
await mkdir(new URL('./assets/',dist),{recursive:true});
await build({
 entryPoints:[fileURLToPath(new URL('./server.ts',root))],
 outfile:fileURLToPath(new URL('./server.mjs',dist)),
 bundle:true,platform:'node',format:'esm',target:'node24',
 loader:{'.sql':'text'},sourcemap:false,logLevel:'warning'
});
for(const name of ['index.html','client.js','styles.css','bookmark.html','bookmark-client.js','bookmarklet-data.js','bookmark.css','mobile-bookmark.html','mobile-bookmark-client.js','mobile-bookmark-setup.js','mobile-bookmark.css','mobile-bookmarklet-data.js']){
 await copyFile(new URL(name,root),new URL('./assets/'+name,dist));
}
await copyFile(new URL('../public/tz-login-helper-test.zip',root),new URL('./assets/tz-login-helper-test.zip',dist));
console.info('Built isolated TZ handoff test service');
