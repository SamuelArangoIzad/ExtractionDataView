/* Puente de Google Forms. El OCR se ejecuta exclusivamente en el computador.
 * Pegar en un proyecto Apps Script vinculado al formulario; ejecutar configurar().
 * No guardar claves en este código. Ver docs/GOOGLE_FORMS.md.
 */
const MAX_BYTES = 20 * 1024 * 1024;
const LEASE_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const HEADERS = ['Solicitud', 'Estado', 'Correo', 'Progreso', 'Informe', 'Detalle', 'Actualizado', 'JSON interno (no editar)'];

function configurar() {
  const form = FormApp.getActiveForm();
  if (!form) throw new Error('Abra Apps Script desde el formulario, no desde una hoja de cálculo.');
  const uploads = form.getItems().filter(i => String(i.getType()) === 'FILE_UPLOAD');
  const excel = uploads.filter(i => i.getTitle().trim() === 'Excel de la revista');
  const pdf = uploads.filter(i => i.getTitle().trim() === 'PDF de la revista');
  if (excel.length !== 1 || pdf.length !== 1) throw new Error('Cree dos preguntas para subir archivos: Excel de la revista y PDF de la revista.');
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('WORKER_SECRET')) p.setProperty('WORKER_SECRET', Utilities.getUuid() + Utilities.getUuid());
  p.setProperty('FORM_ID', form.getId());
  p.setProperty('EXCEL_ITEM_ID', String(excel[0].getId()));
  p.setProperty('PDF_ITEM_ID', String(pdf[0].getId()));
  const destinations = form.getItems().filter(i => i.getTitle().trim() === 'Correo para recibir resultados');
  if (destinations.length > 1 || (destinations.length === 1 && String(destinations[0].getType()) !== 'TEXT')) throw new Error('Use una sola pregunta de respuesta corta: Correo para recibir resultados.');
  const destination = destinations.length ? destinations[0].asTextItem() : form.addTextItem().setTitle('Correo para recibir resultados');
  destination.setRequired(true).setHelpText('Escriba el correo autorizado para recibir el informe adjunto. Revise que esté bien escrito; puede ser distinto de su cuenta de Google.')
    .setValidation(FormApp.createTextValidation().requireTextIsEmail().build());
  p.setProperty('DESTINATION_EMAIL_ITEM_ID', String(destination.getId()));
  if (!p.getProperty('QUEUE_SHEET_ID')) {
    const book = SpreadsheetApp.create('Auditoría de revistas - Cola privada');
    const sheet = book.getSheets()[0];sheet.setName('Solicitudes');
    sheet.appendRow(HEADERS);sheet.setFrozenRows(1);sheet.hideColumns(8);
    p.setProperty('QUEUE_SHEET_ID', book.getId());
  }
  if (!p.getProperty('REPORT_FOLDER_ID')) {
    p.setProperty('REPORT_FOLDER_ID', DriveApp.createFolder('Auditoría de revistas - Informes privados').getId());
  }
  form.setCollectEmail(true);
  form.setConfirmationMessage('Solicitud recibida. Recibirá el informe adjunto en el correo que indicó cuando el computador termine el análisis.');
  const handlers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (!handlers.includes('alEnviarFormulario')) ScriptApp.newTrigger('alEnviarFormulario').forForm(form).onFormSubmit().create();
  if (!handlers.includes('enviarNotificaciones')) ScriptApp.newTrigger('enviarNotificaciones').timeBased().everyMinutes(5).create();
  console.log('Configurado. Cola: https://docs.google.com/spreadsheets/d/' + p.getProperty('QUEUE_SHEET_ID'));
  console.log('Active recopilación de correos VERIFICADOS en Forms. Consulte WORKER_SECRET en Propiedades del script; no la publique.');
}

function locked_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}

function sheet_() {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('QUEUE_SHEET_ID')).getSheetByName('Solicitudes');
}

function jobs_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 8, sheet.getLastRow() - 1, 1).getValues().map((row, i) => {
    const job = JSON.parse(row[0]);job.row = i + 2;return job;
  });
}

function safeCell_(value) {
  const text = String(value || '');
  return /^[=+@-]/.test(text) ? "'" + text : text;
}

function save_(sheet, job) {
  job.updated = new Date().toISOString();
  const row = job.row || sheet.getLastRow() + 1;job.row = row;
  sheet.getRange(row, 1, 1, 8).setValues([[
    safeCell_(job.id), job.status, safeCell_(job.email), safeCell_(job.progress),
    job.report_id ? 'https://drive.google.com/file/d/' + job.report_id + '/view' : '',
    safeCell_(job.error || job.mail_error), job.updated, JSON.stringify(job)
  ]]);
  SpreadsheetApp.flush();
}

