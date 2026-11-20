import {copyFile,cp} from 'node:fs/promises';
await copyFile(new URL('../src/styles.css',import.meta.url),new URL('../dist/styles.css',import.meta.url));
// The shared interface font (Noto Sans, SIL OFL 1.1), referenced by styles.css as ./fonts/… (2.7.0).
await cp(new URL('../src/fonts/',import.meta.url),new URL('../dist/fonts/',import.meta.url),{recursive:true});
