# Manual de usuario · Junto

Para la directiva, los socios y la gerencia de la cooperativa del Mercado Unicachi.

## 1. Para qué sirve

Junto junta las compras de varios puestos para comprarle al mayorista en volumen y pagar menos. La cooperativa compra por todos, con una sola factura, y entrega a cada socio su parte al costo, más un aporte de 2 % al fondo común.

Un modelo de inteligencia artificial estima cuánto pedirá el mercado cada semana y si una compra alcanzará el volumen mínimo para el descuento. **La decisión siempre es de la directiva.**

## 2. Uso diario

### Directiva: iniciar una compra

1. **Inicio → Iniciar compra grupal.**
2. Elige el producto. La app propone una meta; cámbiala si quieres.
3. Mira la tarjeta del modelo, que aparece sola al escribir la meta:

   | Color | Qué significa | Qué hacer |
   |---|---|---|
   | **Verde** · «Meta alcanzable» | Es muy probable que entre todos los sectores se junte el mínimo para el descuento. La compra no se cancelaría. | Abre la compra con el plazo de siempre. |
   | **Ámbar** · «Riesgo de que la compra se cancele» | Puede que no se junte el mínimo. | Amplía el plazo (hasta 7 días) y avisa a todos los socios, o júntala con la de la próxima semana. |
   | **Rojo** · «Alto riesgo» | Lo más probable es que no se junte el mínimo. | Igual que el ámbar. Si quieres abrirla ya, marca «Entiendo el riesgo» para poder publicar. |
   | **Gris** · «Modo respaldo» o «Fuera de rango» | El modelo no respondió o recibió datos raros. Se muestra la regla de siempre: el promedio de las últimas 4 semanas. | Decide con ese promedio. Si dice «fuera de rango», la gerencia ya fue avisada. |

4. Elige el día y la hora de cierre y pulsa **Iniciar compra grupal**.

Si la meta está por encima de lo que suele pedir tu zona, la tarjeta te sugiere una meta realista. La probabilidad de que tu zona llegue a tu meta aparece abajo («Llegar a tu meta»).

### Socios: sumarse, pagar y registrar

- **Pedidos:** únete a las compras abiertas de tu zona y paga tu parte dentro de las 48 h, cuando el mayorista acepte.
- **Ventas:** registra lo que vendes. Tu stock se descuenta solo y la app te sugiere cuánto volver a comprar.
- **Ventas → Registrar compra de mi cuaderno:** copia las compras que hiciste fuera de la cooperativa (fecha, producto, paquetes y precio). Sirven para comprobar si el modelo acierta en tu puesto.
  - La primera vez te pedimos permiso.
  - Salen sin tu nombre ni RUC.
  - Puedes borrarlas cuando quieras.

### Gerencia (panel en el navegador)

- **Panel:** montos, aportes y proyección.
- **Modelo y datos:**
  - versión del modelo y umbral;
  - **registro de cada predicción**, con descarga en CSV;
  - monitoreo semanal y alertas;
  - compras reales cargadas (de 30);
  - solicitudes sobre datos personales.
- **Socios y usuarios:** aprueba cuentas nuevas y atiende las contraseñas olvidadas.

## 3. Qué significa el resultado del modelo

- **«99 % de que la compra no se cancele»:** en semanas parecidas del pasado, casi siempre se juntó el mínimo para el descuento.
  - No es una garantía.
  - El mínimo se cuenta sumando todos los sectores, porque la cooperativa consolida.
- **«Tu zona: ~22»:** lo que suele pedir tu sector de lo que pide todo el mercado.
- **«Mercado: ~37 (27–46)»:** la estimación de todo el mercado y su rango probable.
- **Umbral:** la probabilidad mínima para recomendar «abrir». Lo fija la gerencia.
  - Más alto: más avisos y menos compras canceladas.
  - Más bajo: menos avisos, pero más riesgo.
- **Si el lote no llega al mínimo,** la compra se cancela y **no se cobra nada**: sin descuento, con el aporte, te saldría más caro que comprar solo.

## 4. Qué hacer si algo falla

| Situación | Qué hacer |
|---|---|
| La tarjeta dice «Modo respaldo» | Puedes seguir: decide con el promedio de 4 semanas. Avisa a la gerencia si dura más de un día. |
| La primera apertura del día tarda cerca de un minuto | Es el servidor gratuito que «despierta». Espera; si el modelo no llega a tiempo, verás el modo respaldo. |
| «Sin conexión con el servidor» | Revisa tu internet y vuelve a intentar. |
| La meta muestra un error en rojo | Escribe un número entero de paquetes, de 1 a 100,000. |
| No puedes publicar una compra en rojo | Marca «Entiendo el riesgo» o ajusta el plazo o la meta. |
| Olvidaste tu contraseña | En el inicio de sesión, «¿Olvidaste tu contraseña?». La gerencia te llama con una clave temporal. |
| Gerencia: alerta «DERIVA» en Modelo y datos | El modelo fue peor que la regla 3 semanas seguidas: pulsa «Simular caída del modelo» para usar la regla y pide el reentrenamiento. |
| Gerencia: alerta «SIN CAPTURA» | La semana pasada nadie registró pedidos: confirma con las directivas antes de confiar en la predicción. |

**Tus datos (Ley N.º 29733):** en *Mi negocio → Tus derechos sobre tus datos* puedes descargar todo lo que guardamos de ti y pedir que lo corrijamos, lo borremos o dejemos de usarlo.
