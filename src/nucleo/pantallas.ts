/**
 * Lista blanca de pantallas conocidas de este proyecto, con
 * los hashes YA usados hoy por el código (nunca se adivina uno nuevo aquí).
 *
 * Compartida entre:
 * - `cli/comandos/traza.ts` (ciclo 6, P1): sí/no de cada pantalla en el menú,
 *   para diagnosticar `--debug`.
 * - `sesion/navegador.ts` (ciclo 7, P3): la búsqueda genérica del marco donde
 *   vive la app real (recorre pestañas y marcos buscando alguno de estos
 *   `href` en el menú).
 *
 * Un solo lugar evita que las dos partes se desincronicen con hashes
 * distintos.
 */
export const PANTALLAS_CONOCIDAS: Readonly<Record<string, readonly string[]>> = {
  "Ventas › Documentos (o Compras › Documentos)": ["#/ventas/documentos", "#/compras/documentos"],
  "Inventario › Artículos": ["#/inventario/articulos"],
  "Contabilidad › Balance": ["#/contabilidad/balance"],
  "Contabilidad › Libros de compra y venta": ["#/ventas/libro-ventas", "#/compras/libro-compras"],
  // Etapa 1 (docs/ficha-inventario.md): hashes reales, verificados en una cuenta real.
  "Inventario › Listado de Documentos": ["#/Inventario/Inventario/ListadoDocumentos"],
  "Compras › Orden de Compra › Mis Documentos": ["#/Compras/OrdenCompra/ListadoDocumentosV2"],
  "Inventario › Mis Informes": ["#/Inventario/Inventario/MisInformes"],
  // Etapa 2A (docs/ficha-ventas.md): pantallas nuevas de Ventas, hashes de la cuenta real.
  "Ventas › Cotizaciones › Listado de Documentos": ["#/Ventas/Cotizaciones/ListadoDocumentosBeta"],
  "Ventas › Pedidos › Listado de Documentos": ["#/Ventas/Pedidos/ListadoDocumentosBeta"],
};

/** Los hashes de `PANTALLAS_CONOCIDAS`, aplanados (sin las etiquetas). */
export const HASHES_MENU_CONOCIDOS: readonly string[] = Object.values(PANTALLAS_CONOCIDAS).flat();

/**
 * Listas blancas del ciclo 8, P2/P3 (foto estructural): nunca se agrega un
 * valor nuevo sin que esté aquí. `traza.ts` las usa para contar (nunca para
 * guardar texto libre); `navegador.ts` usa `PALABRAS_SONDEO` también para
 * decidir, en producción, si reintentar o abrir un menú colapsado (P3) —
 * nunca registra cuál palabra calzó, solo actúa.
 */
export const ETIQUETAS_CONTEO = ["a", "button", "nav", "ul", "li", "input", "select", "iframe", "canvas", "img", "form"] as const;

export const ROLES_CONTEO = ["menu", "menuitem", "navigation", "button", "link", "tree", "treeitem"] as const;

/**
 * Palabras de la UI que se cuenta cuántas veces aparecen (nunca se registra
 * el texto en sí). Ampliada en el ciclo 9, P2: la cuarta corrida real mostró
 * que el menú existe pero usa palabras más variadas que las 11 de antes
 * (p. ej. `Balance` no aparece tal cual; sí `Mayor`/`Saldos`/`Estados`).
 */
export const PALABRAS_SONDEO = [
  "Balance",
  "Balances",
  "Libro",
  "Libros",
  "Mayor",
  "Artículo",
  "Artículos",
  "Producto",
  "Productos",
  "Inventario",
  "Documento",
  "Documentos",
  "Factura",
  "Facturas",
  "Saldo",
  "Saldos",
  "Informe",
  "Informes",
  "Reporte",
  "Reportes",
  "Estado",
  "Estados",
  "Ventas",
  "Compras",
  "Contabilidad",
  "Menú",
  "Inicio",
] as const;

/**
 * Componentes Angular del menú del ERP, confirmados por la traza real del
 * ciclo 9 (cadena `app-root › app-pages › mat-drawer-container › mat-drawer ›
 * app-sidenav › app-vertical-menu`): nunca se adivina uno nuevo. `app-sidenav`
 * es el que usa `esperarApp` (P3) como condición de "app lista"; la cadena
 * completa es el ancestro candidato para ubicar "el contenedor del menú" (P2)
 * sin depender de `nav`/roles ARIA (la traza real no tiene ninguno de esos).
 */
