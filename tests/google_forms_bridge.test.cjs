// Ejercita el Code.gs REAL en V8 con servicios Google simulados; no envía correos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname,'../integrations/google_forms/Code.gs'),'utf8');

function harness() {
  const props={WORKER_SECRET:'test-secret',QUEUE_SHEET_ID:'sheet',REPORT_FOLDER_ID:'folder',EXCEL_ITEM_ID:'1',PDF_ITEM_ID:'2'};
  let rows=[['headers']],locked=false,uuid=0;
  const files=new Map(),mails=[];
  const sheet={
    getLastRow:()=>rows.length,
    getRange:(r,c,n,w)=>({
      getValues:()=>rows.slice(r-1,r-1+n).map(row=>row.slice(c-1,c-1+w)),
      setValues:values=>values.forEach((row,i)=>{rows[r-1+i]=rows[r-1+i]||[];row.forEach((v,j)=>rows[r-1+i][c-1+j]=v);})
    })
  };
  function file(id,name,bytes) {
    const value={id,name,bytes,viewers:[],getId:()=>id,getName:()=>name,getSize:()=>bytes.length,
      getBlob:()=>({getBytes:()=>[...bytes]}),getUrl:()=>`https://drive.google.com/file/d/${id}/view`,
      addViewer:email=>{value.viewers.push(email);}};
    files.set(id,value);return value;
  }
  file('excel','base.xlsx',Buffer.from('excel'));
  file('pdf','revista.pdf',Buffer.from('%PDF'));
  const folder={getFilesByName:name=>{
    const found=[...files.values()].filter(f=>f.name===name);return {hasNext:()=>found.length>0,next:()=>found.shift()};
  },createFile:blob=>file('report-'+(++uuid),blob.name,Buffer.from(blob.bytes))};
  let quota=100,sendError=false,shareError=false;
  const context=vm.createContext({console,Date,JSON,Math,Number,Array,String,Object,Error,
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v,deleteProperty:k=>delete props[k]})},
    SpreadsheetApp:{openById:()=>({getSheetByName:()=>sheet}),flush:()=>{}},
    LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{locked=false;}})},
    Utilities:{getUuid:()=>`uuid-${++uuid}`,base64Encode:bytes=>Buffer.from(bytes).toString('base64'),base64Decode:s=>[...Buffer.from(s,'base64')],newBlob:(bytes,mime,name)=>({bytes,mime,name})},
    DriveApp:{getFileById:id=>{const f=files.get(id);if(!f)throw Error('Missing');if(shareError&&id.startsWith('report'))return {...f,addViewer:()=>{throw Error('Policy');}};return f;},getFolderById:()=>folder},
    MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:mail=>{if(sendError)throw Error('uncertain');mails.push(mail);}},
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({setMimeType:()=>text})}
  });
  vm.runInContext(code,context);
  const call=(action,args={})=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({secret:props.WORKER_SECRET,action,...args})}}));
  function enqueue(id='response',email='user@example.com',excelIds=['excel'],destination) {
    const answers=[{getItem:()=>({getId:()=>1}),getResponse:()=>excelIds},{getItem:()=>({getId:()=>2}),getResponse:()=>['pdf']}];
    if(destination!==undefined) answers.push({getItem:()=>({getId:()=>3}),getResponse:()=>destination});
    context.alEnviarFormulario({response:{getId:()=>id,getRespondentEmail:()=>email,
      getItemResponses:()=>answers}});
  }
  const jobs=()=>rows.slice(1).map(row=>JSON.parse(row[7]));
  function change(index,changes) {const job=jobs()[index];Object.assign(job,changes);rows[index+1][7]=JSON.stringify(job);}
  return {call,enqueue,jobs,change,files,mails,context,props,
    quota:value=>quota=value,sendError:value=>sendError=value,shareError:value=>shareError=value};
}