function uploadedFile_(response, itemId, extension) {
  const answer = response.getItemResponses().find(r => String(r.getItem().getId()) === itemId);
  const ids = answer ? answer.getResponse() : [];
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') throw new Error('Adjunte exactamente un archivo ' + extension + '.');
  const file = DriveApp.getFileById(ids[0]);
  if (!file.getName().toLowerCase().endsWith(extension)) throw new Error('Formato incorrecto: se necesita ' + extension + '.');
  if (file.getSize() <= 0 || file.getSize() > MAX_BYTES) throw new Error('Cada archivo debe ocupar como máximo 20 MiB.');
  return file.getId();
}

function enqueue_(response) {
  const sheet = sheet_();
  const responseId = response.getId();
  if (!responseId) throw new Error('Respuesta sin identificador.');
  if (jobs_(sheet).some(j => j.response_id === responseId)) return; // Trigger/reimportación idempotente.
  const destinationId = PropertiesService.getScriptProperties().getProperty('DESTINATION_EMAIL_ITEM_ID');
  const destination = response.getItemResponses().find(r => String(r.getItem().getId()) === destinationId);
  // Respuestas anteriores a la creación de la pregunta conservan su destinatario original.
  const email = String(destination ? destination.getResponse() : response.getRespondentEmail() || '').trim();
  const job = {id: Utilities.getUuid(), response_id: responseId, email: email,
    status: 'NEW', attempts: 0, mail_state: '', created: new Date().toISOString()};
  try {
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw new Error('Se necesita un correo de destino válido.');
    const p = PropertiesService.getScriptProperties();
    job.excel_id = uploadedFile_(response, p.getProperty('EXCEL_ITEM_ID'), '.xlsx');
    job.pdf_id = uploadedFile_(response, p.getProperty('PDF_ITEM_ID'), '.pdf');
  } catch (error) {
    job.status = 'ERROR';job.error = String(error.message).slice(0, 500);job.mail_state = 'PENDING';
  }
  save_(sheet, job);
}

function alEnviarFormulario(e) {
  if (!e || !e.response) throw new Error('Esta función se activa enviando el formulario real.');
  locked_(() => enqueue_(e.response));
}

function recuperarEnviosOmitidos() {
  const form = FormApp.openById(PropertiesService.getScriptProperties().getProperty('FORM_ID'));
  form.getResponses().forEach(response => locked_(() => enqueue_(response)));
}

function authorizedJob_(sheet, input) {
  const job = jobs_(sheet).find(j => j.id === input.job_id);
  if (!job || !input.lease || job.lease !== input.lease) throw new Error('INVALID_LEASE');
  if (job.status === 'PROCESSING' && job.lease_until < Date.now()) throw new Error('LEASE_EXPIRED');
  return job;
}

function dispatch_(input) {
  const sheet = sheet_();
  if (input.action === 'ping') return {version: 1};
  if (input.action === 'claim') {
    const all = jobs_(sheet);
    for (const job of all) {
      const expired = job.status === 'PROCESSING' && job.lease_until < Date.now();
      if (job.status !== 'NEW' && !expired) continue;
      if (job.attempts >= MAX_ATTEMPTS) {
        job.status = 'ERROR';job.error = 'No se completó el procesamiento tras tres reservas. Revise el procesador y reenvíe los archivos.';
        job.mail_state = 'PENDING';save_(sheet, job);continue;
      }
      job.status = 'PROCESSING';job.attempts += 1;job.lease = Utilities.getUuid();job.lease_until = Date.now() + LEASE_MS;
      job.progress = 'Descargando archivos';save_(sheet, job);
      return {job: {id: job.id, lease: job.lease}};
    }
    return {job: null};
  }
  const job = authorizedJob_(sheet, input);
  if (input.action === 'complete' && ['REPORT_READY','DONE'].includes(job.status)) {
    return {status: job.status, report_url: 'https://drive.google.com/file/d/' + job.report_id + '/view'};
  }
  if (job.status !== 'PROCESSING') throw new Error('INVALID_STATE');
  if (input.action === 'heartbeat') {
    job.lease_until = Date.now() + LEASE_MS;job.progress = String(input.progress || '').slice(0, 120);save_(sheet, job);
    return {status: job.status};
  }
  if (input.action === 'download') {
    if (!['excel','pdf'].includes(input.role)) throw new Error('INVALID_ROLE');
    const file = DriveApp.getFileById(job[input.role + '_id']);
    if (file.getSize() <= 0 || file.getSize() > MAX_BYTES) throw new Error('FILE_TOO_LARGE');
    const bytes = file.getBlob().getBytes();
    return {name: file.getName(), size: bytes.length, data: Utilities.base64Encode(bytes)};
  }
  if (input.action === 'complete') {
    if (typeof input.data !== 'string' || input.data.length > Math.ceil(MAX_BYTES / 3) * 4) throw new Error('INVALID_REPORT');
    const bytes = Utilities.base64Decode(input.data);
    if (bytes.length < 4 || bytes[0] !== 80 || bytes[1] !== 75) throw new Error('INVALID_REPORT');
    const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('REPORT_FOLDER_ID'));
    const name = 'Informe_' + job.id + '.xlsx';
    // Recuperar un archivo creado antes de una interrupción, sin generar otro informe.
    const existing = folder.getFilesByName(name);
    const file = existing.hasNext() ? existing.next() : folder.createFile(Utilities.newBlob(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name));
    job.report_id = file.getId();
    job.summary = {};
    for (const key of ['pages','incoherences','pending','incomplete_pages']) {
      const value = input.summary && input.summary[key];
      job.summary[key] = Number.isInteger(value) && value >= 0 ? value : 0;
    }
    job.status = 'REPORT_READY';job.progress = 'Informe recibido; pendiente de correo';job.mail_state = 'PENDING';save_(sheet, job);
    return {status: job.status, report_url: file.getUrl()};
  }
  if (input.action === 'fail') {
    job.status = 'ERROR';job.error = String(input.message || 'No se pudo procesar la solicitud.').slice(0, 500);
    job.mail_state = 'PENDING';save_(sheet, job);return {status: job.status};
  }
  throw new Error('UNKNOWN_ACTION');
}

