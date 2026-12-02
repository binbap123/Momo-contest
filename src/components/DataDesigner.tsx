"use client";
// Trang Thiết kế dữ liệu (/thu-nghiem/du-lieu): sửa bộ dữ liệu mẫu bằng biểu mẫu (không JSON), lưu nháp, áp dụng (xuất bản ->
// phiên mới dùng bộ đó). Biểu mẫu sinh từ core/dataset-schema (ENTITIES); lỗi tính lại ngay bằng cùng bộ kiểm tra với máy chủ.
// Danh mục cố định (nhà xe, rạp, đơn vị thu, nhà mạng, sơ đồ) chỉ được chọn, không sửa.
import { useEffect, useMemo, useState } from "react";
import { useWallet } from "./WalletApp";
import { api } from "./api";
import { Badge, Button, ButtonLink, Notice } from "./ui";
import {
  ENTITIES, disabledKey, entitySpec, getPath, listOf, referencedBy, setPath, validateDataset,
  type DatasetRefs, type EntityKey, type FieldSpec, type Issue,
} from "@/core/dataset-schema";

type Group = "bus" | "utility" | "movie" | "mobile";
const GROUPS: { key: Group; label: string; entities: EntityKey[] }[] = [
  { key: "bus", label: "Vé xe", entities: ["bus.trips", "bus.cities"] },
  { key: "utility", label: "Điện/nước", entities: ["utility.bills", "utility.places"] },
  { key: "movie", label: "Vé phim", entities: ["movie.shows", "movie.movies", "movie.combos"] },
  { key: "mobile", label: "Gói data", entities: ["mobile.packages", "mobile.subscribers", "mobile.contacts"] },
];
type Row = Record<string, unknown>;
type Data = Record<string, unknown> & { disabled?: string[] };
type DraftResponse = { data: Data; refs: DatasetRefs; issues: Issue[]; baseVersionId: string | null; sessionVersionId: string | null; updatedAt: string };

