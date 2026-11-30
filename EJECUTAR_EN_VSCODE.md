# Ejecutar Junto en VS Code (Windows)

## Requisitos

- **Node.js 22.13 o superior** y **Python 3.12**, con el lanzador `py`.
- Comprueba en una terminal que `node --version` y `py -3.12 --version` respondan.

## 1. Abrir el proyecto

1. **Descomprime el ZIP en una ruta corta**, por ejemplo `C:\proyectos\junto`. En rutas largas (como dentro de `AppData` o de varias carpetas anidadas), Windows corta las rutas de más de 260 caracteres y fallan `pip` y `npm`.
2. En VS Code: **Archivo → Abrir carpeta…** → la carpeta `junto`, la que tiene `api`, `mobile` y `ml-service`.
3. Acepta las extensiones recomendadas (Python, Jupyter, Expo).

## 2. Instalar (una sola vez)

**Terminal → Ejecutar tarea… → «1. Instalar dependencias».**

Tarda unos minutos e instala:
- `api/node_modules`;
- `mobile/node_modules`;
- el entorno de Python `ml-service/.venv`.

## 3. Iniciar todo

**Terminal → Ejecutar tarea… → «2. Iniciar todo».**

Abre tres terminales:

| Servicio | Dirección | Está listo cuando dice |
|---|---|---|
| API | http://localhost:3000/health | `Junto API escuchando en :3000` |
| Servicio de ML | http://localhost:8000/health | `Uvicorn running` |
| Panel web | http://localhost:8090 | `Web is waiting on http://localhost:8090` |

La primera vez, la API crea la base en `api/.junto-db` (cerca de un minuto). Le da a cada cuenta una **contraseña aleatoria** y las guarda en **`api/credenciales-locales.txt`**: ábrelo en VS Code para verlas. Es un archivo privado, excluido de git y del ZIP.

Abre **http://localhost:8090**. Con estas tareas, todas las cuentas entran desde el navegador.

| Para ver | Cuenta |
|---|---|
| Directiva: evaluar una meta con el modelo | `geremy.gutarra@gmail.com` |
| Gerencia: pestaña «Modelo y datos» | `gerencia.cooperativajunto@gmail.com` |
| Socio: compras del cuaderno y derechos ARCO | `zahid.paredes@gmail.com` |

Si prefieres una contraseña fija para la gerencia en local, crea `api/.env` con `ADMIN_PASSWORD=` seguida de una clave de 12 caracteres o más, antes del primer arranque.

El recorrido de la demo está en el README, sección «Demo del PROY».

## Otras tareas

| Tarea | Para qué |
|---|---|
| Entrenar el modelo del PROY | Vuelve a correr `proy/PROY_TD_Grupo6_ML.py` (≈ 3 min) y exporta el modelo |
| Regenerar el notebook del PROY | Ejecuta el notebook de inicio a fin con todas sus salidas |
| Pruebas de la API / del servicio de ML | 98 y 43 pruebas automáticas |
| App en el celular (Expo Go) | Muestra un QR para abrir la app en el celular, conectado a la misma Wi-Fi |
| Reiniciar la base demo | Borra `api/.junto-db`. Detén antes la API; se recrea al iniciarla |

El notebook `ml-service/proy/PROY_TD_Grupo6_codigo.ipynb` también se abre en VS Code: elige el intérprete `ml-service/.venv`.

## Si algo falla

- **`py` no se reconoce:** instala Python 3.12 desde python.org, con «Add to PATH».
- **El panel dice que la API no está encendida:** espera a que la terminal de la API diga `escuchando en :3000`.
- **La tarjeta del modelo dice «Modo respaldo»:** el servicio de ML no está encendido. Revisa su terminal; es justamente la degradación controlada.
- **No encuentro las contraseñas:** están en `api/credenciales-locales.txt`, que se crea al primer arranque de la API. Si la base ya existía de antes, ejecuta «Reiniciar la base demo» con la API detenida y vuelve a iniciarla.
