import base64
from dataclasses import asdict
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.request import Request
from zipfile import ZipFile
import xml.etree.ElementTree as ET

from python_calamine import CalamineWorkbook
from auditoria.application.hybrid import HybridResult
from auditoria.application.forms_worker import process_one
from auditoria.application.results import RESULT_COLUMNS,split_hybrid_rows
from auditoria.infrastructure.hybrid_report import hybrid_report_xlsx
from auditoria.infrastructure.forms_bridge import FormsBridge,BridgeError,GoogleRedirect,validate_config


def result_fixture():
    def row(name,description):
        return dict(zip(RESULT_COLUMNS,(name,'0123456789012',3,'Precio',description)))
    return HybridResult([
        row('Producto A','Posible incoherencia: revista $10.000; Excel $12.000.'),
        row('Producto A','Revisión pendiente: no hay consenso.'),
        row('Producto por identificar','Posible incoherencia: ocultar'),
        row('Producto sin nombre','Revisión pendiente: ocultar'),
        row('=HYPERLINK("evil")','Posible incoherencia: texto literal'),
    ],20,52,88,12)


class FakeBridge:
    def __init__(self,fail_complete=False):
        self.actions=[];self.fail_complete=fail_complete;self.submitted=None
    def call(self,action,**kwargs):
        self.actions.append(action)
        if action=='claim':return {'job':{'id':'../../outside','lease':'lease'}}
        if action=='complete':
            self.submitted=kwargs
            if self.fail_complete:raise BridgeError('Respuesta perdida')
            return {'ok':True,'status':'REPORT_READY','report_url':'https://drive.google.com/file/d/test/view'}
        return {'ok':True}
    def download(self,job,role):return (b'excel','base.xlsx') if role=='excel' else (b'%PDF-1.7 test','revista.pdf')


