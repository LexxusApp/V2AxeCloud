import { Wallet } from "lucide-react";
import "./member-finance.css";
import {
  monthlyLabel,
  shortFinancialDate,
  type MonthlyCharge,
} from "./billing";
import { financialMoney as money, type LedgerEntry } from "./finance";
import { consumptionTotal, type CantinaState } from "./cantina";
import { shopOrderLabel, shopTotal, type LocalShop } from "./shopLogic";
type Props = {
  memberId: string;
  name: string;
  charges: MonthlyCharge[];
  ledger: LedgerEntry[];
  cantina: CantinaState;
  shop: LocalShop;
};
export default function MemberFinance(props: Props) {
  const { memberId, name, charges, ledger, cantina, shop } = props;
  const monthly = charges
    .filter((charge) => charge.memberId === memberId)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const sales = cantina.sales.filter((sale) => sale.memberId === memberId);
  const orders = shop.orders.filter((order) => order.memberId === memberId);
  const cash = ledger.filter(
    (entry) => entry.memberId === memberId && entry.source === "manual",
  );
  const debt =
    monthly
      .filter((charge) => charge.status === "pending")
      .reduce((sum, charge) => sum + charge.totalCents, 0) +
    sales
      .filter((sale) => !sale.settled)
      .reduce((sum, sale) => sum + consumptionTotal(sale), 0) +
    orders
      .filter((order) => order.status === "pending")
      .reduce((sum, order) => sum + shopTotal(order.lines), 0);
  return (
    <section className="member-finance" aria-label={`Financeiro de ${name}`}>
      <div className="member-finance-summary">
        <div>
          <span>Total em aberto</span>
          <strong>{money(debt)}</strong>
        </div>
        <Wallet size={24} aria-hidden="true" />
      </div>
      <h3 className="member-finance-heading">Mensalidades</h3>
      {monthly.length ? (
        monthly.map((charge) => (
          <div
            className={`member-finance-record ${charge.status}`}
            key={charge.id}
          >
            <div>
              <strong>{monthlyLabel(charge.reference)}</strong>
              <small>Vencimento {shortFinancialDate(charge.dueDate)}</small>
              <small>{charge.description}</small>
              {charge.extraCents > 0 && <small>
                Valor base {money(charge.baseCents)} · Juros {money(charge.extraCents)}
              </small>}
            </div>
            <span>
              <strong>{money(charge.totalCents)}</strong>
              <small className="member-finance-status">
                {charge.status === "paid"
                  ? `Quitada · ${shortFinancialDate(charge.receivedDate!)}`
                  : "Em aberto"}
              </small>
            </span>
          </div>
        ))
      ) : (
        <p className="member-finance-reference">
          Nenhuma mensalidade lançada. Criar um membro não gera cobranças
          automaticamente.
        </p>
      )}
      <h3 className="member-finance-heading">Cantina</h3>
      {sales.length ? (
        sales.map((sale) => (
          <div
            className={`member-finance-record ${sale.settled ? "paid" : "pending"}`}
            key={sale.id}
          >
            <div>
              <strong>{sale.code}</strong>
              <small>
                {sale.lines
                  .map((line) => `${line.quantity} × ${line.name}`)
                  .join(", ")}
              </small>
            </div>
            <span>
              {money(consumptionTotal(sale))}
              <small className="member-finance-status">
                {sale.settled ? "Quitado" : "Na caderneta"}
              </small>
            </span>
          </div>
        ))
      ) : (
        <p className="member-finance-reference">Nenhum consumo vinculado.</p>
      )}
      <h3 className="member-finance-heading">Loja</h3>
      {orders.length ? (
        orders.map((order) => (
          <div className="member-finance-record" key={order.id}>
            <div>
              <strong>{order.code}</strong>
              <small>{shopOrderLabel(order)}</small>
              <small>
                {order.lines
                  .map((line) => `${line.quantity} × ${line.name}`)
                  .join(", ")}
              </small>
            </div>
            <span>{money(shopTotal(order.lines))}</span>
          </div>
        ))
      ) : (
        <p className="member-finance-reference">Nenhum pedido vinculado.</p>
      )}
      {cash.length > 0 && (
        <>
          <h3 className="member-finance-heading">
            Outros movimentos vinculados
          </h3>
          {cash.map((entry) => (
            <div className="member-finance-record" key={entry.id}>
              <div>
                <strong>{entry.description}</strong>
                <small>
                  {shortFinancialDate(entry.date)} ·{" "}
                  {entry.kind === "income"
                    ? "Entrada recebida"
                    : "Despesa paga"}
                </small>
              </div>
              <span>{money(entry.cents)}</span>
            </div>
          ))}
          <p className="member-finance-reference">
            Movimentos do caixa identificados com este membro. Estes registros
            não são cobranças pendentes.
          </p>
        </>
      )}
    </section>
  );
}
