"""Regresión con OCR real del Excel de prueba 2; no conecta con Google.

Uso: python scripts/verify_hybrid_variant.py ruta/Base_Datos_Prueba_2.xlsx
Requiere PYTHONPATH=src y el OCR local configurado.
"""
import argparse
from pathlib import Path
from io import BytesIO
from python_calamine import CalamineWorkbook
from auditoria.application.hybrid import generate_hybrid
from auditoria.application.results import split_hybrid_rows
from auditoria.infrastructure.hybrid_report import hybrid_report_xlsx

ROOT=Path(__file__).resolve().parents[1]
EXPECTED={('7706263200098','Descuento'),('7706263200623','Descuento'),
          ('7707341203017','Precio'),('7707363630037','Precio'),
          ('7702027479496','Precio'),('7702027479496','Descuento'),
          ('7702026155148','Precio'),('7702026155148','Descuento')}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('excel',type=Path)
    args=parser.parse_args()
    result=generate_hybrid(args.excel.read_bytes(),args.excel.name,
        (ROOT/'data/Revista_Essentials.pdf').read_bytes(),pages=[8,12,15],
        progress=lambda i,n:print(f'OCR {i}/{n}',flush=True))
    differences,_=split_hybrid_rows(result.rows)
    found={(r['EAN'],r['Campo']) for r in differences}
    missing=EXPECTED-found
    report=hybrid_report_xlsx(result)
    book=CalamineWorkbook.from_filelike(BytesIO(report))
    assert book.sheet_names==['Incoherencias','Revisiones pendientes']
    target=ROOT/'tmp/Informe_Forms_prueba_2.xlsx'
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(report)
    assert not missing,f'Cambios sin consenso: {sorted(missing)}'
    print(f'8/8 cambios detectados. Informe local: {target}')

if __name__=='__main__':main()
