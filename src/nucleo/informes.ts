/**
 * Inventario › Mis Informes (v1.0): la ÚNICA excepción al bloqueo de mutations.
 *
 * El ERP genera estos informes con mutations GraphQL (`generarInforme*` y `generarArchivoParteAsync`):
 * equivalen a apretar "Generar" y el ícono de Excel en la pantalla. Crean una operación de informe
 * y un archivo para el usuario; no modifican datos de la empresa (documentos, stock, maestros).
 * Se permiten solo si TODOS los campos raíz de la mutation están en esta lista cerrada y la
 * request va a la API de informes. Ficha: `docs/ficha-inventario.md`.
 */
export const MUTACIONES_DE_INFORME: readonly string[] = [
  "generarInformeArticulo",
  "generarInformeDocumentos",
  "generarInformeLotesSeries",
  "generarInformeMayorAuxiliar",
  "generarInformeInventario",
  "generarInformeSobreStock",
  "generarInformeStockInmovil",
  "generarInformeReposicion",
  "generarArchivoParteAsync",
];

/** Host real de la API de informes (por https) y ruta del mock (solo loopback). */
export const HOST_API_INFORMES = "sls-inventario-informes-prod.defontana.com";
export const RUTA_MOCK_API_INFORMES = "/graphql/inventario-informes";

/**
 * Si `url` es la API de informes: el host real por https, o (solo con `loopback`, o sea en
 * `--entorno mock`) el mock en loopback con su ruta exacta (H5 de la revisión de 6dc3dd7).
 */
export function esUrlApiInformes(url: string, loopback = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "https:" && u.hostname === HOST_API_INFORMES && !u.port) return true;
  return loopback && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && u.pathname === RUTA_MOCK_API_INFORMES;
}

/**
 * Si `url` puede ser el archivo firmado de un informe: S3 de AWS por https (la URL firmada que
 * entrega `getPresignedUrl`: `<bucket>.s3[.<región>].amazonaws.com` o `s3[.-]<región>.amazonaws.com`,
 * nunca otro servicio de AWS, H4) o, solo en el mock, loopback bajo `/s3/`. Se baja sin credenciales.
 */
export function esUrlArchivoInforme(url: string, loopback = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const s3 = /^([a-z0-9][a-z0-9.-]{1,62}\.)?s3([.-][a-z0-9-]+)?\.amazonaws\.com$/;
  if (u.protocol === "https:" && !u.port && !u.username && !u.password && s3.test(u.hostname)) return true;
  return loopback && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && u.pathname.startsWith("/s3/");
}
