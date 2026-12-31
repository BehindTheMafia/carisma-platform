import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Loader2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Dibuja el PDF sin depender del visor PDF instalado en el navegador. */
export function PdfCanvasPreview({ url, title = "Vista previa del PDF" }: { url: string; title?: string }) {
  const [intento, setIntento] = useState(0);
  return <PdfCanvasDocument key={`${url}:${intento}`} url={url} title={title} onRetry={() => setIntento((n) => n + 1)} />;
}

function PdfCanvasDocument({ url, title, onRetry }: { url: string; title: string; onRetry: () => void }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pagina, setPagina] = useState(1);
  const [ancho, setAncho] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [dibujando, setDibujando] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelado = false;
    let tarea: PDFDocumentLoadingTask | undefined;
    const controller = new AbortController();
    void (async () => {
      try {
        // La versión legacy incluye compatibilidad para navegadores Android antiguos.
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelado) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url,
        ).toString();
        const respuesta = await fetch(url, { signal: controller.signal });
        if (!respuesta.ok) throw new Error("No se pudo cargar el PDF");
        const data = await respuesta.arrayBuffer();
        if (cancelado) return;
        tarea = pdfjs.getDocument({ data, useSystemFonts: true });
        const documento = await tarea.promise;
        if (!cancelado) setPdf(documento);
      } catch {
        if (!cancelado) { setError(true); setDibujando(false); }
      }
    })();
    return () => {
      cancelado = true;
      controller.abort();
      void tarea?.destroy().catch(() => {});
    };
  }, [url]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const medir = () => setAncho(Math.max(0, viewport.clientWidth - 24));
    medir();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(medir);
      observer.observe(viewport);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);

  useEffect(() => {
    if (!pdf || !ancho) return;
    let cancelado = false;
    let tarea: RenderTask | undefined;
    setDibujando(true);
    setError(false);
    void (async () => {
      try {
        const page = await pdf.getPage(pagina);
        if (cancelado) return;
        const base = page.getViewport({ scale: 1 });
        const escala = (ancho / base.width) * (zoom / 100);
        const visible = page.getViewport({ scale: escala });
        // Limita el consumo de memoria en tabletas y pantallas de alta densidad.
        const densidad = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (visible.width * visible.height)));
        const viewport = page.getViewport({ scale: escala * densidad });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.style.width = `${visible.width}px`;
        canvas.style.height = `${visible.height}px`;
        canvas.style.display = "block";
        canvas.style.margin = "0 auto";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${title}, página ${pagina} de ${pdf.numPages}`);
        tarea = page.render({ canvas, viewport });
        await tarea.promise;
        if (cancelado) return;
        pageRef.current?.replaceChildren(canvas);
        if (viewportRef.current) viewportRef.current.scrollTop = 0;
        setDibujando(false);
      } catch {
        if (!cancelado) { setError(true); setDibujando(false); }
      }
    })();
    return () => { cancelado = true; tarea?.cancel(); };
  }, [pdf, pagina, ancho, zoom, title]);

  return (
    <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/50">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Página anterior" disabled={!pdf || pagina <= 1} onClick={() => setPagina((n) => n - 1)}><ChevronLeft className="size-4" /></Button>
          <span aria-live="polite" className="text-xs tabular-nums">Página {pagina} de {pdf?.numPages ?? "…"}</span>
          <Button type="button" variant="ghost" size="icon" aria-label="Página siguiente" disabled={!pdf || pagina >= pdf.numPages} onClick={() => setPagina((n) => n + 1)}><ChevronRight className="size-4" /></Button>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Reducir zoom" disabled={zoom <= 50} onClick={() => setZoom((n) => n - 25)}><Minus className="size-4" /></Button>
          <Button type="button" variant="ghost" size="sm" aria-label="Ajustar al ancho" onClick={() => setZoom(100)}>{zoom}%</Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Aumentar zoom" disabled={zoom >= 200} onClick={() => setZoom((n) => n + 25)}><Plus className="size-4" /></Button>
        </div>
      </div>
      <div ref={viewportRef} className="relative min-h-0 min-w-0 flex-1 overflow-auto p-3" aria-busy={dibujando}>
        {dibujando && <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="size-5 animate-spin" /> Cargando vista previa…</div>}
        {error && <div role="alert" className="space-y-3 py-12 text-center text-sm"><p>No se pudo mostrar la vista previa. Puedes reintentar o descargar el PDF.</p><Button type="button" variant="outline" onClick={onRetry}>Reintentar</Button></div>}
        <div ref={pageRef} hidden={dibujando || error} />
      </div>
    </section>
  );
}
