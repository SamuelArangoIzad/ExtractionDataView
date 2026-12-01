# Google Forms con procesamiento en el computador

Esta integración recibe Excel y PDF desde un formulario, guarda la solicitud en
una cola privada de Google y ejecuta el consenso en el computador que tenga abierto
el procesador. Al terminar entrega por correo un XLSX adjunto con dos
hojas: **Incoherencias** y **Revisiones pendientes**. Conserva las cinco columnas y
el filtro que oculta productos por identificar, sin nombre o con nombre vacío.

El análisis es el mismo de «Prueba usuario final». Excel no completa los datos del
PDF ni vota en el consenso. Los archivos fuente no se modifican. Un resultado vacío
no certifica ausencia de errores: cada hoja incluye un resumen de cobertura.

## Qué está implementado y qué requiere configuración

Incluido en el repositorio:

- `integrations/google_forms/Code.gs`: recepción, cola, reservas, descarga,
  recepción del informe y notificación por correo.
- `integrations/google_forms/appsscript.json`: permisos del proyecto de Google.
- `google_forms_worker.py`: proceso local que hace conexiones HTTPS salientes.
- Informe de dos hojas y pruebas del protocolo, reanudación y presentación.

Falta activar en la cuenta del responsable: crear el formulario, pegar y autorizar
Apps Script, desplegar la aplicación web y guardar URL/clave en el computador.
Sin esos pasos no existe un enlace de formulario operativo ni se envían informes.
No necesita publicar Streamlit, abrir puertos, instalar un túnel ni dejar el
navegador abierto. Sí debe dejar el procesador funcionando y el computador sin
suspensión. No es necesario iniciar Streamlit para este flujo.

Los archivos y los informes pasan por Google Drive. El OCR se realiza localmente.
La carpeta de informes, la cola y el código son del responsable; no los comparta
con todos los usuarios. Cada informe se entrega al correo indicado por el participante.
Si Drive permite compartir con ese correo, también se incluye un enlace privado;
si no, el adjunto permite abrirlo sin una cuenta de Google. No se publica por enlace.

## 1. Preparar el computador

Abra PowerShell en la carpeta del proyecto:

