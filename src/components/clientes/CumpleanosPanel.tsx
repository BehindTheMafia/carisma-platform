import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cake, ClipboardCopy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useHoyManagua } from "@/hooks/use-hoy-managua";
import { mostrarFechaCumpleanos, nombreMesCumpleanos, resumenCumpleanosMes } from "@/lib/cumpleanos";
import { fetchCumpleanerosMes } from "@/lib/cumpleanos-query";

export function CumpleanosPanel() {
  const hoy = useHoyManagua();
  const mesId = useId();
  const [mesElegido, setMesElegido] = useState<string | null>(null);
  const mes = mesElegido ?? hoy.slice(0, 7);
  const { data: clientes = [], isPending, isError, refetch } = useQuery({
    queryKey: ["customers", "cumpleanos", mes],
    queryFn: () => fetchCumpleanerosMes(mes),
    staleTime: 60_000,
  });

  const copiarResumen = async () => {
    try {
      await navigator.clipboard.writeText(resumenCumpleanosMes(clientes, mes));
      toast.success("Resumen interno copiado");
    } catch {
      toast.error("No se pudo copiar el resumen");
    }
  };

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base"><Cake className="size-5 text-gold" /> Cumpleañeros del mes</CardTitle>
          <p className="text-sm text-muted-foreground">Consulta el mes completo para preparar promociones o descuentos personalizados.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-end gap-2">
          <div>
            <Label htmlFor={mesId} className="mb-1 block text-xs">Mes</Label>
            <Input id={mesId} type="month" value={mes} onChange={(e) => {
              if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) && !e.target.value.startsWith("0000")) setMesElegido(e.target.value);
            }} className="w-44" />
          </div>
          <Button variant="outline" onClick={() => setMesElegido(null)}>Este mes</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isPending ? (
          <div role="status" className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Cargando cumpleaños…</div>
        ) : isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <span>No se pudieron cargar los cumpleaños.</span>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>Reintentar</Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Aviso para el equipo de TM RENT A CAR: </span>
              {clientes.length ? `${clientes.length} cliente(s) cumplen años en ${nombreMesCumpleanos(mes)}.` : `No hay cumpleaños registrados en ${nombreMesCumpleanos(mes)}.`}
            </p>
            {clientes.length > 0 && (
              <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
                {clientes.map((cliente) => (
                  <li key={cliente.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">{cliente.nombre}</p>
                      {cliente.whatsapp || cliente.telefono ? <p className="text-xs text-muted-foreground">Contacto: {cliente.whatsapp || cliente.telefono}</p> : null}
                    </div>
                    <div className="text-right text-sm">
                      <p className="font-medium">{mostrarFechaCumpleanos(cliente.fecha_cumpleanos)}</p>
                      {cliente.fecha_cumpleanos === hoy ? <p className="text-xs text-gold">¡Cumple años hoy!</p> : cliente.fecha_cumpleanos < hoy ? <p className="text-xs text-muted-foreground">Ya pasó</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Los avisos de cada cliente aparecen 7 días antes en Recordatorios y en la campana.</p>
              <Button variant="outline" size="sm" onClick={copiarResumen} disabled={!clientes.length}><ClipboardCopy className="size-4" /> Copiar resumen interno</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
