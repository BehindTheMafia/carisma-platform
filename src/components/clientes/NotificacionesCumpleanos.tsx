import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Cake } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useHoyManagua } from "@/hooks/use-hoy-managua";
import { fetchAvisosCumpleanos } from "@/lib/cumpleanos-query";

export function NotificacionesCumpleanos() {
  const hoy = useHoyManagua();
  const { data, isError, isPending } = useQuery({
    queryKey: ["recordatorios", "cumpleanos", hoy],
    queryFn: () => fetchAvisosCumpleanos(hoy),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const total = data?.total ?? 0;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={total ? `${total} recordatorio(s) de cumpleaños pendientes` : "Recordatorios de cumpleaños"}>
          <Bell className="size-5" />
          {total > 0 && <span className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-semibold text-black">{total > 99 ? "99+" : total}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuLabel className="flex items-center gap-2"><Cake className="size-4 text-gold" /> Cumpleaños próximos</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {isPending ? <p className="p-3 text-sm text-muted-foreground">Cargando avisos…</p> : isError ? <p className="p-3 text-sm text-muted-foreground">No se pudieron cargar los avisos.</p> : !total ? <p className="p-3 text-sm text-muted-foreground">No hay avisos de cumpleaños pendientes para los próximos 7 días.</p> : (
          <div className="max-h-72 overflow-y-auto">
            {data?.avisos.map((aviso) => (
              <DropdownMenuItem key={aviso.id} asChild className="items-start py-3">
                <Link to="/recordatorios" className="whitespace-normal text-sm leading-relaxed">{aviso.mensaje.split("\n")[0]}</Link>
              </DropdownMenuItem>
            ))}
          </div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/recordatorios" className="font-medium">{total > 5 ? `Ver los ${total} avisos y el mes completo` : "Ver recordatorios y cumpleañeros del mes"}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