export const COMPONENTES_MENU_CONOCIDOS = ["app-sidenav", "app-vertical-menu", "mat-drawer", "mat-drawer-container", "app-pages"] as const;

/**
 * Alternativas de palabra clave para "Contabilidad › Balance" (ciclo 9, P4):
 * la etiqueta "Balance" no existe tal cual en el menú real. Lista cerrada; si
 * ninguna calza, el motivo es `menu_no_encontrado`, nunca se inventa un texto
 * nuevo fuera de esta lista.
 */
export const ALTERNATIVAS_BALANCE = ["Balance", "Balances", "Mayor", "Saldos", "Estados"] as const;

/** Grupo del menú (ciclo 9, P4) de cada pantalla de `PANTALLAS_CONOCIDAS`, para priorizar candidatos ambiguos. */
export const GRUPO_DE_PANTALLA: Readonly<Record<string, string>> = {
  "Ventas › Documentos (o Compras › Documentos)": "ventas_compras",
  "Inventario › Artículos": "inventario",
  "Contabilidad › Balance": "contabilidad",
  "Contabilidad › Libros de compra y venta": "contabilidad",
  "Inventario › Listado de Documentos": "inventario",
  "Compras › Orden de Compra › Mis Documentos": "ventas_compras",
  "Inventario › Mis Informes": "inventario",
  "Ventas › Cotizaciones › Listado de Documentos": "ventas_compras",
  "Ventas › Pedidos › Listado de Documentos": "ventas_compras",
};

/**
 * Palabras clave por ETIQUETA de `PANTALLAS_CONOCIDAS` (ciclo 9, P4): las que usa la coincidencia
 * normalizada cuando el `href` exacto no está en el DOM. Para "Contabilidad › Balance" se usa la
 * lista cerrada `ALTERNATIVAS_BALANCE` (la etiqueta "Balance" no existe tal cual en el menú real);
 * para el resto se derivó una palabra razonable de la etiqueta ya existente: "Documentos" (ventas y
 * compras comparten la misma palabra: ambas pantallas abren una lista de documentos), "Artículos"
 * (inventario) y "Libros" (libros de compra y venta).
 */
const PALABRAS_CLAVE_POR_ETIQUETA: Readonly<Record<string, readonly string[]>> = {
  "Ventas › Documentos (o Compras › Documentos)": ["Documentos"],
  "Inventario › Artículos": ["Artículos"],
  "Contabilidad › Balance": ALTERNATIVAS_BALANCE,
  "Contabilidad › Libros de compra y venta": ["Libro", "Libros"],
  // Etiquetas reales del menú: frases completas, para no chocar con "Documentos".
  "Inventario › Listado de Documentos": ["Listado de Documentos"],
  "Compras › Orden de Compra › Mis Documentos": ["Mis Documentos"],
  "Inventario › Mis Informes": ["Mis Informes"],
  // Sin palabras clave a propósito (revisión de 2A, B2): el listado nuevo lleva "Nuevo" dentro del
  // enlace (palabra de escritura) y al lado está el viejo con el mismo texto, así que por texto solo se
  // podría llegar al equivocado. Estas dos pantallas se abren solo por su `href` exacto.
  "Ventas › Cotizaciones › Listado de Documentos": [],
  "Ventas › Pedidos › Listado de Documentos": [],
};

/**
 * Hashes que exigen coincidencia ESTRICTA en el buscador tolerante (etapa 1, hallazgo 1 de la
 * revisión independiente): el texto normalizado del enlace tiene que ser IGUAL a una de sus
 * palabras clave (no basta con contenerla) y el enlace tiene que estar bajo una palabra de su
 * grupo (`PALABRA_GRUPO_POR_HASH`) aunque sea el único candidato. Así "Crear OC (Mis Documentos)"
 * o un "Listado de Documentos" de Ventas nunca reciben el clic.
 */
export const HASHES_COINCIDENCIA_ESTRICTA: readonly string[] = [
  "#/Inventario/Inventario/ListadoDocumentos",
  "#/Compras/OrdenCompra/ListadoDocumentosV2",
  "#/Inventario/Inventario/MisInformes",
  "#/Ventas/Cotizaciones/ListadoDocumentosBeta",
  "#/Ventas/Pedidos/ListadoDocumentosBeta",
];

