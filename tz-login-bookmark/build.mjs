import {writeFile} from 'node:fs/promises';
import {bookmarkletModule} from './bundle.mjs';
await writeFile(new URL('../tz-handoff-test/bookmarklet-data.js', import.meta.url), await bookmarkletModule());
