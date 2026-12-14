import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, Trash2, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export type FotoCedula = { path: string; name: string };
const bucket = "cedulas-clientes";
const maxFiles = 3;
const maxInputSize = 15 * 1024 * 1024;
const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

async function optimizarImagen(file: File): Promise<Blob> {
  if (!allowedTypes.includes(file.type) || file.size > maxInputSize) {
    throw new Error("Elegí una imagen JPG, PNG o WebP de hasta 15 MB.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo procesar la imagen.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.8));
    if (!output || output.type !== "image/webp" || output.size > 2 * 1024 * 1024) {
      throw new Error("La imagen optimizada supera 2 MB. Probá con otra fotografía.");
    }
    return output;
  } finally {
    bitmap.close();
  }
}

export async function subirFotosCedula(clienteId: string, files: File[]): Promise<FotoCedula[]> {
  const nuevos: FotoCedula[] = [];
  try {
    for (const file of files) {
      const blob = await optimizarImagen(file);
      const path = `${clienteId}/${crypto.randomUUID()}.webp`;
      const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: "image/webp" });
      if (error) throw error;
      nuevos.push({ path, name: file.name });
    }
    return nuevos;
  } catch (error) {
    if (nuevos.length) await supabase.storage.from(bucket).remove(nuevos.map((f) => f.path));
    throw error;
  }
}

export async function limpiarFotosCedula(fotos: FotoCedula[]) {
  if (fotos.length) await supabase.storage.from(bucket).remove(fotos.map((f) => f.path));
}

