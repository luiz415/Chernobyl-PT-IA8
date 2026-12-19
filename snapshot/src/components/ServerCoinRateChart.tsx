import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SERVER_OPTIONS, SERVER_PVP_TYPE_ORDER, getServerMeta, serverKey } from "../constants/servers";
import { deleteCoinRateHistoryRecord, resetCoinRateHistory } from "../utils/bazaarCoinRates";
import { continuousCoinRates, type CoinRateChange, type CoinRatePoint } from "../utils/coinRateTimeline";
import { buildCoinRateChartData, buildCoinRateWavePath, calculateCoinRateRelativeTrend, calculateCoinRateVolatility, medianCoinRateVolatility, classifyCoinRateVolatility, classifyCoinRateTrend, calculateCoinRateIntensity, classifyCoinRateIntensity, latestSelectedCoinRateTimestamp, formatCoinRateChartDate } from "../utils/coinRateChart";
import type { BazaarCoinRates } from "../utils/bazaarCoinRates";
import { useAuth } from "../context/AuthContext";
import { ServerNameBadge } from "./ServerIdentity";
import { persistCoinRateChartPreferences } from "../services/coinRateChartPreferencesService";
import { readCoinRateChartPreferences, saveLocalCoinRateChartPreferences, sanitizeCoinRateChartPreferences, type CoinRateChartPreferences, type CoinRateChartPeriod, type CoinRateChartView, type CoinRateChartScale } from "../utils/coinRateChartPreferences";

const seriesColor = (index: number) => `hsl(${(index * 137.508 + 42) % 360} 85% 68%)`;
const dateTime = (at: number) => new Date(at).toLocaleString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + `.${String(new Date(at).getUTCMilliseconds()).padStart(3, "0")}`;

