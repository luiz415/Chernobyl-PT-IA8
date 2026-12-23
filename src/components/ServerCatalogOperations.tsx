import { useState } from "react";
import { buildCatalogCommand, type CatalogCommandDraft, type CatalogCommandKind } from "../utils/serverCatalogCommands";
import { catalogOperationsAvailableInThisBuild, executeCatalogCommand, fetchItemListForCatalogMerge, type ServerCatalogAdminSnapshot } from "../services/serverCatalogAdminService";
import type { PreviewItem } from "../utils/serverMergePreview";

const initial = (): CatalogCommandDraft => ({kind:"create",name:"",pvpType:"",transfer:"",editId:"",sourceIds:[],itemSourceId:"",itemSourceRevision:null});
const inputClass = "bg-[var(--th-n-elev)] border border-white/15 rounded px-2 py-1.5 w-full";
interface Props { data:ServerCatalogAdminSnapshot; onSaved:() => Promise<void> }

/** Preparação de UI: execução restrita ao emulador até a integração completa. */
export default function ServerCatalogOperations({data,onSaved}: Props) {
  const [draft,setDraft] = useState<CatalogCommandDraft>(initial);
  const [list,setList] = useState<PreviewItem[] | null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const available = catalogOperationsAvailableInThisBuild() && data.writeEnabled;
  const canWrite = available && (draft.kind !== "merge" || data.mergeEnabled);
  const updateKind = (kind: CatalogCommandKind) => {setDraft({...initial(),kind}); setList(null); setError(""); setMessage("");};
  const selectEdit = (id:string) => {
    const server = data.projection.activeEntries.find(row=>row.id===id);
    setDraft(prev=>({...prev,editId:id,name:server?.name || "",pvpType:server?.pvpType || "",transfer:server ? server.transferOpen ? "open" : "closed" : ""}));
  };
  const loadList = async () => {
    setBusy(true); setError(""); setMessage(""); setList(null);
    try {
      const found = await fetchItemListForCatalogMerge(draft.itemSourceId);
      setDraft(prev => ({...prev,itemSourceRevision:found.revision})); setList(found.items);
    } catch (err) {setDraft(prev=>({...prev,itemSourceRevision:null}));setError(err instanceof Error ? err.message : "Não foi possível consultar a lista.");}
    finally {setBusy(false);}
  };
  const save = async () => {
    setError(""); setMessage("");
    try {
      if (!canWrite || data.revision === null) throw new Error("Operação bloqueada.");
      if (!globalThis.crypto?.randomUUID) throw new Error("Este ambiente não oferece identificadores seguros.");
      const command = buildCatalogCommand(draft,data.projection,data.revision,`op_${crypto.randomUUID()}`,`srv_${crypto.randomUUID()}`);
      const prompt = draft.kind === "merge"
        ? `Confirmar merge de ${draft.sourceIds.length} servidores em "${draft.name.trim()}"? Será copiada a lista remota conferida (${list?.length ?? 0} itens); o novo servidor não herdará cotações RC.`
        : `Confirmar ${draft.kind === "create" ? "cadastro" : "edição"} de "${draft.name.trim()}"?`;
      if (!window.confirm(prompt)) return;
      setBusy(true);
      await executeCatalogCommand(command);
      setDraft(initial()); setList(null); await onSaved();
      setMessage("Operação registrada no ambiente isolado.");
    } catch (err) {setError(err instanceof Error ? err.message : "Operação não concluída.");}
    finally {setBusy(false);}
  };
  return <div className="border-t border-white/10 pt-3 space-y-3">
    <h4 className="font-bold text-white">Gestão de servidores — ambiente isolado</h4>
    <p className="text-amber-300">Criação, edição e merge permanecem bloqueados fora do emulador até a integração completa e validação dos clientes.</p>
    {!data.writeEnabled && <p>A trava de escrita do catálogo está fechada no backend.</p>}
    {draft.kind === "merge" && !data.mergeEnabled && <p>A trava específica de merge está fechada no backend.</p>}
    <fieldset disabled={!available || busy} className="space-y-2 disabled:opacity-50">
      <label className="block">Operação<select value={draft.kind} onChange={e=>updateKind(e.target.value as CatalogCommandKind)} className={inputClass}><option value="create">Cadastrar</option><option value="edit">Editar ou renomear</option><option value="merge">Unificar servidores</option></select></label>
      {draft.kind === "edit" && <label className="block">Servidor<select value={draft.editId} onChange={e=>selectEdit(e.target.value)} className={inputClass}><option value="">Selecione</option>{data.projection.activeEntries.map(server=><option key={server.id} value={server.id}>{server.name}</option>)}</select></label>}
      {draft.kind === "merge" && <fieldset className="space-y-1"><legend>Origens do merge — selecione pelo menos duas</legend><div className="max-h-32 overflow-y-auto grid grid-cols-2 gap-1">{data.projection.activeEntries.map(server=><label key={server.id} className="flex items-center gap-1"><input type="checkbox" checked={draft.sourceIds.includes(server.id)} onChange={e=>setDraft(prev=>({...prev,sourceIds:e.target.checked ? [...prev.sourceIds,server.id] : prev.sourceIds.filter(id=>id!==server.id)}))}/>{server.name}</label>)}</div></fieldset>}
      <label className="block">Nome<input value={draft.name} maxLength={80} onChange={e=>setDraft(prev=>({...prev,name:e.target.value}))} className={inputClass}/></label>
      <label className="block">Tipo de PVP<select value={draft.pvpType} onChange={e=>setDraft(prev=>({...prev,pvpType:e.target.value}))} className={inputClass}><option value="">Selecione</option><option>Open PVP</option><option>Non PVP</option><option>Retro PVP</option></select></label>
      <label className="block">Transferência<select value={draft.transfer} onChange={e=>setDraft(prev=>({...prev,transfer:e.target.value}))} className={inputClass}><option value="">Selecione</option><option value="open">Aberta</option><option value="closed">Fechada</option></select></label>
      {draft.kind === "merge" && <div className="space-y-2"><label className="block">Importar Lista de Itens de<select value={draft.itemSourceId} onChange={e=>{setDraft(prev=>({...prev,itemSourceId:e.target.value,itemSourceRevision:null}));setList(null);}} className={inputClass}><option value="">Selecione</option>{data.projection.activeEntries.map(server=><option key={server.id} value={server.id}>{server.name}</option>)}</select></label><button type="button" onClick={()=>void loadList()} disabled={!draft.itemSourceId || !data.mergeEnabled} className="text-sky-300 disabled:opacity-50">Conferir lista remota</button>{list && <><p>Revisão {draft.itemSourceRevision} · {list.length} itens</p><ul className="max-h-28 overflow-y-auto">{list.map(item=><li key={item.id} className="flex justify-between gap-2"><span>{item.name}</span><span>{item.valueKk.toLocaleString("pt-BR")} kk</span></li>)}</ul></>}</div>}
      <button type="button" onClick={()=>void save()} disabled={!canWrite || (draft.kind === "merge" && !list)} className="px-3 py-1.5 rounded border border-amber-500/40 text-amber-300 disabled:opacity-50">Confirmar operação</button>
    </fieldset>
    {busy && <p role="status">Processando…</p>}{error && <p role="alert" className="text-rose-300">{error}</p>}{message && <p role="status" className="text-emerald-300">{message}</p>}
  </div>;
}
