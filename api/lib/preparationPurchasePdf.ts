import PDFDocument from "pdfkit";
import path from "node:path";
import { ReportError } from "../../lib/reports.js";
import {
  validCategory,
  categoryLabel,
} from "../../design-systems/menu-local-20261029/preparationModel.js";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function parsePurchasePdfRequest(raw: any) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some(
      (k) => !["tenantId", "version", "category"].includes(k),
    ) ||
    !uuid.test(raw.tenantId) ||
    !uuid.test(raw.version) ||
    !(raw.category === -1 || validCategory(raw.category))
  )
    throw new ReportError(400, "Revise a seleção do pedido.");
  return {
    tenantId: String(raw.tenantId),
    version: String(raw.version),
    category: raw.category as number | string,
  };
}
export function purchasePdfGroups(content: unknown, category: number | string) {
  if (!Array.isArray(content) || content.length > 2000)
    throw new ReportError(413, "O pedido excedeu o limite de itens.");
  const groups = new Map<
    number | string,
    { name: string; rows: { name: string; qty: number; unit: string }[] }
  >();
  for (const row of content) {
    if (
      !row ||
      typeof row.name !== "string" ||
      !row.name.trim() ||
      row.name.length > 200 ||
      !validCategory(row.category) ||
      !["un.", "kg", "L", "m", "maços", "garrafas"].includes(row.unit) ||
      typeof row.qty !== "number" ||
      !Number.isFinite(row.qty) ||
      row.qty <= 0 ||
      row.qty > 1000000 ||
      Math.abs(row.qty * 1000 - Math.round(row.qty * 1000)) > 0.00001 ||
      (!["kg", "L", "m"].includes(row.unit) && !Number.isInteger(row.qty))
    )
      throw new ReportError(409, "Um item do pedido precisa ser revisado.");
    if (category !== -1 && row.category !== category) continue;
    const group = groups.get(row.category) || {
      name: String(categoryLabel(row.category)),
      rows: [],
    };
    group.rows.push({ name: row.name.trim(), qty: row.qty, unit: row.unit });
    groups.set(row.category, group);
  }
  if (!groups.size)
    throw new ReportError(404, "Não há itens na categoria selecionada.");
  return [...groups.values()];
}
export async function renderPurchasePdf(
  house: { nome_terreiro?: string },
  groups: ReturnType<typeof purchasePdfGroups>,
  now = new Date(),
) {
  const doc = new PDFDocument({
    size: "A4",
    margin: 42,
    bufferPages: true,
    autoFirstPage: false,
    info: {
      Title: "Relatório de compras",
      Author: "AxéCloud",
      CreationDate: now,
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (b) => chunks.push(b));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont(
    "Inter",
    path.resolve("api/assets/reports/Inter-Regular.ttf"),
  );
  doc.registerFont(
    "Semi",
    path.resolve("api/assets/reports/Inter-SemiBold.ttf"),
  );
  const ink = "#203b30",
    muted = "#53665a",
    rule = "#dbe3dd",
    left = 42,
    right = 553,
    width = 511,
    bottom = 764;
  const stamp = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(now);
  const date = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(now);
  const count = groups.reduce((n, g) => n + g.rows.length, 0);
  let y = 0,
    pages = 0;
  function text(
    value: string,
    x: number,
    at: number,
    w: number,
    size = 9,
    bold = false,
    color = ink,
    align: "left" | "right" = "left",
  ) {
    doc
      .font(bold ? "Semi" : "Inter")
      .fontSize(size)
      .fillColor(color)
      .text(value, x, at, { width: w, align, lineBreak: true });
  }
  function page() {
    if (++pages > 100)
      throw new ReportError(413, "O pedido excedeu o limite de páginas.");
    doc.addPage();
    doc.image(
      path.resolve("api/assets/reports/axecloud-trident.png"),
      left,
      35,
      { width: 20, height: 29 },
    );
    text("Axé", left + 27, 38, 24, 11, true);
    text("Cloud", left + 50, 38, 38, 11, true, "#8b651f");
    text("Gestão de Terreiros", left + 27, 54, 115, 7, false, muted);
    doc.font("Semi").fontSize(12);
    const houseName = String(house.nome_terreiro || "Casa de axé").slice(
      0,
      300,
    );
    const h = doc.heightOfString(houseName, { width: 280 });
    text(houseName, right - 280, 38, 280, 12, true, ink, "right");
    const line = Math.max(74, 40 + h + 9);
    doc
      .moveTo(left, line)
      .lineTo(right, line)
      .lineWidth(1)
      .strokeColor(ink)
      .stroke();
    text("Relatório de compras", left, line + 12, 400, 15, true);
    text(
      count + " " + (count === 1 ? "item" : "itens"),
      right - 70,
      line + 16,
      70,
      8,
      false,
      ink,
      "right",
    );
    text("Compra consolidada da casa", left, line + 33, 400, 8, false, muted);
    text("Fornecedor", left, line + 53, width, 7.5, false, muted);
    doc
      .moveTo(left, line + 78)
      .lineTo(right, line + 78)
      .lineWidth(0.5)
      .strokeColor(rule)
      .stroke();
    text("Data do pedido", left, line + 86, width, 7.5, false, muted);
    text(date, left, line + 99, width, 9, true);
    y = line + 121;
  }
  function tableHeader() {
    doc.rect(left, y, width, 20).fill("#f0f4ef");
    text("Conf.", left + 5, y + 6, 24, 8, true);
    text("Descrição do item", 72, y + 6, 350, 8, true);
    text("Qtd.", 436, y + 6, 45, 8, true, ink, "right");
    text("Unidade", 493, y + 6, 56, 8, true);
    y += 20;
  }
  function groupHeader(name: string, continued = false) {
    const title = name + (continued ? " · continuação" : "");
    doc.font("Semi").fontSize(8);
    const h = Math.max(
      18,
      doc.heightOfString(title, { width: width - 12 }) + 9,
    );
    doc.rect(left, y, width, h).fill("#f7f8f5");
    text(title, left + 6, y + 5, width - 12, 8, true);
    y += h;
  }
  try {
    page();
    tableHeader();
    for (const group of groups) {
      if (y > bottom - 60) {
        page();
        tableHeader();
      }
      groupHeader(group.name);
      for (const row of group.rows) {
        doc.font("Inter").fontSize(9);
        const h = Math.max(
          21,
          doc.heightOfString(row.name, { width: 355 }) + 10,
        );
        if (y + h > bottom) {
          page();
          tableHeader();
          groupHeader(group.name, true);
        }
        doc
          .roundedRect(left + 6, y + 6, 8, 8, 1)
          .lineWidth(0.6)
          .strokeColor("#6b7d70")
          .stroke();
        text(row.name, 72, y + 5, 355, 9);
        text(
          row.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 }),
          436,
          y + 5,
          45,
          9,
          true,
          ink,
          "right",
        );
        text(row.unit, 493, y + 5, 56, 9);
        y += h;
        doc
          .moveTo(left, y)
          .lineTo(right, y)
          .lineWidth(0.4)
          .strokeColor(rule)
          .stroke();
      }
    }
    if (y + 108 > bottom) page();
    text(
      "Itens e quantidades conferidos pelo zelador para este pedido.",
      left,
      y + 13,
      width,
      8,
      false,
      muted,
    );
    y += 62;
    doc
      .moveTo(left, y)
      .lineTo(left + 300, y)
      .strokeColor("#8da293")
      .stroke();
    doc
      .moveTo(left + 350, y)
      .lineTo(right, y)
      .stroke();
    text("Conferido por", left, y + 6, 300, 7.5, false, muted);
    text("Data da conferência", left + 350, y + 6, 161, 7.5, false, muted);
    text("Emitido em " + stamp, left, y + 28, width, 7, false, muted);
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      text(
        "AxéCloud · Gestão de Terreiros",
        left,
        doc.page.height - 28,
        300,
        8,
        false,
        muted,
      );
      text(
        "Página " + (i + 1) + " de " + range.count,
        right - 120,
        doc.page.height - 28,
        120,
        8,
        false,
        muted,
        "right",
      );
    }
    doc.end();
    return await done;
  } catch (error) {
    doc.destroy(error as Error);
    await done.catch(() => {});
    throw error;
  }
}
