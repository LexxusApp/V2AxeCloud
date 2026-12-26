import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Call,
  Card,
  Locator,
  date,
  eligible,
  type Row,
} from "./PresenceShared";
import "./presenceExtra.css";
const base = location.pathname.replace(/\/$/, "");
const login = "/consulente/" + base.split("/").at(-2) + "/atendimentos";
async function api(action?: string, extra: Row = {}) {
  const r = await fetch(
    base + (action ? "/acao" : "/perfil"),
    action
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...extra }),
        }
      : { cache: "no-store" },
  );
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => ({}))).error ||
        "Não foi possível concluir. Tente novamente.",
    );
  return r.json();
}
function Portal() {
  const [data, set] = useState<Row>(),
    [err, fail] = useState(""),
    [room, call] = useState<Row>(),
    [busy, lock] = useState(false);
  useEffect(() => {
    api()
      .then((v) => {
        set(v);
        if (v.profile) void api("view").catch(() => {});
      })
      .catch((e) => fail(e.message));
  }, []);
  const { profile: p, mine } = data || {};
  async function act(k: string, obj: Row = {}) {
    lock(true);
    fail("");
    try {
      const r = await api(k, obj);
      if (k === "join") call(r);
      else set({ ...data, mine: { ...mine, ...r } });
    } catch (e: any) {
      fail(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="pp-house">
      <header>
        <h2>AxéCloud · Portal do Consulente</h2>
        <a href={login} target="_blank" rel="noreferrer">
          {mine ? "Minha agenda" : "Entrar com WhatsApp"} ↗
        </a>
      </header>
      <h1>Mapa piloto</h1>
      {err && <p role="alert">{err}</p>}
      {!data && !err && <p>Carregando…</p>}
      {data && !p && (
        <section>
          <h2>Nenhuma casa publicada no piloto</h2>
          <p>Quando a casa disponibilizar seu perfil, ele aparecerá aqui.</p>
        </section>
      )}
      {p && (
        <>
          <Locator p={p} />
          <Card p={p} track={(k) => void api(k).catch(() => {})} />
          <section>
            {!mine ? (
              <>
                <h2>Já tem cadastro na casa?</h2>
                <p>
                  Entre pelo WhatsApp na aba de acesso e volte aqui para
                  atualizar o mapa e ver suas opções.
                </p>
                <a href={login} target="_blank" rel="noreferrer">
                  Acessar como consulente ↗
                </a>
                <button onClick={() => location.reload()}>
                  Atualizar mapa
                </button>
              </>
            ) : (
              <>
                <div className="pp-actions">
                  <button
                    disabled={busy}
                    onClick={() => act("favorite", { active: !mine.fav })}
                  >
                    {mine.fav ? "♥ Remover dos favoritos" : "♡ Favoritar casa"}
                  </button>
                  {mine.request ? (
                    <button disabled={busy} onClick={() => act("cancel")}>
                      Cancelar pedido · {mine.request}
                    </button>
                  ) : (
                    p.requests &&
                    ["Presencial", "Online"]
                      .filter((_, i) => (i ? p.online : p.onsite))
                      .map((mode) => (
                        <button
                          className="pp-primary"
                          disabled={busy}
                          key={mode}
                          onClick={() => act("request", { mode })}
                        >
                          Solicitar contato · {mode}
                        </button>
                      ))
                  )}
                </div>
                {p.requests && (
                  <p>
                    {mine.request
                      ? "Pedido enviado. Aguarde o contato da casa."
                      : "Solicitar contato não reserva um horário."}
                  </p>
                )}
                {p.video &&
                  mine.appointments.filter(eligible).map((a: Row) => (
                    <button
                      disabled={busy}
                      key={a.id}
                      onClick={() => act("join", { id: a.id })}
                    >
                      Entrar na sala · {date(a.starts_at)}
                    </button>
                  ))}
              </>
            )}
          </section>
        </>
      )}
      {room && <Call room={room} close={() => call(undefined)} />}
    </div>
  );
}
document.body.className = "pp-visitor";
createRoot(document.querySelector("main")!).render(<Portal />);
