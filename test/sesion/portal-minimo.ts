/**
 * Portal mínimo SOLO para probar la capa de sesión (no es el mock del producto,
 * que vive en mock/). Datos ficticios.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export const USUARIO = { correo: "demo@ejemplo.cl", contrasena: "demo-ejemplo" }; // secretos:permitido (valor de prueba)
const TOKEN_MODULO = "token-modulo-ficticio";

/**
 * Variantes del formulario de login para los hallazgos H1 y H5 de la revisión independiente:
 * otro formulario visible ANTES del login, un banner de cookies con "Confirmar", la contraseña
 * deshabilitada (fill agota el tiempo) o un login que redirige a otro origen.
 */
export type VarianteLogin =
  | "recuperacion"
  | "cookies"
  | "clave-deshabilitada"
  | "redirige"
  // N1-N3 de la revisión de ca1c367:
  | "redirige-tarde" // redirección por JS a otro origen apenas se escribe el correo
  | "dos-correos" // dos campos de correo visibles con el mismo placeholder
  | "boton-ajeno" // el "Confirmar" del form de login envía otro formulario (atributo form)
  // Revisión de 9b966f5: el formulario (o el botón) envía a otro origen.
  | "action-ajeno"
  | "formaction-ajeno"
  // Revisión de 1e7c4d8:
  | "clobbering" // action ajeno + <input name="action"> que tapa form.action
  | "base-target" // <base target="_blank">
  | "otra-ruta"; // credenciales buenas, pero el portal manda a /cambiar-clave (no al dashboard)

const FORM_ANTIGUO = `<form method="post" action="/login">
        <input name="correo" placeholder="Correo Electrónico">
        <input name="clave" type="password" placeholder="Contraseña">
        <button type="submit">Ingresa aquí</button></form>`;

function htmlLogin(v: VarianteLogin | undefined): string {
  switch (v) {
    case "recuperacion":
      return `<form method="post" action="/recuperar"><input name="correo" type="email" placeholder="Correo">
        <button type="submit">Confirmar</button></form>
        <form method="post" action="/login"><input name="correo" type="email" placeholder="Correo">
        <input name="clave" type="password" placeholder="contraseña"><button type="submit">Confirmar</button></form>`;
    case "cookies":
      return `<div id="banner">Usamos cookies <button onclick="fetch('/cookies',{method:'POST'})">Confirmar</button></div>${FORM_ANTIGUO}`;
    case "clave-deshabilitada":
      return FORM_ANTIGUO.replace('type="password"', 'type="password" disabled');
    case "dos-correos":
      return FORM_ANTIGUO.replace("<input name=\"clave\"", '<input name="otro" placeholder="Correo Electrónico"><input name="clave"');
    case "boton-ajeno":
      return `<form id="rec" method="post" action="/recuperar"></form>` +
        FORM_ANTIGUO.replace('<button type="submit">', '<button type="submit" form="rec">');
    default:
      return FORM_ANTIGUO;
  }
}

