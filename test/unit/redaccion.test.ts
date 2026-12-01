import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import { URL_OMITIDA, crearLogger, redactar, redactarTexto, redactarUrl, redactarUrlEstricta } from "../../src/nucleo/redaccion.js";

function loggerCapturado() {
  let texto = "";
  const destino = new Writable({
    write(chunk, _enc, cb) {
      texto += chunk.toString();
      cb();
    },
  });
  return { log: crearLogger({ destino, nivel: "debug" }), leer: () => texto };
}

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmF0dXJhLWZhbHNh"; // secretos:permitido (valor de prueba)

describe("redacción de logs", () => {
  it("no deja pasar contraseñas por clave ni en texto", () => {
    const { log, leer } = loggerCapturado();
    log.info("login con password=Secreto123 y pass: otraClave", {
      password: "Secreto123", // secretos:permitido (valor de prueba)
      contrasena: "Secreto123", // secretos:permitido (valor de prueba)
      DEFONTANA_PASS: "Secreto123",
      anidado: { pass: "Secreto123" },
    });
    const t = leer();
    expect(t).not.toContain("Secreto123");
    expect(t).not.toContain("otraClave");
    expect(t).toContain("[REDACTADO]");
  });

  it("redacta cookies, Authorization, Bearer y JWT", () => {
    const { log, leer } = loggerCapturado();
    log.debug("headers", {
      headers: {
        authorization: `Bearer ${JWT}`,
        cookie: "sesion=abc123secreta; otra=xyz789",
        "set-cookie": "sesion=abc123secreta; HttpOnly",
        "x-api-key": "llave-api-secreta",
      },
    });
    log.info(`request con Authorization: Bearer tok_SECRETO_42 y cookie: sesion=abc123secreta; path=/`);
    log.info(`token suelto ${JWT} en el texto`);
    log.error("fallo", { error: new Error(`401 con token=tok_SECRETO_42`) });
    const t = leer();
    for (const secreto of ["abc123secreta", "xyz789", "llave-api-secreta", "tok_SECRETO_42", JWT, "c2lnbmF0dXJhLWZhbHNh"]) {
      expect(t).not.toContain(secreto);
    }
    expect(t).toContain("[JWT]");
  });

  it("redacta RUT con y sin puntos, con DV numérico o K", () => {
    const casos = ["11.111.111-1", "11111111-1", "22.222.222-K", "7.654.321-k", "7654321-0", "12.345.6785"];
    for (const rut of casos) {
      const r = redactarTexto(`cliente ${rut} pendiente`);
      expect(r, rut).not.toContain(rut);
      expect(r).toContain("**.***.***-*");
    }
    const { log, leer } = loggerCapturado();
    log.info("filtro aplicado", { rut: "11.111.111-1", lista: ["22222222-2"] });
    expect(leer()).not.toMatch(/\d{7,8}-[\dkK]|\d{1,2}\.\d{3}\.\d{3}/);
  });

  it("no confunde fechas ni montos con RUT", () => {
    expect(redactarTexto("fecha 2026-09-15 monto 1.500.000")).toBe("fecha 2026-09-15 monto 1.500.000");
  });

  it("enmascara correos y limpia URLs", () => {
    expect(redactarTexto("usuario demo@ejemplo.cl")).toBe("usuario d***@ejemplo.cl");
    expect(redactarUrl("https://erp.ejemplo.cl/empresa/123456789012/informe?rut=11111111-1#x")).toBe(
      "https://erp.ejemplo.cl/empresa/:id/informe",
    );
    expect(redactarTexto("ver https://erp.ejemplo.cl/a/9999999/b?token=abc")).toBe("ver https://erp.ejemplo.cl/a/:id/b");
  });

  it("redacta tokens de confirmación y objetos anidados", () => {
    const r = redactar({ datos: [{ texto: "cf_abc123.firmaXYZ" }], token: "x" }) as Record<string, unknown>;
    expect(JSON.stringify(r)).not.toContain("firmaXYZ");
    expect(r.token).toBe("[REDACTADO]");
  });

  it("escribe en el destino indicado (stderr por defecto), nunca en stdout", () => {
    const escrituras: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((c: string) => {
      escrituras.push(String(c));
      return true;
    }) as typeof process.stdout.write;
    const errOriginal = process.stderr.write.bind(process.stderr);
    let enStderr = "";
    process.stderr.write = ((c: string) => {
      enStderr += String(c);
      return true;
    }) as typeof process.stderr.write;
    try {
      crearLogger().info("hola");
    } finally {
      process.stdout.write = original;
      process.stderr.write = errOriginal;
    }
    expect(escrituras).toHaveLength(0);
    expect(enStderr).toContain("hola");
  });
});

