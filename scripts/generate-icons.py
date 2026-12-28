#!/usr/bin/env python3
"""Icone Sar Scan = logo exata (src/components/sar-logo.tsx)."""
import struct, zlib
from pathlib import Path

def _png_rgba(caminho, tamanho, pixel):
    """Escreve PNG RGBA só com stdlib (sem Pillow no Termux)."""
    linhas = bytearray()
    for y in range(tamanho):
        linhas.append(0)
        for x in range(tamanho):
            linhas += bytes(pixel(x, y))
    def chunk(tipo, dados):
        c = struct.pack(">I", len(dados)) + tipo + dados
        return c + struct.pack(">I", zlib.crc32(tipo + dados) & 0xffffffff)
    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", tamanho, tamanho,
                                        8, 6, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(bytes(linhas), 9))
           + chunk(b"IEND", b""))
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_bytes(png)


def gerar_icone_png(caminho, tamanho, escala, fundo_branco, redondo=False):
    """Logo atual exata (sar-logo.tsx): X verde limão partido, diagonais
    19-81, largura 20, corte y44/56, gradiente #C8FF45->#AEFF00->#8BE000,
    fundo #0E1600. PNG legacy é o que o gestor de ficheiros mostra no APK;
    tem de ser igual ao adaptive instalado (nunca o azul antigo)."""
    import math
    paradas = [(0.0, (0xC8, 0xFF, 0x45)), (0.55, (0xAE, 0xFF, 0x00)),
               (1.0, (0x8B, 0xE0, 0x00))]
    def cor(t):
        for (t0, c0), (t1, c1) in zip(paradas, paradas[1:]):
            if t <= t1:
                f = (t - t0) / (t1 - t0)
                return tuple(round(a + (b - a) * f) for a, b in zip(c0, c1))
        return paradas[-1][1]
    comp = 62 * math.sqrt(2)  # comprimento de cada diagonal (unid. logo)
    def pixel(px, py):
        # coordenadas no espaço do logo (0-100), centradas
        lx = 50 + (px + 0.5 - tamanho / 2) / (tamanho * escala) * 100
        ly = 50 + (py + 0.5 - tamanho / 2) / (tamanho * escala) * 100
        aa = 100 / (tamanho * escala)  # 1 pixel em unidades do logo
        cob = 0.0
        for sinal in (1, -1):  # diagonais y=x e x+y=100, topes retos (butt)
            u = ((lx - 19) + sinal * (ly - (19 if sinal > 0 else 81))) / math.sqrt(2)
            v = ((ly - (19 if sinal > 0 else 81)) - sinal * (lx - 19)) / math.sqrt(2)
            d = max(abs(v) - 10, -u, u - comp)
            cob = max(cob, min(1.0, max(0.0, 0.5 - d / aa)))
        corte = min(1.0, max(0.0, 0.5 + (44 - ly) / aa),
                    ) if ly < 50 else min(1.0, max(0.0, 0.5 + (ly - 56) / aa))
        cob *= corte
        if redondo:
            dist = math.hypot(px + 0.5 - tamanho / 2, py + 0.5 - tamanho / 2)
            mascara = min(1.0, max(0.0, tamanho / 2 - dist + 0.5))
        else:
            mascara = 1.0
        if fundo_branco:
            r, g, b = cor(min(1.0, max(0.0, (lx / 100 + 1 - ly / 100) / 2)))
            return (round(0x0E + (r - 0x0E) * cob),
                    round(0x16 + (g - 0x16) * cob),
                    round(0x00 + (b - 0x00) * cob), round(255 * mascara))
        r, g, b = cor(min(1.0, max(0.0, (lx / 100 + 1 - ly / 100) / 2)))
        return (r, g, b, round(255 * cob * mascara))
    _png_rgba(caminho, tamanho, pixel)



if __name__ == "__main__":
    # Gera TODOS os icones da mesma fonte: Android adaptive foreground +
    # legacy quadrado/redondo (gestor de ficheiros/APK), PWA em
    # brand-assets.ts (base64) e favicon.ico. Mesma cor em todo o lado.
    import base64, re, tempfile
    R = Path(__file__).resolve().parent.parent
    res = R / "android/app/src/main/res"
    for nome, f in {"mdpi":1,"hdpi":1.5,"xhdpi":2,"xxhdpi":3,"xxxhdpi":4}.items():
        gerar_icone_png(res/f"drawable-{nome}/ic_launcher_foreground.png", round(108*f), 0.62, False)
        gerar_icone_png(res/f"mipmap-{nome}/ic_launcher.png", round(48*f), 0.72, True)
        gerar_icone_png(res/f"mipmap-{nome}/ic_launcher_round.png", round(48*f), 0.62, True, True)
    with tempfile.TemporaryDirectory() as td:
        td = Path(td); novos = {}
        for chave, tam, esc in [("assets/icon-192-lima-v3.png",192,0.72),
                                ("assets/icon-512-lima-v3.png",512,0.72),
                                ("assets/icon-maskable-512-lima-v3.png",512,0.55),
                                ("assets/apple-touch-icon-lima-v3.png",180,0.72)]:
            gerar_icone_png(td/"i.png", tam, esc, True)
            novos[chave] = base64.b64encode((td/"i.png").read_bytes()).decode()
        # favicon.ico tambem em base64 (binario nao vai no envio Git texto)
        entradas = []
        for tam in (16, 32, 48, 64, 128, 256):
            gerar_icone_png(td/"f.png", tam, 0.72, True)
            entradas.append((tam, (td/"f.png").read_bytes()))
        cab = struct.pack("<HHH", 0, 1, len(entradas)); offset = 6 + 16*len(entradas)
        corpo = b""
        for tam, dados in entradas:
            cab += struct.pack("<BBBBHHII", tam % 256, tam % 256, 0, 0, 1, 32,
                               len(dados), offset); offset += len(dados); corpo += dados
        novos["favicon-lima-v3.ico"] = base64.b64encode(cab + corpo).decode()
        ba = R/"src/lib/brand-assets.ts"; txt = ba.read_text()
        if '"favicon-lima-v3.ico":' not in txt:
            txt = txt.replace('  "assets/apple-touch-icon-lima-v3.png":',
                              '  "favicon-lima-v3.ico": "",\n  "assets/apple-touch-icon-lima-v3.png":', 1)
        for chave, b64 in novos.items():
            txt, n = re.subn(r'("'+re.escape(chave)+r'":\s*")[A-Za-z0-9+/=]*(")',
                             r'\g<1>'+b64+r'\g<2>', txt)
            assert n == 1, chave
        ba.write_text(txt)
    print("Icones gerados: adaptive+legacy+PWA+favicon, X verde limao/#0E1600.")
