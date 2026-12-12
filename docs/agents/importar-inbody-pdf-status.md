# Importar InBody PDF — estado

Diseño: `docs/superpowers/specs/2026-12-12-importar-inbody-pdf-design.md`.

## Hecho

- `src/lib/inbody.ts`: parser puro (sin imports de runtime) + agrupado de
  renglones. Tests en `tests/inbody.test.mjs` (es/en, libras, rangos,
  escalas de barras, fechas, falsos positivos de "peso objetivo").
- `src/lib/pdfText.ts`: lectura del PDF con pdf.js (import dinámico).
- `src/components/react/Profile/InBodyImport.tsx`: tarjeta en Perfil →
  elegir PDF → revisión editable → guardar (con la fecha del PDF).
- `supabase/schema.sql`: 13 columnas nuevas en `measurements`.
  **Hay que correr ese `alter table` en el proyecto de Supabase real.**
- Progreso → Medidas corporales: tarjetas y gráficas históricas para las
  métricas nuevas; % grasa y masa magra usan el valor medido si existe.

## Cómo se verificó

- `npm test` (parser contra renglones de una hoja tipo InBody 570).
- PDFs sintéticos (reportlab) con el layout de una hoja 570 en inglés y
  español → pdf.js real → parser: las 15 métricas y la fecha correctas.
- Playwright contra `astro preview` con las requests a Supabase
  interceptadas: importar → revisar → guardar (payload correcto, fecha del
  PDF, actualización del perfil) → Progreso muestra las tarjetas y la
  gráfica. PDF sin texto → mensaje de "parece un escaneo".
- **Pendiente: probar con un PDF InBody real** — no había ninguno disponible.
  Si alguna métrica no se lee, agregar el renglón real como caso en
  `tests/inbody.test.mjs` y ajustar las etiquetas en `METRICS`.
