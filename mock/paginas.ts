/**
 * HTML del Defontana SIMULADO: login, dashboard y la SPA del ERP.
 * Estilo plano (sin logos ni colores de Defontana), con el banner de datos
 * ficticios en todas las páginas.
 */
import { empresa } from "./fixtures.js";

export function banner(): string {
  const e = empresa();
  return `DATOS FICTICIOS — modo demo · ${e.razonSocial} · ${e.rut}`;
}

const ESTILO = `
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; background: #fafafa; color: #222; }
  .banner { background: #222; color: #fff; padding: 6px 16px; font-weight: 600; letter-spacing: .02em; }
  .caja { max-width: 960px; margin: 24px auto; padding: 0 16px; }
  form, .tarjeta { background: #fff; border: 1px solid #ccc; padding: 16px; max-width: 360px; }
  input, button { display: block; width: 100%; margin: 8px 0; padding: 8px; font: inherit; }
  button { cursor: pointer; background: #fff; border: 1px solid #222; }
  .tarjeta { display: inline-block; text-decoration: none; color: inherit; font-size: 18px; }
  .error { color: #a00; }
  .erp { display: flex; min-height: calc(100vh - 32px); }
  nav { width: 200px; background: #fff; border-right: 1px solid #ccc; padding: 12px; }
  nav ul { list-style: none; margin: 0; padding: 0; }
  nav li { margin: 4px 0; }
  nav li ul { padding-left: 12px; }
  nav a { color: #222; }
  main { flex: 1; padding: 16px; }
  table { border-collapse: collapse; background: #fff; }
  th, td { border: 1px solid #ccc; padding: 4px 8px; text-align: left; }
  td.n { text-align: right; }
`;

function pagina(titulo: string, cuerpo: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo} (simulado)</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${ESTILO}</style></head>
<body><div class="banner">${banner()}</div>${cuerpo}</body></html>`;
}

export function paginaLogin(error: boolean): string {
  return pagina(
    "Ingreso",
    `<div class="caja"><h1>Ingreso (simulado)</h1>
<form method="post" action="/login">
  ${error ? '<p class="error">Correo o contraseña incorrectos.</p>' : ""}
  <label>Dirección de correo electrónico <input name="correo" type="email" placeholder="Correo" autocomplete="off"></label>
  <label>Contraseña <input name="clave" type="password" placeholder="contraseña" autocomplete="off"></label>
  <button type="button">¿Olvidaste tu contraseña?</button>
  <button type="submit" disabled>Confirmar</button>
</form></div>
<script>
  // Como el portal real (2026-11): "Confirmar" se habilita cuando hay correo y contraseña.
  const f = document.querySelector("form"), b = f.querySelector("button[type=submit]");
  f.addEventListener("input", () => { b.disabled = !(f.correo.value && f.clave.value); });
</script>`,
  );
}

export interface OpcionesDashboard {
  /**
   * Por defecto (`"pestana"`), la tarjeta abre `/erp#/inicio` en una pestaña
   * nueva (como hoy). Con `"iframe"` (ciclo 7, P3, variante b) la tarjeta
   * abre, también en una pestaña nueva, `/erp-shell`: una página
   * "envoltorio" sin menú propio, que a su vez monta el ERP real (con su
   * menú) dentro de un iframe. Sigue siendo pestaña nueva a propósito (eso ya
   * lo prueba la variante "a"): lo único que cambia en esta variante es que
   * el menú no está en el marco principal de esa pestaña, sino en su iframe.
   * Con `"colapsado"` (ciclo 8, P3) la tarjeta también abre `/erp#/inicio` en
   * una pestaña nueva (igual que `"pestana"`), pero esa pantalla renderiza el
   * menú real escondido tras un botón "hamburguesa" (ver `paginaErp`): simula
   * un menú colapsado que la búsqueda genérica de siempre no ve hasta que se
   * hace clic. Con `"angular"` (ciclo 9, P4) la tarjeta también abre
   * `/erp#/inicio` en una pestaña nueva, pero el menú imita la estructura
   * real de la cuarta corrida (`app-sidenav › app-vertical-menu`, enlaces
   * dentro de `span`, grupos plegados con `aria-expanded`) y usa etiquetas
   * que NO son las de `PANTALLAS_CONOCIDAS` (ver `paginaErp`).
   */
  modoApertura?: "pestana" | "iframe" | "colapsado" | "angular";
}

