import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

let server;
let generadores;
const domParserOriginal = globalThis.DOMParser;

before(async () => {
  // Se omiten únicamente los iconos SVG: las tablas y el PDF usan los generadores reales.
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: { setAttribute() {} } };
    }
  };
  server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    envDir: false,
    logLevel: "error",
    cacheDir: "node_modules/.vite-pdf-tests",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    ssr: { noExternal: ["svg2pdf.js"] },
    plugins: [{
      name: "omitir-iconos-pdf-en-node",
      enforce: "pre",
      resolveId(id) {
        if (id === "svg2pdf.js") return "\0pdf-test-icons";
      },
      load(id) {
        if (id === "\0pdf-test-icons") return "export async function svg2pdf() {}";
      },
    }],
  });
  const { generatePDF } = await server.ssrLoadModule("/src/utils/pdfGenerator.ts");
  const { generateFacturaPreprinted } = await server.ssrLoadModule("/src/utils/pdfGeneratorPreprinted.ts");
  generadores = { normal: generatePDF, preimpreso: generateFacturaPreprinted };
});

after(async () => {
  if (domParserOriginal === undefined) delete globalThis.DOMParser;
  else globalThis.DOMParser = domParserOriginal;
  await server?.close();
});

const factura = {
  docType: "factura", facturaNum: "LOCAL-TEST", cliente: "Cliente de prueba",
  fechaDoc: "2026-12-31", dias: 3, precio: 100, moneda: "USD", sinFirma: true,
  hasOtrosServicios: false,
  choferDias: 0, choferPrecio: 0,
  viaticosDias: 0, viaticosPrecio: 0,
  hospedajeDias: 0, hospedajePrecio: 0,
};
const servicios = [
  ["chofer", "Servicio de Chofer"],
  ["viaticos", "Viáticos"],
  ["hospedaje", "Hospedaje"],
];
const diasHeredados = { choferDias: 3, viaticosDias: 3, hospedajeDias: 3 };
const textosPDF = (doc) => [...doc.output().matchAll(/^\((.*)\) Tj$/gm)].map((match) => match[1]);

for (const formato of ["normal", "preimpreso"]) {
  const generar = async (cambios = {}) => textosPDF(await generadores[formato]({ ...factura, ...cambios }));
  const sinServicios = (textos) => {
    for (const [, etiqueta] of servicios) assert.ok(!textos.includes(etiqueta), etiqueta);
  };

  test(`${formato}: una factura nueva no incluye servicios extra`, async () => {
    const textos = await generar();
    sinServicios(textos);
    assert.ok(textos.includes("Renta del Vehículo"));
    assert.ok(textos.includes("$300.00"));
  });

  test(`${formato}: desactivar extras oculta días, precios y nombres guardados`, async () => {
    const textos = await generar({
      ...diasHeredados, choferPrecio: 25, viaticosPrecio: 10, hospedajePrecio: 50,
      choferLabel: "CHOFER_LOCAL", viaticosLabel: "VIATICOS_LOCAL", hospedajeLabel: "HOSPEDAJE_LOCAL",
      viajeDias: 1, viajePrecio: 40, viajeOrigen: "ORIGEN_LOCAL", viajeDestino: "DESTINO_LOCAL",
    });
    sinServicios(textos);
    assert.ok(!textos.some((texto) => texto.includes("_LOCAL")));
    assert.ok(textos.includes("$300.00"));
    assert.ok(!textos.includes("$25.00"));
    assert.ok(!textos.includes("$40.00"));
  });

  test(`${formato}: abrir extras no convierte los días heredados en servicios elegidos`, async () => {
    sinServicios(await generar({ ...diasHeredados, hasOtrosServicios: true }));
  });

  for (const [servicio, etiqueta] of servicios) {
    test(`${formato}: añadir solo ${servicio} muestra ese servicio y suma su importe`, async () => {
      const textos = await generar({
        ...diasHeredados, hasOtrosServicios: true, [`${servicio}Dias`]: 1, [`${servicio}Precio`]: 25,
      });
      assert.ok(textos.includes(etiqueta));
      assert.ok(textos.includes("$325.00"));
      for (const [otro, otraEtiqueta] of servicios) {
        if (otro !== servicio) assert.ok(!textos.includes(otraEtiqueta), otraEtiqueta);
      }
    });
  }

  test(`${formato}: añadir solo un viaje no añade chofer, viáticos ni hospedaje`, async () => {
    const textos = await generar({
      ...diasHeredados, hasOtrosServicios: true,
      viajeDias: 1, viajePrecio: 40, viajeOrigen: "ORIGEN_LOCAL", viajeDestino: "DESTINO_LOCAL",
      viajeHoraInicio: "09:00", viajeHoraFin: "10:00",
    });
    sinServicios(textos);
    assert.ok(textos.some((texto) => texto.includes("ORIGEN_LOCAL")));
    assert.ok(textos.includes("$340.00"));
  });

  test(`${formato}: un nombre personalizado explícito permite incluir un servicio sin costo`, async () => {
    const textos = await generar({ hasOtrosServicios: true, choferDias: 1, choferLabel: "Chofer de cortesía" });
    assert.ok(textos.includes("Chofer de cortesía"));
    assert.ok(!textos.includes("Viáticos"));
    assert.ok(!textos.includes("Hospedaje"));
  });
}
