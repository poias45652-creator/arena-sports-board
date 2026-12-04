import {mkdir, writeFile} from 'node:fs/promises';
import {bookmarkletModule} from './bundle.mjs';
const [testModule, productionModule] = await Promise.all([bookmarkletModule(), bookmarkletModule('production')]);
await mkdir(new URL('../app/login/', import.meta.url), {recursive: true});
await Promise.all([
  writeFile(new URL('../tz-handoff-test/bookmarklet-data.js', import.meta.url), testModule),
  writeFile(new URL('../app/login/tz-bookmark-data.ts', import.meta.url), productionModule),
]);