```powershell
cd 'C:\Users\unidr\Documents\proyecto ia revista\ExtractionDataView'
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Se usa Python 3.11 o superior y el OCR de Windows mediante WinRT. Las dependencias
ya instaladas para la sección TARJETAS se reutilizan. En otros sistemas se necesita
Tesseract con `spa+eng`. No desactive políticas de Control de aplicaciones.

## 2. Crear el formulario

1. Entre a Google Forms con la cuenta del responsable y cree un formulario vacío
   llamado **Auditoría de revista**. Use Mi unidad; no una unidad compartida.
2. En Configuración → Respuestas, active **Recopilar direcciones de correo →
   Verificadas**. Este correo identifica la cuenta que responde. El destino del informe
   se elige en otra pregunta: **Correo para recibir resultados**, que `configurar`
   crea automáticamente como respuesta corta obligatoria con validación de correo.
3. Agregue una pregunta **Subir archivos**, obligatoria, titulada exactamente
   **Excel de la revista**. Permita un archivo y tipo **Hojas de cálculo**. En la
   descripción indique: «Adjunte un archivo .xlsx, máximo 20 MiB».
4. Agregue otra pregunta **Subir archivos**, obligatoria, titulada exactamente
   **PDF de la revista**. Permita un archivo y tipo **PDF**. Indique el mismo máximo.
5. Seleccione el límite de tamaño de Forms de **100 MB** en ambas preguntas si no
   ofrece 20 MB. El puente aplica el límite real de **20 MiB por archivo**; los que
   lo superen se rechazan y se informa al remitente. La revista incluida ocupa
   aproximadamente 14,8 MB y no cabe bajo la opción de 10 MB de Forms.
6. Mantenga desactivada la opción que muestra el resumen de respuestas a todos
   los participantes. No permita editar respuestas ya enviadas en esta prueba.

Google requiere que los participantes inicien sesión para subir archivos. Si la
organización restringe quién responde, habilite únicamente los participantes
autorizados para la prueba. No hace falta vincular manualmente una hoja de
respuestas: el script crea una cola separada para el responsable.

## 3. Instalar Apps Script

1. Desde el formulario, abra el menú de tres puntos → **Editor de secuencias de
   comandos / Apps Script**. Debe ser el proyecto vinculado al formulario, no a Sheets.
2. Sustituya el contenido de `Code.gs` por el archivo del mismo nombre del
   repositorio: `integrations/google_forms/Code.gs`.
3. En Configuración del proyecto, active **Mostrar el archivo de manifiesto
   appsscript.json en el editor**. Sustituya su contenido por el manifiesto incluido.
4. Guarde, elija la función **configurar** y pulse **Ejecutar**. Autorice los permisos
   de su propio proyecto: Forms, Drive, Sheets, activadores y envío de correo.
   Si una política de la organización bloquea permisos, debe resolverlo el administrador.
5. Esta función crea la hoja **Auditoría de revistas - Cola privada**, la carpeta
   **Auditoría de revistas - Informes privados**, un activador al enviar Forms y
   otro que revisa notificaciones cada cinco minutos. También crea o reutiliza la
   pregunta **Correo para recibir resultados** y guarda `DESTINATION_EMAIL_ITEM_ID`.
   No crea ni modifica los
   archivos Excel/PDF que los usuarios suben.
6. En **Activadores**, compruebe que aparecen `alEnviarFormulario` y
   `enviarNotificaciones`, una vez cada uno. Ejecutar `configurar` de nuevo no debe
   duplicarlos. No ejecute `alEnviarFormulario` con el botón Ejecutar: necesita
   el evento de un envío real.
7. Vuelva al formulario y confirme que la recopilación de correo sigue en
   **Verificadas**. El mensaje de confirmación ya indica que llegará un informe por correo.

El registro de ejecución muestra el enlace a la cola. En Propiedades del script
también aparecen `QUEUE_SHEET_ID` y `REPORT_FOLDER_ID`. No comparta la hoja de cola,
la carpeta completa ni la columna oculta **JSON interno**.

## 4. Publicar el puente de conexión

1. En Apps Script: **Implementar → Nueva implementación → Aplicación web**.
2. **Ejecutar como: Yo** (el responsable que autorizó el proyecto).
3. **Quién tiene acceso: Cualquier persona**. El proceso local no tiene una sesión
   de navegador de Google; el código exige además una clave privada para todas las
   operaciones. Esta opción no publica los archivos ni los informes de Drive.
4. Implemente y copie la URL con formato
   `https://script.google.com/macros/s/ID_DEL_DESPLIEGUE/exec`.
   No use `/dev`, ni la URL del formulario, ni la URL de la hoja de cálculo.
5. En Configuración del proyecto → **Propiedades del script**, copie el valor de
   **WORKER_SECRET**. Lo genera `configurar` automáticamente. No lo ponga en el
   formulario, en Git, en capturas compartidas ni como parámetro de una URL.

Si su Google Workspace no ofrece acceso «Cualquier persona», este puente tal como
está implementado no podrá conectarse. Se necesita que el administrador autorice
esa modalidad o una integración alternativa con OAuth; cambiar a «usuarios con
cuenta Google» no funciona con este cliente local. No se sortean políticas del dominio.

Cada vez que cambie `Code.gs` después de publicar, use **Administrar implementaciones
→ Editar → Nueva versión → Implementar** para actualizar la misma URL.

## 5. Conectar el procesador local

En PowerShell, dentro del proyecto:

```powershell
.\.venv\Scripts\python.exe google_forms_worker.py --init-config
```

Pegue primero la URL `/exec` y después `WORKER_SECRET`. La clave no se muestra al
escribir. Se crea `config/google_forms.local.json`, excluido de Git. Ese archivo
contiene la clave: guárdelo solo en el computador del responsable. Si ya existe,
edítelo directamente para cambiar la URL o la clave. El archivo
`config/google_forms.example.json` documenta su estructura.

Compruebe la conexión y que el OCR pueda ejecutarse:

```powershell
.\.venv\Scripts\python.exe google_forms_worker.py --check
```

Debe indicar **Conexión con Google y motor OCR local disponibles**. Este comando
no toma solicitudes ni envía correos. Comprueba conectividad, no la exactitud del OCR.