test('authentication rejects all operations without secret',()=>{
  const h=harness();assert.equal(h.call('claim',{secret:'wrong'}).error,'UNAUTHORIZED');assert.equal(h.jobs().length,0);
});
test('form submission is idempotent and requires one file',()=>{
  const h=harness();h.enqueue();h.enqueue();assert.equal(h.jobs().length,1);
  h.enqueue('invalid','user@example.com',['excel','excel']);assert.equal(h.jobs()[1].status,'ERROR');
});
test('claim, download, heartbeat, upload and private notification',()=>{
  const h=harness();h.enqueue();const job=h.call('claim').job;const auth={job_id:job.id,lease:job.lease};
  assert.equal(h.call('claim').job,null);
  assert.equal(h.call('download',{...auth,role:'pdf'}).name,'revista.pdf');
  assert.equal(h.call('download',{...auth,role:'arbitrary-id'}).error,'INVALID_ROLE');
  assert.equal(h.call('heartbeat',{...auth,progress:'3/20'}).status,'PROCESSING');
  const report={...auth,data:Buffer.from('PK-report').toString('base64'),summary:{pages:20,incoherences:2,pending:1,incomplete_pages:3}};
  assert.equal(h.call('complete',report).status,'REPORT_READY');
  const reportId=h.jobs()[0].report_id;
  assert.equal(h.call('complete',report).status,'REPORT_READY');
  assert.equal([...h.files.values()].filter(f=>f.name.endsWith('.xlsx')).length,2);
  h.context.enviarNotificaciones();h.context.enviarNotificaciones();
  assert.equal(h.jobs()[0].status,'DONE');assert.equal(h.mails.length,1);
  assert.deepEqual(h.files.get(reportId).viewers,['user@example.com']);
  assert.equal(h.mails[0].to,'user@example.com');assert.ok(h.mails[0].body.includes('Revisiones pendientes'));
  assert.equal(h.call('complete',report).status,'DONE');
});
test('expired lease is requeued and old token rejected',()=>{
  const h=harness();h.enqueue();const first=h.call('claim').job;
  h.change(0,{lease_until:0});const second=h.call('claim').job;
  assert.notEqual(first.lease,second.lease);
  assert.equal(h.call('heartbeat',{job_id:first.id,lease:first.lease}).error,'INVALID_LEASE');
  h.change(0,{lease_until:0,attempts:3});assert.equal(h.call('claim').job,null);assert.equal(h.jobs()[0].status,'ERROR');
});
test('quota waits but sharing failure still delivers attachment',()=>{
  const h=harness();h.enqueue();const job=h.call('claim').job;
  h.call('complete',{job_id:job.id,lease:job.lease,data:Buffer.from('PK-report').toString('base64')});
  h.quota(0);h.context.enviarNotificaciones();assert.equal(h.mails.length,0);assert.equal(h.jobs()[0].mail_state,'PENDING');
  h.quota(1);h.shareError(true);h.context.enviarNotificaciones();assert.equal(h.jobs()[0].status,'DONE');
  assert.equal(h.mails[0].attachments.length,1);
  assert.equal(Buffer.from(h.mails[0].attachments[0].getBytes()).toString(),'PK-report');
  assert.ok(!h.mails[0].body.includes('drive.google.com'));
});

test('explicit destination receives report instead of signed-in account',()=>{
  const h=harness();h.props.DESTINATION_EMAIL_ITEM_ID='3';
  h.enqueue('custom','sender@gmail.com',['excel'],' recipient@example.com ');
  const job=h.call('claim').job;
  h.call('complete',{job_id:job.id,lease:job.lease,data:Buffer.from('PK-report').toString('base64')});
  h.context.enviarNotificaciones();
  assert.equal(h.mails[0].to,'recipient@example.com');
  assert.deepEqual(h.files.get(h.jobs()[0].report_id).viewers,['recipient@example.com']);
  assert.equal(h.mails[0].attachments.length,1);
});

test('invalid explicit destination never silently falls back to sender',()=>{
  const h=harness();h.props.DESTINATION_EMAIL_ITEM_ID='3';
  for(const [i,email] of ['', 'a@example.com,b@example.com','wrong'].entries()) {
    h.enqueue('bad'+i,'sender@gmail.com',['excel'],email);
    assert.equal(h.jobs()[i].status,'ERROR');
  }
  h.context.enviarNotificaciones();assert.equal(h.mails.length,0);
  h.enqueue('legacy');assert.equal(h.jobs()[3].email,'user@example.com');assert.equal(h.jobs()[3].status,'NEW');
});

test('configure creates or reuses validated required destination field',()=>{
  const h=harness();const questions=[{getTitle:()=> 'Excel de la revista',getType:()=> 'FILE_UPLOAD',getId:()=>1},
    {getTitle:()=> 'PDF de la revista',getType:()=> 'FILE_UPLOAD',getId:()=>2}];
  const item={getId:()=>3,getType:()=> 'TEXT',getTitle:()=>item.title,asTextItem:()=>item,
    setTitle:v=>{item.title=v;return item;},setRequired:v=>{item.required=v;return item;},
    setHelpText:()=>item,setValidation:v=>{item.validation=v;return item;}};
  const form={getItems:()=>questions,getId:()=> 'form',addTextItem:()=>{questions.push(item);return item;},setCollectEmail:()=>{},setConfirmationMessage:()=>{}};
  h.context.FormApp={getActiveForm:()=>form,createTextValidation:()=>({requireTextIsEmail:()=>({build:()=> 'email-validation'})})};
  h.context.ScriptApp={getProjectTriggers:()=>['alEnviarFormulario','enviarNotificaciones'].map(name=>({getHandlerFunction:()=>name}))};
  h.context.configurar();h.context.configurar();
  assert.equal(questions.length,3);assert.equal(item.required,true);assert.equal(item.validation,'email-validation');
  assert.equal(h.props.DESTINATION_EMAIL_ITEM_ID,'3');
});
test('uncertain email is not automatically sent twice',()=>{
  const h=harness();h.enqueue();const job=h.call('claim').job;
  h.call('fail',{job_id:job.id,lease:job.lease,message:'PDF inválido'});
  h.sendError(true);h.context.enviarNotificaciones();assert.equal(h.jobs()[0].mail_state,'SENDING');
  h.sendError(false);h.context.enviarNotificaciones();assert.equal(h.mails.length,0);
  h.props.RETRY_JOB_ID=job.id;h.context.reintentarCorreoSeleccionado();assert.equal(h.mails.length,1);
});
test('file size limits and invalid reports are rejected',()=>{
  const h=harness();h.files.get('pdf').getSize=()=>21*1024*1024;h.enqueue();assert.equal(h.jobs()[0].status,'ERROR');
  h.files.get('pdf').getSize=()=>4;h.enqueue('valid');const job=h.call('claim').job;
  assert.equal(h.call('complete',{job_id:job.id,lease:job.lease,data:Buffer.from('not zip').toString('base64')}).error,'INVALID_REPORT');
});
