import { describe, expect, it } from "vitest";
import { decodificarXls, filasXlsHtml, montoXls, ubicarCabecera } from "../../src/nucleo/xls-html.js";

// HTML roto a propósito, como los exportes ASP: filas sin cerrar, celdas sin cerrar, entidades.
const HTML = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body>
<table border=1>
<tr><td colspan=3><b>INFORME DE PRUEBA</b></td></tr>
<tr><th>Cuenta<th>Descripci&oacute;n<th>D&eacute;bitos</tr>
<tr><td>1101<td>Caja&nbsp;Ejemplo<td>1,234,567
<tr><td>1102</td><td>Banco   Ejemplo</td><td>(119,000)</td></tr>
<td>1103<td>Cr&#233;dito Ejemplo<td></tr>
<tr><td><b>TOTALES</b><td><td>1,115,567</tr>
</table></body></html>`;

describe("xls-html (exportes ASP)", () => {
  it("filasXlsHtml tolera filas y celdas sin cerrar y decodifica entidades", () => {
    expect(filasXlsHtml(HTML)).toEqual([
      ["INFORME DE PRUEBA"],
      ["Cuenta", "Descripción", "Débitos"],
      ["1101", "Caja Ejemplo", "1,234,567"],
      ["1102", "Banco Ejemplo", "(119,000)"],
      ["1103", "Crédito Ejemplo", ""],
      ["TOTALES", "", "1,115,567"],
    ]);
  });

  it("montoXls: miles con coma o punto, paréntesis negativos, vacío = 0", () => {
    expect(montoXls("1,234,567")).toBe(1234567);
    expect(montoXls("1.234.567")).toBe(1234567);
    expect(montoXls("$ 5.000")).toBe(5000);
    expect(montoXls("(119,000)")).toBe(-119000);
    expect(montoXls("-5")).toBe(-5);
    expect(montoXls("")).toBe(0);
    expect(montoXls("-")).toBe(0);
    expect(() => montoXls("abc")).toThrow(/monto inválido/);
  });

  it("decodificarXls: latin1 por defecto, utf-8 si el HTML lo declara", () => {
    const latin1 = Buffer.from("<html><td>Razón</td>", "latin1");
    expect(decodificarXls(latin1)).toContain("Razón");
    const utf8 = Buffer.from('<meta charset="utf-8"><td>Razón</td>', "utf8");
    expect(decodificarXls(utf8)).toContain("Razón");
  });

  it("ubicarCabecera encuentra columnas por nombre sin tildes ni mayúsculas", () => {
    const filas = filasXlsHtml(HTML);
    expect(ubicarCabecera(filas, { cuenta: ["cuenta"], debe: ["debitos", "debe"] })).toEqual({
      fila: 1,
      indice: { cuenta: 0, debe: 2 },
    });
    expect(ubicarCabecera(filas, { folio: ["folio"] })).toBeNull();
  });
});
