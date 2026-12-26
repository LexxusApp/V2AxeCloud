import {
  inventoryUnits,
  parseStockAmount,
  type LocalInventory,
  type InventoryUnit,
} from "./inventory";

export const preparationPilot = "fad75b91-d2eb-4805-b5a3-c19e8a073bed";
export const preparationTenants = [
  preparationPilot,
  "2df1daaf-14fe-4226-8fe1-f5f561221183",
] as const;
export function canPrepare(s: {
  userId: string;
  tenantId: string;
  profile: Record<string, any>;
}) {
  return (
    s.userId === s.tenantId &&
    preparationTenants.some((id) => id === s.tenantId) &&
    !s.profile.is_co_admin
  );
}
export const groups = ["Aves", "Materiais", "Alimentos"] as const;
export const parseCategory = (value: string): number | string =>
  ["-1", "0", "1", "2"].includes(value) ? Number(value) : value;
export const categoryLabel = (value: number | string) =>
  typeof value === "number" ? groups[value] : value;
export const validCategory = (value: unknown) =>
  typeof value === "number"
    ? Number.isInteger(value) && !!groups[value]
    : typeof value === "string" &&
      value.trim().length >= 2 &&
      value.length <= 60;
export const isBird = (name: string) =>
  /^(galinha|galo|pombo)(\s|[-’'])/i.test(name.trim());
export const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
type Product = {
  id: string;
  name: string;
  unit: InventoryUnit;
  category: number | string;
  icon: string;
  stock: number;
};
type Line = { item: string; own: boolean; qty: number };
type Stored = Omit<Product, "stock"> & Omit<Line, "item">;
export const round = (n: number) => Math.round(n * 1000) / 1000;
export function buildCatalog(
  inventory: LocalInventory,
  records: { conteudo: Stored[] }[],
) {
  const products: Product[] = [];
  const productMap = new Map<string, Product>();
  for (const row of inventory.items) {
    const category = isBird(row.name)
      ? 0
      : row.category === "Cozinha de Santo"
        ? 2
        : 1;
    const stock =
      Math.max(0, row.quantity - (inventory.reserved?.[row.id] ?? 0)) / 1000;
    if (!Number.isFinite(stock)) throw Error("Saldo inválido.");
    const product = {
      id: row.id,
      name: row.name,
      category,
      stock,
      icon: category === 2 ? "alimento" : "item",
      unit: row.unit,
    };
    products.push(product);
    productMap.set(row.id, product);
  }
  for (const record of records) {
    for (const l of record.conteudo) {
      if (
        !l ||
        typeof l.name !== "string" ||
        !l.name.trim() ||
        typeof l.id !== "string" ||
        !inventoryUnits.includes(l.unit) ||
        !validCategory(l.category) ||
        typeof l.qty !== "number" ||
        !parseStockAmount(String(l.qty), l.unit) ||
        typeof l.own !== "boolean"
      ) {
        throw Error("Item de preparo inválido.");
      }
      const current = productMap.get(l.id);
      // Nunca usar um saldo de outra unidade nem um saldo antigo de item arquivado.
      if (current && current.unit !== l.unit)
        throw Error("Unidade alterada no almoxarifado.");
      if (!current) {
        const product = {
          id: l.id,
          name: l.name,
          category:
            isBird(l.name) && typeof l.category === "number" ? 0 : l.category,
          unit: l.unit,
          icon: ["ave", "item", "alimento"][l.category],
          stock: 0,
        };
        products.push(product);
        productMap.set(l.id, product);
      } else if (!l.id.startsWith("avulso:")) {
        current.category =
          isBird(current.name) && typeof l.category === "number"
            ? 0
            : l.category;
        current.icon = ["ave", "item", "alimento"][current.category];
      }
    }
  }
  return products;
}
export function consolidate(
  products: Product[],
  lists: { name: string; lines: Line[] }[],
  options = { houseOnly: true, deductStock: true },
) {
  return products
    .map((p) => {
      const sources = lists.flatMap((person) =>
        person.lines
          .filter((l) => l.item === p.id && (!options.houseOnly || !l.own))
          .map((l) => ({ name: person.name, qty: l.qty })),
      );
      const need = round(sources.reduce((sum, l) => sum + l.qty, 0));
      const used = options.deductStock ? Math.min(p.stock, need) : 0;
      return { ...p, sources, need, used, buy: round(need - used) };
    })
    .filter((p) => p.need > 0)
    .sort((a, b) =>
      String(categoryLabel(a.category)).localeCompare(
        String(categoryLabel(b.category)),
        "pt-BR",
      ),
    );
}
