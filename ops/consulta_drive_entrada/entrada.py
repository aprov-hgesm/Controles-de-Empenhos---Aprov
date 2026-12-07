"""Importação interna. A camada W02 fornece identidade e arquivos autorizados."""
import hashlib
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from xml.etree import ElementTree as ET
from xml.parsers import expat

NS = "{http://www.portalfiscal.inf.br/nfe}"
MAX_BYTES = 2 * 1024 * 1024


class Invalido(ValueError):
    pass


def exigir(condicao, motivo="Formato fiscal incompatível"):
    if not condicao:
        raise Invalido(motivo)


def unico(no, caminho):
    filhos = no.findall("/".join(NS + nome for nome in caminho.split("/")))
    exigir(len(filhos) == 1)
    return filhos[0]


def campo(no, caminho, padrao=None):
    elemento = unico(no, caminho)
    valor = (elemento.text or "").strip()
    exigir(not len(elemento) and valor and (not padrao or re.fullmatch(padrao, valor)))
    return valor


def dv(base, pesos):
    resto = sum(int(n) * p for n, p in zip(base, pesos)) % 11
    return str(0 if resto < 2 else 11 - resto)


def cnpj(valor):
    exigir(len(set(valor)) > 1 and
           valor[12] == dv(valor[:12], [5,4,3,2,9,8,7,6,5,4,3,2]) and
           valor[13] == dv(valor[:13], [6,5,4,3,2,9,8,7,6,5,4,3,2]), "CNPJ inválido")
    return valor


def ler_xml(dados, destinatario):
    exigir(len(dados) <= MAX_BYTES, "Tamanho excedido")
    def proibir(*_):
        raise Invalido("DTD proibida")
    guarda = expat.ParserCreate()
    guarda.StartDoctypeDeclHandler = proibir
    try:
        guarda.Parse(dados, True)
        raiz = ET.fromstring(dados)
    except (ET.ParseError, expat.ExpatError, LookupError, ValueError) as erro:
        raise Invalido("XML inválido ou não permitido") from erro
    exigir(raiz.tag == NS + "nfeProc" and raiz.get("versao") == "4.00")
    nf = unico(raiz, "NFe/infNFe")
    protocolo = unico(raiz, "protNFe/infProt")
    chave = campo(protocolo, "chNFe", r"[0-9]{44}")
    exigir(nf.get("Id") == "NFe" + chave and nf.get("versao") == "4.00" and
           chave[-1] == dv(chave[:-1], [2 + i % 8 for i in reversed(range(43))]), "Chave inválida")
    exigir(campo(protocolo, "cStat") in ("100", "150"), "Sem autorização")
    numero_protocolo = campo(protocolo, "nProt", r"[0-9]{15}")
    emitente = cnpj(campo(nf, "emit/CNPJ", r"[0-9]{14}"))
    destino = cnpj(campo(nf, "dest/CNPJ", r"[0-9]{14}"))
    exigir(destino == destinatario, "Destinatário divergente")
    ide = unico(nf, "ide")
    numero = campo(ide, "nNF", r"[0-9]{1,9}")
    serie = campo(ide, "serie", r"[0-9]{1,3}")
    data = campo(ide, "dhEmi")
    try:
        instante = datetime.fromisoformat(data)
        exigir(instante.tzinfo is not None)
    except ValueError as erro:
        raise Invalido("Data inválida") from erro
    exigir(campo(ide, "mod") == "55" and campo(ide, "tpAmb") == campo(protocolo, "tpAmb"))
    esperada = (campo(ide, "cUF") + instante.strftime("%y%m") + emitente + "55" +
                serie.zfill(3) + numero.zfill(9) + campo(ide, "tpEmis") +
                campo(ide, "cNF") + campo(ide, "cDV"))
    exigir(chave == esperada, "Identificação divergente")
    itens = []
    for det in nf.findall(NS + "det"):
        prod = unico(det, "prod")
        item = {nome: campo(prod, nome) for nome in ("cProd", "xProd", "uCom")}
        for nome, casas in (("qCom", 4), ("vUnCom", 10), ("vProd", 2)):
            item[nome] = campo(prod, nome, rf"[0-9]{{1,15}}(?:\.[0-9]{{1,{casas}}})?")
        itens.append(item)
    exigir(itens)
    return dict(chave=chave, emitente=emitente, destinatario=destino, numero=numero, serie=serie,
                data=data, protocolo=numero_protocolo, itens=itens,
                total=campo(nf, "total/ICMSTot/vNF", r"[0-9]{1,13}\.[0-9]{2}"))


def sincronizar(config, identidade, entrada, banco):
    """config e identidade são do servidor. entrada() só enumera a pasta autorizada.
    O adaptador limita leitura a MAX_BYTES+1 por arquivo e atesta pares PDF por hash.
    """
    escopo = (config.get("workspace"), config.get("ug"))
    if (config.get("habilitado") is not True or not all(escopo) or not config.get("fundador")
            or (config["fundador"], *escopo) != identidade):
        raise PermissionError("Acesso negado")
    with closing(sqlite3.connect(banco, timeout=30)) as db:
        db.executescript("""
          CREATE TABLE IF NOT EXISTS fila(workspace TEXT, ug TEXT, chave TEXT, hash TEXT,
            estado TEXT, nota TEXT, PRIMARY KEY(workspace,ug,chave));
          CREATE TABLE IF NOT EXISTS evidencias(workspace TEXT, ug TEXT, origem TEXT, hash TEXT,
            chave TEXT, resultado TEXT, observado TEXT, PRIMARY KEY(workspace,ug,origem,hash,resultado));
        """)
        def registrar(arq, pdf=False):
            dados = arq["dados"]
            digest = hashlib.sha256(dados).hexdigest()
            chave = None
            with db:
                db.execute("BEGIN IMMEDIATE")
                try:
                    exigir(len(dados) <= MAX_BYTES, "Tamanho excedido")
                    if pdf:
                        exigir(dados.startswith(b"%PDF-"), "PDF inválido")
                        par = arq.get("xml_verificado")
                        exigir(par and db.execute("SELECT 1 FROM fila WHERE workspace=? AND ug=? AND chave=? AND hash=?",
                                                 (*escopo, *par)).fetchone(), "PDF sem XML verificado")
                        chave = par[0]
                        resultado = "PDF vinculado"
                    else:
                        nota = ler_xml(dados, config["destinatario"])
                        chave = nota["chave"]
                        db.execute("INSERT OR IGNORE INTO fila VALUES(?,?,?,?,?,?)",
                                   (*escopo, chave, digest, "recebida", json.dumps(nota, ensure_ascii=False)))
                        conflito = db.execute("UPDATE fila SET estado='revisão manual' WHERE workspace=? AND ug=? AND chave=? AND hash<>?",
                                              (*escopo, chave, digest)).rowcount
                        resultado = "Conflito de conteúdo" if conflito else "XML recebido"
                except Invalido as erro:
                    resultado = str(erro)
                db.execute("INSERT OR IGNORE INTO evidencias VALUES(?,?,?,?,?,?,?)",
                           (*escopo, arq["ref"], digest, chave, resultado, datetime.now(timezone.utc).isoformat()))
                return resultado
        # A segunda passagem permite parear o PDF mesmo quando ele chegou primeiro.
        resultados = []
        for pdf in (False, True):
            for arq in entrada():
                if (arq["tipo"] == "application/pdf") == pdf:
                    resultados.append(registrar(arq, pdf))
        return resultados
