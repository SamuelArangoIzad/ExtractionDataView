"""Cola de Forms procesada en el computador, con reanudación del informe local."""
import argparse
import base64
from dataclasses import asdict
from datetime import datetime,timezone
import getpass
import hashlib
import json
from pathlib import Path
import time

from .hybrid import generate_hybrid, HybridResult, EXTRACTION_VERSION
from .results import split_hybrid_rows
from ..infrastructure.forms_bridge import FormsBridge, BridgeError, validate_config
from ..infrastructure.hybrid_report import hybrid_report_xlsx


def atomic_write(path,data):
    temporary=path.with_suffix(path.suffix+'.tmp')
    temporary.write_bytes(data)
    temporary.replace(path)


def process_one(bridge,output_dir,analyzer=generate_hybrid):
    job=bridge.call('claim').get('job')
    if not job:return False
    job_id=job['id'];credentials={'job_id':job_id,'lease':job['lease']}
    # El ID remoto nunca se interpreta como una ruta local.
    directory=Path(output_dir)/hashlib.sha256(job_id.encode('utf8')).hexdigest()
    directory.mkdir(parents=True,exist_ok=True)
    print('Procesando solicitud '+directory.name[:12],flush=True)
    try:
        excel,filename=bridge.download(job,'excel')
        pdf,_=bridge.download(job,'pdf')
        fingerprint=hashlib.sha256(excel+b'\0'+pdf).hexdigest()
        cache=directory/'result.json'
        cached=json.loads(cache.read_text(encoding='utf8')) if cache.exists() else None
        if cached and cached.get('fingerprint')==fingerprint and cached.get('extraction_version')==EXTRACTION_VERSION:
            result=HybridResult(**cached['result'])
            bridge.call('heartbeat',**credentials,progress='Reanudando entrega del informe')
        else:
            def progress(done,total):
                bridge.call('heartbeat',**credentials,progress=f'{done}/{total} páginas')
                print(f'  {done}/{total} páginas',flush=True)
            result=analyzer(excel,filename,pdf,progress=progress)
            atomic_write(cache,json.dumps({'fingerprint':fingerprint,'extraction_version':EXTRACTION_VERSION,'created_at':datetime.now(timezone.utc).isoformat(),
                                         'result':asdict(result)},ensure_ascii=False).encode('utf8'))
        report=hybrid_report_xlsx(result)
        atomic_write(directory/'informe.xlsx',report)
        differences,pending=split_hybrid_rows(result.rows)
        delivery=bridge.call('complete',**credentials,data=base64.b64encode(report).decode('ascii'),
                             summary={'pages':result.pages,'incoherences':len(differences),'pending':len(pending),
                                      'incomplete_pages':result.incomplete_pages})
        atomic_write(directory/'delivery.json',json.dumps(delivery,ensure_ascii=False).encode('utf8'))
        print('Informe guardado y recibido por Google. Estado: '+delivery.get('status','REPORT_READY'),flush=True)
        return True
    except BridgeError:
        # Puede haberse perdido la respuesta después de subir. No marcar ERROR ni duplicar entrega.
        # La reserva caduca y el siguiente intento reutiliza el resultado en disco.
        raise
    except Exception:
        bridge.call('fail',**credentials,message='No se pudo analizar el Excel/PDF. Revise que sean archivos válidos, que Excel contenga una hoja de catálogo con EAN y que el PDF no tenga contraseña.')
        raise RuntimeError('Solicitud marcada como ERROR en la cola. Revise los archivos y vuelva a enviar el formulario.') from None


def preflight_ocr():
    from PIL import Image,ImageDraw
    from ..infrastructure.layout_ocr import read_rotations
    image=Image.new('RGB',(400,120),'white')
    ImageDraw.Draw(image).text((20,40),'Prueba OCR 123',fill='black')
    read_rotations(image,(0,))  # Comprueba que el motor puede ejecutarse; no mide precisión.


def main(root):
    parser=argparse.ArgumentParser(description='Procesa solicitudes de Google Forms en este computador.')
    parser.add_argument('--config',type=Path,default=root/'config/google_forms.local.json')
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--init-config',action='store_true',help='Guardar URL y clave privada de forma interactiva.')
    mode.add_argument('--check',action='store_true',help='Comprobar conexión y OCR sin tomar solicitudes.')
    mode.add_argument('--once',action='store_true',help='Tomar como máximo una solicitud y salir.')
    parser.add_argument('--output',type=Path,default=root/'runtime/google_forms')
    args=parser.parse_args()
    try:
        if args.init_config:
            if args.config.exists():raise ValueError('La configuración ya existe. Edítela directamente para cambiarla.')
            config={'script_url':input('URL /exec de Apps Script: ').strip(),
                    'secret':getpass.getpass('Clave WORKER_SECRET (no se muestra): ').strip(),
                    'poll_seconds':30,'timeout_seconds':180}
            validate_config(config)
            args.config.parent.mkdir(parents=True,exist_ok=True)
            atomic_write(args.config,json.dumps(config,indent=2).encode('utf8'))
            print('Configuración guardada. No comparta este archivo.');return 0
        config=json.loads(args.config.read_text(encoding='utf8'))
        bridge=FormsBridge(config)
        bridge.call('ping')
        preflight_ocr()
        if args.check:
            print('Conexión con Google y motor OCR local disponibles. No se procesaron solicitudes.');return 0
        print('Procesador activo. Mantenga el equipo encendido y sin suspensión. Ctrl+C para detener.',flush=True)
        while True:
            try:
                processed=process_one(bridge,args.output)
                if args.once:
                    if not processed:print('No hay solicitudes pendientes.')
                    return 0
            except (BridgeError,RuntimeError) as error:
                print(str(error),flush=True)
                if args.once:return 1
            time.sleep(config.get('poll_seconds',30))
    except KeyboardInterrupt:
        print('\nProcesador detenido. Una reserva interrumpida se recupera tras 30 minutos.');return 0
    except (OSError,ValueError,RuntimeError) as error:
        print(f'No se pudo iniciar: {error}');return 1
