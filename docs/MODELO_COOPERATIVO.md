# Modelo cooperativo de Junto

Propuesta para responder las observaciones del docente: quién termina comprando, a quién le compra, cuánto dura una compra, cómo se gobierna y qué régimen tributario tiene cada cliente. Antes de operar con dinero real conviene validarla con un contador.

## ¿Quién le compra a quién?

```
Mayorista ──factura──▶ Cooperativa Junto ──boleta o factura──▶ Socio (bodega o puesto) ──boleta o ticket──▶ Vecinos
 (vende)               (compra por todos)                       (recibe su parte al costo)                 (compran al final)
```

| Eslabón | Qué hace | Comprobante |
|---|---|---|
| **Mayorista** (Distribuidora Sol, AgroAndes, Valle Fresco) | Vende todo el volumen a la cooperativa y entrega en la zona. | Emite **una sola factura** a la cooperativa (RUC 20619876548). |
| **Cooperativa Junto** | Es la compradora formal. Junta el volumen de los socios, negocia el descuento, cobra a cada socio y paga al mayorista. | Entrega a cada socio un comprobante por su parte. |
| **Socio** | Recibe su parte al precio con descuento y la vende por unidad. | Recibe **boleta** si está en el Nuevo RUS y **factura** si está en RER, MYPE Tributario o General. |
| **Vecinos** | Compran por kilo, botella o lata en la bodega o el puesto. | Reciben boleta o ticket del socio. |

En la app se ve en el detalle de cada compra («¿Quién le compra a quién?»), en la pantalla «Cómo funciona la cooperativa» y, para el mayorista, en «Quién te compra».

## Cómo se mueve el dinero

1. La **directiva** de la zona (consejo de administración) abre la compra: producto, volumen meta y fecha de cierre.
2. Los socios se suman. Al cerrar, la cooperativa junta pedidos de zonas cercanas (clustering con ML) y se los ofrece al mayorista.
3. Si el mayorista acepta, cada socio **paga a la cooperativa** su parte al precio con descuento **más 2 % de aporte** al fondo común.
4. El mayorista entrega y factura a la cooperativa, que le paga con lo que juntaron los socios. La cooperativa nunca adelanta dinero.
5. El **fondo** cubre los gastos de la cooperativa. Al cierre del año, la asamblea decide devolver el excedente **en proporción a lo que compró cada socio** (principio cooperativo). Cada socio ve en «Negocio» cuánto aportó y qué parte de las compras le corresponde.

## Plazos máximos: ninguna compra es eterna

| Etapa | Plazo máximo | Si no se cumple |
|---|---|---|
| Compra abierta | 7 días | Cierra sola. Sin participantes, se cancela. |
| Respuesta del mayorista | 24 h | La compra se cancela sin cobrar a nadie. |
| Pago de cada socio | 48 h | Quien no paga pierde su lugar y no se le cobra. La compra sigue con quienes pagaron; si nadie pagó, se cancela. |
| Entrega | 3 días | El mayorista solo puede programarla entre hoy y 3 días. |
| **Toda la compra** | **13 días** | |

El proceso automático de la API revisa los plazos cada minuto. Los valores están en la tabla `cooperativa` y el administrador puede cambiarlos con `PATCH /api/admin/cooperativa`.

### Cronograma

Cada compra muestra un cronograma de 5 etapas con lo que ya pasó y la fecha límite de lo que falta: apertura, cierre, respuesta del mayorista, pago y entrega. Al iniciar una compra, la directiva ve el cronograma máximo antes de publicarla.

## ¿RUC o RUS?

Todo socio necesita **RUC** (11 dígitos; la API valida el dígito verificador). Lo que cambia es su **régimen tributario**:

| Régimen | Recibe de la cooperativa | Emite a sus clientes | Tope que controla la app |
|---|---|---|---|
| **Nuevo RUS** (cat. 1 / cat. 2) | Boleta | Boletas y tickets | Compras de S/ 5,000 / S/ 8,000 al mes: la app muestra cuánto lleva y avisa antes de pasarse. |
| **RER** | Factura | Facturas y boletas | — |
| **MYPE Tributario** | Factura | Facturas y boletas | — |
| **General** | Factura | Facturas y boletas | — |

El administrador registra y cambia el régimen en «Socios y usuarios». El aviso del Nuevo RUS no bloquea la compra: el socio decide con su contador.

## Gobierno

| Órgano | En la app |
|---|---|
| Asamblea de socios | Todos los comerciantes. Eligen a la directiva y deciden sobre el excedente. |
| Consejo de administración (directiva de zona) | Socios marcados como directiva: abren y cierran las compras de su zona. |
| Gerencia | Administrador: panel web con ventas, socios, régimen tributario y reglas. |

## Machine learning con compras y ventas

| Modelo | Datos | Resultado en la app |
|---|---|---|
| Demanda por sector (Ridge de APF3; si no está disponible, Gradient Boosting por zona) | Lo que el mercado compró en la cooperativa por semana, con precios mayoristas reales del MIDAGRI y el calendario peruano | «Esta semana tu zona necesitará…» (directiva) |
| Ventas de cada socio (Gradient Boosting) | Ventas al público que registra el socio, por semana | «¿Cuánto comprar?»: stock estimado = comprado − vendido; sugerencia = venta prevista − stock |
| Precio de venta (regresión de elasticidad) | Ventas al público de todos los socios: precio sobre costo y unidades | Precio por unidad recomendado; indica si aprendió de ventas reales o de un mercado simulado |
| Proyección de montos (regresión lineal) | Pagos semanales de los últimos 6 meses | Barra punteada del próximo mes en el panel del administrador |
| Agrupación de pedidos (clustering) | Ubicación y fecha de cierre de los pedidos | Pedidos de zonas cercanas en un solo consolidado |

El servicio de ML no lee la base de datos: la API le envía el historial en cada pedido. Si el servicio no responde, la API usa reglas simples (promedio de 4 semanas, recargo por categoría) y la app lo indica. Ningún socio ve las ventas de otro: el modelo aprende de todos pero solo responde lo de cada uno.