export function DataDesigner() {
  const w = useWallet();
  const [refs, setRefs] = useState<DatasetRefs | null>(null);
  const [sessionVersionId, setSessionVersionId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "save" | "apply" | "reset" | "reload">(null);
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "amber"; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<Issue[] | null>(null);
  const [group, setGroup] = useState<Group>("bus");
  const [entity, setEntity] = useState<EntityKey>("bus.trips");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const sessionId = w.sessionId;
  const mine = w.designer && w.designer.sessionId === sessionId ? w.designer : null;
  const data = (mine?.data ?? null) as Data | null;

  // Nạp nháp của phiên (danh mục cố định luôn lấy lại); đang có thay đổi chưa lưu thì giữ.
  useEffect(() => {
    if (!sessionId) return;
    let stop = false;
    void api<DraftResponse>("/api/dataset/draft", { sessionId }).then((r) => {
      if (stop) return;
      if ("error" in r) { setLoadError(r.error); return; }
      setRefs(r.refs);
      setSessionVersionId(r.sessionVersionId);
      if (!(w.designer?.sessionId === sessionId && w.designer.dirty)) w.setDesigner({ sessionId, data: r.data, dirty: false });
    });
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ nạp khi đổi phiên
  }, [sessionId]);

  const issues = useMemo(() => (data && refs ? validateDataset(data, refs) : []), [data, refs]);
  const update = (fn: (d: Data) => Data) => { if (data && sessionId) { w.setDesigner({ sessionId, data: fn(data), dirty: true }); setMsg(null); setServerIssues(null); } };
  const spec = entitySpec(entity);
  const rows = data ? listOf(data, entity) : [];
  const off = new Set(data?.disabled ?? []);
  const issuesOf = (i: number) => issues.filter((x) => x.path.startsWith(`${entity}.${i}.`));
  const q = query.trim().toLowerCase();
  const shown = rows.map((x, i) => ({ x, i })).filter(({ x }) => !q || `${spec.title(x, data)} ${spec.idOf(x)}`.toLowerCase().includes(q));

  const setRows = (next: Row[]) => update((d) => setPath(d, entity, next));
  function add() { setRows([...rows, spec.blank()]); setEditing(rows.length); setQuery(""); }
  function duplicate(i: number) {
    const src = structuredClone(rows[i]);
    const taken = new Set(rows.map((r) => spec.idOf(r)));
    const keyField = entity === "utility.bills" ? "billCode" : "id";
    let n = 2, id = `${src[keyField]}_${n}`;
    const make = () => (entity === "utility.bills" ? `${src.providerId}:${id}` : id);
    while (taken.has(make())) id = `${src[keyField]}_${++n}`;
    src[keyField] = id;
    setRows([...rows.slice(0, i + 1), src, ...rows.slice(i + 1)]);
    setEditing(i + 1);
  }
  function toggleOff(i: number) {
    const key = disabledKey(entity, spec.idOf(rows[i]));
    update((d) => ({ ...d, disabled: off.has(key) ? (d.disabled ?? []).filter((k) => k !== key) : [...(d.disabled ?? []), key] }));
  }
  function remove(i: number) {
    const key = disabledKey(entity, spec.idOf(rows[i]));
    update((d) => ({ ...setPath(d, entity, rows.filter((_, k) => k !== i)), disabled: (d.disabled ?? []).filter((k) => k !== key) }));
    setEditing(null);
  }

  async function save(): Promise<boolean> {
    if (!sessionId || !data) return false;
    setBusy("save");
    const r = await api<DraftResponse>("/api/dataset/draft", { sessionId, data }, "PUT");
    setBusy(null);
    if ("error" in r) { setMsg({ tone: "red", text: r.error }); return false; }
    w.setDesigner({ sessionId, data: r.data, dirty: false });
    setMsg({ tone: "green", text: "Đã lưu nháp." });
    return true;
  }
  async function apply() {
    if (!sessionId || !data || issues.length || w.momoPending) return;
    if (!(await save())) return;
    setBusy("apply");
    const r = await api<{ sessionId: string; versionId: string }>("/api/dataset/publish", { sessionId });
    setBusy(null);
    if ("error" in r) {
      setServerIssues((r as { issues?: Issue[] }).issues ?? null);
      setMsg({ tone: "red", text: r.error });
      return;
    }
    await w.switchSession(r.sessionId);
    w.setDesigner({ sessionId: r.sessionId, data, dirty: false });
    setSessionVersionId(r.versionId);
    setMsg({ tone: "green", text: "Đã áp dụng. Đang dùng phiên mới với bộ dữ liệu này." });
  }
  async function resetTo(from: "default" | "session") {
    if (!sessionId) return;
    setBusy(from === "default" ? "reset" : "reload");
    const r = await api<DraftResponse>("/api/dataset/draft", { sessionId, reset: from }, "PUT");
    setBusy(null);
    setConfirmReset(false);
    if ("error" in r) { setMsg({ tone: "red", text: r.error }); return; }
    w.setDesigner({ sessionId, data: r.data, dirty: false });
    setEditing(null);
    setMsg({ tone: "green", text: from === "default" ? "Nháp đã về bộ mặc định." : "Nháp đã về bộ của phiên đang dùng." });
  }
  const jump = (path: string) => {
    const e = ENTITIES.find((x) => path.startsWith(`${x.key}.`));
    if (!e) return;
    setGroup(e.group); setEntity(e.key); setQuery("");
    setEditing(Number(path.slice(e.key.length + 1).split(".")[0]));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex-1 text-xl font-bold text-ink">Thiết kế dữ liệu</h1>
        <ButtonLink href="/thu-nghiem" icon="chevronLeft">Công cụ</ButtonLink>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
        <span>Phiên đang dùng: <b className="text-ink">{sessionVersionId ? `bộ tùy chỉnh ${sessionVersionId.slice(0, 8)}` : "bộ mặc định"}</b></span>
        <span>Nháp: <b className="text-ink">{mine?.dirty ? "có thay đổi chưa lưu" : "đã lưu"}</b></span>
        <span>Lỗi: <b className={issues.length ? "text-danger" : "text-success"}>{issues.length}</b></span>
      </p>
      {loadError && <Notice tone="red" live="assertive">{loadError}</Notice>}
      {!data && !loadError && <p role="status" className="text-sm text-ink-2">Đang tải…</p>}

      {data && refs && (
        <>
          <div role="tablist" aria-label="Nhóm dịch vụ" className="flex flex-wrap gap-1.5">
            {GROUPS.map((g) => (
              <button key={g.key} type="button" role="tab" aria-selected={group === g.key}
                onClick={() => { setGroup(g.key); setEntity(g.entities[0]); setEditing(null); setQuery(""); }}
                className={`rounded-ctl px-3.5 py-2 text-sm font-semibold ${group === g.key ? "bg-brand-600 text-white" : "bg-surface-3 text-ink-2 hover:bg-brand-50"}`}>
                {g.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {GROUPS.find((g) => g.key === group)!.entities.map((k) => (
              <button key={k} type="button" aria-pressed={entity === k} onClick={() => { setEntity(k); setEditing(null); setQuery(""); }}
                className={`rounded-full px-3 py-1 text-sm ${entity === k ? "bg-brand-50 font-semibold text-brand-700 ring-1 ring-brand-200" : "text-ink-2 hover:bg-surface-3"}`}>
                {entitySpec(k).label} <span className="text-ink-3">({listOf(data, k).length})</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input className="field max-w-xs" type="search" aria-label={`Tìm ${spec.label.toLowerCase()}`} placeholder="Tìm" value={query}
              onChange={(e) => setQuery(e.target.value)} />
            <Button icon="add" variant="secondary" onClick={add}>Thêm {spec.label.toLowerCase()}</Button>
          </div>

          <ul className="divide-y divide-stroke rounded-card border border-stroke bg-surface" aria-label={spec.label}>
            {shown.length === 0 && <li className="px-4 py-3 text-sm text-ink-3">Không có bản ghi.</li>}
            {shown.map(({ x, i }) => {
              const id = spec.idOf(x);
              const isOff = off.has(disabledKey(entity, id));
              const errs = issuesOf(i);
              const usedBy = referencedBy(data, entity, id);
              return (
                <li key={i} className={isOff ? "bg-surface-2" : ""}>
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                    <span className={`min-w-0 basis-full text-sm sm:basis-auto sm:flex-1 ${isOff ? "text-ink-3 line-through" : "text-ink"}`}>{spec.title(x, data) || "(chưa đặt tên)"}</span>
                    {isOff && <Badge>Ngừng dùng</Badge>}
                    {errs.length > 0 && <Badge tone="red" icon="warning">{errs.length} lỗi</Badge>}
                    <Button size="sm" variant="subtle" icon="edit" ariaExpanded={editing === i} onClick={() => setEditing(editing === i ? null : i)}>Sửa</Button>
                    <Button size="sm" variant="subtle" onClick={() => duplicate(i)}>Nhân bản</Button>
                    <Button size="sm" variant="subtle" onClick={() => toggleOff(i)}>{isOff ? "Dùng lại" : "Ngừng dùng"}</Button>
                    <Button size="sm" variant="subtle" disabled={usedBy.length > 0} title={usedBy.length ? `Đang được dùng: ${usedBy.slice(0, 3).join("; ")}` : undefined}
                      ariaLabel={usedBy.length ? `Xoá (không được: đang được ${usedBy.length} bản ghi dùng)` : "Xoá"} onClick={() => remove(i)}>Xoá</Button>
                  </div>
                  {editing === i && (
                    <RecordForm spec={spec.fields} row={x} refs={refs} data={data} errors={errs} prefix={`${entity}.${i}.`}
                      usedBy={usedBy} onChange={(next) => setRows(rows.map((r, k) => (k === i ? next : r)))} onClose={() => setEditing(null)} />
                  )}
                </li>
              );
            })}
          </ul>

          {(serverIssues ?? issues).length > 0 && (
            <Notice tone="amber" icon="warning" title={`${(serverIssues ?? issues).length} lỗi cần sửa trước khi áp dụng`}>
              <ul className="space-y-1">
                {(serverIssues ?? issues).slice(0, 8).map((x) => (
                  <li key={`${x.path}-${x.message}`}>
                    <button type="button" className="text-left underline decoration-dotted underline-offset-2" onClick={() => jump(x.path)}>
                      {labelOf(x.path)}: {x.message}
                    </button>
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {msg && <Notice tone={msg.tone} live={msg.tone === "red" ? "assertive" : "polite"}>{msg.text}</Notice>}
          {w.momoPending && <Notice tone="amber">Đang chờ MoMo. Áp dụng sau khi giao dịch xong.</Notice>}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-stroke pt-4">
            <Button variant="secondary" busy={busy === "save"} disabled={!mine?.dirty || busy !== null} onClick={() => void save()}>Lưu nháp</Button>
            <Button icon="checkCircle" busy={busy === "apply"} disabled={issues.length > 0 || busy !== null || w.momoPending} onClick={() => void apply()}>
              Áp dụng (phiên mới)
            </Button>
            <span className="flex-1" />
            {confirmReset ? (
              <span className="flex items-center gap-2 text-sm text-ink-2">Bỏ nháp hiện tại?
                <Button size="sm" variant="danger" busy={busy === "reset"} onClick={() => void resetTo("default")}>Về bộ mặc định</Button>
                <Button size="sm" variant="subtle" onClick={() => setConfirmReset(false)}>Huỷ</Button>
              </span>
            ) : (
              <>
                <Button size="sm" variant="subtle" busy={busy === "reload"} disabled={busy !== null} onClick={() => void resetTo("session")}>Lấy lại bộ của phiên</Button>
                <Button size="sm" variant="subtle" disabled={busy !== null} onClick={() => setConfirmReset(true)}>Bắt đầu từ bộ mặc định</Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** "bus.trips.3.priceVnd.lower" -> "Chuyến xe #4 · Giá tầng dưới (đ)" */
function labelOf(path: string): string {
  const e = ENTITIES.find((x) => path.startsWith(`${x.key}.`));
  if (!e) return path;
  const [idx, ...rest] = path.slice(e.key.length + 1).split(".");
  const f = e.fields.find((x) => x.key === rest.join("."));
  return `${e.label} #${Number(idx) + 1}${f ? ` · ${f.label}` : ""}`;
}

function RecordForm({ spec, row, refs, data, errors, prefix, usedBy, onChange, onClose }: {
  spec: FieldSpec[]; row: Row; refs: DatasetRefs; data: Data; errors: Issue[]; prefix: string; usedBy: string[];
  onChange: (r: Row) => void; onClose: () => void;
}) {
  const errOf = (key: string) => errors.filter((x) => x.path === `${prefix}${key}` || x.path.startsWith(`${prefix}${key}.`)).map((x) => x.message);
  return (
    <div className="space-y-3 border-t border-stroke bg-surface-2 px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {spec.map((f) => (
          <FieldInput key={f.key} f={f} row={row} refs={refs} data={data} errors={errOf(f.key)} id={`${prefix}${f.key}`}
            onChange={(v) => onChange(setPath(row, f.key, v))} />
        ))}
      </div>
      {errors.filter((x) => !spec.some((f) => x.path === `${prefix}${f.key}` || x.path.startsWith(`${prefix}${f.key}.`))).map((x) => (
        <p key={x.path + x.message} className="text-sm text-danger">{x.message}</p>
      ))}
      {usedBy.length > 0 && <p className="text-sm text-ink-3">Đang được dùng: {usedBy.slice(0, 3).join("; ")}{usedBy.length > 3 ? "…" : ""}</p>}
      <Button size="sm" variant="secondary" onClick={onClose}>Xong</Button>
    </div>
  );
}

function optionsFor(f: FieldSpec, refs: DatasetRefs, data: Data, row: Row): [string, string][] {
  const o = f.options;
  if (!o) return [];
  if ("values" in o) return o.values;
  if ("ref" in o) return (refs[o.ref] as Row[]).filter((x) => !o.filter || o.filter(x, row)).map((x) => [String(x.id), String(x.name)]);
  const e = entitySpec(o.list);
  return listOf(data, o.list).map((x) => [e.idOf(x), `${e.title(x)} (${e.idOf(x)})`]);
}

function FieldInput({ f, row, refs, data, errors, id, onChange }: {
  f: FieldSpec; row: Row; refs: DatasetRefs; data: Data; errors: string[]; id: string; onChange: (v: unknown) => void;
}) {
  const v = getPath(row, f.key);
  const errId = `${id}-err`;
  const aria = { "aria-invalid": errors.length > 0 || undefined, "aria-describedby": errors.length ? errId : undefined };
  const wide = f.kind === "seats" || f.kind === "aliases";
  const num = (s: string) => (s === "" ? (f.required ? Number.NaN : undefined) : Number(s));
  let input: React.ReactNode;
  switch (f.kind) {
    case "select":
      input = (
        <select id={id} className="field" value={typeof v === "string" ? v : ""} onChange={(e) => onChange(e.target.value)} {...aria}>
          <option value="">Chọn…</option>
          {optionsFor(f, refs, data, row).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      );
      break;
    case "multi": {
      const cur = Array.isArray(v) ? (v as string[]) : [];
      input = (
        <div className="flex flex-wrap gap-x-4" role="group" aria-labelledby={`${id}-label`} {...aria}>
          {optionsFor(f, refs, data, row).map(([k, label]) => (
            <label key={k} className="flex min-h-10 items-center gap-2 text-sm text-ink">
              <input type="checkbox" className="size-[18px]" checked={cur.includes(k)}
                onChange={(e) => onChange(e.target.checked ? [...cur, k] : cur.filter((x) => x !== k))} />{label}
            </label>
          ))}
        </div>
      );
      break;
    }
    case "bool":
      input = (
        <label className="flex min-h-10 items-center gap-2 text-sm text-ink">
          <input id={id} type="checkbox" className="size-[18px]" checked={v === true} onChange={(e) => onChange(e.target.checked)} />Có
        </label>
      );
      break;
    case "int": case "number": case "money":
      input = (
        <input id={id} className="field money" type="number" inputMode="decimal" step={f.kind === "money" ? 1000 : f.step ?? 1} min={f.min ?? 0} max={f.max}
          value={typeof v === "number" && Number.isFinite(v) ? v : ""} onChange={(e) => onChange(num(e.target.value))} {...aria} />
      );
      break;
    case "time":
      input = <input id={id} className="field" type="time" value={typeof v === "string" ? v : ""} onChange={(e) => onChange(e.target.value)} {...aria} />;
      break;
    case "period":
      input = <input id={id} className="field" type="month" value={typeof v === "string" ? v : ""} onChange={(e) => onChange(e.target.value)} {...aria} />;
      break;
    case "aliases":
      input = (
        <input id={id} className="field" value={Array.isArray(v) ? (v as string[]).join(", ") : ""} {...aria}
          onChange={(e) => onChange(e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} />
      );
      break;
    case "seats": {
      const src = f.seatsFrom!;
      const all = refs[src.ref].find((x) => x.id === getPath(row, src.field))?.seats ?? [];
      const cur = Array.isArray(v) ? (v as string[]) : [];
      input = all.length ? (
        <div className="flex flex-wrap gap-1" role="group" aria-labelledby={`${id}-label`} {...aria}>
          {all.map((code) => (
            <button key={code} type="button" aria-pressed={cur.includes(code)} aria-label={`${code}${cur.includes(code) ? ", đã bán" : ""}`}
              onClick={() => onChange(cur.includes(code) ? cur.filter((x) => x !== code) : [...cur, code])}
              className={`min-w-11 rounded px-1.5 py-1 font-mono text-xs ${cur.includes(code) ? "bg-ink-2 text-white" : "bg-surface ring-1 ring-stroke hover:ring-brand-400"}`}>
              {code}
            </button>
          ))}
        </div>
      ) : <p className="text-sm text-ink-3">Chọn sơ đồ trước.</p>;
      break;
    }
    default: // id, text
      input = (
        <input id={id} className="field" value={typeof v === "string" ? v : v == null ? "" : String(v)} {...aria}
          onChange={(e) => onChange(f.key === "scope" ? (e.target.value.trim() ? e.target.value : null) : e.target.value)} />
      );
  }
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <label id={`${id}-label`} htmlFor={f.kind === "multi" || f.kind === "seats" ? undefined : id} className="mb-1 block text-sm font-medium text-ink-2">
        {f.label}{f.required && <span aria-hidden className="text-danger"> *</span>}
      </label>
      {input}
      {f.hint && !errors.length && <p className="mt-1 text-xs text-ink-3">{f.hint}</p>}
      {errors.length > 0 && <p id={errId} className="mt-1 text-sm text-danger">{errors.join(" · ")}</p>}
    </div>
  );
}
