import { useEffect, useState } from "react";
import { hoyEnManagua } from "@/lib/horario-renta";

export function useHoyManagua() {
  const [hoy, setHoy] = useState(hoyEnManagua);
  useEffect(() => {
    const actualizar = () => setHoy(hoyEnManagua());
    const timer = window.setInterval(actualizar, 60_000);
    window.addEventListener("focus", actualizar);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", actualizar);
    };
  }, []);
  return hoy;
}