class FormsIntegrationTests(unittest.TestCase):
    def test_report_two_tables_same_filter_and_literal_strings(self):
        data=hybrid_report_xlsx(result_fixture())
        book=CalamineWorkbook.from_filelike(BytesIO(data))
        self.assertEqual(book.sheet_names,['Incoherencias','Revisiones pendientes'])
        a=book.get_sheet_by_name('Incoherencias').to_python()
        b=book.get_sheet_by_name('Revisiones pendientes').to_python()
        self.assertEqual(a[4],list(RESULT_COLUMNS))
        self.assertEqual(a[5][1],'0123456789012')
        self.assertEqual(a[5][2],3)
        self.assertEqual(len(a)-5,2)
        self.assertEqual(len(b)-5,1)
        self.assertNotIn('Producto por identificar',str(a)+str(b))
        self.assertIn('12 páginas',str(a))
        with ZipFile(BytesIO(data)) as archive:
            for path in ('xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml'):
                root=ET.fromstring(archive.read(path))
                self.assertEqual(root.findall('.//{*}f'),[])

    def test_empty_report_does_not_certify_correctness(self):
        book=CalamineWorkbook.from_filelike(BytesIO(hybrid_report_xlsx(HybridResult([],2,0,0,2))))
        text=str(book.get_sheet_by_name('Incoherencias').to_python())
        self.assertIn('no certifica ausencia de errores',text)
        self.assertIn('Sin filas para mostrar',text)

    def test_worker_download_analyze_export_complete(self):
        bridge=FakeBridge()
        def analyze(excel,name,pdf,progress):
            self.assertEqual(excel,b'excel');self.assertEqual(name,'base.xlsx')
            progress(0,1);progress(1,1);return result_fixture()
        with TemporaryDirectory() as folder:
            self.assertTrue(process_one(bridge,folder,analyzer=analyze))
            reports=list(Path(folder).glob('*/informe.xlsx'))
            self.assertEqual(len(reports),1)
            self.assertEqual(reports[0].read_bytes(),base64.b64decode(bridge.submitted['data']))
            self.assertEqual(bridge.submitted['summary']['incoherences'],2)
            self.assertEqual(bridge.submitted['summary']['pending'],1)
            self.assertEqual(len(reports[0].parent.name),64)
        self.assertEqual(bridge.actions,['claim','heartbeat','heartbeat','complete'])

    def test_lost_upload_response_reuses_cache_without_repeating_ocr(self):
        with TemporaryDirectory() as folder:
            first=FakeBridge(fail_complete=True)
            with self.assertRaises(BridgeError):process_one(first,folder,analyzer=lambda *a,**kw:result_fixture())
            self.assertNotIn('fail',first.actions)
            second=FakeBridge()
            def forbidden(*a,**kw):raise AssertionError('No repetir OCR')
            self.assertTrue(process_one(second,folder,analyzer=forbidden))
            self.assertEqual(second.actions,['claim','heartbeat','complete'])

    def test_analysis_error_does_not_upload_success_report(self):
        bridge=FakeBridge()
        with TemporaryDirectory() as folder:
            with self.assertRaises(RuntimeError):process_one(bridge,folder,analyzer=lambda *a,**kw:(_ for _ in ()).throw(ValueError('PDF corrupto')))
        self.assertIn('fail',bridge.actions);self.assertNotIn('complete',bridge.actions)

    def test_old_extraction_cache_is_recomputed(self):
        import json
        with TemporaryDirectory() as folder:
            process_one(FakeBridge(),folder,analyzer=lambda *a,**kw:result_fixture())
            cache=next(Path(folder).glob('*/result.json'))
            data=json.loads(cache.read_text(encoding='utf8'))
            data.pop('extraction_version')
            cache.write_text(json.dumps(data),encoding='utf8')
            with patch('auditoria.application.forms_worker.generate_hybrid',return_value=result_fixture()) as analyzer:
                process_one(FakeBridge(),folder,analyzer=analyzer)
                self.assertEqual(analyzer.call_count,1)

    def test_empty_queue_does_not_create_files(self):
        bridge=FakeBridge()
        with patch.object(bridge,'call',return_value={'job':None}),TemporaryDirectory() as folder:
            self.assertFalse(process_one(bridge,folder))
            self.assertEqual(list(Path(folder).iterdir()),[])

    def test_configuration_requires_https_exec_and_secret(self):
        valid={'script_url':'https://script.google.com/macros/s/test/exec','secret':'a'*64}
        validate_config(valid)
        for url in ('http://script.google.com/macros/s/test/exec','https://evil.test/exec',valid['script_url']+'?secret=abc','https://script.google.com/macros/s/test/dev'):
            with self.assertRaises(ValueError):validate_config(dict(valid,script_url=url))
        with self.assertRaises(ValueError):validate_config(dict(valid,secret='short'))

    def test_redirect_only_google_content_service(self):
        redirect=GoogleRedirect()
        request=Request('https://script.google.com/macros/s/test/exec',data=b'secret')
        next_request=redirect.redirect_request(request,None,302,'',{},'https://script.googleusercontent.com/macros/echo?test=1')
        self.assertIsNone(next_request.data)
        with self.assertRaises(BridgeError):redirect.redirect_request(request,None,302,'',{},'https://evil.test/')

    def test_download_requires_exact_size_and_extension(self):
        bridge=FormsBridge({'script_url':'https://script.google.com/macros/s/test/exec','secret':'a'*64})
        job={'id':'test','lease':'token'}
        for value in ({'size':100,'data':base64.b64encode(b'123').decode(),'name':'file.pdf'},
                      {'size':3,'data':'???','name':'file.pdf'},
                      {'size':3,'data':base64.b64encode(b'123').decode(),'name':'file.exe'}):
            with patch.object(bridge,'call',return_value=value),self.assertRaises(BridgeError):bridge.download(job,'pdf')


if __name__=='__main__':unittest.main()