Inicie el procesador:

```powershell
.\.venv\Scripts\python.exe google_forms_worker.py
```

Déjelo abierto. Consulta la cola cada 30 segundos y procesa una solicitud a la vez.
Puede detenerlo con Ctrl+C. Si prefiere procesar como máximo una solicitud:

```powershell
.\.venv\Scripts\python.exe google_forms_worker.py --once
```

Los archivos de entrada se descargan a memoria. El resultado y el informe local
se guardan en `runtime/google_forms/<identificador>/`. Esta carpeta está excluida
de Git y contiene información del análisis; elimínela manualmente cuando termine
el período de conservación que decida el responsable.

## 6. Probar desde el enlace del formulario

1. Publique el formulario para los usuarios de prueba y copie el enlace para
   responder. Este es el único enlace que comparte con el supervisor.
2. Abra ese enlace con una cuenta participante, distinta a la del responsable
   si quiere comprobar los permisos privados.
3. Escriba el **Correo para recibir resultados**, adjunte `data/Base_Datos_Demo.xlsx`
   y `data/Revista_Essentials.pdf`. Pulse **Enviar**.
4. En la cola del responsable debe aparecer una fila `NEW`, después `PROCESSING`
   y un progreso como `5/20 páginas`. El análisis recorre el PDF completo y puede
   tardar varios minutos. No lee `REVISTA_EXTRAIDA` como si fuera OCR: compara
   contra `BASE_DATOS_PRUEBA` después de leer el PDF real.
5. Al terminar verá `REPORT_READY`. Google revisa las notificaciones cada cinco
   minutos: envía el informe adjunto al correo elegido y, si Drive lo permite,
   comparte también un enlace privado con ese destinatario.
   El estado pasa a `DONE`. Para la primera prueba puede ejecutar manualmente
   **enviarNotificaciones** desde Apps Script después de `REPORT_READY`.
6. Abra el buzón del correo elegido y descargue el adjunto. Compruebe las
   hojas **Incoherencias** y **Revisiones pendientes**, las cinco columnas y la
   ausencia de productos sin identificar. Un producto con varios campos distintos
   ocupa varias filas. EAN se conserva como texto, incluidos ceros iniciales.
7. Si llegó un enlace de Drive, ábralo con otra cuenta no autorizada: no debe permitir leerlo.
8. No espere que el resultado aparezca dentro del formulario. El usuario recibe
   el XLSX por correo, que puede abrir en Excel sin iniciar sesión en Google.

El libro de prueba contiene diferencias intencionales. Los resultados siguen
siendo candidatos: dos lecturas del mismo motor pueden coincidir en un error.
Las limitaciones de nombre, marca, vigencia y anuncios sin EAN siguen aplicando.

## 7. Pruebas de recuperación

- **Equipo apagado o procesador detenido:** envíe una solicitud. Debe permanecer
  `NEW`; al iniciar el procesador se recoge sin reenviarla.
- **Interrumpir durante OCR:** pulse Ctrl+C. La reserva dura 30 minutos desde el
  último progreso. Al caducar, el procesador puede retomarla. El token anterior
  no puede entregar resultados para una reserva nueva. Tras tres reservas
  interrumpidas se marca `ERROR` y se notifica al remitente.
- **Conexión perdida al subir el informe:** el resultado local se conserva para
  evitar repetir OCR. El servidor reutiliza el informe de esa solicitud si ya se
  había creado. Si ya se recibió, la notificación puede completarse aunque el
  procesador no recibiera la confirmación.
- **PDF inválido o Excel sin catálogo:** pruebe con un archivo de prueba dañado
  que conserve su extensión. Debe terminar en `ERROR` con un correo de explicación,
  sin presentar un informe vacío como éxito. Los fallos parciales de OCR se indican
  en el resumen de cobertura del informe.
- **Cuota de correo agotada:** el informe queda `REPORT_READY` y pendiente de
  notificación. Se reintenta cuando haya cuota; no se pierde el informe.

## Diagnóstico

