import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {ALLOWED_ORIGINS, validatePairing} from './config.js';
import {observeOfficialLogin, cancelOfficialLogin} from './observer.js';
import {submitOfficialLogin} from './submit.js';
import {mountSafariHandoff} from './safari-entry.js';

export function buildSafariSource() {
  const metadata = `// ==UserScript==
// @name         星準 TZ 登入交接（手機測試版）
// @namespace    https://arena-sports-board.onrender.com/
// @version      0.1.0
// @description  經本人明確啟用，交接這次 TZ 正常登入結果；不代填帳密或操作人機驗證。
// @match        https://www.tz6868.com/*
// @noframes
// @run-at       document-idle
// @inject-into  page
// @grant        none
// ==/UserScript==
`;
  return metadata + '\n(function () {\n"use strict";\n'
    + '// Built from tz-login-helper sources. No remote dependencies or GM APIs.\n'
    + 'const ALLOWED_ORIGINS = Object.freeze(' + JSON.stringify(ALLOWED_ORIGINS) + ');\n'
    + [validatePairing, observeOfficialLogin, cancelOfficialLogin, submitOfficialLogin, mountSafariHandoff].map(fn => fn.toString()).join('\n\n')
    + '\nmountSafariHandoff({observe: observeOfficialLogin, cancelObserve: cancelOfficialLogin, submit: submitOfficialLogin, validate: validatePairing});\n})();\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const target = fileURLToPath(new URL('../public/tz-login-safari.user.js', import.meta.url));
  await mkdir(dirname(target), {recursive: true});
  await writeFile(target, buildSafariSource());
  process.stdout.write('Built public/tz-login-safari.user.js\n');
}