/**
 * Cadena EXACTA de grupos del menú, de afuera hacia adentro, que exige el modo estricto
 * (hallazgos N1 y N2 de la re-revisión). Subiendo desde el enlace, los primeros encabezados de
 * grupo que se encuentran tienen que ser estos, en este orden inverso y por igualdad normalizada:
 * "Mis Documentos" bajo "Compras › Solicitud de Compra" no sirve, ni un grupo "Ventas e Inventario".
 * Un encabezado es el texto propio del grupo (sin iconos), no el de un hermano del enlace.
 */
export const CADENA_GRUPOS_ESTRICTA: Readonly<Record<string, readonly string[]>> = {
  "#/Inventario/Inventario/ListadoDocumentos": ["Inventario"],
  "#/Compras/OrdenCompra/ListadoDocumentosV2": ["Compras", "Orden de Compra"],
  "#/Inventario/Inventario/MisInformes": ["Inventario"],
  "#/Ventas/Cotizaciones/ListadoDocumentosBeta": ["Ventas", "Cotizaciones"],
  "#/Ventas/Pedidos/ListadoDocumentosBeta": ["Ventas", "Pedidos"],
};

/**
 * Palabras de escritura: un enlace del menú cuyo texto contenga alguna (palabra completa,
 * normalizada, con los nodos de texto unidos por espacios) NUNCA recibe el clic del buscador
 * tolerante, para ninguna pantalla. Verbos, sus sustantivos ("Ingreso de…", "Ajuste de…") y los
 * de la interfaz en inglés (hallazgo N3 de la re-revisión). Lista exacta y no por raíces, a
 * propósito: una raíz como "emit" o "aprob" bloquearía pantallas de lectura ("Emitidos",
 * "Aprobados"). Abrir una pantalla de creación no graba por sí solo, pero es justo lo que la
 * navegación no debe hacer. Un enlace con "+" tampoco recibe el clic.
 * Fuera a propósito: "post", "ingresos" y "recepcion", porque bloqueaban pantallas de lectura
 * ("Documentos Post Venta", "Libro de Ingresos y Egresos", "Recepción de Documentos" de DTE).
 */
export const VERBOS_ESCRITURA_MENU = [
  // verbos
  "nuevo", "nueva", "nuevos", "nuevas", "crear", "emitir", "anular", "eliminar", "borrar", "aprobar",
  "rechazar", "editar", "modificar", "grabar", "guardar", "agregar", "anadir", "ingresar", "importar",
  "cerrar", "abrir", "reabrir", "centralizar", "contabilizar", "pagar", "enviar", "generar", "registrar",
  "actualizar", "ajustar", "cargar", "subir", "duplicar", "copiar", "clonar", "traspasar", "recepcionar",
  "facturar", "despachar", "liquidar", "reversar", "revertir", "regularizar", "confirmar", "autorizar",
  "procesar", "reprocesar", "calcular", "recalcular", "asignar", "solicitar", "devolver", "mayorizar",
  // sustantivos de acción
  "creacion", "emision", "anulacion", "eliminacion", "aprobacion", "rechazo", "edicion", "modificacion",
  "ingreso", "importacion", "cierre", "apertura", "centralizacion", "contabilizacion",
  "envio", "generacion", "registro", "actualizacion", "ajuste", "ajustes", "carga", "masiva", "masivo",
  "duplicado", "traspaso", "liquidacion", "reversa", "reversion", "regularizacion", "pago", "pagos",
  "proceso", "recalculo", "asignacion", "solicitud", "devolucion", "mayorizacion", "iniciales",
  // inglés
  "new", "create", "add", "edit", "delete", "remove", "update", "save", "import", "upload", "approve",
  "cancel", "void", "send",
] as const;

/**
 * Módulos de primer nivel del menú. En modo estricto, el encabezado que sigue (hacia afuera) a la
 * cadena exigida no puede ser otro módulo (hallazgo H2: "Ventas › Inventario › Listado de
 * Documentos" o "Ventas › Compras › Orden de Compra" no sirven).
 */
export const MODULOS_MENU = ["Ventas", "Compras", "Inventario", "Contabilidad", "Tesorería", "Remuneraciones", "Producción"] as const;

/** `PALABRAS_CLAVE_POR_ETIQUETA`, indexado por cada `href` de `PANTALLAS_CONOCIDAS` (ciclo 9, P4). */
export const PALABRAS_CLAVE_POR_HASH: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(PANTALLAS_CONOCIDAS).flatMap(([etiqueta, hashes]) =>
    hashes.map((h) => [h, PALABRAS_CLAVE_POR_ETIQUETA[etiqueta]!] as const),
  ),
);