| Situación | Qué revisar |
|---|---|
| No aparece la solicitud | Activador de Forms, títulos de preguntas, permisos y pestaña Ejecuciones. Tras corregirlo ejecute `recuperarEnviosOmitidos`; no duplica IDs de respuestas existentes. |
| `UNAUTHORIZED` | La clave local debe coincidir con `WORKER_SECRET`. |
| Respuesta no JSON o redirección bloqueada | URL `/exec`, acceso «Cualquier persona», nueva versión desplegada y conexión a Internet. |
| `BRIDGE_ERROR` | Permisos/configuración del proyecto y existencia de la cola/carpeta; ejecute `configurar` desde el formulario y revise propiedades. |
| `LEASE_EXPIRED` / `INVALID_LEASE` | La reserva caducó o la tomó otro proceso. Mantenga un solo procesador activo y espere la siguiente reserva. |
| Falta OCR/WinRT | Reinstale dependencias en `.venv` y ejecute `--check`. No cambie las políticas de seguridad de Windows. |
| No aparece enlace de Drive en el correo | Si Drive no permite compartir con el destino, se entrega únicamente el XLSX adjunto. |
| No se pudo preparar el informe adjunto | Revise acceso del responsable al archivo y ejecute `enviarNotificaciones`. |
| Entrega de correo incierta | Revise Enviados y Ejecuciones antes de reintentar. Configure temporalmente `RETRY_JOB_ID` con el ID de solicitud y ejecute `reintentarCorreoSeleccionado` solo si confirma que hace falta. |

Un correo y una escritura en Sheets no forman una transacción: ante un corte
justo durante el envío, el estado puede quedar `SENDING`. Se evita el reenvío
automático para no duplicar correos; el responsable comprueba la entrega. No se
garantiza entrega exactamente una vez ante fallos de los servicios de Google.

La cuenta de Google tiene cuotas de correo, Drive y ejecución. Apps Script solo
gestiona solicitudes y archivos; no ejecuta el OCR dentro de su límite de tiempo.
Esta primera integración está pensada para un grupo de prueba, con una cola de
tamaño moderado. Si crece el volumen habrá que paginar la cola y revisar las cuotas.

## Pruebas automatizadas y alcance

```powershell
$env:PYTHONPATH='src'
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node --test tests/google_forms_bridge.test.cjs
```

Node solo es necesario para las pruebas del código Apps Script en servicios
simulados, no para operar el procesador. Se comprueban autorización, reservas,
caducidad, envíos repetidos, límites de archivo, entrega privada, cuota de correo,
errores y reintentos. Python verifica descarga, consenso invocado, informe con dos
hojas, igualdad de filtros con la interfaz, texto literal seguro, EAN y reanudación
sin repetir OCR. También se realiza una prueba local de OCR con las páginas 8 y 10
del PDF incluido, con generación y relectura del informe; sin envío a Google.

Las pruebas simuladas no sustituyen la configuración de la cuenta. El despliegue,
los permisos de Forms/Drive y la recepción real del correo solo se verifican al
completar el paso 6. No se creó ni publicó automáticamente un formulario en su cuenta.

Resultado de la verificación local del 26 de noviembre de 2026: **84 pruebas de
Python y 7 pruebas del puente Apps Script aprobadas**. La corrida de OCR real en
las páginas PDF 8 y 10 produjo un informe con una incoherencia candidata y nueve
revisiones pendientes visibles. Una de esas páginas no tuvo campos confirmados.
Se verificó la relectura del XLSX y sus dos hojas; no se enviaron archivos ni correos
a Google durante esta comprobación. El ejemplo queda en
`tmp/Informe_Forms_prueba_local.xlsx` (archivo local excluido de Git).

## Actualización del 30 de noviembre: OCR y correo de destino

El consenso ahora aprovecha las pasadas de contraste de la página y, cuando falta
un precio o descuento, realiza pasadas independientes sobre el recorte. No usa
los valores de Excel para completar lecturas. Una contradicción permanece como
revisión pendiente. La caché incluye la versión de extracción para no reutilizar
lecturas antiguas tras actualizar el algoritmo.