/** Gráfico específico de cotações: a extração genérica fica para um segundo caso real de uso. */
export default function ServerCoinRateChart({onClose, onRetry, events, officialRates, error}: {onClose: () => void; onRetry: () => void; events: CoinRateChange[] | null; officialRates: BazaarCoinRates; error: boolean}) {
  const { currentUser, userProfile } = useAuth();
  const uid = currentUser?.uid || "";
  const [prefs, setPrefs] = useState(() => readCoinRateChartPreferences(uid, userProfile?.rcChartPreferences));
  const prefsRef = useRef(prefs);
  const pending = useRef<CoinRateChartPreferences | null>(null);
  const prefTimer = useRef<number | null>(null);
  const mounted = useRef(true);
  const [prefsWarning, setPrefsWarning] = useState("");
  const [localPrefsWarning, setLocalPrefsWarning] = useState("");
  const flushPreferences = () => {
    if (prefTimer.current !== null) { window.clearTimeout(prefTimer.current); prefTimer.current = null; }
    const next = pending.current;
    pending.current = null;
    if (!next || !uid) return;
    void persistCoinRateChartPreferences(uid, next).then(() => { if (mounted.current) setPrefsWarning(""); }).catch(() => { if (mounted.current) setPrefsWarning("Não foi possível sincronizar as preferências com o servidor."); });
  };
  useEffect(() => {
    mounted.current = true;
    const initial = readCoinRateChartPreferences(uid, userProfile?.rcChartPreferences);
    prefsRef.current = initial;
    setPrefs(initial);
    return () => { mounted.current = false; flushPreferences(); };
    // A identidade muda na troca de conta; atualizações normais do perfil
    // não substituem os filtros que o usuário está editando no modal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);
  const updatePrefs = (patch: Partial<CoinRateChartPreferences>) => {
    const next = sanitizeCoinRateChartPreferences({...prefsRef.current, ...patch, updatedAt: Math.max(Date.now(), prefsRef.current.updatedAt + 1)});
    prefsRef.current = next;
    setPrefs(next);
    setLocalPrefsWarning(saveLocalCoinRateChartPreferences(uid, next) ? "" : "Não foi possível salvar as preferências neste dispositivo.");
    pending.current = next;
    if (prefTimer.current !== null) window.clearTimeout(prefTimer.current);
    prefTimer.current = window.setTimeout(flushPreferences, 700);
  };
  const { selected, period, view, timeScale } = prefs;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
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
  const available = SERVER_OPTIONS;
  const historyServers = useMemo(() => SERVER_OPTIONS.filter(name => rows.some(row => row.server === serverKey(name))), [rows]);
  const referenceAt = useMemo(() => latestSelectedCoinRateTimestamp(rows, selected), [rows, selected]);
  const chartEnd = referenceAt ?? now;
  const start = period === "all" ? null : chartEnd - Number(period) * 86400000;
  const data = useMemo(() => buildCoinRateChartData(rows, selected, start, chartEnd, officialRates), [rows, selected, start, chartEnd, officialRates]);
  const indicators = useMemo(() => data.series.map(series => {
    const trend = calculateCoinRateRelativeTrend(rows, series.server, data.start, data.end);
    const volatility = calculateCoinRateVolatility(rows, series.server, data.start, data.end);
    return {server:series.server, trend, volatility, intensity:calculateCoinRateIntensity(trend, volatility)};
  }), [rows, data.series, data.start, data.end]);
  const volatilityMedian = medianCoinRateVolatility(indicators.map(item => item.volatility));
  const observed = rows.filter(row => selected.includes(row.server) && row.at >= data.start && row.at <= data.end && row.rate > 0);
  const values = view === "points" ? observed.map(row => row.rate) : data.series.flatMap(series => series.points.flatMap(point => point.rate === null ? [] : [point.rate]));
  const high = values.length ? values.reduce((max, value) => Math.max(max, value), 0) * 1.1 : 1;
  const grouped = SERVER_PVP_TYPE_ORDER.map(category => ({category, series:data.series.filter(series => getServerMeta(nameOfServer(series.server))?.pvpType === category).sort((a,b) => nameOfServer(a.server).localeCompare(nameOfServer(b.server), "pt-BR"))})).filter(group => group.series.length > 0);
  function nameOfServer(key: string) { return SERVER_OPTIONS.find(name => serverKey(name) === key) || key; }
  const svgWidth = timeScale === "compact" ? 800 : timeScale === "expanded" ? 2000 : 1200;
  const right = svgWidth - 70;
  const x = (at: number) => data.end === data.start ? (80 + right) / 2 : 80 + (at - data.start) * (right - 80) / (data.end - data.start);
  const y = (value: number) => 300 - value / high * 250;
  const tickCount = timeScale === "compact" ? 4 : timeScale === "expanded" ? 10 : 6;
  const ticks = (data.end === data.start ? [data.start] : Array.from({length:tickCount}, (_, i) => data.start + (data.end - data.start) * i / (tickCount - 1))).filter((at,index,array) => array.findIndex(other => formatCoinRateChartDate(other) === formatCoinRateChartDate(at)) === index);
  const nameOf = (key: string) => available.find(name => serverKey(name) === key) || key;
  return createPortal(<div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/80 p-2 sm:p-5" onMouseDown={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label="Gráfico e histórico de RC" className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-[#101017] text-slate-200 shadow-2xl">
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-4"><div><h2 className="text-lg font-black text-amber-200">Gráfico / Histórico de RC</h2><p className="text-xs text-slate-400">Cotação em Coin (k) por 1000 RC · datas em UTC</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="Fechar gráfico" className="rounded p-2 hover:bg-white/10"><X size={18}/></button></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label>Período <select value={period} onChange={e => updatePrefs({period:e.target.value as CoinRateChartPeriod})} className="ml-2 rounded border border-white/20 bg-slate-900 p-2"><option value="all">Todo o histórico</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="365">Último ano</option></select></label>
          <label>Visualização <select value={view} onChange={e => updatePrefs({view:e.target.value as CoinRateChartView})} className="ml-2 rounded border border-white/20 bg-slate-900 p-2"><option value="wave">Onda</option><option value="step">Linha</option><option value="points">Ponto</option></select></label>
          <label>Escala temporal <select value={timeScale} onChange={e => updatePrefs({timeScale:e.target.value as CoinRateChartScale})} className="ml-2 rounded border border-white/20 bg-slate-900 p-2"><option value="compact">Compacta</option><option value="standard">Padrão</option><option value="expanded">Ampliada</option></select></label>
          <button type="button" disabled={busy || !events || error} onClick={() => setConfirmReset(true)} className="rounded border border-rose-500/50 px-3 py-2 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40">Reset</button>
          <button type="button" disabled={busy || !events || error} onClick={() => setHistoryOpen(true)} className="rounded border border-sky-500/40 px-3 py-2 text-sky-200 hover:bg-sky-500/10 disabled:opacity-40">Histórico recente</button>
        </div>
        {localPrefsWarning && <p role="status" className="mt-2 text-xs text-amber-300">{localPrefsWarning}</p>}
        {prefsWarning && <p role="status" className="mt-2 text-xs text-amber-300">{prefsWarning}</p>}
        {referenceAt !== null ? <p className="mt-2 text-xs text-amber-300">Atual: {dateTime(referenceAt)} UTC · última alteração dos servidores selecionados</p> : selected.length > 0 && <p className="mt-2 text-xs text-slate-400">Atual indisponível: não há alterações registradas nos servidores selecionados.</p>}
        {message && <p role={message.ok ? "status" : "alert"} className={`mt-3 text-xs ${message.ok ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}
        <p className="mt-3 text-xs text-slate-400">Não há estimativas anteriores ao primeiro registro; remoções interrompem a série. O período termina na última alteração dos servidores selecionados; datas em UTC. {view === "wave" ? "A curva é uma interpolação visual sem ultrapassar os valores observados; cálculos usam somente registros reais." : view === "step" ? "A linha mantém o valor até a próxima alteração." : "São exibidos somente registros históricos reais."}</p>
        {error ? <p role="alert" className="mt-4 text-rose-300">Não foi possível carregar o histórico. <button type="button" onClick={onRetry} className="underline">Tentar novamente</button></p> : !events ? <p className="mt-4 text-slate-400">Carregando histórico…</p> : <>
          <fieldset className="mt-4 flex flex-wrap gap-x-4 gap-y-2 rounded-lg border border-white/10 p-3 text-xs"><legend className="px-1 text-slate-400">Servidores</legend><button type="button" onClick={() => updatePrefs({selected:selected.length === available.length ? [] : available.map(serverKey)})} className="rounded border border-sky-500/40 px-2 py-1 font-bold text-sky-200 hover:bg-sky-500/10">{selected.length === available.length ? "Desmarcar todos" : "Selecionar todos"}</button>{available.map((name,index) => { const key = serverKey(name); return <label key={key} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={selected.includes(key)} onChange={e => updatePrefs({selected:e.target.checked ? [...selected,key] : selected.filter(item => item !== key)})}/><span style={{color:seriesColor(index)}}>●</span>{name}</label>; })}</fieldset>
          {!selected.length ? <p className="mt-8 text-center text-slate-400">Selecione um ou mais servidores.</p> : <>
            {!values.length ? <p className="mt-8 text-center text-slate-400">Nenhuma cotação histórica disponível para o período e os servidores selecionados.</p> :
            <div className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-black/20"><svg viewBox={`0 0 ${svgWidth} 365`} style={{width:svgWidth, minWidth:"100%"}} role="img" aria-label="Evolução das cotações selecionadas, em Coin k por 1000 RC">
              {[0,1,2,3,4].map(i => {const value=high*i/4; return <g key={i}><line x1="80" x2={right} y1={y(value)} y2={y(value)} stroke="#475569" strokeDasharray="3 4"/><text x="70" y={y(value)+4} textAnchor="end" fill="#94a3b8" fontSize="10">{value.toLocaleString("pt-BR",{maximumFractionDigits:2})}</text></g>;})}
              {ticks.map(at => <text key={at} x={x(at)} y="325" textAnchor="middle" fill="#94a3b8" fontSize="10">{formatCoinRateChartDate(at)}</text>)}
              {referenceAt !== null && <g><line x1={x(referenceAt)} x2={x(referenceAt)} y1="40" y2="305" stroke="#fbbf24" strokeDasharray="4 4" opacity="0.8"/><text x={x(referenceAt)} y="347" textAnchor="middle" fill="#fbbf24" fontSize="11" fontWeight="bold">Atual<title>{dateTime(referenceAt)} UTC · última alteração dos servidores selecionados</title></text></g>}
              {data.series.map(series => {
                const name=nameOf(series.server), color=seriesColor(available.findIndex(item => serverKey(item)===series.server));
                if (view === "points") return <g key={series.server} fill={color}>{observed.filter(row => row.server === series.server).map((row,index) => <circle key={`${row.at}-${row.sequence}-${index}`} cx={x(row.at)} cy={y(row.rate)} r="4"><title>{name}: {row.rate.toLocaleString("pt-BR")}k · {dateTime(row.at)} UTC</title></circle>)}</g>;
                // A onda usa somente alterações deste servidor e os limites
                // visíveis. Curvas cúbicas monotônicas passam pelos dados e
                // não introduzem máximos ou mínimos artificiais.
                const plot = view === "wave" ? series.points.filter(point => point.at === data.start || point.at === data.end || point.sourceAt === point.at) : series.points;
                let path = "";
                if (view === "wave") {
                  path = buildCoinRateWavePath(plot.map(point => ({
                    x: point.rate === null && series.inconsistent && series.lastKnownAt !== null ? Math.min(x(point.at), x(series.lastKnownAt)) : x(point.at),
                    y: point.rate === null ? null : y(point.rate),
                  })));
                } else {
                  let drawing = false;
                  for (const point of plot) {
                    const px = x(point.at);
                    if (point.rate === null) {
                      if (drawing) { path += ` H${series.inconsistent && series.lastKnownAt !== null ? Math.min(px, x(series.lastKnownAt)) : px}`; drawing = false; }
                    } else if (!drawing) { path += ` M${px},${y(point.rate)}`; drawing = true; }
                    else path += ` H${px} V${y(point.rate)}`;
                  }
                }
                return <g key={series.server} stroke={color}><path d={path} fill="none" strokeWidth="2"/>{view === "step" && plot.filter(point=>point.rate!==null && point.sourceAt===point.at).map(point=><circle key={point.at} cx={x(point.at)} cy={y(point.rate!)} r="3" fill={color}><title>{name}: {point.rate!.toLocaleString("pt-BR")}k · {dateTime(point.at)} UTC</title></circle>)}</g>;
              })}
            </svg></div>}
            <section className="mt-5" aria-label="Relatório de valorização"><h3 className="font-bold text-amber-200">Valorização no período</h3><p className="mt-1 text-xs text-slate-400">{period === "all" ? "Referência: primeira cotação registrada de cada servidor." : `Referência: último valor conhecido em ${dateTime(data.start)} UTC.`} Valor atual: cotação oficial. Dados sem histórico suficiente não são estimados.</p>
              <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-black/20"><table className="w-full min-w-[1040px] text-left text-xs"><thead className="bg-white/5 text-[10px] uppercase tracking-wide text-slate-400"><tr><th className="p-3">Servidor</th><th className="p-3">Inicial</th><th className="p-3">Atual</th><th className="p-3">Variação</th><th className="p-3">Percentual</th><th className="p-3">Tendência</th><th className="p-3">Volatilidade</th><th className="p-3">Intensidade</th></tr></thead><tbody>{grouped.map(group=><Fragment key={group.category}>
                <tr className="border-t border-white/10 bg-white/[0.025]"><th colSpan={8} className="px-3 py-2 text-[10px] uppercase tracking-wider text-slate-400">{group.category}</th></tr>
                {group.series.map(series=> {
                  const fmt=(value:number | null) => value===null ? "—" : `${value.toLocaleString("pt-BR",{maximumFractionDigits:2})}k`;
                  const sign=(value:number) => value>0 ? "+" : "";
                  const tint=(value:number | null) => value === null || value === 0 ? "text-slate-400" : value > 0 ? "text-emerald-300" : "text-rose-300";
                  const indicator = indicators.find(item => item.server === series.server)!;
                  const {trend, volatility, intensity} = indicator;
                  const trendClass = classifyCoinRateTrend(trend);
                  const volatilityClass = classifyCoinRateVolatility(volatility, volatilityMedian);
                  const intensityClass = classifyCoinRateIntensity(intensity);
                  const trendText = trend === null ? "Dados insuficientes" : `${trend === 0 ? "+0,000" : `${trend > 0 ? "+" : ""}${trend.toLocaleString("pt-BR",{minimumFractionDigits:3,maximumFractionDigits:3})}`}%/dia · ${trendClass}`;
                  const volatilityText = volatility === null ? "Dados insuficientes" : `${volatility.toLocaleString("pt-BR",{minimumFractionDigits:3,maximumFractionDigits:3})}%/dia · ${volatilityClass || "Sem referência"}`;
                  const intensityText = intensity === null ? (volatility === 0 && trend !== null ? "Indefinida (vol. zero)" : "Dados insuficientes") : `${intensity.toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})} · ${intensityClass}`;
                  const trendTint = trendClass === "Alta" ? "text-emerald-300" : trendClass === "Queda" ? "text-rose-300" : "text-slate-400";
                  const volTint = volatilityClass === "Baixa" ? "text-emerald-300" : volatilityClass === "Alta" ? "text-rose-300" : volatilityClass === "Média" ? "text-amber-300" : "text-slate-400";
                  const intensityTint = intensityClass === "Fraca" ? "text-slate-400" : intensityClass === "Moderada" ? "text-sky-300" : intensityClass === "Forte" ? "text-amber-300" : intensityClass ? "text-rose-300" : "text-slate-400";
                  return <tr key={series.server} className="border-t border-white/5 hover:bg-white/[0.025]"><td className="p-3 font-bold"><ServerNameBadge server={nameOf(series.server)} /></td><td className="p-3 tabular-nums text-slate-300">{fmt(series.initial)}</td><td className="p-3 tabular-nums text-slate-200">{fmt(series.current)}</td><td className={`p-3 tabular-nums ${tint(series.absolute)}`}>{series.absolute===null ? "Dados insuficientes" : `${sign(series.absolute)}${fmt(series.absolute)}`}</td><td className={`p-3 tabular-nums ${tint(series.percent)}`}>{series.percent===null ? "—" : `${sign(series.percent)}${series.percent.toLocaleString("pt-BR",{maximumFractionDigits:2})}% ${series.percent>0 ? "↑" : series.percent<0 ? "↓" : ""}`}</td><td className={`p-3 tabular-nums ${trendTint}`}>{trendClass === "Alta" ? "↑ " : trendClass === "Queda" ? "↓ " : trendClass === "Lateral" ? "↔ " : ""}{trendText}</td><td className={`p-3 tabular-nums ${volTint}`}>{volatilityText}</td><td className={`p-3 tabular-nums ${intensityTint}`}>{intensityText}</td></tr>;
                })}
              </Fragment>)}</tbody></table></div><p className="mt-2 text-[10px] text-slate-500">Tendência: regressão dos registros reais dividida pelo preço médio; de −0,10% a +0,10%/dia é lateral. Volatilidade: desvio padrão amostral dos retornos consecutivos divididos por √dias; exige dois retornos válidos, sem unir registros através de remoções ou intervalos inválidos. Comparação entre selecionados com dados: abaixo de 75% da mediana é baixa, acima de 125% é alta; demais são médias (requer dois servidores). Intensidade = |tendência| / volatilidade; volatilidade zero torna a razão indefinida. Limites são aplicados antes do arredondamento.</p>
              {data.series.some(series=>series.inconsistent) && <p className="mt-2 text-xs text-amber-300">A cotação atual diverge do último registro em pelo menos um servidor. A série termina no último registro e a variação fica indisponível para não inventar datas ou valores.</p>}
            </section>
          </>}
        </>}
      </div>
      {historyOpen && <div className="fixed inset-0 z-[610] flex items-center justify-center bg-black/80 p-3"><section role="dialog" aria-modal="true" aria-label="Histórico recente por servidor" className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-sky-500/30 bg-[#101017] p-4"><header className="flex justify-between"><h3 className="font-bold text-sky-200">Histórico recente por servidor</h3><button type="button" onClick={()=>setHistoryOpen(false)} aria-label="Fechar histórico"><X size={18}/></button></header><p className="mt-1 text-xs text-slate-400">Até cinco alterações por servidor · data e hora UTC</p>{message && <p role={message.ok ? "status" : "alert"} className={`mt-2 text-xs ${message.ok ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}<div className="mt-4 min-h-0 overflow-y-auto">{historyServers.map(name=>{const recent=rows.filter(row=>row.server===serverKey(name)).slice(-5).reverse();return <div key={name} className="mb-4"><h4 className="font-bold text-amber-200">{name}</h4><table className="mt-1 w-full text-left text-xs"><thead><tr><th>Data/hora UTC</th><th>Valor</th><th>Ação</th></tr></thead><tbody>{recent.map(row=><tr key={`${row.server}-${row.sequence}`} className="border-t border-white/10"><td className="py-1.5">{dateTime(row.at)}</td><td>{row.rate ? `${row.rate.toLocaleString("pt-BR")}k` : "Removida"}</td><td className="text-right"><button type="button" disabled={busy || !row.reference} onClick={() => {setMessage(null); setPendingDelete(row);}} className="rounded border border-rose-500/40 px-2 py-1 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40" aria-label={`Excluir registro de ${name} em ${dateTime(row.at)} UTC`}>Excluir</button></td></tr>)}</tbody></table></div>;})}{!historyServers.length && <p className="text-sm text-slate-400">Nenhum registro disponível.</p>}</div></section></div>}
      {(pendingDelete || confirmReset) && <div className="fixed inset-0 z-[620] flex items-center justify-center bg-black/85 p-4"><section role="alertdialog" aria-modal="true" aria-label={confirmReset ? "Confirmar reset do histórico" : "Confirmar exclusão do registro"} className="w-full max-w-lg rounded-xl border border-rose-500/50 bg-[#15111a] p-5 shadow-xl"><h3 className="font-bold text-rose-200">{confirmReset ? "Resetar histórico de RC?" : "Excluir registro histórico?"}</h3><p className="mt-3 text-sm text-slate-200">{confirmReset ? "Todos os dados históricos de RC serão apagados permanentemente. Esta ação não pode ser desfeita. Os valores atuais de RC não serão alterados." : pendingDelete && <>Excluir o registro de <strong>{nameOf(pendingDelete.server)}</strong>, valor <strong>{pendingDelete.rate ? `${pendingDelete.rate.toLocaleString("pt-BR")}k` : "removida"}</strong>, em <strong>{dateTime(pendingDelete.at)} UTC</strong>? A cotação atual será preservada.</>}</p>{message && !message.ok && <p role="alert" className="mt-3 text-xs text-rose-300">{message.text}</p>}<div className="mt-5 flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => {setPendingDelete(null);setConfirmReset(false);}} className="rounded border border-white/20 px-3 py-2 text-xs disabled:opacity-40">Cancelar</button><button type="button" disabled={busy} onClick={() => {void (confirmReset ? resetHistory() : deleteSelected());}} className="rounded bg-rose-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">{busy ? "Aguarde…" : confirmReset ? "Confirmar Reset permanente" : "Confirmar exclusão"}</button></div></section></div>}
    </section>
  </div>, document.body);
}
