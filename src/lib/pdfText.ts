import type { PositionedText } from './inbody';
import { groupTextItemsIntoLines } from './inbody';

// Lee la capa de texto de un PDF en el navegador con pdf.js y la devuelve
// agrupada en renglones visuales. pdf.js se carga con import dinámico (pesa
// ~1 MB entre librería y worker) para que solo lo descargue quien de verdad
// importa un PDF, no todo el que abre Perfil.
export async function extractPdfLines(file: File): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  try {
    const items: PositionedText[] = [];
    // Una hoja InBody es 1 página (2 con historial); más que eso casi seguro
    // no es una hoja InBody y no vale la pena leerlo entero.
    const pages = Math.min(doc.numPages, 4);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item)) continue;
        items.push({
          str: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          page: p,
        });
      }
    }
    return groupTextItemsIntoLines(items);
  } finally {
    await loadingTask.destroy();
  }
}