function doPost(e) {
  let result;
  try {
    const input = JSON.parse(e.postData.contents);
    const expected = PropertiesService.getScriptProperties().getProperty('WORKER_SECRET');
    if (!expected || !input.secret || input.secret !== expected) throw new Error('UNAUTHORIZED');
    result = locked_(() => Object.assign({ok: true}, dispatch_(input)));
  } catch (error) {
    // Nunca devolver stack, cuerpos de solicitudes, IDs de archivos o secretos.
    const known = ['BUSY','UNAUTHORIZED','INVALID_LEASE','LEASE_EXPIRED','INVALID_STATE','INVALID_ROLE','FILE_TOO_LARGE','INVALID_REPORT','UNKNOWN_ACTION'];
    result = {ok: false, error: known.includes(error.message) ? error.message : 'BRIDGE_ERROR'};
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function enviarNotificaciones() {
  locked_(() => {
    const sheet = sheet_();
    const pending = jobs_(sheet).filter(j => ['REPORT_READY','ERROR'].includes(j.status) && j.mail_state === 'PENDING').slice(0, 5);
    for (const job of pending) {
      if (!job.email || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.email)) continue;
      if (MailApp.getRemainingDailyQuota() < 1) break;
      let body;const attachments = [];
      try {
        if (job.status === 'REPORT_READY') {
          const file = DriveApp.getFileById(job.report_id);
          attachments.push(file.getBlob());
          let link = '';
          // El adjunto permite recibir el informe incluso sin una cuenta de Google.
          try { file.addViewer(job.email);link = '\nCopia privada en Drive: ' + file.getUrl(); } catch (error) { /* No publicar el archivo para suplir un permiso denegado. */ }
          body = 'Su informe de auditoría está adjunto a este correo.' + link +
            '\n\nContiene dos hojas: Incoherencias y Revisiones pendientes. Puede abrir el adjunto en Excel sin iniciar sesión en Google.' +
            '\nPáginas: ' + job.summary.pages + '. Incoherencias candidatas: ' + job.summary.incoherences +
            '. Revisiones pendientes visibles: ' + job.summary.pending + '.' +
            '\nPáginas sin campos confirmados o con lectura incompleta: ' + job.summary.incomplete_pages + '.' +
            '\nLos productos sin identificar no aparecen. Un informe vacío no certifica que todo esté correcto. Revise la revista antes de modificar Excel.';
        } else body = 'No se pudo completar su solicitud.\n' + job.error + '\nCorrija los archivos o consulte al responsable y vuelva a enviarlos.';
        job.mail_state = 'SENDING';job.mail_error = '';save_(sheet, job);
        MailApp.sendEmail({to: job.email, subject: 'Auditoría de revista · ' + job.id, body: body, attachments: attachments});
        job.mail_state = 'SENT';if (job.status === 'REPORT_READY') job.status = 'DONE';
        job.progress = 'Correo enviado';save_(sheet, job);
      } catch (error) {
        // Si falló después de iniciar el envío, no reenviar automáticamente: podría haberse enviado.
        job.mail_error = job.mail_state === 'SENDING' ? 'Entrega de correo incierta. Revise Enviados y Ejecuciones antes de reintentar.' : 'No se pudo preparar el informe adjunto. Revise permisos de Drive y vuelva a ejecutar enviarNotificaciones.';
        save_(sheet, job);
      }
    }
  });
}

function reintentarCorreoSeleccionado() {
  // Función de administración: configure RETRY_JOB_ID temporalmente en Propiedades del script.
  // Antes de usarla revise Enviados para evitar duplicar un correo cuya entrega fue incierta.
  const p = PropertiesService.getScriptProperties();
  locked_(() => {
    const sheet = sheet_();const job = jobs_(sheet).find(j => j.id === p.getProperty('RETRY_JOB_ID'));
    if (!job || !['REPORT_READY','ERROR'].includes(job.status)) throw new Error('Solicitud no válida para reintentar correo.');
    job.mail_state = 'PENDING';save_(sheet, job);p.deleteProperty('RETRY_JOB_ID');
  });
  enviarNotificaciones();
}
