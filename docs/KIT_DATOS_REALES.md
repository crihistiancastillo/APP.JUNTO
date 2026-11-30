# Kit para conseguir los registros reales y la validación con la MiPYME

**Para qué sirve.** Cubre las condiciones 4 (validación con la MiPYME) y 5 (mínimo 30 registros reales) de la consigna, y abre dos bonificaciones:
- sesión de uso asistido: +1;
- 100 filas reales en el modelo final: +1.

**Meta.**
- Mínimo: 30 compras reales, con autorización firmada.
- Ideal: 130 compras reales. Las 30 primeras solo validan el modelo; las 100 siguientes entran al entrenamiento.
- En la sesión: al menos 10 evaluaciones del modelo hechas desde la interfaz.

---

## 1. Acta de autorización y consentimiento (imprimir una por puesto)

> **ACTA DE AUTORIZACIÓN DE USO DE DATOS · Proyecto académico «Junto» (UTP, Innovación y Transformación Digital, 2026-2)**
>
> En Comas, a los ___ días del mes de __________ de 2026, yo, ______________________________, identificado(a) con DNI N.º __________, titular del puesto N.º ______ del Mercado Unicachi (Comas), declaro que:
>
> 1. **Autorizo** al Grupo 6 a registrar en la aplicación Junto las compras de mercadería de mi puesto que yo indique: fecha, producto, cantidad de paquetes y precio pagado. Las copio de mi cuaderno, boletas o facturas.
> 2. **Finalidad:** comprobar si el modelo de predicción de demanda del proyecto acierta con compras reales. Mis datos no se usarán para otra finalidad, ni se venderán ni cederán.
> 3. **Anonimización:** en los archivos y en el informe del proyecto, mi puesto aparecerá con un código. No aparecerán mi nombre, mi DNI, mi RUC ni mi teléfono.
> 4. **Conservación:** los datos se conservan hasta el cierre del curso (diciembre de 2026) y luego se eliminan, salvo que autorice otra cosa por escrito.
> 5. **Mis derechos (Ley N.º 29733):** puedo pedir en cualquier momento acceso, rectificación, cancelación u oposición desde la app (*Mi negocio → Tus derechos sobre tus datos*) o escribiendo al grupo. Retirar esta autorización no me genera ningún costo.
> 6. **Sesión de uso:** ☐ Acepto participar en una sesión de prueba de la app. ☐ Acepto que se tomen capturas o un video breve **sin mi rostro ni mis datos**, como evidencia académica.
>
> Firma del titular: ____________________  Firma del integrante del grupo: ____________________
> Nombre del integrante: ____________________  Teléfono de contacto del grupo: ____________________

**Para el Aula Virtual:**
- Escanea las actas **tapando el nombre, el DNI y la firma**: la consigna prohíbe subir datos personales reales sin anonimizar.
- Guarda los originales en privado.

## 2. Guion de la sesión de uso asistido (40 minutos)

| Min | Qué se hace | Evidencia |
|---|---|---|
| 0–5 | Explicar el proyecto y firmar el acta | Acta firmada |
| 5–10 | El titular crea su cuenta en la app (*Crear una cuenta*, con **su propio RUC**); la gerencia la aprueba en *Socios y usuarios* | — |
| 10–25 | En *Ventas → Registrar compra de mi cuaderno*: aceptar el permiso y copiar sus compras de las últimas semanas (**10 o más por puesto**) | Contador «x de 30» en *Modelo y datos* |
| 25–35 | La directiva (o el titular, con apoyo) evalúa **10 metas** en *Iniciar compra grupal* y comenta si la recomendación le parece razonable | Registro de predicciones (CSV) |
| 35–40 | Preguntar: «¿Qué cambiaría para usarla cada semana?». Anotar **2 o más recomendaciones** y priorizarlas por impacto en el costo × frecuencia de uso | Acta o notas de la sesión |

**Evidencias que deben quedar** (con fecha):
- acta firmada, anonimizada para el Aula;
- captura de *Modelo y datos* con el contador de compras reales;
- `registro_predicciones.csv` (*Modelo y datos → Descargar CSV*);
- `registros_reales_mipyme.csv` (*Descargar compras reales*);
- video opcional de 1–2 minutos, sin rostros.

## 3. Después de la sesión (en VS Code)

1. Con la API detenida y `DATABASE_URL` apuntando a la base desplegada:

   ```powershell
   cd api; $env:DATABASE_URL="<cadena de Neon>"; npm run dataset
   ```

   Genera `ml-service/apf3/datos/registros_reales_mipyme.csv`, seudonimizado.
2. Ejecuta la tarea **«Entrenar el modelo del PROY»**. El script valida las 30 primeras compras caso por caso (`proy/resultados/validacion_registros_reales.csv` y su matriz) y usa las demás para entrenar.
3. Ejecuta **«Regenerar el notebook del PROY»**.
4. Actualiza `docs/PROY.md`:
   - sección 4: la evidencia y las recomendaciones;
   - tabla antes/después: marca como **dato real** solo lo que salga de estas compras;
   - trazabilidad (2.5): el número real de registros.
5. Si cambió el modelo, anota la nueva versión (huella) que muestra *Modelo y datos*.

## 4. Lista de contactos para invitar puestos

`contactos_piloto_unicachi_PRIVADO.csv` está en tu carpeta **Descargas**, no en el proyecto. Tiene los locales registrados en SUNAT con dirección en el Mercado Unicachi de Comas, solo para ubicarlos e invitarlos.
- No la subas al repositorio, al Aula ni al informe.
- Bórrala al terminar el piloto.
- Nadie entra a la app con esos datos: cada titular se registra solo, con su propio RUC, después de firmar el acta.
