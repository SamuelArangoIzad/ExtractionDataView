# Continuidad de ExtractionDataView en Windows

Proyecto de Unidrogas para auditar revistas PDF frente al catálogo Excel antes de imprimir. Repositorio https://github.com/SamuelArangoIzad/ExtractionDataView, rama main. Última versión local al preparar el traslado el 14 de diciembre de 2026, 7bdb74b. Revisa el estado actual, README.md y docs/GOOGLE_FORMS.md antes de trabajar.

El frontend Streamlit incluye DEMO, OCR, TARJETAS y PRUEBA USUARIO FINAL. Google Forms usa el mismo análisis híbrido sin requerir Streamlit. El OCR de Windows lee la página y el recorte por separado, con pasadas de contraste. Excel solo se consulta después del consenso por EAN exacto. No completar valores con Excel ni forzar acuerdos. El informe separa Incoherencias y Revisiones pendientes y oculta productos sin identificar. La vigencia no se extrae automáticamente en todos los flujos.

El formulario y Apps Script están en Google. El procesamiento corre en un único PC. Ya se probó la recepción de un informe. Confirmar si en Google se desplegó la última versión con correo de destino y Excel adjunto. El push a GitHub no despliega Apps Script. No mostrar ni subir config/google_forms.local.json, runtime ni credenciales. No enviar correos de prueba sin autorización.

En el nuevo PC usar Python 3.11.9 y un entorno .venv nuevo. Instalar requirements.txt con las restricciones de requirements-pc-actual.txt si está disponible. Restaurar la configuración privada por separado. Ejecutar google_forms_worker.py --check antes de activar el procesador. Detener el procesador anterior antes del cambio.

En PowerShell desde la raíz, para verificar sin enviar solicitudes a Google

    $env:PYTHONPATH='src'
    .\.venv\Scripts\python.exe scripts/verify_hybrid_variant.py outputs/01a1f42f-0099-72c0-9d94-b717e38e1191/Base_Datos_Prueba_2.xlsx

El equipo anterior detectó 8 de 8 cambios preparados en páginas 8, 12 y 15 de data/Revista_Essentials.pdf. Pasaron 89 pruebas Python y 10 del puente simulado. Verificar en el nuevo equipo antes de dar por terminado el traslado. Responder en español con instrucciones prácticas.
