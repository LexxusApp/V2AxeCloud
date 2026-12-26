import React, { useState } from "react";
import { parseCategory } from "./preparationModel";
export default function PreparationCategory({
  value,
  onChange,
  options,
  create,
  label,
  all = false,
  disabled = false,
  onCreating = () => {},
}) {
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(""),
    [error, setError] = useState("");
  async function save() {
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean.length < 2 || clean.length > 60) {
      setError("Use de 2 a 60 caracteres para o nome.");
      return;
    }
    const id = await create(clean);
    if (id === undefined) {
      setError("Não foi possível salvar. Tente novamente.");
      return;
    }
    onChange(id);
    setEditing(false);
    setName("");
    setError("");
    onCreating(false);
  }
  return (
    <div className="pp-category-field">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === "__new") {
            setEditing(true);
            onCreating(true);
            setError("");
            return;
          }
          onChange(parseCategory(e.target.value));
        }}
      >
        {all && <option value="-1">Todas as categorias</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
        <option value="__new">＋ Criar categoria…</option>
      </select>
      {editing && (
        <div className="pp-category-editor">
          <input
            aria-label="Nome da nova categoria"
            autoFocus
            maxLength={60}
            value={name}
            placeholder="Nome da categoria"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save();
              }
            }}
          />
          {error && <small role="alert">{error}</small>}
          <div className="pp-row">
            <button type="button" className="pp-primary" onClick={save}>
              Salvar categoria
            </button>
            <button
              type="button"
              className="pp-text"
              onClick={() => {
                setEditing(false);
                onCreating(false);
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
