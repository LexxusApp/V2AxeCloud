import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../../src/lib/supabase";
import { previewSession } from "./remote/session";
import { readValue, refreshResource } from "./remote/runtime";
import { inventoryUnits as units } from "./inventory";
import {
  canPrepare,
  buildCatalog,
  consolidate,
  groups,
  categoryLabel,
  parseCategory,
  norm,
  round,
} from "./preparationModel";
import "./preparation.css";
import PreparationDocument from "./PreparationDocument";
import PreparationCategory from "./PreparationCategory";
import { authFetch } from "../../src/lib/authenticatedFetch";
import {
  canSharePdf,
  sharePreparedPdf,
  downloadPreparedPdf,
} from "./preparationFileShare";
import {
  Plus,
  Minus,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  CalendarDays,
  LockKeyhole,
  Printer,
  Check,
  Bird,
  Amphora,
  CookingPot,
  Flame,
  Wheat,
  Package,
  ShoppingBasket,
  Warehouse,
  Trash2,
  Copy,
  X,
  CircleCheck,
  Info,
  Search,
  UserRound,
} from "lucide-react";

const icons = {
  ave: Bird,
  vaso: Amphora,
  pote: CookingPot,
  vela: Flame,
  alimento: Wheat,
  item: Package,
};
const fmt = (n) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const step = (p) => (["kg", "L", "m"].includes(p.unit) ? 0.001 : 1);
const initials = (name) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();