export function paginaDashboard(opciones: OpcionesDashboard = {}): string {
  const destino = opciones.modoApertura === "iframe" ? "/erp-shell" : "/erp#/inicio";
  return pagina(
    "Inicio",
    `<div class="caja"><h1>${empresa().razonSocial}</h1><a class="tarjeta" href="${destino}" target="_blank">ERP Digital</a></div>`,
  );
}

/**
 * Página "envoltorio" de la variante (b) del ciclo 7, P3: sin menú propio,
 * solo un iframe con el ERP real adentro (mismo origen, así que el iframe
 * hereda la cookie de sesión y el servidor resuelve el token igual que
 * siempre). Simula una app real que, tras "entrar al ERP", deja a la persona
 * en una página distinta de la que de verdad tiene el menú.
 */
export function paginaErpShell(): string {
  return pagina(
    "ERP Digital",
    `<div class="caja"><p>Cargando el ERP…</p>
<iframe id="marco-erp" title="ERP Digital" src="/erp#/inicio" style="width:100%;height:640px;border:1px solid #ccc;background:#fff"></iframe></div>`,
  );
}

export interface OpcionesErp {
  /** Token de Mis Informes (JWT ficticio con `company`) que la pantalla manda a su API. */
  tokenInformes?: string;
  /**
   * Nombre de operación (y campo) que usa la pantalla Ventas › Documentos al
   * abrirse, para el e2e del ciclo 6 que prueba que la acción captura también
   * los nombres reales hipotéticos (ver `coordinacion/ciclo6-navegacion.md`
   * §4 y `mock/graphql.ts`). Por defecto `"getDocumentos"` (el de siempre,
   * por `/graphql/ventas`); con otro nombre, la pantalla pide por
   * `/appsync/ventas` en vez de `/graphql/ventas` (simula que el real no usa
   * una ruta REST por módulo — ver §3), para que el e2e pruebe de verdad el
   * ensanche del filtro por nombre de operación, no el de la URL.
   */
  operacionVentas?: string;
  /**
   * Ciclo 8, P3: si es `true`, el menú real queda escondido (`style="display:none"`) tras un botón
   * visible con `role="button"` y el texto "Menú" (una de `PALABRAS_SONDEO`), que al hacer clic lo
   * muestra. Simula un menú colapsado que `primerMarcoConMenu` no ve hasta que se hace clic.
   */
  menuColapsado?: boolean;
  /**
   * Ciclo 9, P4: si es `true`, el menú se renderiza con la estructura Angular real
   * (`app-sidenav › app-vertical-menu`, enlaces con el texto dentro de un `<span>`, grupos
   * plegados con `aria-expanded`) y con etiquetas que NO son las de `PANTALLAS_CONOCIDAS` (p. ej.
   * "Saldos y Movimientos" en vez de "Balance"): prueba que el buscador tolerante encuentra la
   * pantalla igual, sin depender del texto exacto. Mutuamente excluyente con `menuColapsado`.
   */
  menuAngular?: boolean;
  /** C13: 325 enlaces sin href, grupos abiertos y señuelos ficticios. */
  menuDuro?: boolean;
  /**
   * Ciclo 10, P1: si es `true`, el iframe de las pantallas ASP (Balance, Libros) usa una ruta OPACA
   * de dos segmentos numéricos (`/sistema/482913/100` y `/sistema/482913/200`) en vez del nombre de
   * archivo `.asp` literal — la forma `*.defontana.com/sistema/:id/:id` que mostró la quinta corrida
   * real. El código de antes de este ciclo (que adivinaba un regex por nombre de archivo) nunca
   * reconoce esta variante; el criterio estructural nuevo (ruta `/sistema/...` + al menos un `form`)
   * sí.
   */
  aspRutaOpaca?: boolean;
  /** Mantiene ventas hasta recibir la señal explícita de avance del test. */
  aspPantallaPrevia?: boolean;
  /**
   * Ciclo 10, P2: si es `true` (solo junto con `menuAngular`), el grupo "Ventas" tiene DOS enlaces
   * que mencionan "Documentos" (el real y un señuelo más anidado), ambos con `href="#"` (sin ningún
   * `href` útil, como mostró la quinta corrida real): el filtro por grupo de antes de este ciclo no
   * alcanza a desambiguar (los dos ya están bajo "Ventas"), así que depende de la cadena de
   * ancestros nueva (el real está menos anidado) para elegir el correcto.
   */
  menuAngularAmbiguo?: boolean;
  /**
   * Ciclo 10, P3: si es `true` (solo junto con `menuAngular`), el grupo "Ventas" tiene DOS enlaces
   * que mencionan "Documentos", a la MISMA profundidad (ninguno queda más anidado que el otro) y
   * ambos sin `href` útil: a propósito, ningún criterio (grupo, profundidad, `href`) puede
   * desempatar, así que la pantalla SIEMPRE queda `menu_ambiguo`. Sirve para medir que la acción
   * falla rápido (ciclo 10, P3) en vez de esperar 10-25 s una API que ya se sabe que no va a llegar.
   */
  menuAngularEmpate?: boolean;
}

