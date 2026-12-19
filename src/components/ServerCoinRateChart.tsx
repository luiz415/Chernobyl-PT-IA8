import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SERVER_OPTIONS, serverKey } from "../constants/servers";
import { deleteCoinRateHistoryRecord, resetCoinRateHistory } from "../utils/bazaarCoinRates";
import { continuousCoinRates, type CoinRateChange, type CoinRatePoint } from "../utils/coinRateTimeline";

const seriesColor = (index: number) => `hsl(${(index * 137.508 + 42) % 360} 85% 68%)`;
const dateTime = (at: number) => new Date(at).toLocaleString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + `.${String(new Date(at).getUTCMilliseconds()).padStart(3, "0")}`;

/** Gráfico específico de cotações: a extração genérica fica para um segundo caso real de uso. */
export default function ServerCoinRateChart({onClose, onRetry, events, error}: {onClose: () => void; onRetry: () => void; events: CoinRateChange[] | null; error: boolean}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [period, setPeriod] = useState("all");
  const [view, setView] = useState<"step" | "points">("step");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CoinRatePoint | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ok:boolean; text:string} | null>(null);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); if (busy) return; if (pendingDelete) setPendingDelete(null); else if (confirmReset) setConfirmReset(false); else if (historyOpen) setHistoryOpen(false); else onClose(); } };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [historyOpen, onClose, busy, pendingDelete, confirmReset]);
  const deleteSelected = async () => {
    if (!pendingDelete || busy) return;
    setBusy(true); setMessage(null);
    try { await deleteCoinRateHistoryRecord(pendingDelete); setPendingDelete(null); setMessage({ok:true, text:"Registro removido. A cotação atual não foi alterada."}); }
    catch (error) { setMessage({ok:false, text: String((error as Error)?.message || "Não foi possível remover o registro.")}); }
    finally { setBusy(false); }
  };
  const resetHistory = async () => {
    if (busy) return;
    setBusy(true); setMessage(null);
    try { await resetCoinRateHistory(); setConfirmReset(false); setMessage({ok:true, text:"Reset concluído. As cotações atuais foram preservadas."}); }
    catch (error) { setMessage({ok:false, text: `${String((error as Error)?.message || "Falha ao executar o reset.")} A limpeza pode ter sido parcial; execute novamente.`}); }
    finally { setBusy(false); }
  };
  const rows = useMemo(() => continuousCoinRates(events || []), [events]);
  const available = useMemo(() => SERVER_OPTIONS.filter(name => rows.some(row => row.server === serverKey(name))), [rows]);
  const start = period === "all" ? -Infinity : Date.now() - Number(period) * 86400000;
  const shown = rows.filter(row => selected.includes(row.server) && row.at >= start);
  const values = shown.filter(row => row.rate > 0).map(row => row.rate);
  const min = values.length ? Math.min(...values) : 0, max = values.length ? Math.max(...values) : 1;
  const low = Math.max(0, min - Math.max((max - min) * .1, min * .05, .1));
  const high = max + Math.max((max - min) * .1, max * .05, .1);
  const first = shown[0]?.at || 0, last = shown[shown.length - 1]?.at || 0;
  const x = (at: number) => last === first ? 410 : 80 + (at - first) * 650 / (last - first);
  const y = (value: number) => 300 - (value - low) / (high - low) * 250;
  const nameOf = (key: string) => available.find(name => serverKey(name) === key) || key;
  return createPortal(<div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/80 p-2 sm:p-5" onMouseDown={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label="Gráfico e histórico de RC" className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-[#101017] text-slate-200 shadow-2xl">
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-4"><div><h2 className="text-lg font-black text-amber-200">Gráfico / Histórico de RC</h2><p className="text-xs text-slate-400">Cotação em Coin (k) por 1000 RC · datas em UTC</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Fechar gráfico" className="rounded p-2 hover:bg-white/10"><X size={18}/></button></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label>Período <select value={period} onChange={e => setPeriod(e.target.value)} className="ml-2 rounded border border-white/20 bg-slate-900 p-2"><option value="all">Todo o histórico</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="365">Último ano</option></select></label>
          <label>Visualização <select value={view} onChange={e => setView(e.target.value as "step" | "points")} className="ml-2 rounded border border-white/20 bg-slate-900 p-2"><option value="step">Linha em degraus</option><option value="points">Pontos</option></select></label>
          <button type="button" disabled={busy || !events || error} onClick={() => setConfirmReset(true)} className="rounded border border-rose-500/50 px-3 py-2 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40">Reset</button>
          <button type="button" disabled={busy || !events || error} onClick={() => setHistoryOpen(true)} className="rounded border border-sky-500/40 px-3 py-2 text-sky-200 hover:bg-sky-500/10 disabled:opacity-40">Histórico recente</button>
        </div>
        {message && <p role={message.ok ? "status" : "alert"} className={`mt-3 text-xs ${message.ok ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}
        <p className="mt-3 text-xs text-slate-400">Cada ponto é uma alteração registrada; a linha em degraus não interpola valores. Remoções interrompem a linha. O histórico novo começa com as alterações registradas nesta versão.</p>
        {error ? <p role="alert" className="mt-4 text-rose-300">Não foi possível carregar o histórico. <button type="button" onClick={onRetry} className="underline">Tentar novamente</button></p> : !events ? <p className="mt-4 text-slate-400">Carregando histórico…</p> : !available.length ? <p className="mt-4 text-slate-400">Nenhuma alteração histórica registrada.</p> : <>
          <fieldset className="mt-4 flex flex-wrap gap-x-4 gap-y-2 rounded-lg border border-white/10 p-3 text-xs"><legend className="px-1 text-slate-400">Servidores</legend>{available.map((name,index) => { const key = serverKey(name); return <label key={key} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={selected.includes(key)} onChange={e => setSelected(current => e.target.checked ? [...current,key] : current.filter(item => item !== key))}/><span style={{color:seriesColor(index)}}>●</span>{name}</label>; })}</fieldset>
          {!selected.length ? <p className="mt-8 text-center text-slate-400">Selecione um ou mais servidores.</p> : !values.length ? <p className="mt-8 text-center text-slate-400">Nenhum valor positivo no período selecionado.</p> : <>
            <div className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-black/20"><svg viewBox="0 0 800 365" className="w-full min-w-[600px]" role="img" aria-label="Evolução das cotações selecionadas">
              {[0,1,2,3,4].map(i => {const value = low + (high-low)*i/4; return <g key={i}><line x1="80" x2="730" y1={y(value)} y2={y(value)} stroke="#475569" strokeDasharray="3 4"/><text x="70" y={y(value)+4} textAnchor="end" fill="#94a3b8" fontSize="10">{value.toLocaleString("pt-BR",{maximumFractionDigits:2})}</text></g>;})}
              {(first === last ? [0] : [0,1,2,3]).map(i => {const at = first + (last-first)*i/3; return <text key={i} x={x(at)} y="325" textAnchor="middle" fill="#94a3b8" fontSize="9">{dateTime(at)}</text>;})}
              {available.map((name,index) => {const key=serverKey(name); if(!selected.includes(key)) return null; const points=shown.filter(row=>row.server===key); let path="", previous=false; for(const p of points) {if(!p.rate){if (previous) path += ` H${x(p.at)}`; previous=false;continue;} path += previous ? ` H${x(p.at)} V${y(p.rate)}` : ` M${x(p.at)},${y(p.rate)}`; previous=true;} return <g key={key} stroke={seriesColor(index)}>{view === "step" && <path d={path} fill="none" strokeWidth="2"/>}{points.filter(p=>p.rate>0).map(p=><circle key={`${p.at}-${p.sequence}`} cx={x(p.at)} cy={y(p.rate)} r="3.5" fill={seriesColor(index)}><title>{name} · {p.rate.toLocaleString("pt-BR")}k · {dateTime(p.at)} UTC</title></circle>)}</g>;})}
            </svg></div>
            <details className="mt-3 text-xs"><summary className="cursor-pointer text-sky-300">Ver valores do período em tabela</summary><div className="max-h-60 overflow-auto"><table className="mt-2 w-full text-left"><thead><tr><th>Data/hora UTC</th><th>Servidor</th><th>Coin (k)</th></tr></thead><tbody>{shown.slice().reverse().map(row=><tr key={`${row.server}-${row.sequence}`} className="border-t border-white/5"><td>{dateTime(row.at)}</td><td>{nameOf(row.server)}</td><td>{row.rate ? row.rate.toLocaleString("pt-BR") : "Removida"}</td></tr>)}</tbody></table></div></details>
          </>}
        </>}
      </div>
      {historyOpen && <div className="fixed inset-0 z-[610] flex items-center justify-center bg-black/80 p-3"><section role="dialog" aria-modal="true" aria-label="Histórico recente por servidor" className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-sky-500/30 bg-[#101017] p-4"><header className="flex justify-between"><h3 className="font-bold text-sky-200">Histórico recente por servidor</h3><button type="button" onClick={()=>setHistoryOpen(false)} aria-label="Fechar histórico"><X size={18}/></button></header><p className="mt-1 text-xs text-slate-400">Até cinco alterações por servidor · data e hora UTC</p>{message && <p role={message.ok ? "status" : "alert"} className={`mt-2 text-xs ${message.ok ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}<div className="mt-4 min-h-0 overflow-y-auto">{available.map(name=>{const recent=rows.filter(row=>row.server===serverKey(name)).slice(-5).reverse();return <div key={name} className="mb-4"><h4 className="font-bold text-amber-200">{name}</h4><table className="mt-1 w-full text-left text-xs"><thead><tr><th>Data/hora UTC</th><th>Valor</th><th>Ação</th></tr></thead><tbody>{recent.map(row=><tr key={`${row.server}-${row.sequence}`} className="border-t border-white/10"><td className="py-1.5">{dateTime(row.at)}</td><td>{row.rate ? `${row.rate.toLocaleString("pt-BR")}k` : "Removida"}</td><td className="text-right"><button type="button" disabled={busy || !row.reference} onClick={() => {setMessage(null); setPendingDelete(row);}} className="rounded border border-rose-500/40 px-2 py-1 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40" aria-label={`Excluir registro de ${name} em ${dateTime(row.at)} UTC`}>Excluir</button></td></tr>)}</tbody></table></div>;})}{!available.length && <p className="text-sm text-slate-400">Nenhum registro disponível.</p>}</div></section></div>}
      {(pendingDelete || confirmReset) && <div className="fixed inset-0 z-[620] flex items-center justify-center bg-black/85 p-4"><section role="alertdialog" aria-modal="true" aria-label={confirmReset ? "Confirmar reset do histórico" : "Confirmar exclusão do registro"} className="w-full max-w-lg rounded-xl border border-rose-500/50 bg-[#15111a] p-5 shadow-xl"><h3 className="font-bold text-rose-200">{confirmReset ? "Resetar histórico de RC?" : "Excluir registro histórico?"}</h3><p className="mt-3 text-sm text-slate-200">{confirmReset ? "Todos os dados históricos de RC serão apagados permanentemente. Esta ação não pode ser desfeita. Os valores atuais de RC não serão alterados." : pendingDelete && <>Excluir o registro de <strong>{nameOf(pendingDelete.server)}</strong>, valor <strong>{pendingDelete.rate ? `${pendingDelete.rate.toLocaleString("pt-BR")}k` : "removida"}</strong>, em <strong>{dateTime(pendingDelete.at)} UTC</strong>? A cotação atual será preservada.</>}</p>{message && !message.ok && <p role="alert" className="mt-3 text-xs text-rose-300">{message.text}</p>}<div className="mt-5 flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => {setPendingDelete(null);setConfirmReset(false);}} className="rounded border border-white/20 px-3 py-2 text-xs disabled:opacity-40">Cancelar</button><button type="button" disabled={busy} onClick={() => {void (confirmReset ? resetHistory() : deleteSelected());}} className="rounded bg-rose-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">{busy ? "Aguarde…" : confirmReset ? "Confirmar Reset permanente" : "Confirmar exclusão"}</button></div></section></div>}
    </section>
  </div>, document.body);
}
