"""Cliente HTTPS saliente. No abre puertos ni comparte localhost."""
import base64
import json
import re
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.parse import urlsplit
from urllib.error import URLError

MAX_FILE_BYTES=20*1024*1024
MAX_RESPONSE_BYTES=30*1024*1024


class BridgeError(RuntimeError):pass


class GoogleRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        target=urlsplit(newurl)
        if target.scheme!='https' or target.hostname not in ('script.google.com','script.googleusercontent.com'):
            raise BridgeError('Redirección no permitida. Revise el acceso de la implementación de Apps Script.')
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def validate_config(config):
    url=config.get('script_url','')
    if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec',url):
        raise ValueError('Use la URL HTTPS de implementación de Apps Script terminada en /exec.')
    secret=config.get('secret','')
    if not isinstance(secret,str) or len(secret)<32 or secret.startswith('REEMPLAZAR'):
        raise ValueError('Configure la clave privada generada por Apps Script (32 caracteres o más).')
    for name,default,low,high in [('poll_seconds',30,15,3600),('timeout_seconds',180,10,300)]:
        value=config.get(name,default)
        if not isinstance(value,int) or isinstance(value,bool) or not low<=value<=high:
            raise ValueError(f'{name} debe estar entre {low} y {high}.')
    return config


class FormsBridge:
    def __init__(self,config):
        self.config=validate_config(config)
        self.opener=build_opener(GoogleRedirect())

    def call(self,action,**payload):
        data=json.dumps(dict(payload,action=action,secret=self.config['secret'])).encode('utf8')
        request=Request(self.config['script_url'],data=data,headers={'Content-Type':'application/json'},method='POST')
        try:
            with self.opener.open(request,timeout=self.config.get('timeout_seconds',180)) as response:
                raw=response.read(MAX_RESPONSE_BYTES+1)
            if len(raw)>MAX_RESPONSE_BYTES:raise BridgeError('Respuesta demasiado grande.')
            result=json.loads(raw)
        except BridgeError:raise
        except (URLError,OSError,ValueError) as error:
            # No mostrar URLs de redirección, cuerpo ni clave en logs.
            raise BridgeError('No se pudo conectar con Google o la respuesta no es JSON. Revise red, URL /exec y permisos.') from error
        if not isinstance(result,dict) or result.get('ok') is not True:
            code=result.get('error','INVALID_RESPONSE') if isinstance(result,dict) else 'INVALID_RESPONSE'
            raise BridgeError(f'Google rechazó la operación ({str(code)[:80]}).')
        return result

    def download(self,job,role):
        result=self.call('download',job_id=job['id'],lease=job['lease'],role=role)
        try:
            size=result['size']
            if not isinstance(size,int) or not 0<size<=MAX_FILE_BYTES:raise ValueError()
            data=base64.b64decode(result['data'],validate=True)
            if len(data)!=size:raise ValueError()
            name=result['name']
            if not isinstance(name,str) or not name.lower().endswith('.xlsx' if role=='excel' else '.pdf'):raise ValueError()
        except (KeyError,TypeError,ValueError) as error:raise BridgeError('Archivo recibido inválido o superior a 20 MiB.') from error
        return data,name
