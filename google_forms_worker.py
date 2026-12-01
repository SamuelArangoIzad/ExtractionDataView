"""Ejecute desde cualquier carpeta: python google_forms_worker.py --help."""
import sys
from pathlib import Path

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/'src'))
from auditoria.application.forms_worker import main

if __name__=='__main__':raise SystemExit(main(ROOT))