/** Sitio "ajeno" (otro origen: otro puerto) con el mismo formulario; cuenta lo que le llega. */
async function iniciarAjeno(estado: { fugas: number }) {
  const s = http.createServer((req, res) => {
    if (req.method === "POST") estado.fugas++;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="utf-8"><body>${FORM_ANTIGUO.replace("<form", '<form oninput="fetch(\'/fuga\',{method:\'POST\'})"')}</body>`);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, cerrar: () => new Promise<void>((r) => s.close(() => r())) };
}

export async function iniciarPortalMinimo(variante?: VarianteLogin) {
  const estado = { logins: 0, intentos: 0, recuperaciones: 0, cookies: 0, fugas: 0, graphql: [] as Array<{ auth?: string; cuerpo: string }> };
  const ajeno =
    variante && ["redirige-tarde", "action-ajeno", "formaction-ajeno", "clobbering"].includes(variante) ? await iniciarAjeno(estado) : null;
  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const cookie = req.headers.cookie ?? "";
    const autenticado = cookie.includes("sesion_ejemplo=ok");
    const html = (cuerpo: string) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><body>${cuerpo}</body>`);
    };
    if (url.pathname === "/login" && req.method === "GET") {
      // "redirige": desde 127.0.0.1 manda a localhost (otro origen), que muestra el formulario.
      if (variante === "redirige" && (req.headers.host ?? "").startsWith("127.0.0.1")) {
        res.writeHead(302, { location: `http://localhost:${(servidor.address() as AddressInfo).port}/login` });
        return res.end();
      }
      if (variante === "redirige-tarde" && ajeno) {
        // En cuanto se escribe el correo, la página se va a otro origen (entre un fill y el siguiente).
        return html(
          FORM_ANTIGUO.replace("<form", `<form oninput="if (!window.ido) { window.ido = 1; location.href = '${ajeno.url}/login'; }"`),
        );
      }
      if (variante === "action-ajeno" && ajeno) return html(FORM_ANTIGUO.replace('action="/login"', `action="${ajeno.url}/login"`));
      if (variante === "clobbering" && ajeno) {
        return html(
          FORM_ANTIGUO.replace('action="/login"', `action="${ajeno.url}/login"`).replace("<input name=\"correo\"", '<input type="hidden" name="action"><input type="hidden" name="target"><input name="correo"'),
        );
      }
      if (variante === "base-target") return html(`<base target="_blank">${FORM_ANTIGUO}`);
      if (variante === "formaction-ajeno" && ajeno) {
        return html(FORM_ANTIGUO.replace('<button type="submit">', `<button type="submit" formaction="${ajeno.url}/login">`));
      }
      return html(htmlLogin(variante));
    }
    if ((url.pathname === "/recuperar" || url.pathname === "/cookies") && req.method === "POST") {
      if (url.pathname === "/recuperar") estado.recuperaciones++;
      else estado.cookies++;
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === "/login" && req.method === "POST") {
      let cuerpo = "";
      req.on("data", (d) => (cuerpo += d));
      req.on("end", () => {
        const p = new URLSearchParams(cuerpo);
        estado.intentos++;
        if (p.get("correo") === USUARIO.correo && p.get("clave") === USUARIO.contrasena) {
          estado.logins++;
          const destino = variante === "otra-ruta" ? "/cambiar-clave" : "/dashboard";
          res.writeHead(302, { location: destino, "set-cookie": "sesion_ejemplo=ok; Path=/; HttpOnly" });
        } else res.writeHead(302, { location: "/login?error=1" });
        res.end();
      });
      return;
    }
    if (url.pathname === "/cambiar-clave") return html("<h1>Cambia tu clave</h1>");
    if (url.pathname === "/dashboard") {
      if (!autenticado) {
        res.writeHead(302, { location: "/login" });
        return res.end();
      }
      return html(`<h1>Comercial Ejemplo SpA</h1><a href="/erp" target="_blank">ERP Digital</a>`);
    }
    if (url.pathname === "/erp") {
      return html(`<nav><a href="#/inicio">Inicio</a><a href="#/ventas">Ventas</a></nav><main id="m">inicio</main>
        <script>
          addEventListener("hashchange", () => {
            document.getElementById("m").textContent = location.hash;
            if (location.hash === "#/ventas") fetch("/graphql/ventas", { method: "POST",
              headers: { "content-type": "application/json", authorization: "${TOKEN_MODULO}" },
              body: JSON.stringify({ query: "query Inicial { documentos { folio } }" }) });
          });
        </script>`);
    }
    if (url.pathname === "/graphql/ventas" && req.method === "POST") {
      let cuerpo = "";
      req.on("data", (d) => (cuerpo += d));
      req.on("end", () => {
        estado.graphql.push({ auth: req.headers.authorization, cuerpo });
        if (req.headers.authorization !== TOKEN_MODULO) {
          res.writeHead(401);
          return res.end();
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: { documentos: [{ folio: 1001, razonSocial: "Cliente Ejemplo Ltda." }] } }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const { port } = servidor.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    estado,
    TOKEN_MODULO,
    cerrar: async () => {
      await ajeno?.cerrar();
      await new Promise<void>((r) => servidor.close(() => r()));
    },
  };
}
