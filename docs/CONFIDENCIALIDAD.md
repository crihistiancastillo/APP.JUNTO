# Protocolo de confidencialidad de Junto

**Objetivo:** proteger la competitividad de cada puesto. Comprar en grupo no debe revelar a la competencia quién compra, cuánto compra ni qué stock o ventas tiene cada mayorista.

**Cómo se aplica:** todas las reglas se validan en la API, no solo en las pantallas. Quien llame a la API directamente recibe lo mismo. `api/tests/confidencialidad.test.ts` comprueba estas reglas contra la API real.

## Qué ve cada rol

| Dato | Comerciante | Mayorista | Administrador |
|---|---|---|---|
| Pedidos grupales | Los de su zona y aquellos en los que participa | Solo los suyos | Todos |
| Total de unidades de un pedido | Sí | Sí, en los suyos | Sí |
| Número de comercios en un pedido | Sí | Sí, en los suyos | Sí |
| Horarios de la compra (inicio, cierre, unión y pago) | Los suyos y los del pedido | Sí, en los suyos | Sí |
| Precio de venta recomendado | Sí, con su propio costo | No | No |
| Ventas al público de un socio | Solo las suyas | No | No (el ML aprende de todas sin mostrarlas) |
| Su RUC, régimen tributario y tope del Nuevo RUS | Sí | No aplica | Sí, de todos |
| Quién participa en un pedido | No | Sí, en sus pedidos | No en el pedido; el registro de ventas sí muestra qué comercio pagó |
| Cantidad y monto de otro comercio | No | Sí, en sus pedidos | Solo los pagos, en el registro de ventas |
| Su propia parte y sus pagos | Sí | No aplica | Sí |
| Comercios de una zona | Solo la cantidad | No | Sí |
| Actividad de otras zonas | No | No | Sí |
| Demanda sugerida | Solo de su zona | No | No aplica |
| Catálogo y descuentos | Sí, sin stock exacto | Solo los suyos | Sí |
| Stock exacto | Solo «disponible» | Solo el suyo | Sí |
| Ventas de un mayorista | No | Solo las suyas | Todas |
| Registro de ventas y auditoría | No | No | Sí |

Un pedido ajeno responde `404`, no `403`: tampoco se revela que existe.

## Qué puede modificar cada rol

| Dato | Quién |
|---|---|
| Teléfono, nombre y contraseña propios | Cada usuario (la contraseña exige la actual) |
| Correo, nombre comercial, zona y estado de la cuenta | Administrador |
| RUC y razón social | Nadie: se fijan al crear la cuenta (el RUC se valida con su dígito verificador) |
| Régimen tributario del socio | Administrador |
| Sus ventas al público | El socio las registra; no se editan ni se borran y la fecha la pone el servidor |
| Reglas de la cooperativa (plazos y aporte) | Administrador |
| Iniciar y cerrar una compra grupal (producto, volumen meta y plazo) | Solo la directiva de la zona |
| Designar la directiva de cada zona | Administrador |
| Su cantidad en una compra abierta | El comerciante dueño |
| Precios, fechas y ventas | Nunca el comerciante: el precio sale del catálogo y las fechas las fija la directiva al iniciar |
| Pagar una participación | Solo el comerciante dueño |
| Productos, precios, stock y descuentos | El mayorista dueño; precio y descuentos quedan fijos mientras haya compras grupales en curso de ese producto |
| Aceptar o rechazar ofertas, gestionar entregas | El mayorista dueño |
| Usuarios, zonas | Administrador |

## Dónde se usa cada cuenta

Con `ACCESO_POR_PLATAFORMA=estricto` (por defecto), el administrador inicia sesión solo en el navegador y socios y mayoristas solo en la app. La app indica su plataforma en la cabecera `X-Junto-Cliente` y el token recuerda desde dónde se inició la sesión. Es una regla de producto: quien la falsifique solo obtiene lo que ya permite su rol.

## Sesiones y contraseñas

- Cada usuario tiene su propia contraseña, guardada con `scrypt`. Ninguna se guarda en claro.
- Las sesiones son tokens firmados que caducan a los 7 días (`SESSION_DAYS`).
- Restablecer o cambiar una contraseña cierra las sesiones abiertas. Suspender una cuenta corta el acceso de inmediato.
- Tras 5 intentos fallidos, el inicio de sesión se bloquea 15 minutos para ese correo e IP.
- El mensaje de error es el mismo exista o no el correo.

## Trazabilidad

Crear o editar usuarios, cambiar su estado, restablecer contraseñas y exportar ventas queda en la tabla `auditoria`, visible en el panel. Nunca se registran contraseñas.

## Límites conocidos

- **Inferencia con dos participantes.** El total del grupo es visible porque define el descuento. Si solo hay dos comercios en un pedido, cada uno puede deducir la cantidad del otro restando la suya. Se evitaría ocultando el total o el número de comercios en grupos pequeños, a costa de mostrar menos avance.
- **El administrador ve el registro de ventas.** Ahí figura qué comercio pagó cada venta, porque el panel debe registrar todas las ventas. Su cuenta es la más sensible: conviene limitarla a pocas personas y cambiar la contraseña inicial.
- **Sesión en la web.** El token se guarda en el almacenamiento del navegador. Conviene cerrar sesión en equipos compartidos.
- **El límite de intentos vive en memoria.** Con varias réplicas de la API habría que moverlo a un almacén compartido.
