import type { PositionedText } from './inbody';

// Lee la capa de texto de un PDF en el navegador con pdf.js y devuelve cada
// fragmento con su posición y tamaño de fuente (el parser de InBody necesita
// las posiciones: en algunas plantillas solo los números son texto). pdf.js se carga con import dinámico (pesa
// ~1 MB entre librería y worker) para que solo lo descargue quien de verdad
// importa un PDF, no todo el que abre Perfil.
export async function extractPdfItems(file: File): Promise<PositionedText[]> {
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
          size: Math.hypot(item.transform[0], item.transform[1]),
        });
      }
    }
    return items;
  } finally {
    await loadingTask.destroy();
  }
}
