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
    """Logo atual exata (sar-logo.tsx): X azul partido, diagonais
    19-81, largura 20, corte y44/56, gradiente #6FBCEB->#63B3E6->#4E9BDD.
    PNG (não vetor: o vetor com clip-path+gradiente falhava no Samsung
    e aparecia o ícone genérico branco)."""
    import math
    paradas = [(0.0, (0x6F, 0xBC, 0xEB)), (0.55, (0x63, 0xB3, 0xE6)),
               (1.0, (0x4E, 0x9B, 0xDD))]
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
            return (round(255 + (r - 255) * cob),
                    round(255 + (g - 255) * cob),
                    round(255 + (b - 255) * cob), round(255 * mascara))
        r, g, b = cor(min(1.0, max(0.0, (lx / 100 + 1 - ly / 100) / 2)))
        return (r, g, b, round(255 * cob * mascara))
    _png_rgba(caminho, tamanho, pixel)



if __name__ == "__main__":
    # Gera PNGs (Android legacy/adaptativo + PWA) a partir da logo exata.
    # Os vetores no repo sao a fonte; PNG e gerado no build/Termux.
    from pathlib import Path
    R = Path(__file__).resolve().parent.parent
    res = R / "android/app/src/main/res"; pub = R / "public/assets"
    for nome, f in {"mdpi":1,"hdpi":1.5,"xhdpi":2,"xxhdpi":3,"xxxhdpi":4}.items():
        gerar_icone_png(res/f"drawable-{nome}/ic_launcher_foreground.png", round(108*f), 0.62, False)
        gerar_icone_png(res/f"mipmap-{nome}/ic_launcher.png", round(48*f), 0.72, True)
        gerar_icone_png(res/f"mipmap-{nome}/ic_launcher_round.png", round(48*f), 0.62, True, True)
    gerar_icone_png(pub/"icon-192.png",192,0.72,True)
    gerar_icone_png(pub/"icon-512.png",512,0.72,True)
    gerar_icone_png(pub/"icon-maskable-512.png",512,0.55,True)
    gerar_icone_png(pub/"apple-touch-icon.png",180,0.72,True)
    print("Icones PNG gerados da logo Sar Scan exata.")
