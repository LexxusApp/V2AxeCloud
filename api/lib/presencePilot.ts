import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join as pathJoin } from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";
import { studyVideoConfig, validVideoConfig } from "./studyVideoRoutes.js";
import { readPresence } from "./presenceDraft.js";
import { CARE_PILOT_TENANT as tenant } from "../../lib/care.js";

let conn: DatabaseSync;
function db() {
  if (conn) return conn;
  const dir = pathJoin(homedir(), ".axecloud", "presence", tenant);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(pathJoin(dir, "pilot.sqlite"));
  sql.exec(
    "PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,rev INTEGER,draft TEXT,live TEXT,saved TEXT); CREATE TABLE IF NOT EXISTS actions(person TEXT PRIMARY KEY,fav INTEGER DEFAULT 0,request TEXT,stamp TEXT); CREATE TABLE IF NOT EXISTS totals(metric TEXT PRIMARY KEY,n INTEGER); CREATE TABLE IF NOT EXISTS rooms(appointment TEXT PRIMARY KEY,room TEXT,person TEXT,start TEXT);",
  );
  const prev = readPresence(tenant);
  sql
    .prepare("INSERT OR IGNORE INTO state VALUES(1,?,?,NULL,NULL)")
    .run(prev.revision, JSON.stringify(prev.profile));
  conn = sql;
  return sql;
}
type Row = Record<string, any>;
function state() {
  const s = db().prepare("SELECT * FROM state WHERE id=1").get() as Row;
  return {
    revision: s.rev,
    profile: JSON.parse(s.draft),
    live: JSON.parse(s.live),
    updatedAt: s.saved,
  };
}
export class PresenceError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
function check(ok: unknown, text: string, status = 400) {
  if (!ok) throw new PresenceError(text, status);
}
const limits = {
  name: 100,
  leader: 100,
  tradition: 80,
  about: 700,
  visit: 450,
  accessibility: 200,
  area: 120,
  event: 150,
  contact: 80,
  cep: 9,
  street: 140,
  number: 15,
  district: 80,
  city: 80,
  uf: 2,
  instagram: 180,
  facebook: 180,
  rules: 400,
};
async function image(value: unknown) {
  if (!value) return "";
  check(
    typeof value === "string" &&
      value.length <= 1200000 &&
      /^data:image\/(webp|jpeg|png);base64,/.test(value),
    "Imagem inválida.",
  );
  try {
    const buf = Buffer.from(String(value).split(",")[1], "base64");
    const img = sharp(buf, { limitInputPixels: 10000000 });
    const meta = await img.metadata();
    if (!["jpeg", "webp", "png"].includes(meta.format)) throw Error();
    const bytes = await img
      .rotate()
      .resize(1400, 1000, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    if (bytes.length > 800000) throw Error();
    return "data:image/webp;base64," + bytes.toString("base64");
  } catch {
    throw new PresenceError("Use uma imagem menor em JPG, PNG ou WebP.");
  }
}
export async function events(sb: any) {
  const date = new Date(Date.now() - 10800000).toISOString().slice(0, 10);
  const [{ data, error }, closed] = await Promise.all([
    sb
      .from("calendario_axe")
      .select("id,titulo,data,hora,tipo,status_confirmacao")
      .eq("tenant_id", tenant)
      .gte("data", date)
      .order("data"),
    sb
      .from("piloto_gira_preparacao")
      .select("event_id")
      .eq("tenant_id", tenant)
      .eq("encerrada", true),
  ]);
  if (error || closed.error) throw Error("agenda");
  const done = new Set(closed.data.map((v: Row) => v.event_id));
  return data
    .filter(
      (v: Row) =>
        !done.has(v.id) &&
        !/(obrigação|obrigacao)/i.test(v.tipo) &&
        !/cancelad|encerrad/i.test(v.status_confirmacao) &&
        v.hora &&
        Date.parse(
          String(v.data).slice(0, 10) + "T" + v.hora.slice(0, 5) + ":00-03:00",
        ) > Date.now(),
    )
    .map((v: Row) => ({
      id: v.id,
      title: v.titulo,
      date: String(v.data).slice(0, 10),
      time: v.hora.slice(0, 5),
    }));
}
export async function clean(raw: Row, agenda: Row[]) {
  const p: Row = {};
  for (const [key, max] of Object.entries(limits)) {
    const v = raw?.[key] ?? "";
    check(
      typeof v === "string" && v.length <= max,
      "Confira os campos do perfil.",
    );
    p[key] = v.trim();
  }
  check(p.name, "Informe o nome da casa.");
  for (const k of ["instagram", "facebook"])
    if (p[k])
      check(
        new RegExp("^https://(www\\.)?" + k + "\\.com/[^\\s]+$", "i").test(
          p[k],
        ),
        "Confira o link do " + k + ".",
      );
  for (const k of ["exact", "onsite", "online", "requests", "video"])
    p[k] = raw[k] === true;
  if (!p.online) p.video = false;
  if (raw.point) {
    const { lat, lng } = raw.point;
    check(
      Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 85 &&
        Math.abs(lng) <= 180,
      "Marque uma localização válida.",
    );
    p.point = { lat, lng };
  }
  p.open = agenda
    .filter((e) => Object.hasOwn(raw.open || {}, e.id))
    .map((e) => {
      const gate = String(raw.open[e.id]);
      check(
        !gate || (/^([01]\d|2[0-3]):[0-5]\d$/.test(gate) && gate <= e.time),
        "A abertura deve ocorrer até o início do evento.",
      );
      return [e.id, gate];
    });
  p.open = Object.fromEntries(p.open);
  const gallery = Array.isArray(raw.gallery) ? raw.gallery.slice(0, 4) : [];
  const [cover, avatar, ...photos] = await Promise.all(
    [raw.cover, raw.avatar, ...gallery].map(image),
  );
  return { ...p, cover, avatar, gallery: photos.filter(Boolean) } as Row;
}
export function project(p: Row, agenda: Row[]) {
  const { cep, area, event, open, point, street, number, exact, ...safe } = p;
  return {
    ...safe,
    exact,
    street: exact ? street : "",
    number: exact ? number : "",
    point: point
      ? exact
        ? point
        : {
            lat: Math.round(point.lat * 100) / 100,
            lng: Math.round(point.lng * 100) / 100,
          }
      : null,
    events: agenda
      .filter((v) => Object.hasOwn(open || {}, v.id))
      .map(({ id, ...e }) => ({ ...e, gate: open[id] })),
  };
}
export async function update(body: Row, agenda: Row[]) {
  const old = state();
  check(["save", "publish", "hide"].includes(body.action), "Ação inválida.");
  check(
    body.revision === old.revision,
    "O perfil mudou em outra aba. Atualize a página.",
    409,
  );
  const p =
    body.action === "hide" ? old.profile : await clean(body.profile, agenda);
  if (body.action === "publish") {
    check(
      p.tradition && p.city && /^[A-Z]{2}$/.test(p.uf) && p.point,
      "Informe a tradição, cidade, UF e marque o ponto no mapa.",
    );
    check(
      !p.exact || (p.street && p.number),
      "Informe rua e número para divulgar o endereço completo.",
    );
    check(
      !p.requests || p.online || p.onsite,
      "Selecione a modalidade de atendimento.",
    );
  }
  const live =
    body.action === "hide" ? null : body.action === "publish" ? p : old.live;
  check(
    db()
      .prepare(
        "UPDATE state SET draft=?,live=?,rev=rev+1,saved=? WHERE id=1 AND rev=?",
      )
      .run(
        JSON.stringify(p),
        live ? JSON.stringify(live) : null,
        new Date().toISOString(),
        old.revision,
      ).changes,
    "O perfil mudou em outra aba. Atualize a página.",
    409,
  );
}
export function manager(overview: Row, agenda: Row[]) {
  const { live, ...draft } = state();
  const stats = Object.fromEntries(
    db()
      .prepare("SELECT * FROM totals")
      .all()
      .map((v) => [v.metric, v.n]),
  );
  const people = new Map(overview.people.map((v: Row) => [v.id, v.name]));
  const requests = db()
    .prepare(
      "SELECT person,request,stamp FROM actions WHERE request IS NOT NULL ORDER BY stamp DESC",
    )
    .all()
    .map((v) => ({ ...v, name: people.get(v.person) || "Consulente" }));
  const sessions = overview.appointments
    .filter(
      (a: Row) =>
        ["confirmed", "in_progress"].includes(a.status) &&
        !a.walk_in &&
        Date.parse(a.ends_at) > Date.now(),
    )
    .map((a: Row) => ({
      id: a.id,
      name: people.get(a.person_id),
      starts: a.starts_at,
      ends: a.ends_at,
    }));
  return {
    ...draft,
    published: !!live,
    changed: !!live && JSON.stringify(live) !== JSON.stringify(draft.profile),
    agenda,
    requests,
    sessions,
    videoReady: validVideoConfig(studyVideoConfig()),
    videoActive: !!live?.video,
    stats: {
      ...stats,
      fav: db().prepare("SELECT count(*) AS n FROM actions WHERE fav=1").get()
        ?.n,
    },
    hours: overview.settings?.weekly_hours || [],
    enabled: overview.settings?.enabled === true,
    services: overview.services
      .filter((s: Row) => s.active && s.public_booking)
      .map((s: Row) => ({ name: s.name, duration: s.duration_minutes })),
  };
}
function count(k: string) {
  db()
    .prepare(
      "INSERT INTO totals VALUES(?,1) ON CONFLICT(metric) DO UPDATE SET n=n+1",
    )
    .run(k);
}
export function visitorInfo(person: string) {
  const a = db()
    .prepare("SELECT fav,request FROM actions WHERE person=?")
    .get(person);
  return { fav: !!a?.fav, request: a?.request || null };
}
export function published() {
  return state().live;
}
export function action(person: string, body: Row, owner = false) {
  if (owner) {
    check(
      body.action === "resolve" && typeof body.person === "string",
      "Solicitação inválida.",
    );
    db()
      .prepare("UPDATE actions SET request=NULL WHERE person=?")
      .run(body.person);
    return;
  }
  const p = published();
  check(p, "Perfil indisponível.", 404);
  if (["view", "route", "contact"].includes(body.action)) {
    count(body.action);
    return;
  }
  check(person, "Entre com o acesso do consulente.", 401);
  if (body.action === "favorite")
    db()
      .prepare(
        "INSERT INTO actions(person,fav) VALUES(?,?) ON CONFLICT(person) DO UPDATE SET fav=excluded.fav",
      )
      .run(person, body.active === true ? 1 : 0);
  else if (body.action === "request") {
    check(
      p.requests &&
        (body.mode === "Online"
          ? p.online
          : body.mode === "Presencial" && p.onsite),
      "Modalidade indisponível.",
    );
    const result = db()
      .prepare(
        "INSERT INTO actions(person,request,stamp) VALUES(?,?,?) ON CONFLICT(person) DO UPDATE SET request=excluded.request,stamp=excluded.stamp WHERE request IS NULL",
      )
      .run(person, body.mode, new Date().toISOString());
    if (result.changes) count("requests");
  } else if (body.action === "cancel")
    db().prepare("UPDATE actions SET request=NULL WHERE person=?").run(person);
  else throw new PresenceError("Ação inválida.");
  return visitorInfo(person);
}
export async function join(sb: any, id: string, person?: string) {
  const config = studyVideoConfig();
  check(
    published()?.video && validVideoConfig(config),
    "Vídeo indisponível.",
    403,
  );
  check(
    typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id),
    "Atendimento inválido.",
  );
  const { data: a, error } = await sb
    .from("care_appointments")
    .select("person_id,starts_at,ends_at,status")
    .eq("tenant_id", tenant)
    .eq("id", id)
    .maybeSingle();
  check(
    !error &&
      a &&
      (!person || person === a.person_id) &&
      ["confirmed", "in_progress"].includes(a.status) &&
      Date.parse(a.starts_at) - 600000 <= Date.now() &&
      Date.parse(a.ends_at) > Date.now(),
    "Sala disponível apenas para os participantes no horário agendado.",
    403,
  );
  const svc = new RoomServiceClient(
    config.internalUrl,
    config.apiKey,
    config.apiSecret,
  );
  let row = db()
    .prepare(
      "SELECT room FROM rooms WHERE appointment=? AND person=? AND start=?",
    )
    .get(id, a.person_id, a.starts_at);
  if (!person && !row) {
    db()
      .prepare("INSERT OR IGNORE INTO rooms VALUES(?,?,?,?)")
      .run(id, "axe-care-" + randomUUID(), a.person_id, a.starts_at);
    db()
      .prepare(
        "UPDATE rooms SET room=?, person=?, start=? WHERE appointment=? AND (person<>? OR start<>?)",
      )
      .run(
        "axe-care-" + randomUUID(),
        a.person_id,
        a.starts_at,
        id,
        a.person_id,
        a.starts_at,
      );
    row = db().prepare("SELECT room FROM rooms WHERE appointment=?").get(id);
  }
  check(row, "Aguarde a abertura da sala pelo responsável.", 409);
  const room = String(row!.room);
  if (!person)
    await svc.createRoom({
      name: room,
      maxParticipants: 2,
      emptyTimeout: 300,
      departureTimeout: 60,
    });
  else
    check(
      (await svc.listRooms([room])).some(
        (r) => r.name === room && r.numParticipants > 0,
      ),
      "Aguarde o responsável entrar na sala.",
      409,
    );
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: person ? "visitor" : "host",
    name: person ? "Consulente" : "Responsável",
    ttl: "90s",
  });
  token.addGrant({
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishData: false,
    canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
  });
  return { url: config.url, token: await token.toJwt(), ends: a.ends_at };
}
