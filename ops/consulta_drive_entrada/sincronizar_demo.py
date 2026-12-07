"""Sincroniza uma pasta local de homologação usando apenas a identidade sintética."""
import argparse
import json
from pathlib import Path

from entrada import MAX_BYTES, sincronizar


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pasta", type=Path)
    parser.add_argument("fila", type=Path)
    args = parser.parse_args()
    def arquivos():
        for arquivo in sorted(args.pasta.iterdir()):
            if arquivo.is_symlink() or not arquivo.is_file():
                continue
            tipo = {".xml": "application/xml", ".pdf": "application/pdf"}.get(arquivo.suffix.lower())
            if tipo:
                with arquivo.open("rb") as stream:
                    yield dict(ref=arquivo.name, tipo=tipo, dados=stream.read(MAX_BYTES + 1))
    config = dict(habilitado=True, fundador="demo", workspace="demo", ug="demo",
                  destinatario="22222222000191")
    print(json.dumps(sincronizar(config, ("demo", "demo", "demo"), arquivos, args.fila), ensure_ascii=False))


if __name__ == "__main__":
    main()
