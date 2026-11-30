import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { autenticar } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errors.js";
import { adminRouter } from "./routes/admin.js";
import { comunRouter, publicRouter } from "./routes/comun.js";
import { comercianteRouter } from "./routes/comerciante.js";
import { fotosRouter } from "./routes/fotos.js";
import { mayoristaRouter, RUTA_SUBIR_FOTO } from "./routes/mayorista.js";

export function crearApp() {
  const app = express();
  // Detrás del proxy del hosting, req.ip es la IP real del cliente. Sin proxy (local) no se confía
  // en X-Forwarded-For: si no, cualquiera la falsifica y esquiva los límites por IP.
  app.set("trust proxy", config.trustProxy);
  app.use(helmet());
  app.use(cors(config.corsOrigins.length ? { origin: config.corsOrigins } : undefined));
  // Cuerpos JSON de hasta 200 KB. La subida de fotos lee el suyo (más grande) en su propia ruta,
  // después de comprobar la sesión: así nadie sin cuenta puede mandar cuerpos grandes.
  // inflate: false rechaza cuerpos comprimidos (la app no los usa; evita el DoS de body-parser < 1.20.4).
  const json = express.json({ limit: "200kb", inflate: false });
  app.use((req, res, next) => (req.method === "POST" && RUTA_SUBIR_FOTO.test(req.path) ? next() : json(req, res, next)));

  app.get("/health", (_req, res) => res.json({ ok: true, servicio: "junto-api" }));
  app.use("/api", publicRouter, fotosRouter);
  app.use("/api", autenticar(), comunRouter, comercianteRouter, mayoristaRouter);
  app.use("/api/admin", autenticar(), adminRouter);

  app.use((_req, res) => res.status(404).json({ error: "Ruta no encontrada." }));
  app.use(errorHandler);
  return app;
}