function Product({ p, detail }) {
  const Icon = icons[p.icon] || Package;
  return (
    <span className="pp-product">
      <span className={"pp-symbol g" + p.category}>
        <Icon />
      </span>
      <span>
        <b>{p.name}</b>
        <small>{detail || categoryLabel(p.category)}</small>
      </span>
    </span>
  );
}
function Modal({ title, close, children, busy }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="pp-sheet" inert={busy ? true : undefined}>
        <header>
          <h2 id="dialog-title">{title}</h2>
          <button className="pp-icon" onClick={close} aria-label="Fechar">
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
function Quantity({ p, qty, update }) {
  const inc = step(p) === 1 ? 1 : 0.5;
  return (
    <div className="pp-counter">
      <button
        aria-label={"Diminuir " + p.name}
        disabled={qty <= step(p)}
        onClick={() => update(Math.max(step(p), round(qty - inc)))}
      >
        <Minus />
      </button>
      <input
        aria-label={"Quantidade de " + p.name}
        key={qty}
        defaultValue={qty}
        type="number"
        min={step(p)}
        step={step(p)}
        max="1000000"
        inputMode={inc === 1 ? "numeric" : "decimal"}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const input = e.currentTarget;
          const value = +input.value;
          const valid = input.value && input.validity.valid;
          input.value = qty;
          if (valid) update(value);
        }}
      />
      <button
        aria-label={"Aumentar " + p.name}
        disabled={qty + inc > 1000000}
        onClick={() => update(round(qty + inc))}
      >
        <Plus />
      </button>
    </div>
  );
}
function AddItem({
  products,
  add,
  close,
  onlyReport = false,
  initialCategory = -1,
  categoryOptions,
  createCategory,
}) {
  const [q, setQ] = useState("");
  const [selection, select] = useState(null);
  const [category, setCategory] = useState(
    initialCategory === -1 ? 0 : initialCategory,
  );
  const [unit, setUnit] = useState("un.");
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const p =
    selection === "new"
      ? {
          name: q.trim(),
          unit,
          category,
          icon: ["ave", "item", "alimento"][category],
          stock: 0,
        }
      : selection;
  if (!p)
    return (
      <>
        <div className="pp-body">
          {added && (
            <div className="pp-hint" role="status">
              <CircleCheck />
              <span>{added}</span>
            </div>
          )}
          <div className="pp-search">
            <Search />
            <input
              autoFocus
              aria-label="Buscar item"
              value={q}
              placeholder="Buscar ave, material ou alimento"
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <button className="pp-text pp-create" onClick={() => select("new")}>
            <Plus />
            Cadastrar item avulso
          </button>
          <div className="pp-catalog">
            {products
              .filter(
                (entry) =>
                  norm(entry.name).includes(norm(q)) &&
                  (!onlyReport ||
                    initialCategory === -1 ||
                    entry.category === initialCategory),
              )
              .map((entry) => (
                <button
                  key={entry.id}
                  onClick={() => {
                    select(entry);
                    setCategory(entry.category);
                    setUnit(entry.unit);
                  }}
                >
                  <Product
                    p={entry}
                    detail={fmt(entry.stock) + " " + entry.unit + " em estoque"}
                  />
                  <ChevronRight />
                </button>
              ))}
            {!products.some((entry) => norm(entry.name).includes(norm(q))) && (
              <p>Nenhum item encontrado. Cadastre um item avulso acima.</p>
            )}
          </div>
        </div>
        <footer>
          <button className="pp-primary" onClick={close}>
            Concluir
          </button>
        </footer>
      </>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        if (!p.name) return setError("Dê um nome ao item.");
        const existing = products.find(
          (entry) => norm(entry.name) === norm(p.name) && entry.unit === p.unit,
        );
        if (selection === "new" && existing)
          return setError(
            "Este item já existe. Volte e escolha o item do catálogo.",
          );
        const saved = await add(
          { ...p, category, icon: ["ave", "item", "alimento"][category] },
          Number(data.get("qty")),
          data.get("who") === "own",
        );
        if (saved) {
          setAdded(
            fmt(Number(data.get("qty"))) +
              " " +
              p.unit +
              " de " +
              p.name +
              " adicionado à lista.",
          );
          select(null);
          setQ("");
          setError("");
        }
      }}
    >
      <div className="pp-body pp-form">
        {selection === "new" ? (
          <>
            <label>
              Nome do item
              <input
                autoFocus
                required
                maxLength={65}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Inclua cor, tamanho ou outra variação"
              />
            </label>
            <div className="pp-pair">
              <label>
                Categoria
                <PreparationCategory
                  label="Categoria"
                  value={category}
                  options={categoryOptions}
                  create={createCategory}
                  onCreating={setCreatingCategory}
                  onChange={(value) => {
                    setCategory(value);
                    if (value === 0) setUnit("un.");
                  }}
                />
              </label>
              <label>
                Unidade
                <select
                  value={unit}
                  disabled={!category}
                  onChange={(e) => setUnit(e.target.value)}
                >
                  {units.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </label>
            </div>
          </>
        ) : (
          <>
            <Product
              p={p}
              detail={fmt(p.stock) + " " + p.unit + " disponíveis"}
            />
            <label>
              Categoria de compra
              <PreparationCategory
                label="Categoria de compra"
                value={category}
                options={categoryOptions}
                create={createCategory}
                onCreating={setCreatingCategory}
                onChange={setCategory}
              />
            </label>
          </>
        )}
        <div className="pp-pair">
          <label>
            Quantidade ({p.unit})
            <input
              required
              name="qty"
              type="number"
              min={step(p)}
              max="1000000"
              step={step(p)}
              defaultValue={1}
            />
          </label>
          {!onlyReport && (
            <label>
              Quem providencia
              <select name="who">
                <option value="house">Casa</option>
                <option value="own">Filho</option>
              </select>
            </label>
          )}
        </div>
        <small>
          Itens avulsos ficam na lista sem alterar o estoque. Se o responsável
          for o mesmo, as quantidades serão somadas.
        </small>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <button
          type="button"
          className="pp-text"
          onClick={() => {
            select(null);
            setError("");
          }}
        >
          Voltar
        </button>
        <button className="pp-primary" disabled={creatingCategory}>
          <Plus />
          Adicionar à lista
        </button>
      </footer>
    </form>
  );
}
function Report({
  person,
  products,
  date,
  summary,
  initialCategory = -1,
  reportNote,
  categoryOptions,
  version,
}) {
  const [category, filter] = useState(initialCategory);
  const [copied, setCopied] = useState("");
  const [pdf, setPdf] = useState(null);
  const [pdfError, setPdfError] = useState("");
  const [pdfAttempt, retryPdf] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const tenantId = previewSession().tenantId;
  const pdfKey = JSON.stringify([tenantId, version, category]);
  const pdfFile = pdf?.key === pdfKey ? pdf.file : null;
  useEffect(() => {
    if (person) return;
    let alive = true;
    const controller = new AbortController();
    setPdfError("");
    setShareStatus("");
    async function load() {
      const response = await authFetch("/api/v1/preparo/pedido-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, version, category }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Error(body.error || "Não foi possível preparar o PDF.");
      }
      const blob = await response.blob();
      if (
        !blob.type.includes("application/pdf") ||
        (await blob.slice(0, 5).text()) !== "%PDF-"
      )
        throw Error("O servidor não confirmou o arquivo PDF.");
      if (alive && previewSession().tenantId === tenantId) {
        setPdf({
          key: pdfKey,
          file: new File([blob], "axecloud-pedido-compras.pdf", {
            type: "application/pdf",
          }),
        });
      }
    }
    load().catch((error) => {
      if (alive && !controller.signal.aborted)
        setPdfError(error.message || "Não foi possível preparar o PDF.");
    });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [person, tenantId, version, category, pdfAttempt]);
  const categories = categoryOptions
    .map(({ name, id }) => ({
      name,
      id,
      rows: summary.filter((r) => r.buy > 0 && r.category === id),
    }))
    .filter((g) => g.rows.length);
  const blocks = person
    ? [
        { name: "Você traz", own: true },
        { name: "A casa providencia", own: false },
      ]
        .map((g) => ({
          name: g.name,
          rows: person.lines
            .filter((l) => l.own === g.own)
            .map((l) => ({
              ...products.find((p) => p.id === l.item),
              buy: l.qty,
            })),
        }))
        .filter((g) => g.rows.length)
    : categories.filter((g) => category === -1 || g.id === category);
  const title = person
    ? person.name + " · " + person.rite
    : "Relatório de compras";
  const line = (r) => fmt(r.buy) + " " + r.unit + " de " + r.name;
  const profile = previewSession().profile;
  const house = profile.nome_terreiro?.trim() || "Casa de axé";
  const details = [profile.cidade_publica, profile.estado_publico]
    .filter(Boolean)
    .join(" · ");
  const [issued] = useState(() =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "America/Sao_Paulo",
    }).format(new Date()),
  );
  const paper = (
    <PreparationDocument
      house={house}
      details={details}
      person={person}
      date={date}
      blocks={blocks}
      issued={issued}
      reportNote={reportNote}
    />
  );
  const message = [
    title,
    house,
    date,
    ...blocks.map((b) =>
      ["", b.name, ...b.rows.map((r) => "• " + line(r))].join("\n"),
    ),
  ].join("\n");
  return (
    <>
      <div className="pp-body pp-form">
        {!person && (
          <label>
            Itens para o fornecedor
            <select
              value={category}
              onChange={(e) => {
                filter(parseCategory(e.target.value));
                setCopied("");
              }}
            >
              <option value="-1">Todas as categorias</option>
              {categories.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {paper}
        {createPortal(<div className="prep-print">{paper}</div>, document.body)}
        <small className="pp-row">
          <LockKeyhole />
          {person
            ? "Lista individual para conferência dos itens."
            : "O pedido inclui só a data, as categorias, os itens e as quantidades a comprar."}
        </small>
        {copied === "manual" && (
          <label>
            Selecione e copie o texto
            <textarea
              readOnly
              rows={6}
              value={message}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
      </div>
      <footer>
        <button className="pp-outline" onClick={() => window.print()}>
          <Printer />
          Imprimir / PDF
        </button>
        <button
          className="pp-primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(message);
              setCopied("ok");
            } catch {
              setCopied("manual");
            }
          }}
        >
          {copied === "ok" ? (
            <>
              <Check />
              Copiado
            </>
          ) : (
            <>
              <Copy />
              {person ? "Copiar lista" : "Copiar pedido"}
            </>
          )}
        </button>
        {!person && (
          <>
            <div className="pp-pdf-status" role={pdfError ? "alert" : "status"}>
              {pdfError ? (
                <>
                  {pdfError}
                  <button
                    type="button"
                    className="pp-text"
                    onClick={() => {
                      setPdf(null);
                      retryPdf((v) => v + 1);
                    }}
                  >
                    Tentar novamente
                  </button>
                </>
              ) : (
                shareStatus ||
                (!pdfFile
                  ? "Preparando o arquivo PDF…"
                  : canSharePdf(pdfFile)
                    ? "Compartilhe o PDF e escolha o WhatsApp na janela do dispositivo."
                    : "Baixe o PDF e anexe o arquivo na conversa com o fornecedor.")
              )}
            </div>
            <button
              className="pp-primary pp-whatsapp"
              disabled={!pdfFile || !!pdfError || sharing}
              onClick={async () => {
                if (!pdfFile || sharing) return;
                setSharing(true);
                try {
                  const result = await sharePreparedPdf(pdfFile);
                  if (result === "opened")
                    setShareStatus(
                      "Compartilhamento aberto. Confirme o envio no WhatsApp.",
                    );
              if (result === "cancelled")
                setShareStatus("Compartilhamento cancelado. O PDF continua disponível.");
                  if (result === "unavailable") {
                    downloadPreparedPdf(pdfFile);
                    setShareStatus(
                      "PDF baixado. Abra o WhatsApp e anexe o arquivo na conversa.",
                    );
                  }
                } finally {
                  setSharing(false);
                }
              }}
            >
              {sharing
                ? "Abrindo compartilhamento…"
                : pdfFile && canSharePdf(pdfFile)
                  ? "Compartilhar PDF"
                  : "Baixar PDF para WhatsApp"}
            </button>
            {pdfFile && (
              <button
                className="pp-outline"
                disabled={sharing}
                onClick={() => downloadPreparedPdf(pdfFile)}
              >
                Baixar PDF
              </button>
            )}
            {shareStatus.startsWith("PDF baixado") && (
              <a
                className="pp-outline pp-whatsapp"
                href="https://wa.me/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir WhatsApp
              </a>
            )}
          </>
        )}
      </footer>
    </>
  );
}

const LIST = "obrigacao_preparo";
const ORDER = "piloto_pedido_compras";
const CATEGORIES = "piloto_preparo_categorias";
async function persist(table, id, conteudo, version, tenantId) {
  if (!canPrepare(previewSession()) || previewSession().tenantId !== tenantId)
    throw Error("A casa da sessão mudou. Reabra o preparo.");
  const versao = crypto.randomUUID();
  const query = supabase.from(table);
  const write = version
    ? query
        .update({ conteudo, versao })
        .eq("tenant_id", tenantId)
        .eq("registro_id", id)
        .eq("versao", version)
    : query.insert({
        tenant_id: tenantId,
        registro_id: id,
        conteudo,
        versao,
      });
  const { data, error } = await write.select("versao").single();
  if (error || data?.versao !== versao)
    throw Error(
      "Não foi possível confirmar a gravação. Reabra o preparo para conferir se houve outra alteração.",
    );
  return versao;
}

export default function Preparation({ items, members, start, exit, create }) {
  const [initial, setInitial] = useState(null);
  const [failed, setFailed] = useState(false);
  const [reload, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    async function load() {
      const { tenantId, userId } = previewSession();
      if (!canPrepare(previewSession())) throw Error();
      const records = [];
      for (let from = 0; ; from += 250) {
        const { data, error } = await supabase
          .from(LIST)
          .select("registro_id,versao,conteudo")
          .eq("tenant_id", tenantId)
          .order("registro_id")
          .range(from, from + 249);
        if (error) throw error;
        records.push(...data);
        if (data.length < 250) break;
      }
      const { data: draft, error: draftError } = await supabase
        .from(ORDER)
        .select("conteudo,versao")
        .eq("tenant_id", tenantId)
        .eq("registro_id", tenantId)
        .maybeSingle();
      if (draftError) throw draftError;
      const { data: categoryRegistry, error: categoryError } = await supabase
        .from(CATEGORIES)
        .select("conteudo,versao")
        .eq("tenant_id", tenantId)
        .eq("registro_id", tenantId)
        .maybeSingle();
      if (categoryError) throw categoryError;
      await refreshResource("inventory");
      const inventory = readValue("inventory");
      const products = buildCatalog(inventory, [
        ...records,
        ...(draft ? [draft] : []),
      ]);
      const used = new Set(records.flatMap((r) => r.conteudo.map((l) => l.id)));
      const lists = items
        .filter((i) => members.some((m) => m.id === i.memberId))
        .map((i) => {
          const row = records.find((r) => r.registro_id === i.id);
          return {
            ...i,
            rite: i.title,
            name: members.find((m) => m.id === i.memberId).name,
            version: row?.versao,
            excluded: i.done,
            lines: (row?.conteudo || []).map((l) => ({
              item: l.id,
              qty: l.qty,
              own: l.own,
            })),
          };
        })
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
        );
      if (!lists.length) throw Error();
      if (
        alive &&
        previewSession().tenantId === tenantId &&
        previewSession().userId === userId
      )
        setInitial({
          tenantId,
          lists,
          draft,
          categoryRegistry,
          products: products.map((p) => ({ ...p, used: used.has(p.id) })),
        });
    }
    load().catch(() => {
      if (alive) setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [reload]);
  return (
    <section className="axe-prep" aria-label="Preparo das obrigações">
      {initial ? (
        <Planner
          initial={initial}
          start={start}
          exit={exit}
          create={create}
          busy={busy}
          setBusy={setBusy}
        />
      ) : (
        <div className="pp-wrap">
          <header className="pp-intro">
            <h2>
              {failed
                ? "Não foi possível carregar as listas e o estoque."
                : "Consultando listas e estoque…"}
            </h2>
            {failed && (
              <button
                className="pp-primary"
                onClick={() => {
                  setFailed(false);
                  refresh(reload + 1);
                }}
              >
                Tentar novamente
              </button>
            )}
            <button className="pp-outline" onClick={exit}>
              Voltar
            </button>
          </header>
        </div>
      )}
    </section>
  );
}

function Planner({ initial, start, exit, create, busy, setBusy }) {
  const tenantId = initial.tenantId;
  const [all, setAll] = useState(initial.lists);
  const [products, setProducts] = useState(initial.products);
  const [selected, select] = useState(start);
  const current = all.find((l) => l.id === selected) || all[0];
  const date = current.date;
  const lists = all.filter((l) => l.date === date);
  const choose = (i) => select(lists[i].id);
  const active = lists.indexOf(current);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const [modal, show] = useState("");
  const [notice, notify] = useState("");
  const [removed, undo] = useState(null);
  const [purchases, setPurchases] = useState(false);
  const [reportCategory, setReportCategory] = useState(-1);
  const [draft, setDraft] = useState(initial.draft?.conteudo || []);
  const [draftVersion, setDraftVersion] = useState(initial.draft?.versao);
  const [customCategories, setCustomCategories] = useState(
    initial.categoryRegistry?.conteudo || [],
  );
  const [categoryVersion, setCategoryVersion] = useState(
    initial.categoryRegistry?.versao,
  );
  const categoryOptions = [
    ...groups.map((name, id) => ({ name, id })),
    ...[
      ...new Set([
        ...customCategories,
        ...products
          .filter((p) => typeof p.category === "string")
          .map((p) => p.category),
        ...draft
          .filter((p) => typeof p.category === "string")
          .map((p) => p.category),
      ]),
    ].map((name) => ({ id: name, name })),
  ];
  async function createCategory(name) {
    const found = categoryOptions.find((c) => norm(c.name) === norm(name));
    if (found) return found.id;
    let result;
    const ok = await run(async () => {
      const names = [...customCategories, name];
      const version = await persist(
        CATEGORIES,
        tenantId,
        names,
        categoryVersion,
        tenantId,
      );
      setCustomCategories(names);
      setCategoryVersion(version);
      result = name;
    });
    return ok ? result : undefined;
  }
  const [houseOnly, setHouseOnly] = useState(false);
  const [deductStock, setDeductStock] = useState(false);
  const person = lists[active];
  const dateLabel = new Date(date + "T12:00:00").toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const included = all.filter((l) => !l.excluded);
  const summary = consolidate(products, included, { houseOnly, deductStock });
  const draftSummary = draft.map((row) => ({ ...row, buy: row.qty, stock: 0 }));
  const reportRows = draftSummary.filter(
    (p) => reportCategory === -1 || p.category === reportCategory,
  );
  const dates = [...new Set(included.map((l) => l.date))].sort();
  const formatDay = (d) =>
    new Date(d + "T12:00:00").toLocaleDateString("pt-BR");
  const reportDate = dates.length
    ? dates.length === 1
      ? formatDay(dates[0])
      : formatDay(dates[0]) + " a " + formatDay(dates.at(-1))
    : "Nenhuma obrigação selecionada";
  const importNote =
    (houseOnly
      ? "Necessidades a cargo da casa."
      : "Necessidades de todos os responsáveis, incluindo o que cada filho providencia.") +
    " " +
    (deductStock
      ? "Saldo disponível descontado uma vez do total por item."
      : "Quantidades integrais, sem desconto de estoque.") +
    " " +
    included.length +
    " obrigações selecionadas.";
  const reportNote =
    "Itens e quantidades conferidos pelo zelador para este pedido.";
  function saveDraft(rows, nextProducts = products) {
    return run(async () => {
      const versao = await persist(
        ORDER,
        tenantId,
        rows,
        draftVersion,
        tenantId,
      );
      setDraft(rows);
      setDraftVersion(versao);
      setProducts(nextProducts);
    });
  }
  function addToDraft(p, qty) {
    const id = p.id ?? "avulso:" + crypto.randomUUID();
    const index = draft.findIndex((l) => l.id === id);
    const next =
      index < 0
        ? [
            ...draft,
            {
              id,
              name: p.name,
              unit: p.unit,
              category: p.category,
              qty,
              own: false,
            },
          ]
        : draft.map((l, i) =>
            i === index ? { ...l, qty: round(l.qty + qty) } : l,
          );
    if (next.some((l) => l.qty > 1000000)) {
      setError("Quantidade acima do limite de 1 milhão.");
      return false;
    }
    return saveDraft(next, p.id ? products : [...products, { ...p, id }]);
  }
  function importNeeds() {
    if (
      draft.length &&
      !window.confirm(
        "Substituir os itens deste pedido pelas necessidades selecionadas?",
      )
    )
      return;
    const rows = summary
      .filter(
        (p) =>
          p.buy > 0 && (reportCategory === -1 || p.category === reportCategory),
      )
      .map((p) => ({
        id: p.id,
        name: p.name,
        unit: p.unit,
        category: p.category,
        qty: p.buy,
        own: false,
      }));
    run(async () => {
      const versao = await persist(
        ORDER,
        tenantId,
        rows,
        draftVersion,
        tenantId,
      );
      setDraft(rows);
      setDraftVersion(versao);
      notify("Necessidades copiadas. Revise e ajuste o pedido.");
    });
  }
  const pending = summary.filter((p) => p.buy > 0).length;
  const close = () => {
    if (!saving.current) {
      show("");
      setError("");
    }
  };
  const done = (msg) => {
    close();
    notify(msg);
  };
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(""), 3500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  async function run(task) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Não foi possível salvar. Tente novamente.",
      );
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function modify(
    data,
    nextProducts = products,
    removedLine = null,
    keepOpen = false,
  ) {
    if (!data.lines) {
      setAll(all.map((l) => (l.id === person.id ? { ...l, ...data } : l)));
      return;
    }
    return run(async () => {
      const payload = data.lines.map((l) => {
        const { id, name, unit, category } = nextProducts.find(
          (p) => p.id === l.item,
        );
        if (l.qty > 1000000)
          throw Error("Quantidade acima do limite de 1 milhão.");
        return { id, name, unit, category, qty: l.qty, own: l.own };
      });
      const version = await persist(
        LIST,
        person.id,
        payload,
        person.version,
        tenantId,
      );
      setProducts(
        nextProducts.map((p) =>
          payload.some((l) => l.id === p.id) ? { ...p, used: true } : p,
        ),
      );
      setAll(
        all.map((l) => (l.id === person.id ? { ...l, ...data, version } : l)),
      );
      undo(removedLine);
      if (!keepOpen) {
        show("");
        notify("Lista salva.");
      }
    });
  }
  function editLine(i, patch) {
    const updated = { ...person.lines[i], ...patch };
    if (
      updated.qty === person.lines[i].qty &&
      updated.own === person.lines[i].own
    )
      return;
    const other = person.lines.findIndex(
      (l, j) => i !== j && l.item === updated.item && l.own === updated.own,
    );
    if (other >= 0) {
      modify({
        lines: person.lines
          .map((l, j) =>
            j === other ? { ...l, qty: round(l.qty + updated.qty) } : l,
          )
          .filter((_, j) => i !== j),
      });
      notify("Quantidades do mesmo responsável somadas.");
    } else
      modify({ lines: person.lines.map((l, j) => (i === j ? updated : l)) });
  }
  function add(p, qty, own) {
    const item = p.id ?? "avulso:" + crypto.randomUUID();
    const next = p.id
      ? products.map((row) => (row.id === item ? p : row))
      : [...products, { ...p, id: item }];
    const i = person.lines.findIndex((l) => l.item === item && l.own === own);
    const lines =
      i < 0
        ? [...person.lines, { item, qty, own }]
        : person.lines.map((l, j) =>
            j === i ? { ...l, qty: round(l.qty + qty) } : l,
          );
    return modify({ lines }, next, null, true);
  }
  const titles = {
    item: "Adicionar item",
    reportItem: "Adicionar ao pedido",
    stock: "Almoxarifado",
    personal: "Lista do filho",
    order: "Relatório para o fornecedor",
    copy: "Copiar itens de outra lista",
    date: "Data das obrigações",
    pick: "Listas para esta compra",
  };
  const templates = all.filter((l) => l.id !== person.id && l.lines.length);
  return (
    <>
      <div className="pp-wrap prep-content" inert={busy ? true : undefined}>
        <header className="pp-intro">
          <div>
            <h1>Preparo das obrigações</h1>
            {!purchases && (
              <button className="pp-text pp-date" onClick={() => show("date")}>
                <CalendarDays />
                {dateLabel}
                <ChevronDown />
              </button>
            )}
          </div>
          <div className="pp-row">
            <button
              className="pp-outline"
              aria-label="Voltar às obrigações"
              onClick={exit}
            >
              <ChevronRight className="pp-back" />
              Ver compromissos
            </button>
          </div>
        </header>
        {error && !modal && <p role="alert">{error}</p>}
        <div className="pp-switch">
          <button aria-pressed={!purchases} onClick={() => setPurchases(false)}>
            <UserRound />
            Por filho
          </button>
          <button aria-pressed={purchases} onClick={() => setPurchases(true)}>
            <ShoppingBasket />
            Relatório de compras
          </button>
        </div>
        <div
          className={"pp-layout " + (purchases ? "purchases" : "individual")}
        >
          <section className="pp-panel pp-left">
            <nav aria-label="Listas por filho">
              {lists.map((child, i) => (
                <button
                  key={i}
                  aria-pressed={i === active}
                  onClick={(e) => {
                    choose(i);
                    undo(null);
                    e.currentTarget.scrollIntoView({
                      block: "nearest",
                      inline: "nearest",
                    });
                  }}
                >
                  <span className="pp-avatar">{initials(child.name)}</span>
                  <span>{child.name}</span>
                </button>
              ))}
            </nav>
            <div className="pp-detail">
              <header className="pp-member">
                <div>
                  <div className="pp-row">
                    <h2>{person.rite}</h2>
                    <small>{person.time}</small>
                  </div>
                </div>
                <button
                  className="pp-outline"
                  disabled={!person.lines.length}
                  onClick={() => show("personal")}
                >
                  <Printer />
                  Lista do filho
                </button>
              </header>
              <div className="pp-grid pp-labels">
                <span>Item</span>
                <span>Quantidade</span>
                <span>Responsável</span>
              </div>
              {person.lines.map((l, i) => {
                const p = products.find((p) => p.id === l.item);
                return (
                  <div className="pp-grid pp-entry" key={l.item + "-" + l.own}>
                    <Product
                      p={p}
                      detail={categoryLabel(p.category) + " · " + p.unit}
                    />
                    <Quantity
                      p={p}
                      qty={l.qty}
                      update={(qty) => editLine(i, { qty })}
                    />
                    <div className={"pp-who " + (l.own ? "pp-self" : "")}>
                      <select
                        aria-label={"Responsável por " + p.name}
                        value={l.own ? "own" : "house"}
                        onChange={(e) =>
                          editLine(i, { own: e.target.value === "own" })
                        }
                      >
                        <option value="house">Casa</option>
                        <option value="own">Filho</option>
                      </select>
                      <ChevronDown />
                    </div>
                    <button
                      className="pp-icon pp-remove"
                      aria-label={"Remover " + p.name}
                      onClick={() => {
                        modify(
                          { lines: person.lines.filter((_, j) => j !== i) },
                          products,
                          { name: p.name, lines: person.lines },
                        );
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>
                );
              })}
              {!person.lines.length && (
                <p className="pp-empty">
                  Adicione o primeiro item de {person.name}.
                </p>
              )}
              {removed && (
                <div className="pp-undo">
                  {removed.name} removido.
                  <button
                    className="pp-text"
                    onClick={() => modify({ lines: removed.lines })}
                  >
                    Desfazer
                  </button>
                </div>
              )}
              <button className="pp-add" onClick={() => show("item")}>
                <Plus />
                Adicionar item
              </button>
              {!!templates.length && !person.lines.length && (
                <button className="pp-text" onClick={() => show("copy")}>
                  <Copy />
                  Copiar outra lista
                </button>
              )}
            </div>
          </section>
          {purchases && (
            <section className="pp-report">
              <header className="pp-report-head">
                <div>
                  <h2>Relatório de compras</h2>
                  <p>
                    Monte o pedido do fornecedor. Escolha os itens e defina as
                    quantidades.
                  </p>
                </div>
                <button
                  className="pp-primary"
                  disabled={!reportRows.some((p) => p.buy > 0)}
                  onClick={() => show("order")}
                >
                  <Printer />
                  Imprimir / enviar
                </button>
              </header>
              <details className="pp-selection">
                <summary>
                  Copiar necessidades das obrigações · {included.length} de{" "}
                  {all.length}
                </summary>
                <div className="pp-selection-actions">
                  <button
                    className="pp-text"
                    onClick={() =>
                      setAll(all.map((l) => ({ ...l, excluded: false })))
                    }
                  >
                    Selecionar todas
                  </button>
                  <button
                    className="pp-text"
                    onClick={() =>
                      setAll(all.map((l) => ({ ...l, excluded: true })))
                    }
                  >
                    Limpar seleção
                  </button>
                </div>
                {all.map((l) => (
                  <label key={l.id} className="pp-report-list">
                    <input
                      type="checkbox"
                      checked={!l.excluded}
                      onChange={(e) =>
                        setAll(
                          all.map((row) =>
                            row.id === l.id
                              ? { ...row, excluded: !e.target.checked }
                              : row,
                          ),
                        )
                      }
                    />
                    <span>
                      <b>{l.name}</b>
                      <small>
                        {l.rite} · {formatDay(l.date)}
                        {l.done ? " · Concluída" : ""} · {l.lines.length} itens
                      </small>
                    </span>
                  </label>
                ))}
                <div className="pp-import-options">
                  {" "}
                  <label>
                    <input
                      type="checkbox"
                      checked={houseOnly}
                      onChange={(e) => setHouseOnly(e.target.checked)}
                    />
                    Somente o que a casa providencia
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={deductStock}
                      onChange={(e) => setDeductStock(e.target.checked)}
                    />
                    Descontar saldo disponível do almoxarifado
                  </label>
                </div>
                <p className="pp-note">{importNote}</p>
              </details>
              <div className="pp-report-options">
                <label>
                  Itens para o fornecedor
                  <PreparationCategory
                    label="Itens para o fornecedor"
                    value={reportCategory}
                    options={categoryOptions}
                    create={createCategory}
                    onChange={setReportCategory}
                    all
                  />
                </label>
              </div>

              <div className="pp-report-edit">
                <button
                  className="pp-primary"
                  onClick={() => show("reportItem")}
                >
                  <Plus />
                  Adicionar ao pedido
                </button>
                <button
                  className="pp-outline"
                  disabled={
                    !summary.some(
                      (p) =>
                        p.buy > 0 &&
                        (reportCategory === -1 ||
                          p.category === reportCategory),
                    )
                  }
                  onClick={importNeeds}
                >
                  <Copy />
                  Copiar necessidades selecionadas
                </button>
              </div>
              <p className="pp-note">
                O pedido é salvo a cada alteração. Escolha a categoria, adicione
                os itens e confira as quantidades. Copiar obrigações é opcional.
              </p>
              <div className="pp-draft-table">
                <div className="pp-draft-row pp-labels">
                  <span>Item e categoria</span>
                  <span>Quantidade do pedido</span>
                  <span />
                </div>
                {reportRows.map((p) => (
                  <div className="pp-draft-row" key={p.id}>
                    <div>
                      <b>{p.name}</b>
                      <small>{p.unit}</small>
                      <PreparationCategory
                        label={"Categoria de " + p.name}
                        value={p.category}
                        options={categoryOptions}
                        create={createCategory}
                        onChange={(category) =>
                          saveDraft(
                            draft.map((l) =>
                              l.id === p.id ? { ...l, category } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <Quantity
                      p={p}
                      qty={p.qty}
                      update={(qty) =>
                        saveDraft(
                          draft.map((l) => (l.id === p.id ? { ...l, qty } : l)),
                        )
                      }
                    />
                    <button
                      className="pp-icon pp-remove"
                      aria-label={"Retirar do pedido " + p.name}
                      onClick={() =>
                        saveDraft(draft.filter((l) => l.id !== p.id))
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
                {!reportRows.length && (
                  <p className="pp-empty">
                    {draft.length
                      ? "Nenhum item nesta categoria. Adicione ao pedido ou altere a categoria de um item."
                      : "Seu pedido está vazio. Adicione aves e materiais ou copie as necessidades selecionadas."}
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
        <div className="pp-foot">
          As listas são salvas a cada alteração. A seleção para compra vale até
          fechar o preparo. O relatório pode reunir obrigações de datas
          diferentes.
        </div>
      </div>
      {busy && (
        <div role="status" className="pp-toast">
          Aguarde…
        </div>
      )}
      {notice && !busy && (
        <div className="pp-toast" role="status">
          <CircleCheck />
          {notice}
        </div>
      )}
      {modal && (
        <Modal busy={busy} key={modal} title={titles[modal]} close={close}>
          {error && (
            <p className="pp-body" role="alert">
              {error}
            </p>
          )}
          {modal === "pick" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                setAll(
                  all.map((l) =>
                    l.date === date
                      ? { ...l, excluded: !data.has(String(l.id)) }
                      : l,
                  ),
                );
                done("Compra recalculada com as listas selecionadas.");
              }}
            >
              <div className="pp-body">
                <p>
                  Desmarque quem ficou para outra data. A lista individual
                  continua disponível.
                </p>
                {lists.map((l) => (
                  <label className="stockline choose" key={l.id}>
                    <span>
                      <b>{l.name}</b>
                      <small>{l.rite}</small>
                    </span>
                    <input
                      type="checkbox"
                      name={l.id}
                      defaultChecked={!l.excluded}
                    />
                  </label>
                ))}
              </div>
              <footer>
                <button className="pp-primary">Recalcular compra</button>
              </footer>
            </form>
          )}
          {modal === "reportItem" && (
            <AddItem
              categoryOptions={categoryOptions}
              createCategory={createCategory}
              products={products}
              add={addToDraft}
              close={close}
              onlyReport
              initialCategory={reportCategory}
            />
          )}
          {modal === "item" && (
            <AddItem
              categoryOptions={categoryOptions}
              createCategory={createCategory}
              products={products}
              add={add}
              close={close}
            />
          )}
          {["personal", "order"].includes(modal) && (
            <Report
              categoryOptions={categoryOptions}
              version={draftVersion}
              person={modal === "personal" ? person : null}
              products={products}
              date={dateLabel}
              summary={modal === "order" ? draftSummary : summary}
              {...(modal === "order"
                ? {
                    date: new Date().toLocaleDateString("pt-BR"),
                    initialCategory: reportCategory,
                    reportNote,
                  }
                : {})}
            />
          )}
          {modal === "stock" && (
            <div className="pp-body">
              <p>
                Saldos disponíveis na abertura do preparo, descontadas as
                reservas. O pedido não dá baixa. Para atualizar os saldos,
                reabra o preparo.
              </p>
              {products
                .filter((p) => !p.id.startsWith("avulso:"))
                .map((p) => (
                  <div className="stockline" key={p.id}>
                    <Product p={p} />
                    <b>
                      {fmt(p.stock)} {p.unit}
                    </b>
                  </div>
                ))}
              {!products.some((p) => !p.id.startsWith("avulso:")) && (
                <p>Não há itens ativos no almoxarifado.</p>
              )}
            </div>
          )}
          {modal === "date" && (
            <div className="pp-body pp-catalog">
              {[...new Set(all.map((l) => l.date))].map((d) => (
                <button
                  key={d}
                  onClick={() => {
                    select(all.find((l) => l.date === d).id);
                    undo(null);
                    close();
                  }}
                >
                  {new Date(d + "T12:00:00").toLocaleDateString("pt-BR", {
                    dateStyle: "long",
                  })}
                  {d === date ? <Check /> : <ChevronRight />}
                </button>
              ))}
            </div>
          )}
          {modal === "copy" && (
            <div className="pp-body pp-catalog">
              <p>
                Copie quantidades e responsáveis para {person.name}. A ficha
                reservada permanece separada.
              </p>
              {templates.map((l) => (
                <button
                  key={l.id}
                  onClick={() =>
                    modify({ lines: l.lines.map((line) => ({ ...line })) })
                  }
                >
                  <span>
                    {l.name} · {l.rite}
                    <small>{l.date.split("-").reverse().join("/")}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