/** SPA del ERP. `token` es el token del módulo que la pantalla manda en `authorization`. */
export function paginaErp(token: string, opciones: OpcionesErp = {}): string {
  // Nombre del CAMPO en la query (lo que ve `esApiDocumentos` en el cuerpo). Por defecto
  // "getDocumentos", igual que siempre.
  const campoVentas = opciones.operacionVentas ?? "getDocumentos";
  // `operationName` que despacha el mock (`mock/graphql.ts`): por defecto "ListarDocumentos" (un
  // nombre cualquiera, desacoplado del campo, igual que siempre); con la variante, el mismo nombre
  // que el campo (así el resolver nuevo de `mock/graphql.ts` lo encuentra por ese operationName).
  const operationNameVentas = opciones.operacionVentas ?? "ListarDocumentos";
  const rutaVentas = opciones.operacionVentas ? "appsync/ventas" : "graphql/ventas";
  /**
   * Hashes que de verdad quedan como clave de `PANTALLAS`/`ASP` (ciclo 9, P4). En los modos de
   * siempre son los mismos de `PANTALLAS_CONOCIDAS` (sin cambios). Con `menuAngular`, son rutas
   * DISTINTAS a propósito: simula que el router real usa otra ruta (no solo otro texto) para cada
   * pantalla, así que el buscador tolerante tiene que encontrar el enlace y hacerle clic de verdad
   * (no basta con que `ir()` cambie el hash de respaldo al valor que pide la acción: ese hash
   * "adivinado" ya no está en ninguno de los dos diccionarios, así que el respaldo de siempre deja
   * la pantalla en Inicio, sin API ni iframe — el e2e de P4 depende de esto para poder fallar con el
   * código de antes de este ciclo).
   */
  const hashVentas = opciones.menuAngular ? "#/ventas/listado-documentos" : "#/ventas/documentos";
  const hashCompras = opciones.menuAngular ? "#/compras/listado-documentos" : "#/compras/documentos";
  const hashInventario = opciones.menuAngular ? "#/inventario/catalogo-articulos" : "#/inventario/articulos";
  const hashBalance = opciones.menuAngular ? "#/contabilidad/informe-saldos" : "#/contabilidad/balance";
  // Ciclo 12, P3: Libro de Ventas y Libro de Compras son DOS entradas de menú (en Ventas y en Compras),
  // que abren el mismo formulario ASP con el parámetro `WCE` puesto por el propio link (ver `ASP` abajo).
  const hashLibroVentas = opciones.menuAngular ? "#/ventas/libro-ventas-iva" : "#/ventas/libro-ventas";
  const hashLibroCompras = opciones.menuAngular ? "#/compras/libro-compras-iva" : "#/compras/libro-compras";
  const script = `
const TOKEN = ${JSON.stringify(token)};
const TOKEN_INFORMES = ${JSON.stringify(opciones.tokenInformes ?? "")};
const CAMPO_VENTAS = ${JSON.stringify(campoVentas)};
const OPERATION_NAME_VENTAS = ${JSON.stringify(operationNameVentas)};
const RUTA_VENTAS = ${JSON.stringify(rutaVentas)};
const HASH_VENTAS = ${JSON.stringify(hashVentas)};
const HASH_COMPRAS = ${JSON.stringify(hashCompras)};
const HASH_INVENTARIO = ${JSON.stringify(hashInventario)};
const HASH_BALANCE = ${JSON.stringify(hashBalance)};
const HASH_LIBRO_VENTAS = ${JSON.stringify(hashLibroVentas)};
const HASH_LIBRO_COMPRAS = ${JSON.stringify(hashLibroCompras)};
const Q_DOCS = "query ListarDocumentos($tipo: String, $desde: String, $hasta: String, $limite: Int) { getDocumentos(tipo: $tipo, desde: $desde, hasta: $hasta, limite: $limite) { items { tipoSii folio fechaEmision nombreFicha montoTotal saldo } total } }";
const Q_DOCS_VENTAS = "query ListarDocumentos($tipo: String, $desde: String, $hasta: String, $limite: Int) { " + CAMPO_VENTAS + "(tipo: $tipo, desde: $desde, hasta: $hasta, limite: $limite) { items { tipoSii folio fechaEmision nombreFicha montoTotal saldo } total } }";
// Etapa 1: pantallas reales de inventario y OC (docs/ficha-inventario.md). Al abrirse
// piden lo mismo que el ERP real a sus APIs, y de ahí las acciones capturan el token.
const HASH_INV_DOCS = "#/Inventario/Inventario/ListadoDocumentos";
const HASH_OC_DOCS = "#/Compras/OrdenCompra/ListadoDocumentosV2";
const HASH_MIS_INFORMES = "#/Inventario/Inventario/MisInformes";
// Etapa 2A: pantallas nuevas de Ventas (docs/ficha-ventas.md), cada una con su API AppSync.
const HASH_PEDIDOS = "#/Ventas/Pedidos/ListadoDocumentosBeta";
const HASH_COTIZACIONES = "#/Ventas/Cotizaciones/ListadoDocumentosBeta";
const Q_PIPELINE = "query Pipeline { getOrderPipeline { total } }";
const Q_COTIZACIONES = "query GetQuotesByCompany($input: QueryInput!) { getQuotesByCompany(input: $input) { recordsTotal data { number state } } }";
const COLS_COT = [["IDNumCot", "number"], ["Pedido", "orderId"], ["FecCot", "emissionDate"], ["ClientId", "client"], ["IDVendedor", "seller"], ["ProbCierreCot", "closingProbability"], ["Estado", "state"], ["BrutoCot", "total"], ["actions", "actions"]];
const Q_OPERACIONES = "query Operaciones { getOperacionesInformes { idOperacion tipoInforme estado } }";
const Q_ACCESO_INV = "query Acceso { checkAccessToInventario { ok } }";
const Q_BODEGAS = "query Bodegas { getBodegas { items { IDBodega Descripcion } } }";
const Q_OC = "query Ordenes($filtro: String) { queryOrdenesFiltered(filtro: $filtro) { items { numero } total } }";
const Q_ART = "query BuscarArticulos($filtro: String, $pagina: Int, $tamano: Int) { getArticulos(filtro: $filtro, pagina: $pagina, tamano: $tamano) { items { codigo descripcion unidad } total } }";
const main = document.getElementById("contenido");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function gqlRuta(ruta, operationName, query, variables) {
  return fetch("/" + ruta, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: TOKEN },
    body: JSON.stringify({ operationName, query, variables }),
  }).then((r) => r.json());
}
function gql(modulo, operationName, query, variables) {
  return gqlRuta("graphql/" + modulo, operationName, query, variables);
}
function tabla(cols, filas) {
  return "<table><tr>" + cols.map((c) => "<th>" + esc(c) + "</th>").join("") + "</tr>" +
    filas.map((f) => "<tr>" + f.map((v) => "<td" + (typeof v === "number" ? ' class="n"' : "") + ">" + esc(v) + "</td>").join("") + "</tr>").join("") +
    "</table>";
}
function documentos(modulo, titulo) {
  main.innerHTML = "<h2>" + titulo + "</h2><p>Cargando…</p>";
  const esVentas = modulo === "ventas";
  const campo = esVentas ? CAMPO_VENTAS : "getDocumentos";
  const promesa = esVentas
    ? gqlRuta(RUTA_VENTAS, OPERATION_NAME_VENTAS, Q_DOCS_VENTAS, { tipo: "venta", desde: "2026-09-01", hasta: "2026-09-30", limite: 50 })
    : gql(modulo, "ListarDocumentos", Q_DOCS, { tipo: "compra", desde: "2026-09-01", hasta: "2026-09-30", limite: 50 });
  promesa.then((r) => {
      const d = r.data[campo];
      main.innerHTML = "<h2>" + titulo + "</h2>" + tabla(["Tipo", "Folio", "Fecha", "Razón social", "Total", "Saldo"],
        d.items.map((x) => [x.tipoSii, x.folio, x.fechaEmision, x.nombreFicha, x.montoTotal, x.saldo]));
    });
}
const PANTALLAS = {};
PANTALLAS["#/inicio"] = () => { main.innerHTML = "<h2>Inicio</h2><p>ERP simulado con datos ficticios. Usa el menú.</p>"; };
PANTALLAS[HASH_VENTAS] = () => documentos("ventas", "Ventas › Documentos");
PANTALLAS[HASH_COMPRAS] = () => documentos("compras", "Compras › Documentos");
PANTALLAS[HASH_INVENTARIO] = () => {
  main.innerHTML = "<h2>Inventario › Artículos</h2><p>Cargando…</p>";
  gql("inventario", "BuscarArticulos", Q_ART, { filtro: "", pagina: 1, tamano: 50 }).then((r) => {
    const d = r.data.getArticulos;
    main.innerHTML = "<h2>Inventario › Artículos</h2>" + tabla(["Código", "Descripción", "Unidad"], d.items.map((x) => [x.codigo, x.descripcion, x.unidad]));
  });
};
PANTALLAS[HASH_INV_DOCS] = () => {
  main.innerHTML = "<h2>Inventario › Listado de Documentos</h2><p>Cargando…</p>";
  Promise.all([
    gql("inventario-cl", "Acceso", Q_ACCESO_INV, {}),
    gql("inventario-bodegas", "Bodegas", Q_BODEGAS, {}),
  ]).then(([, b]) => {
    const bodegas = (b.data && b.data.getBodegas && b.data.getBodegas.items) || [];
    main.innerHTML = "<h2>Inventario › Listado de Documentos</h2>" + tabla(["Bodega"], bodegas.map((x) => [x.Descripcion]));
  });
};
PANTALLAS[HASH_OC_DOCS] = () => {
  main.innerHTML = "<h2>Compras › Orden de Compra › Mis Documentos</h2><p>Cargando…</p>";
  gqlRuta("appsync/oc", "Ordenes", Q_OC, { filtro: "" }).then(() => {
    main.innerHTML = "<h2>Compras › Orden de Compra › Mis Documentos</h2><p>Sin órdenes en el período.</p>";
  });
};
PANTALLAS[HASH_PEDIDOS] = () => {
  main.innerHTML = "<h2>Ventas › Pedidos › Listado de Documentos</h2><p>Cargando…</p>";
  gqlRuta("appsync/ov", "Pipeline", Q_PIPELINE, {}).then(() => {
    main.innerHTML = "<h2>Ventas › Pedidos › Listado de Documentos</h2><p>Pedidos del período.</p>";
  });
};
PANTALLAS[HASH_COTIZACIONES] = () => {
  main.innerHTML = "<h2>Ventas › Cotizaciones › Listado de Documentos</h2><p>Cargando…</p>";
  const columns = COLS_COT.map(([name, data]) => ({ name, data, searchable: "", orderable: data === "emissionDate", search: { value: "" } }));
  gqlRuta("appsync/cotizaciones", "GetQuotesByCompany", Q_COTIZACIONES, { input: { draw: 1, start: 0, length: 10, columns, order: [{ column: 2, dir: "desc" }], hasUserListPrivacity: false } }).then((r) => {
    const n = (r.data && r.data.getQuotesByCompany && r.data.getQuotesByCompany.recordsTotal) || 0;
    main.innerHTML = "<h2>Ventas › Cotizaciones › Listado de Documentos</h2><p>" + n + " cotizaciones.</p>";
  });
};
PANTALLAS[HASH_MIS_INFORMES] = () => {
  main.innerHTML = "<h2>Inventario › Mis Informes</h2><p>Cargando…</p>";
  fetch("/graphql/inventario-informes", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: TOKEN_INFORMES },
    body: JSON.stringify({ query: Q_OPERACIONES, variables: {} }),
  }).then((r) => r.json()).then(() => {
    main.innerHTML = "<h2>Inventario › Mis Informes</h2><p>Elige un informe: Documentos, Mayor Auxiliar, Inventario, Reposición, Lotes y series, Sobre stock, Stock Inmóvil o Artículo.</p>";
  });
};
// --- Pantallas ASP antiguas: la SPA solo monta un iframe con el formulario legacy
// (mock/asp.ts). Cada apertura crea un iframe nuevo (el real también se recarga).
const ASP = {};
ASP[HASH_BALANCE] = ["Contabilidad › Balance", ${JSON.stringify(opciones.aspRutaOpaca ? "/sistema/482913/100" : "/sistema/balance.asp")}];
// Como la central: la misma ruta del formulario de Libros, con WCE=V (ventas) o WCE=C (compras) ya
// puesto en la URL del iframe por el link del menú. El formulario nunca lo deja escribir.
const RUTA_LIBROS = ${JSON.stringify(opciones.aspRutaOpaca ? "/sistema/482913/200" : "/sistema/libros.asp")};
ASP[HASH_LIBRO_VENTAS] = ["Ventas › Libro de Ventas", RUTA_LIBROS + "?WCE=V"];
ASP[HASH_LIBRO_COMPRAS] = ["Compras › Libro de Compras", RUTA_LIBROS + "?WCE=C"];
for (const [hash, [titulo, src]] of Object.entries(ASP)) {
  PANTALLAS[hash] = () => {
    const sep = src.includes("?") ? "&" : "?";
    const montar = () => { main.innerHTML = "<h2>" + esc(titulo) + "</h2><iframe id='marco-asp' title='" + esc(titulo) + "' src='" + src + sep + "t=" + Date.now() + "' style='width:100%;height:560px;border:1px solid #ccc;background:#fff'></iframe>"; };
    const previa = ${JSON.stringify(opciones.aspPantallaPrevia ?? false)};
    if (previa) {
      main.innerHTML = "<iframe src='/sistema/482913/300' style='width:100%;height:560px'></iframe>";
      addEventListener("mock:mostrar-informe", montar, { once: true });
    } else montar();
  };
}
function render() { (PANTALLAS[location.hash] || PANTALLAS["#/inicio"])(); }
addEventListener("hashchange", render);
// Como el ERP real: un clic en el link de la pantalla ya abierta no recarga nada.
// Un goto directo a un hash vuelve a Inicio: se navega con el menú (ctx.ir).
if (location.hash !== "#/inicio") history.replaceState(null, "", "#/inicio");
render();
`;
  // El `<ul>` del menú real. Con `menuColapsado`, va dentro de un `<template>` (fuera del árbol que
  // ve `document.querySelector`, a diferencia de un simple `display:none`) hasta que el botón
  // "hamburguesa" lo clona dentro de `<nav>` (ciclo 8, P3): así `primerMarcoConMenu` de verdad no lo
  // encuentra hasta después del clic, no solo visualmente.
  const navUl = `<ul>
  <li><a href="#/inicio">Inicio</a></li>
  <li>Ventas<ul><li><a href="#/ventas/documentos">Documentos</a></li><li><a href="#/ventas/libro-ventas">Libro de Ventas</a></li><li>Cotizaciones<ul><li><a href="#/Ventas/Cotizaciones/ListadoDocumentos">Listado de Documentos <span class="aviso">Disponible hasta: 15-12-2026</span></a></li><li><a href="#/Ventas/Cotizaciones/ListadoDocumentosBeta">Listado de Documentos <span class="nuevo">Nuevo</span></a></li></ul></li><li>Pedidos<ul><li><a href="#/Ventas/Pedidos/ListadoDocumentos">Listado de Documentos <span class="aviso">Disponible hasta: 15-12-2026</span></a></li><li><a href="#/Ventas/Pedidos/ListadoDocumentosBeta">Listado de Documentos <span class="nuevo">Nuevo</span></a></li></ul></li></ul></li>
  <li>Compras<ul><li><a href="#/compras/documentos">Documentos</a></li><li><a href="#/compras/libro-compras">Libro de Compras</a></li><li>Orden de Compra<ul><li><a href="#/Compras/OrdenCompra/ListadoDocumentosV2">Mis Documentos</a></li></ul></li></ul></li>
  <li>Inventario<ul><li><a href="#/inventario/articulos">Artículos</a></li><li><a href="#/Inventario/Inventario/ListadoDocumentos">Listado de Documentos</a></li><li><a href="#/Inventario/Inventario/MisInformes">Mis Informes</a></li></ul></li>
  <li>Contabilidad<ul><li><a href="#/contabilidad/balance">Balance</a></li></ul></li>
</ul>`;
  const botonMenu = opciones.menuColapsado
    ? `<button type="button" role="button" aria-label="Menú" onclick="document.querySelector('nav').appendChild(document.getElementById('menu-oculto').content.cloneNode(true)); this.style.display='none';">Menú</button>`
    : "";
  const navContenido = opciones.menuColapsado ? `<template id="menu-oculto">${navUl}</template>` : navUl;

  if (opciones.menuAngular) {
    // Variante Angular (ciclo 9, P4): imita la estructura real de la cuarta corrida
    // (`app-sidenav › app-vertical-menu`, sin `nav` ni rol ARIA de menú), enlaces con el texto
    // dentro de un `<span>` (no directamente en el `a` visible) y grupos plegados con
    // `aria-expanded`. Etiquetas DISTINTAS de `PANTALLAS_CONOCIDAS` a propósito: "Ver Documentos"
    // (ventas, grupo abierto), "Documentos de Compra" (compras, grupo plegado), "Listado de
    // Artículos" (inventario, grupo abierto), "Saldos y Movimientos" (balance: una de
    // `ALTERNATIVAS_BALANCE`, no "Balance") y "Libro de Ventas"/"Libro de Compras" (ciclo 12, P3:
    // cada uno dentro de su propio grupo, Ventas y Compras, nunca en Contabilidad).
    const grupo = (nombre: string, expandido: boolean, contenidoHtml: string) =>
      `<div class="grupo" aria-expanded="${expandido}"><span>${nombre}</span>` +
      `<div class="items"${expandido ? "" : " hidden"}>${contenidoHtml}</div></div>`;
    // Los `href` reales son las rutas ALTERNATIVAS (`hashVentas`/`hashCompras`/…), nunca las
    // adivinadas de `PANTALLAS_CONOCIDAS`: así el e2e de P4 depende de verdad de que el buscador
    // tolerante encuentre y clickee el enlace (el hash de respaldo de `ir()`, que siempre usa la
    // ruta adivinada de la acción, ya no calza con ninguna entrada de `PANTALLAS`/`ASP` arriba).
    const enlaceSinHref = (hashReal: string, texto: string) =>
      `<a${opciones.menuDuro ? "" : ' href="#"'} onclick="location.hash='${hashReal}';return false;"><span>${texto}</span></a>`;
    const enlaceUtil = (href: string, texto: string) => opciones.menuDuro
      ? enlaceSinHref(href, texto)
      : `<a href="${href}"><span>${texto}</span></a>`;
    // Misma palabra en otro grupo, otro nivel o a igual profundidad: ningún href desempata.
    const ventasHtml = opciones.menuAngularAmbiguo || (opciones.menuDuro && !opciones.menuAngularEmpate)
      ? enlaceSinHref(hashVentas, "Ver Documentos") +
        `<div class="submenu">${enlaceSinHref(hashVentas + "-senuelo", "Documentos Recientes")}</div>`
      : opciones.menuAngularEmpate
        ? enlaceSinHref(hashVentas, "Ver Documentos") + enlaceSinHref(hashVentas + "-empate", "Documentos Pendientes")
        : enlaceUtil(hashVentas, "Ver Documentos");
    const inventarioHtml = enlaceUtil(hashInventario, "Listado de Artículos") + (opciones.menuDuro
      ? opciones.menuAngularEmpate
        ? enlaceSinHref(hashInventario + "-empate", "Artículos Pendientes")
        : `<div class="submenu">${enlaceSinHref(hashInventario + "-senuelo", "Artículos Recientes")}</div>`
      : "");
    // Etapa 1: las pantallas reales de inventario y OC, SIN href útil (como el menú real), para que
    // las acciones públicas dependan de la coincidencia por palabra y grupo. Solo en la variante
    // simple: las variantes ambigua/empate/dura están diseñadas al detalle para otras pruebas.
    const etapa1 = !opciones.menuDuro && !opciones.menuAngularAmbiguo && !opciones.menuAngularEmpate;
    const ocEtapa1 = etapa1 ? enlaceSinHref("#/Compras/OrdenCompra/ListadoDocumentosV2", "Mis Documentos") : "";
    const invEtapa1 = etapa1
      ? enlaceSinHref("#/Inventario/Inventario/ListadoDocumentos", "Listado de Documentos") +
        enlaceSinHref("#/Inventario/Inventario/MisInformes", "Mis Informes")
      : "";
    // Etapa 2A: Cotizaciones y Pedidos son subgrupos de Ventas, sin href útil (esta variante no
    // tiene ningún href exacto conocido, a propósito). La forma real (href exacto y la marca "Nuevo"
    // dentro del enlace, sonda de la central del 2026-12-09) está en el menú simple de arriba.
    const ventasEtapa2 = etapa1
      ? grupo("Cotizaciones", true, enlaceSinHref("#/Ventas/Cotizaciones/ListadoDocumentosBeta", "Listado de Documentos")) +
        grupo("Pedidos", true, enlaceSinHref("#/Ventas/Pedidos/ListadoDocumentosBeta", "Listado de Documentos"))
      : "";
    const contenidoAngular =
      grupo("Ventas", true, ventasEtapa2 + ventasHtml + enlaceUtil(hashLibroVentas, "Libro de Ventas")) +
      grupo("Compras", !!opciones.menuDuro, enlaceUtil(hashCompras, "Documentos de Compra") + enlaceUtil(hashLibroCompras, "Libro de Compras") +
        (opciones.menuDuro ? enlaceSinHref("#/compras/articulos-senuelo", "Artículos de Compra") : "") + ocEtapa1) +
      grupo("Inventario", true, inventarioHtml + invEtapa1) +
      grupo("Contabilidad", !!opciones.menuDuro, enlaceUtil(hashBalance, "Saldos y Movimientos")) +
      enlaceUtil("#/inicio", "Inicio");
    const cantidad = contenidoAngular.match(/<a\b/g)?.length ?? 0;
    const relleno = opciones.menuDuro
      ? Array.from({ length: 325 - cantidad }, (_, i) => enlaceSinHref("#/inicio", `Opción Ejemplo ${i}`)).join("")
      : "";
    const menuAngular = `<app-sidenav><app-vertical-menu>${contenidoAngular}${relleno}</app-vertical-menu></app-sidenav>`;
    const scriptAcordeon = `
document.querySelectorAll(".grupo").forEach(function (g) {
  g.addEventListener("click", function (e) {
    if (e.target.closest("a")) return;
    var abierto = g.getAttribute("aria-expanded") === "true";
    g.setAttribute("aria-expanded", abierto ? "false" : "true");
    var items = g.querySelector(".items");
    if (items) { if (abierto) items.setAttribute("hidden", ""); else items.removeAttribute("hidden"); }
  });
});`;
    return pagina(
      "ERP Digital",
      `<div class="erp">${menuAngular}<main id="contenido"></main></div>
<script>${script}</script>
<script>${scriptAcordeon}</script>`,
    );
  }

  return pagina(
    "ERP Digital",
    `<div class="erp">${botonMenu}<nav>${navContenido}</nav><main id="contenido"></main></div>
<script>${script}</script>`,
  );
}
