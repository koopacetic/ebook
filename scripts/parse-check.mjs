import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { loadEpub } from '../src/epub/parse.js';
const book = await loadEpub(readFileSync(process.argv[2]), { DOMParser });
console.log(book.meta, 'blocks', book.blocks.length, 'images', Object.keys(book.images).length, 'toc', book.toc.length, 'cover', book.coverPath);
const kinds = {}; for (const b of book.blocks) kinds[b.kind] = (kinds[b.kind] || 0) + 1; console.log(kinds);
const n = +(process.argv[3] || 40);
for (const b of book.blocks.slice(0, n)) console.log(b.id, b.kind + (b.level || ''), b.pg ? 'PG' : '', b.center ? 'C' : '', (b.src || '') + (b.caption ? ' cap:' : ''), JSON.stringify(b.text.slice(0, 70)), b.anchors.join(','));
