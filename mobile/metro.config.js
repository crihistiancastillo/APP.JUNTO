// Configuración de Metro (servidor de desarrollo de Expo).
//
// Reenvía /api y /health a la API que corre en esta computadora. Así el celular solo
// necesita llegar al servidor que le entrega la app: al escanear el QR con Expo Go no
// hay que escribir ninguna IP, y funciona tanto por Wi-Fi (--lan) como por túnel (--tunnel).
// Solo se usa en desarrollo: la app compilada va directo a EXPO_PUBLIC_API_URL.
const http = require("http");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const api = new URL(process.env.JUNTO_API_PROXY || "http://127.0.0.1:3000");
const previo = config.server && config.server.enhanceMiddleware;

config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, server) => {
    const base = previo ? previo(middleware, server) : middleware;
    return (req, res, next) => {
      if (!req.url.startsWith("/api/") && req.url !== "/health") return base(req, res, next);
      const salida = http.request(
        { hostname: api.hostname, port: api.port || 80, path: req.url, method: req.method, headers: { ...req.headers, host: api.host } },
        (respuesta) => {
          res.writeHead(respuesta.statusCode, respuesta.headers);
          respuesta.pipe(res);
        },
      );
      salida.on("error", () => {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "La API no está encendida en esta computadora. Ejecuta «npm run dev» en la carpeta api." }));
      });
      req.pipe(salida);
    };
  },
};

module.exports = config;