La prueba real en las páginas PDF 8, 12 y 15 de `Revista_Essentials.pdf`, con
`Base_Datos_Prueba_2.xlsx`, pasó de detectar 6 a detectar los **8 cambios preparados**.
Los dos recuperados fueron Jabón Barra Babylind (precio $6.600 frente a $9.900 en
Excel, página 12) y Nosotras Nocturna (15% frente a 5%, página 15). Esto no garantiza
lectura completa de todos los campos o de otras revistas.

Para actualizar una instalación que ya funciona:

1. Detenga el procesador con Ctrl+C.
2. Pegue el contenido actualizado de `integrations/google_forms/Code.gs` en el
   archivo de código de su proyecto Apps Script. Guarde y ejecute **configurar**.
   No necesita cambiar el manifiesto, la clave ni la URL existentes.
3. Vuelva a Forms: aparecerá **Correo para recibir resultados**, obligatoria y
   validada como correo. Puede arrastrarla al inicio. Si prefiere crearla antes,
   use exactamente ese título y tipo **Respuesta corta**; `configurar` la reutiliza.
   Se valida el formato, no la existencia del buzón: compruebe su escritura.
4. En Apps Script abra **Implementar → Gestionar implementaciones → Editar
   (lápiz) → Versión: Nueva versión → Implementar** sobre la implementación existente.
   Conserve ejecutar como el responsable y el acceso ya configurado para el puente.
5. Reinicie el procesador desde la carpeta del proyecto:

   ```powershell
   .\.venv\Scripts\python.exe google_forms_worker.py
   ```

6. Envíe una respuesta nueva con el Excel de prueba 2 y la misma revista PDF.
   Escriba un correo de destino distinto de su cuenta de Google si quiere comprobar
   esa función. Las solicitudes que ya terminaron no se reprocesan automáticamente.
7. Espere `REPORT_READY` y luego `DONE`; descargue el adjunto en el buzón elegido
   (revise Spam). Para adelantar la notificación, ejecute **enviarNotificaciones**.
   Busque los dos casos anteriores en **Incoherencias**. La segunda hoja conserva
   **Revisiones pendientes**; pueden existir otras filas además de los ocho cambios.

Verificación local reproducible, sin subir archivos ni enviar correos:

```powershell
$env:PYTHONPATH='src'
.\.venv\Scripts\python.exe scripts/verify_hybrid_variant.py outputs/01a1f42f-0099-72c0-9d94-b717e38e1191/Base_Datos_Prueba_2.xlsx
```

Genera `tmp/Informe_Forms_prueba_2.xlsx` y falla si falta alguno de los ocho casos.
La batería automatizada pasó **89 pruebas Python y 10 pruebas Apps Script**.
Las pruebas de correo utilizan servicios simulados; el envío real requiere actualizar
el proyecto Google y completar los pasos anteriores.

### Acceso sin iniciar sesión

**Google Forms exige iniciar sesión para responder preguntas de subir archivos**,
aunque se desactive la recopilación de correo o «Limitar a 1 respuesta».
No existe una configuración que conserve estas dos cargas y permita acceso anónimo.
Para no requerir cuenta habría que sustituir las cargas por preguntas con enlaces
a los archivos y adaptar el puente para descargarlos, o crear un formulario web
externo. Ninguna de estas alternativas está implementada en esta actualización.
El destinatario sí puede abrir el Excel adjunto sin iniciar sesión en Google.

## Referencias oficiales actualizadas

- [Inicio de sesión para subir archivos en Forms](https://support.google.com/docs/answer/15473134).
- [Validación de correo en respuesta corta](https://developers.google.com/apps-script/reference/forms/text-validation-builder).
- [Adjuntos de MailApp](https://developers.google.com/apps-script/reference/mail/mail-app).

- [Aplicaciones web de Apps Script](https://developers.google.com/apps-script/guides/web).
- [Redirección del servicio de contenido](https://developers.google.com/apps-script/guides/content).
- [Activadores instalables de Forms](https://developers.google.com/apps-script/guides/triggers/installable).
- [Correo del remitente de Forms](https://developers.google.com/apps-script/reference/forms/form-response).
- [Permisos individuales de archivos de Drive](https://developers.google.com/apps-script/reference/drive/file).
- [Cuotas y límites de Google](https://developers.google.com/apps-script/guides/services/quotas).
