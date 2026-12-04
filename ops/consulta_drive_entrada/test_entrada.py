import hashlib
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from entrada import MAX_BYTES, sincronizar

CONFIG = dict(habilitado=True, workspace="teste", ug="ug-teste", fundador="operador-sintetico",
              destinatario="22222222000191")
ATOR = ("operador-sintetico", "teste", "ug-teste")


def documento():
    from entrada import dv
    base = "4326011111111100019155001000000001100000001"
    chave = base + dv(base, [2 + i % 8 for i in reversed(range(43))])
    xml = f"""<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
      <NFe><infNFe Id="NFe{chave}" versao="4.00"><ide><cUF>43</cUF><dhEmi>2026-01-01T08:00:00-03:00</dhEmi>
      <mod>55</mod><serie>1</serie><nNF>1</nNF><tpEmis>1</tpEmis><tpAmb>2</tpAmb>
      <cNF>00000001</cNF><cDV>{chave[-1]}</cDV></ide><emit><CNPJ>11111111000191</CNPJ></emit>
      <dest><CNPJ>22222222000191</CNPJ></dest><det><prod><cProd>A</cProd><xProd>Item teste</xProd>
      <uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>2.5000000000</vUnCom><vProd>2.50</vProd></prod></det>
      <total><ICMSTot><vNF>2.50</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt>
      <chNFe>{chave}</chNFe><cStat>100</cStat><tpAmb>2</tpAmb><nProt>100000000000001</nProt>
      </infProt></protNFe></nfeProc>"""
    return chave, xml.encode()


class EntradaTest(unittest.TestCase):
    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.banco = Path(pasta.name) / "fila.sqlite"
        self.chave, self.xml = documento()

    def sync(self, arquivos):
        return sincronizar(CONFIG, ATOR, lambda: arquivos, self.banco)

    def arquivo(self, dados):
        return dict(ref="externo-sintetico", tipo="application/xml", dados=dados)

    def test_fluxo(self):
        arquivo = self.arquivo(self.xml)
        pdf = dict(ref="pdf-sintetico", tipo="application/pdf", dados=b"%PDF-1.4 simulado")
        self.assertEqual(self.sync([pdf]), ["PDF sem XML verificado"])
        pdf["xml_verificado"] = (self.chave, hashlib.sha256(self.xml).hexdigest())
        self.assertEqual(self.sync([pdf, arquivo]), ["XML recebido", "PDF vinculado"])
        with ThreadPoolExecutor(2) as executor:
            self.assertEqual(list(executor.map(self.sync, [[arquivo], [arquivo]])), [["XML recebido"]]*2)
        self.assertEqual(self.sync([self.arquivo(self.xml.replace(b"Item teste", b"Outro"))]), ["Conflito de conteúdo"])
        with sqlite3.connect(self.banco) as db:
            self.assertEqual(db.execute("SELECT estado FROM fila").fetchall(), [("revisão manual",)])
            self.assertEqual(db.execute("SELECT count(*) FROM evidencias").fetchone(), (4,))

    def test_invalidos(self):
        for dados in (b"<incompleto", b"<!DOCTYPE a><a/>", b"x"*(MAX_BYTES+1),
                      self.xml.replace(b"22222222000191", b"11111111000191"),
                      self.xml.replace(b">100<", b">999<"), self.xml.replace(b"<nNF>1", b"<nNF>3")):
            with self.subTest():
                self.assertNotEqual(self.sync([self.arquivo(dados)]), ["XML recebido"])
        with sqlite3.connect(self.banco) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM fila").fetchone(), (0,))

    def test_escopo_antes_da_leitura(self):
        for cfg, ator in ((dict(CONFIG, habilitado=False), ATOR), (CONFIG, ("outro", *ATOR[1:])),
                          (CONFIG, (*ATOR[:2], "outra"))):
            with self.assertRaises(PermissionError):
                sincronizar(cfg, ator, lambda: self.fail("leu a pasta"), self.banco)
        self.assertFalse(self.banco.exists())
