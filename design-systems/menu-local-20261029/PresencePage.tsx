import React, { useEffect, useState } from "react";
import {
  House,
  MapPin,
  CalendarDays,
  HandHeart,
  ChartNoAxesCombined,
  Eye,
  Save,
  Plus,
  LockKeyhole,
  ArrowUpRight,
} from "lucide-react";
import { authFetch } from "../../src/lib/authenticatedFetch";
import { WorkflowDialog } from "./WorkflowUI";
import { previewSession } from "./remote/session";
import {
  Card,
  Call,
  Locator,
  eligible,
  date,
  type Row,
} from "./PresenceShared";
const tabs = [
  ["Perfil", House],
  ["Localização", MapPin],
  ["Giras e eventos", CalendarDays],
  ["Atendimentos", HandHeart],
  ["Visibilidade", ChartNoAxesCombined],
] as const;
const days = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];
async function resize(file: File) {
  if (
    file.size > 12000000 ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type)
  )
    throw Error("Use JPG, PNG ou WebP de até 12 MB.");
  const im = await createImageBitmap(file);
  const c = document.createElement("canvas"),
    scale = Math.min(1, 1300 / Math.max(im.width, im.height));
  c.width = Math.max(1, im.width * scale);
  c.height = Math.max(1, im.height * scale);
  c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
  im.close();
  return c.toDataURL("image/webp", 0.8);
}
export default function PresencePage({
  tenant,
  house,
}: {
  tenant: string;
  house: string;
}) {
  const [data, set] = useState<Row>(),
    [p, edit] = useState<Row>({}),
    [tab, go] = useState(0),
    [busy, lock] = useState(false),
    [msg, info] = useState(""),
    [err, fail] = useState(""),
    [dialog, open] = useState(""),
    [room, call] = useState<Row>(),
    [dirty, mark] = useState(false);
  const api = "/api/v1/presenca-publica?tenantId=" + tenant;
  function patch(obj: Row) {
    edit((prev) => ({ ...prev, ...obj }));
    mark(true);
    info("");
    fail("");
  }
  async function run(action = "", extra: Row = {}) {
    if (busy) return;
    lock(true);
    info("");
    fail("");
    try {
      const r = await authFetch(api, {
        cache: "no-store",
        ...(action && action !== "refresh"
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                revision: data?.revision,
                profile: action === "save" ? p : undefined,
                ...extra,
              }),
            }
          : {}),
      });
      const v = await r.json();
      if (!r.ok) throw Error(v.error || "Não foi possível concluir.");
      if (action === "join") {
        call(v);
        return;
      }
      if (action === "refresh" || action === "resolve") {
        set({
          ...data,
          requests: v.requests,
          sessions: v.sessions,
          videoReady: v.videoReady,
          videoActive: v.videoActive,
          stats: v.stats,
        });
        return;
      }
      set(v);
      if (!action || action === "save") {
        const profile = previewSession().profile;
        edit({
          name: house,
          leader: profile.zelador || "",
          onsite: true,
          open: {},
          gallery: [],
          ...v.profile,
        });
        mark(false);
      }
      info(
        (
          {
            save: "Rascunho salvo.",
            resolve: "Solicitação arquivada.",
          } as Row
        )[action] || "",
      );
    } catch (e: any) {
      fail(e.message);
    } finally {
      lock(false);
      open("");
    }
  }
  useEffect(() => {
    void run();
  }, [tenant]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  async function locate() {
    const cep = p.cep?.replace(/\D/g, "") || "";
    if (cep.length !== 8) return fail("Digite os oito números do CEP.");
    lock(true);
    fail("");
    try {
      const r = await fetch("/api/v1/public/cep/" + cep);
      const v = await r.json();
      if (!r.ok) throw Error(v.error);
      patch({
        street: v.logradouro,
        district: v.bairro,
        city: v.cidade,
        uf: v.estado,
        point: null,
      });
      info("Endereço preenchido. Marque o ponto no mapa.");
    } catch {
      fail("CEP não encontrado. Preencha o endereço manualmente.");
    } finally {
      lock(false);
    }
  }
  function field(
    k: string,
    title: string,
    max = 100,
    long = false,
    placeholder = "",
  ) {
    const props = {
      value: p[k] || "",
      maxLength: max,
      placeholder,
      onChange: (e: any) =>
        patch({
          [k]: k === "uf" ? e.target.value.toUpperCase() : e.target.value,
        }),
    };
    return (
      <label className={long ? "pp-wide" : ""}>
        {title}
        {long ? <textarea rows={3} {...props} /> : <input {...props} />}
      </label>
    );
  }
  const check = (k: string, title: string) => (
    <label className="pp-check">
      <input
        type="checkbox"
        checked={!!p[k]}
        onChange={(e) => patch({ [k]: e.target.checked })}
      />
      {title}
    </label>
  );
  function photo(k: string, label: string) {
    return (
      <div>
        <b>{label}</b>
        <div className="pp-photos">
          {(k === "gallery" ? p.gallery : p[k] ? [p[k]] : []).map(
            (url: string, i: number) => (
              <button
                key={i}
                type="button"
                aria-label={"Remover " + label + " " + (i + 1)}
                onClick={() =>
                  patch({
                    [k]:
                      k === "gallery"
                        ? p.gallery.filter((_: string, j: number) => i !== j)
                        : "",
                  })
                }
              >
                <img src={url} alt="" />
                <span>Remover</span>
              </button>
            ),
          )}
          {(k === "gallery" ? p.gallery.length < 4 : !p[k]) && (
            <label className="pp-add">
              <Plus size={18} />
              Adicionar
              <input
                type="file"
                aria-label={label}
                accept="image/jpeg,image/png,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = "";
                  lock(true);
                  try {
                    const url = await resize(file);
                    patch({ [k]: k === "gallery" ? [...p.gallery, url] : url });
                  } catch (e: any) {
                    fail(e.message);
                  } finally {
                    lock(false);
                  }
                }}
              />
            </label>
          )}
        </div>
      </div>
    );
  }
  if (!data)
    return err ? (
      <div role="alert">
        {err}
        <button onClick={() => run()}>Tentar novamente</button>
      </div>
    ) : (
      <p>Carregando perfil e agenda…</p>
    );
  const events = data.agenda
    .filter((e: Row) => Object.hasOwn(p.open, e.id))
    .map((e: Row) => ({ ...e, gate: p.open[e.id] }));
  const view = {
    ...p,
    events,
    point:
      p.point && !p.exact
        ? { lat: +p.point.lat.toFixed(2), lng: +p.point.lng.toFixed(2) }
        : p.point,
  };
  const stats = data.stats;
  return (
    <div className="pp-house">
      <nav aria-label="Presença pública">
        {tabs.map(([label, Icon], i) => (
          <button
            type="button"
            key={label}
            aria-pressed={i === tab}
            onClick={() => go(i)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <div className="pp-cols">
        <section>
          <header>
            <h2>
              {
                [
                  "Perfil da casa",
                  "Como chegar",
                  "Encontros abertos",
                  "Atendimento ao consulente",
                  "Visibilidade e desempenho",
                ][tab]
              }
            </h2>
            <button type="button" onClick={() => open("preview")}>
              <Eye size={16} />
              Ver prévia
            </button>
          </header>
          <fieldset disabled={busy}>
            {tab === 0 && (
              <>
                {photo("avatar", "Foto do perfil")}
                {photo("cover", "Capa")}
                {field("name", "Nome da casa")}
                {field("leader", "Dirigente espiritual")}
                <label>
                  Tradição
                  <select
                    value={
                      ["", "Umbanda", "Candomblé", "Jurema", "Mista"].includes(
                        p.tradition || "",
                      )
                        ? p.tradition || ""
                        : "Outra"
                    }
                    onChange={(e) => patch({ tradition: e.target.value })}
                  >
                    {[
                      "",
                      "Umbanda",
                      "Candomblé",
                      "Jurema",
                      "Mista",
                      "Outra",
                    ].map((t) => (
                      <option key={t} value={t}>
                        {t || "Selecione"}
                      </option>
                    ))}
                  </select>
                </label>
                {p.tradition &&
                  !["Umbanda", "Candomblé", "Jurema", "Mista"].includes(
                    p.tradition,
                  ) &&
                  field("tradition", "Como a casa se identifica", 80)}
                {field(
                  "about",
                  "História e apresentação",
                  700,
                  true,
                  "Conte um pouco sobre a comunidade e como recebe visitantes.",
                )}
                <div className="pp-wide">
                  {photo("gallery", "Fotos da casa · até 4")}
                  <p>Use apenas fotos autorizadas para divulgação.</p>
                </div>
              </>
            )}
            {tab === 1 && (
              <>
                {field("cep", "CEP", 9, false, "00000-000")}
                <button type="button" onClick={locate}>
                  Buscar CEP
                </button>
                {field("street", "Rua", 140)}
                {field("number", "Número", 15)}
                {field("district", "Bairro", 80)}
                {field("city", "Cidade", 80)}
                {field("uf", "UF", 2)}
                {field(
                  "contact",
                  "WhatsApp público",
                  80,
                  false,
                  "DDD e número",
                )}
                {field(
                  "instagram",
                  "Instagram",
                  180,
                  false,
                  "https://instagram.com/…",
                )}
                {field(
                  "facebook",
                  "Facebook",
                  180,
                  false,
                  "https://facebook.com/…",
                )}
                <div className="pp-wide">
                  <b>Ponto no mapa</b>
                  <p>
                    Toque no mapa ou arraste o marcador. A localização do
                    dispositivo só serve se você estiver na casa.
                  </p>
                  <Locator p={p} change={(point) => patch({ point })} />
                  <button
                    onClick={() =>
                      navigator.geolocation.getCurrentPosition(
                        (v) =>
                          patch({
                            point: {
                              lat: v.coords.latitude,
                              lng: v.coords.longitude,
                            },
                          }),
                        () => fail("Marque a localização manualmente."),
                      )
                    }
                  >
                    Usar minha localização
                  </button>
                  {check("exact", "Divulgar rua, número e ponto exato")}
                  <p>
                    Com esta opção desligada, o ponto é aproximado. Evite
                    colocar o endereço nos textos e nas fotos.
                  </p>
                </div>
                {field("accessibility", "Acessibilidade", 200, true)}
                <div className="pp-wide">
                  {[
                    "Rampa",
                    "Banheiro acessível",
                    "Entrada sem degraus",
                    "Vaga acessível",
                  ].map((t) => {
                    const list = (p.accessibility || "")
                      .split("; ")
                      .filter(Boolean);
                    return (
                      <label className="pp-check" key={t}>
                        <input
                          type="checkbox"
                          checked={list.includes(t)}
                          onChange={(e) =>
                            patch({
                              accessibility: (e.target.checked
                                ? [...list, t]
                                : list.filter((v: string) => v !== t)
                              ).join("; "),
                            })
                          }
                        />
                        {t}
                      </label>
                    );
                  })}
                </div>
              </>
            )}
            {tab === 2 && (
              <>
                <div className="pp-wide">
                  <p>
                    Selecione apenas encontros abertos. O portal usa título,
                    data e hora do calendário da casa.
                  </p>
                  {data.agenda.map((e: Row) => (
                    <div key={e.id} className="pp-line">
                      <label className="pp-check">
                        <input
                          type="checkbox"
                          checked={Object.hasOwn(p.open, e.id)}
                          onChange={(v) => {
                            const next = { ...p.open };
                            if (v.target.checked) next[e.id] = "";
                            else delete next[e.id];
                            patch({ open: next });
                          }}
                        />
                        {e.title} · {e.date.split("-").reverse().join("/")} às{" "}
                        {e.time}
                      </label>
                      {Object.hasOwn(p.open, e.id) && (
                        <label>
                          Abertura dos portões
                          <input
                            type="time"
                            max={e.time}
                            value={p.open[e.id]}
                            onChange={(v) =>
                              patch({
                                open: { ...p.open, [e.id]: v.target.value },
                              })
                            }
                          />
                        </label>
                      )}
                    </div>
                  ))}
                  {!data.agenda.length && (
                    <p>Nenhum encontro futuro com horário definido.</p>
                  )}
                  <a href="#calendar">
                    Abrir Giras <ArrowUpRight size={15} />
                  </a>
                  {p.event && (
                    <p>Registro anterior para conferência · {p.event}</p>
                  )}
                </div>
                {field(
                  "visit",
                  "Orientações para a primeira visita",
                  450,
                  true,
                )}
                {field("rules", "Regras de participação", 400, true)}
              </>
            )}
            {tab === 3 && (
              <>
                <div className="pp-wide">
                  {check("onsite", "Presencial")}
                  {check("online", "Online")}
                  {check("requests", "Aceitar solicitações de contato")}
                  {p.online &&
                    check(
                      "video",
                      "Permitir sala de vídeo em horários confirmados",
                    )}
                  <p>
                    {data.videoReady
                      ? "Vídeo disponível a partir de dez minutos antes do horário."
                      : "Serviço de vídeo indisponível."}{" "}
                    A sala abre quando o responsável entra.
                  </p>
                  <h3>Solicitações de contato</h3>
                  <p>
                    Combine o horário com a pessoa e registre o atendimento na
                    agenda. Arquivar encerra apenas a solicitação.
                  </p>
                  {data.requests.map((v: Row) => (
                    <div className="pp-line" key={v.person}>
                      {v.name} · {v.request} · {date(v.stamp)}
                      <button
                        onClick={() => run("resolve", { person: v.person })}
                      >
                        Arquivar
                      </button>
                    </div>
                  ))}
                  {!data.requests.length && (
                    <p>Nenhuma solicitação pendente.</p>
                  )}
                  <h3>Horários confirmados</h3>
                  {data.sessions.map((a: Row) => (
                    <div className="pp-line" key={a.id}>
                      {a.name} · {date(a.starts)}
                      {data.videoReady && data.videoActive && eligible(a) && (
                        <button onClick={() => run("join", { id: a.id })}>
                          Abrir sala
                        </button>
                      )}
                    </div>
                  ))}
                  {!data.sessions.length && <p>Sem atendimentos futuros.</p>}
                  <button onClick={() => run("refresh")}>
                    Atualizar agenda
                  </button>
                </div>
              </>
            )}
            {tab === 4 && (
              <>
                <div className="pp-wide">
                  <h3>Perfil privado</h3>
                  <p>A publicação está desativada. Use Ver prévia para conferir o rascunho.</p>
                  <h3>Atividade no portal</h3>
                  <div className="pp-stats">
                    {[
                      ["view", "Visualizações"],
                      ["fav", "Favoritos atuais"],
                      ["requests", "Solicitações"],
                      ["route", "Cliques em rotas"],
                      ["contact", "Cliques em contatos"],
                    ].map(([k, t]) => (
                      <div key={k}>
                        <strong>{stats[k] || 0}</strong>
                        {t}
                      </div>
                    ))}
                  </div>
                  <p>
                    Contagem desde a primeira publicação. Uma pessoa pode abrir
                    o perfil várias vezes.
                  </p>
                </div>
              </>
            )}
          </fieldset>
          {err && <p role="alert">{err}</p>}
          {msg && <p role="status">{msg}</p>}
          <footer>
            <span>
              <LockKeyhole size={14} />{" "}
              {dirty
                ? "Alterações pendentes"
                : data.updatedAt
                    ? "Salvo em " + date(data.updatedAt)
                    : "Rascunho privado"}
            </span>
            <button
              className="pp-primary"
              disabled={busy || (!dirty && !!data.revision)}
              onClick={() => run("save")}
            >
              <Save size={16} />
              Salvar rascunho
            </button>
          </footer>
        </section>
        <aside>
          <Card p={view} compact />
          <section>
            <h2>
              <CalendarDays size={19} />
              Agenda do portal
            </h2>
            <p>{data.enabled ? "Portal habilitado" : "Portal desabilitado"}</p>
            {data.hours.map((h: Row, i: number) => (
              <p key={i}>
                {days[h.weekday]} · {h.start} às {h.end}
              </p>
            ))}
            <h3>Trabalhos com autoagendamento</h3>
            {data.services.map((s: Row, i: number) => (
              <p key={i}>
                {s.name} · {s.duration} min
              </p>
            ))}
            {!data.services.length && <p>Nenhum trabalho habilitado.</p>}
            <a href="#care">Gerenciar atendimentos ↗</a>
            <a
              href={"/consulente/" + tenant + "/atendimentos"}
              target="_blank"
              rel="noreferrer"
            >
              Abrir acesso do consulente ↗
            </a>
          </section>
        </aside>
      </div>
      {dialog && (
        <WorkflowDialog
          open
          onOpenChange={() => open("")}
          title="Prévia do perfil" description="Esta prévia é privada.">
          <div className="pp-house pp-preview"><Card p={view}/>{view.point && <Locator p={view} />}</div>
        </WorkflowDialog>
      )}
      {room && <Call room={room} close={() => call(undefined)} />}
    </div>
  );
}
import "./presenceExtra.css";
