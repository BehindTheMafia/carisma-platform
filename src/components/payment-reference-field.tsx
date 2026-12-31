import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BANCOS_PAGO, desglosarReferenciaPago, unirReferenciaPago, type BancoPago } from "@/lib/referencia-pago";

export function PaymentReferenceField({ value, onChange }: {
  value: string | null | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const { banco, numero } = desglosarReferenciaPago(value);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-banco`} className="text-xs text-muted-foreground">Banco / billetera (opcional)</Label>
        <Select value={banco} onValueChange={(value) => onChange(unirReferenciaPago(value === "sin_banco" ? "" : value as BancoPago, numero))}>
          <SelectTrigger id={`${id}-banco`} className="w-full"><SelectValue placeholder="Seleccionar banco" /></SelectTrigger>
          <SelectContent>
            {BANCOS_PAGO.map((opcion) => <SelectItem key={opcion} value={opcion}>{opcion}</SelectItem>)}
            <SelectItem value="sin_banco">Sin banco</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-numero`} className="text-xs text-muted-foreground">Referencia / N° de transacción</Label>
        <Input id={`${id}-numero`} type="text" value={numero} onChange={(e) => onChange(unirReferenciaPago(banco, e.target.value))} placeholder="N° de transacción" />
      </div>
    </div>
  );
}
