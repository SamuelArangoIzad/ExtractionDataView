"""Informe de Forms: exactamente dos hojas con los filtros del frontend."""
from io import BytesIO
from xlsxwriter import Workbook
from ..application.results import RESULT_COLUMNS, split_hybrid_rows


def hybrid_report_xlsx(result):
    output=BytesIO()
    with Workbook(output, {'in_memory':True,'strings_to_formulas':False,'strings_to_urls':False}) as book:
        book.set_properties({'title':'Auditoría híbrida de revista', 'comments':'Lecturas OCR candidatas; no modifica los archivos de origen.'})
        title=book.add_format({'bold':True,'font_size':15,'font_color':'#17354B'})
        note=book.add_format({'text_wrap':True,'valign':'top'})
        header=book.add_format({'bold':True,'bg_color':'#17354B','font_color':'white','text_wrap':True})
        groups=zip(('Incoherencias','Revisiones pendientes'),split_hybrid_rows(result.rows))
        for name,rows in groups:
            sheet=book.add_worksheet(name)
            sheet.merge_range('A1:E1',name,title)
            summary=(f'{result.pages} páginas · {result.agreed_fields} campos con acuerdo. '
                     f'{result.incomplete_pages} páginas sin campos confirmados o con lectura incompleta. '
                     'Se ocultan productos sin identificar. Un informe vacío no certifica ausencia de errores. '
                     'Marca y vigencia tienen cobertura limitada; revise las lecturas antes de corregir Excel.')
            sheet.merge_range('A2:E3',summary,note)
            sheet.set_row(1,32);sheet.set_row(2,32)
            sheet.set_column(0,0,42);sheet.set_column(1,1,21);sheet.set_column(2,2,10)
            sheet.set_column(3,3,25);sheet.set_column(4,4,95)
            sheet.write_row(4,0,RESULT_COLUMNS,header);sheet.set_row(4,32)
            for index,row in enumerate(rows,5):
                sheet.set_row(index,60)
                for column,key in enumerate(RESULT_COLUMNS):
                    value=row.get(key)
                    if key=='Página' and isinstance(value,int):sheet.write_number(index,column,value,note)
                    else:sheet.write_string(index,column,'' if value is None else str(value),note)
            if rows:sheet.autofilter(4,0,4+len(rows),4)
            else:sheet.write_string(5,0,'Sin filas para mostrar entre los productos identificados.',note)
            sheet.freeze_panes(5,0)
            sheet.set_landscape();sheet.fit_to_pages(1,0);sheet.repeat_rows(4)
    return output.getvalue()
