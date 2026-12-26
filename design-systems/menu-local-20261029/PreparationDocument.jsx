import React from "react";
import trident from "../../api/assets/reports/axecloud-trident.png?inline";
import "./preparation-document.css";

/** O mesmo documento alimenta a prévia e a impressão. */
export default function PreparationDocument({
  house,
  details,
  person,
  date,
  blocks,
  issued,
  reportNote,
}) {
  const count = blocks.reduce((n, b) => n + b.rows.length, 0);
  return (
    <article
      className="prep-document"
      aria-label={person ? "Ficha de materiais" : "Pedido de materiais"}
    >
      <header className="pd-house">
        <div className="pd-brand">
          <img src={trident} alt="" width="32" height="44" />
          <div>
            <b>
              Axé<span>Cloud</span>
            </b>
            <small>Gestão de Terreiros</small>
          </div>
        </div>
        <div className="pd-identity">
          <div>
            <h2>{house}</h2>
            {details && <p>{details}</p>}
          </div>
        </div>
      </header>
      <div className="pd-title">
        <div>
          <h3>{person ? "Ficha de materiais" : "Relatório de compras"}</h3>
          <p>
            {person ? "Preparo da obrigação" : "Compra consolidada da casa"}
          </p>
        </div>
        <span>
          {count} {count === 1 ? "item" : "itens"}
        </span>
      </div>
      <dl className="pd-info">
        {person ? (
          <>
            <div className="pd-wide">
              <dt>Filho de santo</dt>
              <dd>{person.name}</dd>
            </div>
            <div className="pd-wide">
              <dt>Obrigação</dt>
              <dd>{person.rite}</dd>
            </div>
          </>
        ) : (
          <div className="pd-wide">
            <dt>Fornecedor</dt>
            <dd className="pd-fill"> </dd>
          </div>
        )}
        <div>
          <dt>{person ? "Data da obrigação" : "Data do preparo"}</dt>
          <dd>{date}</dd>
        </div>
        {person?.time && (
          <div>
            <dt>Horário</dt>
            <dd>{person.time}</dd>
          </div>
        )}
      </dl>
      <table className="pd-table">
        <colgroup>
          <col className="pd-check-col" />
          <col />
          <col className="pd-qty-col" />
          <col className="pd-unit-col" />
        </colgroup>
        <thead>
          <tr>
            <th aria-label="Conferência">Conf.</th>
            <th>Descrição do item</th>
            <th className="pd-number">Qtd.</th>
            <th>Unidade</th>
          </tr>
        </thead>
        {blocks.map((block) => (
          <tbody key={block.name}>
            <tr className="pd-group">
              <th colSpan={4}>
                {person
                  ? block.name === "Você traz"
                    ? "A cargo do filho"
                    : "A cargo da casa"
                  : block.name}
              </th>
            </tr>
            {block.rows.map((row, index) => (
              <tr key={row.id + "-" + index}>
                <td>
                  <span className="pd-check" aria-label="Conferir item" />
                </td>
                <td>{row.name}</td>
                <td className="pd-number">
                  {row.buy.toLocaleString("pt-BR", {
                    maximumFractionDigits: 3,
                  })}
                </td>
                <td>{row.unit}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <section className="pd-close">
        <p className="pd-guidance">
          {person
            ? "Confira os materiais com a zeladoria antes da entrega. As quantidades e os responsáveis foram definidos pela casa."
            : reportNote}
        </p>
        <div className="pd-signatures">
          <div>
            <span />
            <p>Conferido por</p>
          </div>
          <div>
            <span />
            <p>Data da conferência</p>
          </div>
        </div>
        <div className="pd-issued">
          <span>Emitido em {issued}</span>
          {person?.id && (
            <span>Ref. {person.id.slice(0, 8).toUpperCase()}</span>
          )}
        </div>
      </section>
    </article>
  );
}
