/** Uso: npm run credenciales                    (solo usuarios sin contraseña)
 *       npm run credenciales -- --todas         (las cambia todas por aleatorias y cierra sus sesiones)
 *       npm run credenciales -- --todas --demo  (vuelve a las contraseñas legibles de la demo)
 * Con la base embebida, detén antes la API. Con DATABASE_URL apunta a la base que indiques. */
import { generarCredenciales } from "../src/credenciales.js";
import { pool } from "../src/db.js";
import { migrar } from "../src/migrate.js";

await migrar();
const r = await generarCredenciales({ todas: process.argv.includes("--todas"), demo: process.argv.includes("--demo") });
console.log(r ? `${r.total} contraseñas guardadas en ${r.ruta}` : "Todos los usuarios ya tienen contraseña.");
await pool.end();
