import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  MapPin,
  House,
  CalendarDays,
  MessageCircle,
  Navigation,
  Mic,
  Video,
} from "lucide-react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoTrack,
  useTracks,
  useLocalParticipant,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import "./presence.css";
export type Row = Record<string, any>;
export const date = (value: string) =>
  new Date(value).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  });
export function Locator({ p, change }: { p: Row; change?: (v: Row) => void }) {
  const box = useRef<HTMLDivElement>(null),
    callback = useRef(change);
  callback.current = change;
  const map = useRef<L.Map | undefined>(undefined),
    pin = useRef<L.Marker | undefined>(undefined);
  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: false }).setView(
      [-14, -51],
      4,
    );
    map.current = m;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    m.on("click", (e) => callback.current?.(e.latlng.wrap()));
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      m.remove();
      pin.current = undefined;
    };
  }, []);
  useEffect(() => {
    const m = map.current!;
    pin.current?.remove();
    if (!p.point) return;
    const { lat, lng } = p.point;
    m.setView([lat, lng], Math.max(m.getZoom(), change || p.exact ? 15 : 13));
    pin.current = L.marker([lat, lng], {
      draggable: !!change,
      icon: L.divIcon({
        className: "pp-mark",
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      }),
      title: p.name || "Localização",
    }).addTo(m);
    pin.current.on("dragend", () =>
      callback.current?.(pin.current!.getLatLng().wrap()),
    );
  }, [p.point?.lat, p.point?.lng]);
  return <div className="pp-map" ref={box} aria-label="Localização da casa" />;
}
export function Card({
  p,
  track,
  compact = false,
}: {
  p: Row;
  track?: (key: string) => void;
  compact?: boolean;
}) {
  const tel = String(p.contact || "").replace(/\D/g, "");
  const area = [p.district, p.city, p.uf].filter(Boolean).join(" · ") || p.area;
  return (
    <article className="pp-view">
      <div
        className="pp-cover"
        style={
          p.cover
            ? {
                backgroundImage:
                  "linear-gradient(transparent,#082b20 96%),url(" +
                  p.cover +
                  ")",
              }
            : {}
        }
      >
        {p.avatar ? <img src={p.avatar} alt="" /> : <House size={27} />}
        <small>{p.tradition || "Perfil da casa"}</small>
        <h2>{p.name}</h2>
        {area && (
          <span>
            <MapPin size={15} />
            {area}
          </span>
        )}
      </div>
      <div className="pp-detail">
        {p.leader && <b>{p.leader}</b>}
        {p.about && <p>{p.about}</p>}
        {p.events?.map((e: Row, i: number) => (
          <div className="pp-line" key={i}>
            <CalendarDays size={18} />
            <div>
              <b>{e.title}</b>
              <p>
                {e.date.split("-").reverse().join("/")} · {e.time}
                {e.gate ? " · Portões às " + e.gate : ""}
              </p>
            </div>
          </div>
        ))}
        {p.onsite || p.online ? (
          <p>
            {[
              p.onsite && "Atendimento presencial",
              p.online && "Atendimento online",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
        {!compact && (
          <>
            {p.gallery?.length > 0 && (
              <div className="pp-photos">
                {p.gallery.map((x: string, i: number) => (
                  <img key={i} src={x} alt={"Foto da casa " + (i + 1)} />
                ))}
              </div>
            )}
            {["visit", "accessibility", "rules"].map(
              (k, i) =>
                p[k] && (
                  <div key={k}>
                    <b>
                      {["Primeira visita", "Acessibilidade", "Participação"][i]}
                    </b>
                    <p>{p[k]}</p>
                  </div>
                ),
            )}
            {p.exact ? (
              <p>{[p.street, p.number].filter(Boolean).join(", ")}</p>
            ) : (
              <p>Localização aproximada. Confirme o endereço com a casa.</p>
            )}
            {p.exact && p.point && (
              <a
                target="_blank"
                rel="noreferrer"
                href={
                  "https://www.google.com/maps/dir/?api=1&destination=" +
                  p.point.lat +
                  "," +
                  p.point.lng
                }
                onClick={() => track?.("route")}
              >
                <Navigation size={16} />
                Como chegar
              </a>
            )}
            {p.contact &&
              (tel.length >= 10 ? (
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={"https://wa.me/" + (tel.length <= 11 ? "55" : "") + tel}
                  onClick={() => track?.("contact")}
                >
                  <MessageCircle size={16} />
                  {p.contact}
                </a>
              ) : (
                <p>{p.contact}</p>
              ))}
            {["instagram", "facebook"].map(
              (k) =>
                p[k]?.startsWith("https://") && (
                  <a
                    key={k}
                    href={p[k]}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => track?.("contact")}
                  >
                    {k === "instagram" ? "Instagram" : "Facebook"}
                  </a>
                ),
            )}
          </>
        )}
      </div>
    </article>
  );
}
export function eligible(a: Row) {
  return (
    (!a.status || ["confirmed", "in_progress"].includes(a.status)) &&
    Date.parse(a.starts || a.starts_at) - 600000 <= Date.now() &&
    Date.now() < Date.parse(a.ends || a.ends_at)
  );
}
function Controls() {
  const {
    localParticipant: l,
    isCameraEnabled: cam,
    isMicrophoneEnabled: mic,
  } = useLocalParticipant();
  const tracks = useTracks([Track.Source.Camera]);
  const [err, error] = useState("");
  return (
    <>
      <RoomAudioRenderer />
      <div className="pp-videos">
        {tracks.map((t) => (
          <VideoTrack key={t.participant.identity} trackRef={t} />
        ))}
      </div>
      <button
        onClick={() =>
          l
            .setMicrophoneEnabled(!mic)
            .catch(() => error("Verifique a permissão do microfone."))
        }
      >
        <Mic size={16} />
        {mic ? "Silenciar" : "Ativar microfone"}
      </button>
      <button
        onClick={() =>
          l
            .setCameraEnabled(!cam)
            .catch(() => error("Verifique a permissão da câmera."))
        }
      >
        <Video size={16} />
        {cam ? "Desligar câmera" : "Ativar câmera"}
      </button>
      {err}
    </>
  );
}
export function Call({ room, close }: { room: Row; close: () => void }) {
  useEffect(() => {
    const t = setTimeout(
      close,
      Math.max(0, Date.parse(room.ends) - Date.now()),
    );
    return () => clearTimeout(t);
  }, [room]);
  return (
    <section className="pp-call">
      <LiveKitRoom
        serverUrl={room.url}
        token={room.token}
        audio={false}
        video={false}
        onDisconnected={close}
      >
        <Controls />
      </LiveKitRoom>
      <button onClick={close}>Sair da sala</button>
    </section>
  );
}