/**
 * Palabra(s) de la sección/grupo del menú a la que pertenece cada `href` INDIVIDUAL de
 * `PANTALLAS_CONOCIDAS` (ciclo 9, P4). A propósito, no es lo mismo que `GRUPO_DE_PANTALLA`: ese
 * agrupa "Ventas › Documentos (o Compras › Documentos)" como una sola pantalla con dos `href`
 * intercambiables, pero para decidir ENTRE esos dos `href` cuando ambos tienen un enlace candidato
 * visible en el menú (p. ej. "Ver Documentos" bajo la sección "Ventas" vs "Documentos de Compra"
 * bajo "Compras") hace falta una palabra más fina, por `href`, no por pantalla. Lista cerrada: nunca
 * se usa una palabra fuera de ella para esta decisión.
 */
export const PALABRA_GRUPO_POR_HASH: Readonly<Record<string, readonly string[]>> = {
  "#/ventas/documentos": ["Ventas"],
  "#/compras/documentos": ["Compras"],
  "#/inventario/articulos": ["Inventario"],
  "#/contabilidad/balance": ["Contabilidad"],
  "#/ventas/libro-ventas": ["Ventas"],
  "#/compras/libro-compras": ["Compras"],
  "#/Inventario/Inventario/ListadoDocumentos": ["Inventario"],
  "#/Compras/OrdenCompra/ListadoDocumentosV2": ["Compras", "Orden de Compra"],
  "#/Inventario/Inventario/MisInformes": ["Inventario"],
  "#/Ventas/Cotizaciones/ListadoDocumentosBeta": ["Ventas", "Cotizaciones"],
  "#/Ventas/Pedidos/ListadoDocumentosBeta": ["Ventas", "Pedidos"],
};

/**
 * Tipos de `<input>` que se cuentan por separado en el marco ASP (ciclo 10, P1): nunca se guarda
 * el `name`/`value` del campo, solo cuántos hay de cada tipo. `otros` (fuera de `traza.ts`) agrupa
 * cualquier tipo no listado aquí.
 */
export const TIPOS_INPUT_ASP = ["text", "hidden", "submit", "checkbox", "radio", "date"] as const;

/** Etiquetas que se cuentan en el marco ASP (ciclo 10, P1), además de los tipos de `input`. */
export const ETIQUETAS_CONTEO_ASP = ["form", "select", "table", "button"] as const;

/**
 * Nombres de campo (`name`/`id`) de formularios ASP confirmados por la relectura puntual de la
 * central de este ciclo (`coordinacion/ciclo10-asp.md`): aparecen en más de un formulario conocido
 * (Balance, Libro Mayor, Libro de Ventas/Compras) y por eso sirven como señal genérica de "esto es
 * un formulario de informe ASP" en la traza. Nunca se usan para rellenar el formulario en este
 * ciclo (fuera de alcance de P1): solo para contar en el diagnóstico. Lista cerrada; no se adivina
 * ningún nombre nuevo sin evidencia de la central.
 */
export const CAMPOS_ASP_CONOCIDOS = [
  "anofiscal",
  "MesIni",
  "MesFin",
  "MesInicio",
  "DiaInicio",
  "MesHasta",
  "DiaHasta",
  "nivel",
  "ano",
  "mes",
  "encero",
  "exportar",
] as const;

/** Firma mínima por informe, tomada de los campos que ya fijan las acciones.
 * Toda acción ASP nueva debe agregar su entrada por cada hash; el test de registro
 * exige firmas no vacías para no aceptar silenciosamente un formulario ajeno.
 * Solo nombres conocidos: no se leen valores ni texto del formulario para identificarlo.
 * Libros tiene dos hashes (ciclo 12, P3: ventas y compras son pantallas de menú distintas que
 * abren el mismo formulario), ambos con la misma firma de campos.
 */
export const CAMPOS_IDENTIDAD_ASP: Readonly<Record<string, readonly string[]>> = {
  "#/contabilidad/balance": ["anofiscal", "MesIni", "MesFin", "nivel"],
  "#/ventas/libro-ventas": ["ano", "mes", "localT", "documT"],
  "#/compras/libro-compras": ["ano", "mes", "localT", "documT"],
};
