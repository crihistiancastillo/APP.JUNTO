/** Exporta el dataset del Contrato de Datos (seudonimizado, con la columna origen) desde la base del MVP,
 * y las compras REALES que los socios registraron en la app (condición 5 de la consigna).
 * Uso: npm run dataset                 → ../ml-service/apf3/datos/dataset_transacciones.csv
 *                                         ../ml-service/apf3/datos/registros_reales_mipyme.csv
 *      npm run dataset -- otro.csv     → la ruta que indiques (las compras reales van junto a ella)
 * Con la base embebida, detén antes la API. Con DATABASE_URL exporta la base que indiques. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pool } from "../src/db.js";
import { migrar } from "../src/migrate.js";
import { aCsv, aCsvReales, filasDataset, filasRegistrosReales } from "../src/services/dataset.js";

await migrar();
const destino = path.resolve(process.argv[2] ?? "../ml-service/apf3/datos/dataset_transacciones.csv");
const filas = await filasDataset();
mkdirSync(path.dirname(destino), { recursive: true });
writeFileSync(destino, aCsv(filas));
const reales = filas.filter((f) => f.origen === "real").length;
console.log(`${filas.length} registros (${reales} reales, ${filas.length - reales} simulados) → ${destino}`);

const compras = await filasRegistrosReales();
const destinoReales = path.join(path.dirname(destino), "registros_reales_mipyme.csv");
writeFileSync(destinoReales, aCsvReales(compras));
console.log(`${compras.length} compras reales del cuaderno (mínimo de la consigna: 30) → ${destinoReales}`);
await pool.end();
