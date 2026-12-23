import { useState } from "react";
import { fetchServerCatalogForAdmin, importLocalServerItemList, initializeCatalogForAdmin, type ServerCatalogAdminSnapshot } from "../services/serverCatalogAdminService";
import { previewLocalItemList, readLocalItemListCandidates } from "../utils/serverCatalogLocalImport";
import type { PreviewItem } from "../utils/serverMergePreview";
import ServerCatalogOperations from "./ServerCatalogOperations";

/** Preparação do catálogo; o aplicativo ainda usa a lista local existente. */
export default function ServerCatalogAdmin() {
  const [expanded,setExpanded] = useState(false);
  const [data,setData] = useState<ServerCatalogAdminSnapshot | null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const [localLists,setLocalLists] = useState<Record<string,unknown>>({});
  const [selected,setSelected] = useState("");
  const [preview,setPreview] = useState<PreviewItem[] | null>(null);
  const load = async () => {
    setBusy(true); setError(""); setMessage("");
    try { setData(await fetchServerCatalogForAdmin()); setLocalLists(readLocalItemListCandidates(localStorage)); setSelected(""); setPreview(null); }
    catch (err) { setData(null); setError(err instanceof Error ? err.message : "Não foi possível consultar o catálogo."); }
    finally { setBusy(false); }
  };
  const initialize = async () => {
    if (!window.confirm("Preparar o catálogo inicial? Esta ação não altera personagens nem ativa edição, merge ou sincronização de listas.")) return;
    setBusy(true); setError(""); setMessage("");
    try { await initializeCatalogForAdmin(); setData(await fetchServerCatalogForAdmin()); setLocalLists(readLocalItemListCandidates(localStorage)); }
    catch (err) { setError(err instanceof Error ? err.message : "Não foi possível inicializar o catálogo."); }
    finally { setBusy(false); }
  };
  const choose = (value: string) => {
    setSelected(value); setPreview(null); setError(""); setMessage("");
    if (!value) return;
    try { setPreview(previewLocalItemList(value,localLists)); }
    catch (err) { setError(err instanceof Error ? err.message : "Lista local inválida."); }
  };
  const target = data && selected ? data.projection.resolveName(selected)?.current : null;
  const importList = async () => {
    if (!target || !preview || !selected) return;
    // A seleção exata, inclusive o dispositivo de origem, é sempre explícita.
    if (!window.confirm(`Copiar ${preview.length} itens da lista local "${selected}" deste dispositivo para "${target.name}" no Firestore? A cópia não será usada automaticamente pelo Bazaar nesta etapa. Uma lista remota existente não será substituída.`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      // Relê a origem para impedir copiar um rascunho que mudou após a prévia.
      const fresh = previewLocalItemList(selected,readLocalItemListCandidates(localStorage));
      if (JSON.stringify(fresh) !== JSON.stringify(preview)) throw new Error("A lista local mudou; selecione-a novamente e revise.");
      await importLocalServerItemList(target.id,fresh);
      setMessage("Cópia criada no Firestore. A lista local foi preservada; o Bazaar ainda não usa a cópia remota.");
    } catch (err) { setError(err instanceof Error ? err.message : "Não foi possível copiar a lista."); }
    finally { setBusy(false); }
  };
  return <section className="bg-[var(--th-n-panel)] border border-white/5 rounded-xl p-4 space-y-3">
    <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-bold text-white">Catálogo de servidores</h3><button type="button" onClick={() => { if (!expanded) void load(); setExpanded(!expanded); }} className="text-xs text-sky-300 hover:text-sky-100">{expanded ? "Fechar" : "Consultar"}</button></div>
    {expanded && <div className="space-y-3 text-xs text-slate-300">
      <p>Preparação: o aplicativo ainda usa a lista atual. Edição e merge estão disponíveis somente para testes em emulador; a sincronização automática de itens ainda não está disponível.</p>
      {busy && <p role="status">Consultando ou processando…</p>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {message && <p role="status" className="text-emerald-300">{message}</p>}
      {!busy && data && !data.exists && <div className="space-y-2"><p>Catálogo ainda não inicializado. As listas locais não serão importadas nem apagadas.</p><button type="button" onClick={() => void initialize()} className="px-3 py-1.5 rounded border border-amber-500/40 text-amber-300 hover:bg-amber-500/10">Preparar catálogo inicial</button></div>}
      {!busy && data?.exists && <>
        <p>Revisão {data.revision} · Edição {data.writeEnabled ? "habilitada no backend" : "bloqueada"} · Merge {data.mergeEnabled ? "habilitado no backend" : "bloqueado"}</p>
        <ul className="max-h-48 overflow-y-auto divide-y divide-white/5">{data.projection.activeEntries.map(server => <li key={server.id} className="py-1.5 flex justify-between gap-2"><span>{server.name}</span><span className="text-slate-400">{server.pvpType} · transferência {server.transferOpen ? "aberta" : "fechada"}</span></li>)}</ul>
        <p className="text-slate-400">Origens históricas preservadas: {data.projection.entries.length - data.projection.activeEntries.length}.</p>
        <ServerCatalogOperations data={data} onSaved={async () => { setData(await fetchServerCatalogForAdmin()); }} />
        <div className="border-t border-white/10 pt-3 space-y-2"><label htmlFor="local-server-list" className="block font-bold">Copiar lista local deste dispositivo</label><p>A cópia não substitui uma lista remota existente; não sincroniza o Bazaar nesta etapa.</p>
          <select id="local-server-list" value={selected} onChange={e=>choose(e.target.value)} className="bg-[var(--th-n-elev)] border border-white/15 rounded px-2 py-1 w-full"><option value="">Selecione a lista local</option>{Object.keys(localLists).sort((a,b)=>a.localeCompare(b,"pt-BR")).map(name=><option key={name} value={name}>{name}</option>)}</select>
          {selected && !target && <p className="text-amber-300">Servidor sem correspondência segura; revise antes de importar.</p>}
          {target && preview && <><p>Destino: <strong>{target.name}</strong> · {preview.length} itens</p><ul className="max-h-32 overflow-y-auto divide-y divide-white/5">{preview.map(item=><li key={item.id} className="flex justify-between gap-2 py-1"><span>{item.name}</span><span>{item.valueKk.toLocaleString("pt-BR")} kk</span></li>)}</ul><button type="button" disabled={busy} onClick={() => void importList()} className="px-3 py-1.5 rounded border border-sky-500/40 text-sky-300 hover:bg-sky-500/10">Copiar lista confirmada</button></>}
        </div>
      </>}
      {!busy && <button type="button" onClick={() => void load()} className="text-sky-300 hover:text-sky-100">Atualizar consulta</button>}
    </div>}
  </section>;
}
