# Importar resultados InBody desde PDF — diseño

## Objetivo

Que el usuario suba el PDF de su medición InBody (exportado desde la app
InBody / LookinBody) y la app extraiga las métricas de composición corporal
sin tener que tipearlas, guardándolas en el historial de `measurements` con
la fecha real de la medición.

## Decisiones

1. **Extracción en el navegador, sin backend ni IA.** pdf.js lee la capa de
   texto del PDF y un parser heurístico (`src/lib/inbody.ts`) busca las
   etiquetas de la hoja. El PDF nunca sale del dispositivo, no hay costo por
   uso ni API keys. Contrapartida asumida: **no funciona con escaneos o
   fotos** (no tienen capa de texto); en ese caso se muestra un mensaje
   claro y el usuario puede cargar los valores a mano. Si más adelante se
   quiere soportar fotos, la vía natural es una Edge Function con un modelo
   de visión, detrás del mismo paso de revisión.
2. **Siempre hay un paso de revisión editable antes de guardar.** Cada
   modelo de InBody (270, 570, 770, H20...) acomoda la hoja distinto y no hay
   un formato de texto oficial, así que nada se guarda sin que el usuario lo
   vea. Los valores calculados (no leídos) se marcan como "calculado".
3. **pdf.js con import dinámico**: solo lo descarga quien importa un PDF.
4. **Misma tabla `measurements`, columnas nuevas opcionales.** El upsert por
   `(user_id, date)` solo pisa las columnas enviadas, así una medición manual
   y una importación del mismo día se combinan en una sola fila.
5. **Fecha = fecha de la prueba del PDF** (editable). El snapshot de
   `profiles` (peso/estatura) solo se actualiza si no existe una medición
   más nueva — importar un PDF viejo no pisa el peso actual.
6. **% de grasa medido > estimado.** Si una fila tiene `body_fat_percent`
   (InBody), Progreso lo usa en vez de la estimación Navy, y la tarjeta lo
   indica ("InBody" vs. "estimado"). Lo mismo para la masa magra con
   `fat_free_mass_kg` (`bodyFatPercentFor` / `leanMassKgFor` en
   `src/lib/bodyComposition.ts`).

## Cómo funciona el parser

- `groupTextItemsIntoLines`: agrupa los fragmentos de pdf.js en renglones
  visuales (misma página + misma `y`, ordenados por `x`).
- Por cada renglón normalizado (minúsculas, sin acentos) se buscan todas las
  etiquetas conocidas (es/en). El valor de una métrica es el primer número
  plausible entre su etiqueta y la siguiente etiqueta del renglón — así dos
  columnas fusionadas en un mismo renglón no se mezclan.
- Antes de elegir el número se descartan: rangos normales (`(55.8~75.5)`,
  `0.80-0.90`), la escala de las barras (corrida creciente de ≥5 números) y
  valores fuera del rango fisiológico de cada métrica.
- Números ambiguos (`1,640` / `1.640` / `0,381`) prueban ambas lecturas y
  gana la plausible. Hojas en libras se convierten a kg; estatura en ft/in
  a cm.
- "Peso objetivo", "Control de peso", "Target weight" no cuentan como peso.
- Derivados si faltan: masa libre de grasa = peso − masa grasa; % grasa =
  masa grasa / peso; IMC = peso / estatura².

## Plantillas con etiquetas dibujadas (InBody 270)

Probado con un PDF real de un InBody 270: **las etiquetas no son texto**,
son parte del dibujo de la plantilla; solo los números y algunas unidades
lo son. Para esas hojas `parseInBodyItems` agrega una lectura por posición
(`templateValues`), relativa a anclas que sí son texto:

- Tabla de composición: la columna de unidades que empieza en `(L)` →
  agua, proteína, minerales, masa grasa, peso (en ese orden).
- Barras: cada escala se reconoce por sus primeros ticks (`55 70 85` peso,
  `70 80 90` músculo esquelético, `40 60 80` masa grasa, `10.0 15.0 18.5`
  IMC; la siguiente es % grasa) y el valor es el número justo debajo.
- Estatura: `150cm` del encabezado. Puntaje: el número de fuente más grande.
- Cintura-cadera: el valor bajo la mini escala de 2 números; grasa visceral:
  el siguiente entero de esa columna.
- El número con `kcal` **no se toma**: según cómo esté configurado el equipo
  puede ser metabolismo basal o "ingesta calórica recomendada", y sin
  etiqueta no se distinguen. El metabolismo basal se calcula con la misma
  fórmula que usa InBody (370 + 21.6 × masa libre de grasa).
- **Historial de la hoja**: la sección "Historial de Composición Corporal"
  trae mediciones anteriores (peso, músculo, % grasa) con fechas `aa.mm.dd`.
  Se ofrecen para importar en su propia fecha (checkbox en la revisión).

## Mediciones viejas y orden

- `measurements` siempre se lee ordenado por fecha y las gráficas ordenan
  por fecha, así que importar un PDF viejo lo ubica en su lugar.
- Las tarjetas de Progreso muestran el **último valor registrado de cada
  métrica** (`latestDated`), no la fila más nueva: una medición manual de
  solo peso no esconde las métricas del último InBody. Si el valor es más
  viejo que la última medición, la tarjeta muestra su fecha.

## Métricas

| Columna | Qué es |
| --- | --- |
| `weight_kg`, `height_cm` | ya existían |
| `skeletal_muscle_mass_kg` | Masa muscular esquelética — el indicador clave de ganancia muscular |
| `body_fat_mass_kg` | Masa grasa |
| `body_fat_percent` | % de grasa medido |
| `fat_free_mass_kg` | Masa libre de grasa |
| `total_body_water_l` | Agua corporal total |
| `protein_kg`, `minerals_kg` | Componentes de la masa magra |
| `bmi` | IMC |
| `visceral_fat_level` | Nivel de grasa visceral (1–20) |
| `bmr_kcal` | Metabolismo basal |
| `waist_hip_ratio` | Relación cintura-cadera |
| `ecw_tbw_ratio` | Agua extracelular / total (inflamación / retención) |
| `inbody_score` | Puntaje InBody |

## Fuera de alcance (posibles siguientes pasos)

- **Análisis segmental** (masa magra y grasa por brazo/pierna/tronco): en la
  hoja es un dibujo del cuerpo con números alrededor, sin etiquetas por
  renglón — no se puede leer de forma confiable con este enfoque.
- Escaneos/fotos (ver decisión 1).
- Usar el metabolismo basal medido para estimar calorías diarias.
