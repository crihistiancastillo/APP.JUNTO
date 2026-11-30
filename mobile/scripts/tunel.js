// Abre la app en Expo Go desde cualquier red, con un túnel de ngrok (no pide cuenta de Expo).
//
// Sirve cuando el celular no está en el mismo Wi-Fi que la computadora, o cuando la red o el
// firewall de Windows bloquean la conexión directa. La API no necesita nada extra: el servidor de
// desarrollo reenvía /api a la API de esta computadora (metro.config.js).
//
// Expo CLI no encuentra en Windows los paquetes globales de npm (busca en <prefijo>\lib y en
// Windows están en <prefijo>\node_modules), así que no vería @expo/ngrok aunque esté instalado.
// Por eso se le indica la carpeta global con NODE_PATH antes de arrancar.
const { execSync, spawn } = require("child_process");
const path = require("path");

function carpetaGlobalDeNpm() {
  try {
    return execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

const env = {
  ...process.env,
  NODE_PATH: [process.env.NODE_PATH, carpetaGlobalDeNpm()].filter(Boolean).join(path.delimiter),
};
const expo = require.resolve("expo/bin/cli");
const hijo = spawn(process.execPath, [expo, "start", "--go", "--tunnel", "ngrok", ...process.argv.slice(2)], {
  stdio: "inherit",
  env,
});
hijo.on("exit", (codigo) => process.exit(codigo ?? 0));
