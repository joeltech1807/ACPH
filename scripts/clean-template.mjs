import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

const source = new URL('../Healing Data sheet - edited by adobe.pdf', import.meta.url);
const destination = new URL('../public/acph-template.pdf', import.meta.url);
const pdf = await PDFDocument.load(await fs.readFile(source));

const samples = [
  { pageIndex: 0, position: '129.6 745.92 Td' }, // patient name
  { pageIndex: 0, position: '81.6 718.429 Td' }, // age
  { pageIndex: 0, position: '149.236 718.866 Td' }, // gender letter
  { pageIndex: 0, position: '245.672 719.302 Td' }, // selected marital text
  { pageIndex: 4, position: '55.418 684.829 Td' }, // page 5 column 1
  { pageIndex: 4, position: '220.363 684.393 Td' }, // page 5 column 2
];

const pending = new Set(samples.map((sample) => `${sample.pageIndex}:${sample.position}`));
const textObject = /\/TouchUp_TextEdit MP\s*BT[\s\S]*?ET/g;

for (const sample of samples) {
  const page = pdf.getPage(sample.pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const references = contents instanceof PDFArray ? contents.asArray() : [contents];
  for (const reference of references) {
    const stream = pdf.context.lookup(reference);
    if (!(stream instanceof PDFRawStream)) continue;
    const decoded = zlib.inflateSync(stream.getContents()).toString('latin1');
    let removed = false;
    const cleaned = decoded.replace(textObject, (block) => {
      if (block.includes(sample.position)) {
        removed = true;
        return '';
      }
      return block;
    });
    if (!removed) continue;
    pdf.context.assign(reference, pdf.context.flateStream(Buffer.from(cleaned, 'latin1')));
    pending.delete(`${sample.pageIndex}:${sample.position}`);
  }
}

if (pending.size > 0) throw new Error(`Could not remove expected sample text: ${[...pending].join(', ')}`);
if (pdf.getPageCount() !== 6) throw new Error('The ACPH template must have six pages.');
await fs.writeFile(destination, await pdf.save());
console.log(`Wrote clean app template to ${destination.pathname}`);
