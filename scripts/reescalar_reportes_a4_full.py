"""
Reescalador Vectorial (y unificador de sub-lotes) a Hoja Completa A4 Landscape
para Reportes_faltantes_2.

Detecta el marco institucional negro (.report-border) en cada página y reescala
vectorialmente su contenido (con proporción preservada 1:1 y márgenes mínimos
uniformes) para ocupar prácticamente toda la hoja A4 apaisada (841.92 x 594.96 pt).

Uso:
  python reescalar_reportes_a4_full.py <ruta_pdf>
  python reescalar_reportes_a4_full.py --merge <salida.pdf> <chunk1.pdf> <chunk2.pdf> ...
  python reescalar_reportes_a4_full.py --dir <carpeta>
"""

import os
import sys
import time
import pymupdf

DEFAULT_TARGET_DIR = r"C:\LNCZ\proyecto-catastro-2026\Reportes_faltantes_2"

A4_WIDTH_PT = 841.92   # 297 mm
A4_HEIGHT_PT = 594.96  # 210 mm
MARGIN_PT = 11.34      # 4 mm margen limpio uniforme

TARGET_BOX = pymupdf.Rect(
    MARGIN_PT,
    MARGIN_PT,
    A4_WIDTH_PT - MARGIN_PT,
    A4_HEIGHT_PT - MARGIN_PT,
)


def get_report_frame(page: pymupdf.Page):
    """Detecta el rectángulo exterior negro del marco institucional del reporte."""
    drawings = page.get_drawings()
    candidates = []
    for d in drawings:
        rect = d.get("rect")
        if not rect:
            continue
        is_black = d.get("color") == (0, 0, 0) or d.get("fill") == (0, 0, 0)
        if is_black and rect.width > 350 and rect.height > 250:
            if rect.width < page.rect.width - 5:
                candidates.append(rect)
    if not candidates:
        return None
    candidates.sort(key=lambda r: r.width * r.height, reverse=True)
    return candidates[0]


def fit_rect_centered(src_rect: pymupdf.Rect, target_box: pymupdf.Rect) -> pymupdf.Rect:
    """Calcula rectángulo destino centrado ocupando el máximo ancho/alto sin deformar."""
    sw = max(1e-3, src_rect.width)
    sh = max(1e-3, src_rect.height)
    scale = min(target_box.width / sw, target_box.height / sh)
    tw = sw * scale
    th = sh * scale
    x0 = target_box.x0 + (target_box.width - tw) / 2.0
    y0 = target_box.y0 + (target_box.height - th) / 2.0
    return pymupdf.Rect(x0, y0, x0 + tw, y0 + th)


def _append_rescaled_pages(src_doc: pymupdf.Document, new_doc: pymupdf.Document):
    scaled_count = 0
    blank_count = 0
    direct_count = 0
    for pno in range(len(src_doc)):
        src_page = src_doc[pno]
        frame = get_report_frame(src_page)
        new_page = new_doc.new_page(width=A4_WIDTH_PT, height=A4_HEIGHT_PT)

        if frame is not None:
            clip_rect = pymupdf.Rect(
                max(src_page.rect.x0, frame.x0 - 1.5),
                max(src_page.rect.y0, frame.y0 - 1.5),
                min(src_page.rect.x1, frame.x1 + 1.5),
                min(src_page.rect.y1, frame.y1 + 1.5),
            )
            dest_rect = fit_rect_centered(clip_rect, TARGET_BOX)
            new_page.show_pdf_page(dest_rect, src_doc, pno, clip=clip_rect)
            scaled_count += 1
        else:
            txt = src_page.get_text().strip()
            if txt:
                new_page.show_pdf_page(TARGET_BOX, src_doc, pno)
                direct_count += 1
            else:
                blank_count += 1
    return scaled_count, blank_count, direct_count


def merge_and_rescale(out_pdf: str, chunk_paths):
    tmp_path = out_pdf + ".tmp.pdf"
    new_doc = pymupdf.open()
    total_scaled = total_blank = total_direct = total_pages = 0

    for cpath in chunk_paths:
        src_doc = pymupdf.open(cpath)
        total_pages += len(src_doc)
        sc, bl, dr = _append_rescaled_pages(src_doc, new_doc)
        total_scaled += sc
        total_blank += bl
        total_direct += dr
        src_doc.close()

    new_doc.save(tmp_path, deflate=True, garbage=3)
    new_doc.close()
    os.replace(tmp_path, out_pdf)

    size_mb = os.path.getsize(out_pdf) / (1024 * 1024)
    print(
        f"[A4-FULL] {os.path.basename(out_pdf)} | {total_pages} págs "
        f"({total_scaled} hoja completa, {total_blank} dúplex, {total_direct} directas) -> {size_mb:.2f} MB",
        flush=True,
    )


def process_pdf(pdf_path: str):
    tmp_path = pdf_path + ".tmp.pdf"
    src_doc = pymupdf.open(pdf_path)
    total_pages = len(src_doc)
    new_doc = pymupdf.open()
    sc, bl, dr = _append_rescaled_pages(src_doc, new_doc)
    src_doc.close()
    new_doc.save(tmp_path, deflate=True, garbage=3)
    new_doc.close()
    os.replace(tmp_path, pdf_path)

    size_mb = os.path.getsize(pdf_path) / (1024 * 1024)
    print(
        f"[A4-FULL] {os.path.basename(pdf_path)} | {total_pages} págs "
        f"({sc} hoja completa, {bl} dúplex, {dr} directas) -> {size_mb:.2f} MB",
        flush=True,
    )


def main():
    args = sys.argv[1:]
    if len(args) >= 3 and args[0] == "--merge":
        merge_and_rescale(args[1], args[2:])
        return

    if args and os.path.isfile(args[0]):
        process_pdf(args[0])
        return

    target_dir = DEFAULT_TARGET_DIR
    if args and args[0] == "--dir" and len(args) > 1:
        target_dir = args[1]

    if not os.path.exists(target_dir):
        print(f"[ERROR] No existe carpeta: {target_dir}")
        sys.exit(1)

    pdfs = sorted(
        f for f in os.listdir(target_dir)
        if f.lower().endswith(".pdf") and not f.endswith(".tmp.pdf")
    )
    t0 = time.time()
    for idx, fname in enumerate(pdfs, 1):
        print(f"[{idx}/{len(pdfs)}] ", end="", flush=True)
        process_pdf(os.path.join(target_dir, fname))
    print(f"[OK] Reescalado completado en {time.time() - t0:.2f}s")


if __name__ == "__main__":
    main()