describe("redactarUrlEstricta (archivo de forma de --debug)", () => {
  it.each([
    // RUT en el path (con dígitos y guion); "api", "cliente" y "documentos" no están en la lista blanca
    ["https://portal.defontana.com/api/cliente/76123456-7/documentos", "https://portal.defontana.com/:id/:id/:id/:id"],
    // Correo en el path; "usuarios" y "perfil" tampoco están en la lista blanca
    ["https://portal.defontana.com/usuarios/juan.perez@ejemplo.cl/perfil", "https://portal.defontana.com/:id/:id/:id"],
    // Nombre con mayúsculas (y codificado); "clientes" y "ficha" tampoco
    ["https://portal.defontana.com/clientes/Ferreteria%20Ejemplo/ficha", "https://portal.defontana.com/:id/:id/:id"],
    ["https://portal.defontana.com/clientes/Juan/ficha", "https://portal.defontana.com/:id/:id/:id"],
    // Segmento conocido (lista blanca) se conserva
    ["https://portal.defontana.com/graphql/ventas", "https://portal.defontana.com/graphql/ventas"],
    // Folios, versiones y cualquier dígito; "v1" y "folio" tampoco están en la lista blanca
    ["https://portal.defontana.com/v1/folio/1234", "https://portal.defontana.com/:id/:id/:id"],
    ["http://127.0.0.1:4321/sistema/balance.asp?x=1#y", "http://127.0.0.1:4321/sistema/balance.asp"],
    // Usuario/clave en la URL nunca salen; segmento desconocido (aunque corto) es :id
    ["https://u:p@portal.defontana.com/a", "https://portal.defontana.com/:id"],
    [`https://portal.defontana.com/${"a".repeat(42)}`, "https://portal.defontana.com/:id"],
  ])("%s → %s", (url, esperado) => {
    expect(redactarUrlEstricta(url)).toBe(esperado);
  });

  it.each(["/sistema/balance.asp?rut=76123456-7", "sistema/x", "", "javascript:alert(1)", "file:///etc/passwd"])(
    "no absoluta http(s) (%s) → <url>",
    (url) => {
      expect(redactarUrlEstricta(url)).toBe(URL_OMITIDA);
    },
  );

  describe("lista blanca de segmentos", () => {
    it("etapa 1: los módulos del mock de inventario pasan solo exactos; cualquier variante con datos es :id", () => {
      for (const m of ["inventario-cl", "inventario-bodegas", "oc", "appsync"]) {
        expect(redactarUrlEstricta(`http://127.0.0.1:4321/graphql/${m}`)).toBe(`http://127.0.0.1:4321/graphql/${m}`);
      }
      // Intentos de colar un dato pegado a un segmento permitido (dígitos, RUT, mayúsculas,
      // codificación, prefijo/sufijo, unicode parecido): todos se reducen a :id.
      for (const malo of [
        "oc-11111111-1",
        "inventario-cl-cliente",
        "OC",
        "oc%2F76123456",
        "ocx",
        "xoc",
        "inventario-cl.",
        "\u043eс", // "ос" en cirílico, parecido a "oc"
        "appsync@ejemplo.cl",
      ]) {
        expect(redactarUrlEstricta(`https://x.defontana.com/graphql/${malo}`), malo).toBe("https://*.defontana.com/graphql/:id");
      }
    });

    it("segmento desconocido en minúsculas (sin dígitos) → :id", () => {
      expect(redactarUrlEstricta("https://portal.defontana.com/reportes/x")).toBe(
        "https://portal.defontana.com/:id/:id",
      );
    });

    it("segmento con punto que no es un informe conocido → :id", () => {
      expect(redactarUrlEstricta("https://portal.defontana.com/sistema/nuevo.asp")).toBe(
        "https://portal.defontana.com/sistema/:id",
      );
    });

    it("segmento conocido (graphql/ventas, balance.asp) se conserva intacto", () => {
      expect(redactarUrlEstricta("https://portal.defontana.com/graphql/compras")).toBe(
        "https://portal.defontana.com/graphql/compras",
      );
      expect(redactarUrlEstricta("https://portal.defontana.com/sistema/libros.asp")).toBe(
        "https://portal.defontana.com/sistema/libros.asp",
      );
    });
  });

  describe("redacción del host", () => {
    it("host permitido (portal real) queda intacto", () => {
      expect(redactarUrlEstricta("https://portal.defontana.com/login")).toBe("https://portal.defontana.com/login");
    });

    it("host del mock (127.0.0.1 / localhost) queda intacto", () => {
      expect(redactarUrlEstricta("http://127.0.0.1:5173/dashboard")).toBe("http://127.0.0.1:5173/dashboard");
      expect(redactarUrlEstricta("http://localhost:5173/dashboard")).toBe("http://localhost:5173/dashboard");
    });

    it("subdominio por cliente del dominio conocido → *.<dominio>", () => {
      expect(redactarUrlEstricta("https://cliente-x.portal.defontana.com/login")).toBe(
        "https://*.defontana.com/login",
      );
    });

    it("host completamente desconocido → <host>", () => {
      expect(redactarUrlEstricta("https://evil-ejemplo.io/login")).toBe("https://<host>/login");
    });
  });
});
