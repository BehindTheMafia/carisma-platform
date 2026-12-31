import { supabase } from "@/integrations/supabase/client";
import type { Cumpleanero } from "./cumpleanos";

export async function fetchCumpleanerosMes(mes: string): Promise<Cumpleanero[]> {
  const clientes: Cumpleanero[] = [];
  // PostgREST limita cada respuesta; el resumen incluye el mes completo.
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.rpc("clientes_cumpleanos_mes", { p_mes: `${mes}-01` })
      .range(offset, offset + 499);
    if (error) throw error;
    clientes.push(...(data ?? []));
    if (!data || data.length < 500) return clientes;
  }
}

export async function fetchAvisosCumpleanos(hoy: string) {
  const { error: syncError } = await supabase.rpc("sync_recordatorios_cumpleanos");
  if (syncError) throw syncError;
  const { data, count, error } = await supabase.from("recordatorios")
    .select("id, mensaje, fecha_evento", { count: "exact" })
    .eq("tipo", "cumpleanos")
    .eq("enviado", false)
    .lte("fecha_programada", hoy)
    .gte("fecha_evento", hoy)
    .order("fecha_evento")
    .order("id")
    .limit(5);
  if (error) throw error;
  return { avisos: data ?? [], total: count ?? 0 };
}