export function CedulaFotosPendientes({ files, onChange, disabled = false }: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  function agregar(filesToAdd: FileList | null) {
    if (!filesToAdd?.length) return;
    const selected = Array.from(filesToAdd);
    if (files.length + selected.length > maxFiles) {
      toast.error(`Solo se permiten ${maxFiles} fotos de cédula por cliente.`);
    } else if (selected.some((file) => !allowedTypes.includes(file.type) || file.size > maxInputSize)) {
      toast.error("Elegí imágenes JPG, PNG o WebP de hasta 15 MB.");
    } else {
      onChange([...files, ...selected]);
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <div className="rounded-xl border border-border/60 p-4 space-y-3 md:col-span-2">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider">Fotos de la cédula</h3>
        <p className="text-xs text-muted-foreground">Hasta {maxFiles} imágenes privadas. Se guardarán junto con el cliente.</p>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {files.map((file, index) => (
          <div key={`${file.name}-${index}`} className="relative min-w-0 rounded-lg border overflow-hidden">
            {previews[index] && <img src={previews[index]} alt={`Vista previa de ${file.name}`} className="w-full h-24 object-cover" />}
            <p className="truncate px-1.5 py-1 text-[10px]">{file.name}</p>
            <Button type="button" variant="destructive" size="icon" className="absolute top-1 right-1 size-6"
              aria-label={`Quitar ${file.name}`} disabled={disabled} onClick={() => onChange(files.filter((_, i) => i !== index))}>
              <Trash2 className="size-3" />
            </Button>
          </div>
        ))}
        {files.length < maxFiles && (
          <button type="button" className="h-24 rounded-lg border border-dashed flex flex-col items-center justify-center text-xs text-muted-foreground hover:border-gold"
            disabled={disabled} onClick={() => fileInput.current?.click()}>
            <ImagePlus className="size-5" /> Subir imagen
          </button>
        )}
      </div>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only"
        disabled={disabled} onChange={(e) => agregar(e.target.files)} />
    </div>
  );
}

export function CedulaFotos({ clienteId, disabled = false }: { clienteId: string; disabled?: boolean }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const { data: fotos = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["cedula-fotos", clienteId],
    queryFn: async () => {
      const { data, error } = await supabase.from("clientes").select("cedula_fotos").eq("id", clienteId).single();
      if (error) throw error;
      const fotos = (Array.isArray(data.cedula_fotos) ? data.cedula_fotos : []) as FotoCedula[];
      return Promise.all(fotos.map(async (foto) => {
        const { data: signed, error: signError } = await supabase.storage.from(bucket).createSignedUrl(foto.path, 3600);
        if (signError) throw signError;
        return { ...foto, url: signed.signedUrl };
      }));
    },
    staleTime: 30 * 60 * 1000,
  });

  const eliminar = useMutation({
    mutationFn: async (foto: FotoCedula) => {
      const remaining = fotos.filter((f) => f.path !== foto.path).map(({ path, name }) => ({ path, name }));
      const { error } = await supabase.from("clientes").update({ cedula_fotos: remaining }).eq("id", clienteId);
      if (error) throw error;
      const { error: storageError } = await supabase.storage.from(bucket).remove([foto.path]);
      if (storageError) throw storageError;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cedula-fotos", clienteId] });
      toast.success("Imagen eliminada");
    },
    onError: (error: Error) => {
      queryClient.invalidateQueries({ queryKey: ["cedula-fotos", clienteId] });
      toast.error(error.message);
    },
  });

  async function agregar(files: FileList | null) {
    if (!files?.length) return;
    if (files.length > maxFiles - fotos.length) {
      toast.error(`Solo se permiten ${maxFiles} fotos de cédula por cliente.`);
      return;
    }
    setSubiendo(true);
    try {
      const nuevos = await subirFotosCedula(clienteId, Array.from(files));
      const { error } = await supabase.from("clientes")
        .update({ cedula_fotos: [...fotos.map(({ path, name }) => ({ path, name })), ...nuevos] })
        .eq("id", clienteId);
      if (error) {
        await limpiarFotosCedula(nuevos);
        throw error;
      }
      queryClient.invalidateQueries({ queryKey: ["cedula-fotos", clienteId] });
      toast.success("Fotos de cédula guardadas");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudieron guardar las imágenes");
    } finally {
      setSubiendo(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="rounded-xl border border-border/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider">Fotos de la cédula</h3>
          <p className="text-xs text-muted-foreground">Privadas · máximo {maxFiles} imágenes · se comprimen antes de subir</p>
        </div>
        <span className="text-xs text-muted-foreground">{fotos.length}/{maxFiles}</span>
      </div>
      {isError ? (
        <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
          No se pudieron cargar las imágenes.
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>Reintentar</Button>
        </div>
      ) : isLoading ? <Loader2 className="size-4 animate-spin" /> : (
        <div className="grid grid-cols-3 gap-2">
          {fotos.map((foto) => (
            <div key={foto.path} className="relative min-w-0 rounded-lg border overflow-hidden">
              <a href={foto.url} target="_blank" rel="noreferrer" aria-label={`Ver ${foto.name}`}>
                <img src={foto.url} alt={foto.name} className="w-full h-24 object-cover" />
                <ExternalLink className="absolute bottom-7 right-1 size-4 text-white drop-shadow" />
              </a>
              <p className="truncate px-1.5 py-1 text-[10px]">{foto.name}</p>
              <Button type="button" variant="destructive" size="icon" className="absolute top-1 right-1 size-6"
                aria-label={`Eliminar ${foto.name}`} disabled={disabled || eliminar.isPending || subiendo} onClick={() => eliminar.mutate(foto)}>
                <Trash2 className="size-3" />
              </Button>
            </div>
          ))}
          {fotos.length < maxFiles && (
            <button type="button" className="h-24 rounded-lg border border-dashed flex flex-col items-center justify-center text-xs text-muted-foreground hover:border-gold"
              disabled={disabled || subiendo || eliminar.isPending} onClick={() => fileInput.current?.click()}>
              {subiendo ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
              Agregar
            </button>
          )}
        </div>
      )}
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={disabled}
        onChange={(e) => void agregar(e.target.files)} />
    </div>
  );
}
