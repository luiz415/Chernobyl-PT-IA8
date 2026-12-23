import { useEffect, useMemo, useRef, useState } from "react";
import { acceptDecimalDraft } from "../utils/numericDraft";
import { createPortal } from "react-dom";
import { X, Coins, Globe, Check, RotateCcw, LoaderCircle, CircleAlert } from "lucide-react";
import { SERVER_OPTIONS, serverKey } from "../constants/servers";
import { ServerNameBadge } from "./ServerIdentity";
import { useAuth } from "../context/AuthContext";
import ServerCoinRateChart from "./ServerCoinRateChart";
import { analyzeCoinArbitrage } from "../utils/coinRateArbitrage";
import { readBuyRateHistory, rateHistoryIndicator } from "../utils/coinBuyRateHistory";
import { RC_TRADING_SETTINGS_EVENT, readTradingSettings } from "../services/coinRateTradingSettings";
import { continuousCoinRates, type CoinRateChange } from "../utils/coinRateTimeline";
import {
  SERVER_COIN_RATES_EVENT,
  SERVER_COIN_RATE_HISTORY_EVENT,
  fetchCoinRateTimeline,
  coinRateText,
  getServerCoinRate,
  parseCoinRateInput,
  persistCoinRates,
  readLocalCoinRates,
  type BazaarCoinRates,
  type ServerCoinRateHistory,
} from "../utils/bazaarCoinRates";

// ============================================================================
// MODAL "RC SERVIDORES" — configuração GLOBAL da cotação do RC por servidor
// ----------------------------------------------------------------------------
// Aberto pelo botão "RC Servidores" do cabeçalho (visível SOMENTE para Boss).
// Edita a MESMA configuração persistente usada pela "Lista de Itens" do
// Bazaar e por todos os cálculos kk ⇄ RC do app (fonte única:
// appSettings/global.serverCoinRates — ver utils/bazaarCoinRates.ts).
//
// • Lista de servidores: SERVER_OPTIONS (a mesma do restante do app).
// • "Coin (k)" = quantos k equivalem a 1000 RC (convenção histórica).
// • Campo vazio = cotação NÃO CONFIGURADA (os cálculos exibem "—"; nunca
//   inventamos conversão nem herdamos de outro servidor).
// • O salvamento automático usa uma transação para as cotações e páginas históricas dos
//   servidores alterados; o backend restringe as gravações ao Boss.
// ============================================================================

// Validação e formatação da cotação: FONTE ÚNICA em utils/bazaarCoinRates
// (56ª tarefa — compartilhada com o Conversor RC/KK/R$; comportamento
// idêntico ao que era definido localmente aqui).
const parseDecimalKk = parseCoinRateInput;
const rateText = coinRateText;

/** Indicadores sempre representam alterações salvas, não o rascunho. */
function HistoryIndicator({ at, change }: { at: number | null; change: number | null }) {
  const date = at ? new Date(at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
  return <div className="mt-1 text-center text-[9px] leading-tight tabular-nums" title="Última alteração salva; variação em relação ao valor anterior">
    <div className="text-slate-400">{date}</div>
    <div className={`font-bold ${change === null || change === 0 ? "text-slate-500" : change > 0 ? "text-emerald-400" : "text-rose-400"}`}>{change === null ? "—" : `${change > 0 ? "+" : ""}${change.toLocaleString("pt-BR", {maximumFractionDigits: 2})}%`}</div>
  </div>;
}

function marginText(value: number): string {
  if (value !== 0 && Math.abs(value) < 0.01) return value > 0 ? "+<0,01%" : "−<0,01%";
  return `${value > 0 ? "+" : ""}${value.toLocaleString("pt-BR", {maximumFractionDigits: 2})}%`;
}

interface Props {
  onClose: () => void;
}

export default function ServerCoinRatesModal({ onClose }: Props) {
  const {currentUser, userProfile} = useAuth();
  const isBoss = userProfile?.role === "Boss";
  // Cotações persistidas (espelho local, mantido vivo pelo listener de
  // appSettings/global do App). O evento cobre alterações feitas em OUTRO
  // local (ex.: Lista de Itens aberta em paralelo ou outro dispositivo).
  const [savedRates, setSavedRates] = useState<BazaarCoinRates>(() => readLocalCoinRates());
  const [trading, setTrading] = useState(readTradingSettings);
  const [buyHistory, setBuyHistory] = useState(readBuyRateHistory);
  const [buyDrafts, setBuyDrafts] = useState<Record<string, string>>({});
  const [feeDraft, setFeeDraft] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => { setTrading(readTradingSettings()); setBuyHistory(readBuyRateHistory()); };
    refresh();
    window.addEventListener(RC_TRADING_SETTINGS_EVENT, refresh);
    return () => window.removeEventListener(RC_TRADING_SETTINGS_EVENT, refresh);
  }, []);
  // O resumo é derivado do histórico novo: uma exclusão nunca deixa dados
  // apagados aparecendo nas colunas Atual/Anterior do modal.
  const [historyEvents, setHistoryEvents] = useState<CoinRateChange[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);
  useEffect(() => {
    let active = true;
    let request = 0;
    const refreshRates = () => setSavedRates(readLocalCoinRates());
    const refreshHistory = () => { const id = ++request; void fetchCoinRateTimeline().then(data => { if (active && id === request) { setHistoryEvents(data); setHistoryError(false); } }).catch(() => { if (active && id === request) { setHistoryEvents(null); setHistoryError(true); } }); };
    refreshHistory();
    window.addEventListener(SERVER_COIN_RATES_EVENT, refreshRates);
    window.addEventListener(SERVER_COIN_RATE_HISTORY_EVENT, refreshHistory);
    return () => { active = false; window.removeEventListener(SERVER_COIN_RATES_EVENT, refreshRates); window.removeEventListener(SERVER_COIN_RATE_HISTORY_EVENT, refreshHistory); };
  }, [historyReload]);
  const savedHistory = useMemo<ServerCoinRateHistory>(() => {
    const byServer: ServerCoinRateHistory = {};
    const rows = continuousCoinRates(historyEvents || []);
    for (const server of SERVER_OPTIONS) {
      const key = serverKey(server);
      const items = rows.filter(row => row.server === key);
      const latest = items[items.length - 1];
      const current = getServerCoinRate(savedRates, server);
      const latestMatches = latest && latest.rate === current;
      if (!latestMatches) continue;
      const previous = items[items.length - 2];
      byServer[key] = {rate: current, updatedAt: latest.at, ...(previous ? {prevRate:previous.rate, prevUpdatedAt:previous.at} : {})};
    }
    return byServer;
  }, [historyEvents, savedRates]);

  // Rascunho de edição por servidor (texto pt-BR). Inicializado UMA vez com
  // os valores salvos; alterações válidas são gravadas após uma pausa.
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    const rates = readLocalCoinRates();
    for (const server of SERVER_OPTIONS) initial[server] = rateText(getServerCoinRate(rates, server));
    return initial;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [saveBlocked, setSaveBlocked] = useState(false);
  const savingRef = useRef(false);
  const baselines = useRef<{sales: BazaarCoinRates; buys: BazaarCoinRates; fee?: number | null}>({sales:{}, buys:{}});
  const [showChart, setShowChart] = useState(false);
  const [saveError, setSaveError] = useState("");

  const setDraft = (server: string, value: string) => {
    const key = serverKey(server);
    if (!(key in baselines.current.sales)) baselines.current.sales[key] = getServerCoinRate(savedRates, server);
    setSaveBlocked(false); setSaveError("");
    setTouched(current => ({...current, [server]: true}));
    setDrafts(d => ({ ...d, [server]: value }));
    setErrors(e => {
      if (!e[server]) return e;
      const next = { ...e };
      delete next[server];
      return next;
    });
  };

  // Há alterações pendentes? (comparação com o que está salvo)
  const isDirty = useMemo(() =>
    SERVER_OPTIONS.some(server => touched[server] && (drafts[server] ?? "").trim() !== rateText(getServerCoinRate(savedRates, server))) ||
    Object.entries(buyDrafts).some(([server, value]) => value.trim() !== rateText(getServerCoinRate(trading.buyRates, server))) ||
    (feeDraft !== null && feeDraft.trim() !== (trading.feePercent === null ? "" : String(trading.feePercent).replace(".", ","))),
    [drafts, savedRates, touched, buyDrafts, feeDraft, trading]);
  // Prévia ignora dados inválidos ou removidos, sem usar uma cotação antiga.
  const preview = useMemo(() => {
    const buys = {...trading.buyRates}, sales = {...savedRates};
    for (const server of SERVER_OPTIONS) {
      const key = serverKey(server);
      if (Object.prototype.hasOwnProperty.call(buyDrafts, server)) { const value = parseDecimalKk(buyDrafts[server]); if (value === null) delete buys[key]; else buys[key] = value; }
      if (touched[server]) { const value = parseDecimalKk(drafts[server] || ""); if (value === null) delete sales[key]; else sales[key] = value; }
    }
    let fee = trading.feePercent;
    if (feeDraft !== null) { const text = feeDraft.trim().replace(",", "."); fee = /^\d+(?:\.\d{1,2})?$/.test(text) && Number(text) <= 100 ? Number(text) : null; }
    return {buys, sales, fee};
  }, [trading, savedRates, buyDrafts, touched, drafts, feeDraft]);
  const ranking = useMemo(() => analyzeCoinArbitrage(SERVER_OPTIONS, preview.buys, preview.sales, preview.fee).ranked, [preview]);
  const rankedByServer = useMemo(() => new Map(ranking.map((row, index) => [serverKey(row.server), {row, rank: index + 1}])), [ranking]);


  /** Restaura os rascunhos para os valores salvos (descarta edições). */
  const resetDrafts = () => {
    const next: Record<string, string> = {};
    for (const server of SERVER_OPTIONS) next[server] = rateText(getServerCoinRate(savedRates, server));
    setDrafts(next);
    setTouched({});
    setBuyDrafts({}); setFeeDraft(null);
    setErrors({}); setSaveError(""); setSaveBlocked(false);
    baselines.current = {sales:{}, buys:{}};
  };

  /**
   * Valida os rascunhos e grava apenas campos alterados em uma transação.
   * Rascunho inválido bloqueia a gravação do lote e permanece marcado.
   */
  const handleSave = async (closeAfter = false) => {
    if (!isBoss || savingRef.current) return;
    const nextErrors: Record<string, string> = {};
    const nextRates: BazaarCoinRates = {...readLocalCoinRates()};
    for (const server of SERVER_OPTIONS) {
      if (!touched[server]) continue;
      const text = (drafts[server] ?? "").trim();
      if (!text) { delete nextRates[serverKey(server)]; continue; }
      const parsed = parseDecimalKk(text);
      if (parsed === null) {
        nextErrors[server] = "Número > 0 com até 1 casa decimal (ex.: 2,5)";
        continue;
      }
      nextRates[serverKey(server)] = parsed;
    }
    const buyEdits: Record<string, number | null> = {};
    for (const [server, raw] of Object.entries(buyDrafts)) {
      const text = raw.trim(); const value = text ? parseDecimalKk(text) : null;
      if (text && value === null) { nextErrors[`buy:${server}`] = "Número > 0 com até 1 casa decimal"; continue; }
      if ((value ?? 0) !== (baselines.current.buys[serverKey(server)] || 0)) buyEdits[server] = value;
    }
    let feeEdit: number | null = null;
    if (feeDraft !== null) {
      const text = feeDraft.trim().replace(",", ".");
      if (!/^\d+(?:\.\d{1,2})?$/.test(text) || Number(text) > 100) nextErrors.fee = "Taxa de 0 a 100%, com até duas casas decimais.";
      else if (Number(text) !== baselines.current.fee) feeEdit = Number(text);
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setSaveBlocked(true);
      setSaveError("Corrija os campos inválidos antes de salvar.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const saleEdits: BazaarCoinRates = {};
      for (const server of SERVER_OPTIONS) {
        const key = serverKey(server);
        const value = nextRates[key] || 0;
        if (touched[server] && value !== (baselines.current.sales[key] || 0)) saleEdits[key] = value;
      }
      const result = await persistCoinRates(nextRates, {buyEdits, feeEdit}, {
        saleEdits, expectedSales: baselines.current.sales, expectedBuys: baselines.current.buys, expectedFee: baselines.current.fee,
      });
      if (!result.remoteOk) {
        setSaveBlocked(true);
        setSaveError(result.conflict ? "Este campo mudou em outro dispositivo. Descarte a edição e confira o valor atualizado antes de editar novamente." : "Não foi possível salvar. Edite novamente para tentar ou descarte a alteração.");
        return;
      }
      setSaveError("");
      const actual = readLocalCoinRates();
      setSavedRates(actual);
      setDrafts(Object.fromEntries(SERVER_OPTIONS.map(server => [server, rateText(getServerCoinRate(actual, server))])));
      setTouched({}); setBuyDrafts({}); setFeeDraft(null); setErrors({});
      baselines.current = {sales:{}, buys:{}};
      setSaveBlocked(false);
      if (closeAfter) onClose();
    } catch {
      setSaveBlocked(true); setSaveError("Não foi possível salvar. Edite novamente para tentar ou descarte a alteração.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Uma única transação após a pausa; campos permanecem desativados durante
  // a gravação para que uma resposta antiga não descarte uma edição nova.
  useEffect(() => {
    if (!isBoss || !isDirty || saving || saveBlocked) return;
    const timer = window.setTimeout(() => { void handleSave(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [isBoss, isDirty, saving, saveBlocked, drafts, touched, buyDrafts, feeDraft]);

  useEffect(() => {
    if (!isDirty && !saving) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty, saving]);

  const requestClose = () => {
    if (savingRef.current) return;
    if (isDirty) {
      if (saveBlocked) {
        if (window.confirm("Existem alterações não salvas. Deseja descartá-las e fechar?")) onClose();
      } else void handleSave(true);
    } else onClose();
  };
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape" && !showChart) requestClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
    <div
      className="fixed inset-0 z-[500] flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-gradient-to-b from-[#141017] to-[#0b0a10] shadow-[0_0_60px_rgba(245,158,11,0.08)] shadow-black/70 flex flex-col max-h-[90vh] sm:max-h-[84vh] overflow-hidden">
        {/* Cabeçalho */}
        <div className="relative px-4 py-3.5 border-b border-amber-500/20 bg-gradient-to-r from-amber-500/[0.12] via-amber-500/[0.05] to-transparent flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shadow-[0_0_12px_rgba(245,158,11,0.15)] flex-shrink-0">
                <Coins size={17} className="text-amber-300" />
              </span>
              <div className="min-w-0">
                <h3 className="text-[15px] font-black text-amber-200 leading-tight tracking-tight truncate">RC Servidores</h3>
                <p className="text-[10px] text-slate-400 leading-snug truncate">
                  Cotação do RC por servidor — Coin (k) por 1000 RC
                </p>
              </div>
            </div>
            <button onClick={requestClose} className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/5 transition-colors cursor-pointer flex-shrink-0">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Lista de servidores */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <button type="button" onClick={() => setShowChart(current => !current)} aria-expanded={showChart} className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/10">Ver Gráfico/Histórico</button>
          {showChart && <ServerCoinRateChart key={currentUser?.uid || ""} events={historyEvents} officialRates={savedRates} error={historyError} onRetry={() => setHistoryReload(value => value + 1)} onClose={() => setShowChart(false)} />}
          <label className="mt-3 mb-2 flex w-fit items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[11px] font-bold text-amber-200">Taxa Market <input aria-label="Taxa Market em porcentagem" value={feeDraft ?? (trading.feePercent === null ? "" : String(trading.feePercent).replace(".", ","))} onChange={event => {if (!acceptDecimalDraft(event.currentTarget, feeDraft ?? (trading.feePercent === null ? "" : String(trading.feePercent).replace(".", ",")), 2)) { setErrors(prev => ({...prev, fee:"Use apenas números e até duas casas decimais."})); return; } if (baselines.current.fee === undefined) baselines.current.fee = trading.feePercent; setSaveBlocked(false); setSaveError(""); setFeeDraft(event.target.value); setErrors(prev => ({...prev, fee:""}));}} disabled={!isBoss || saving} inputMode="decimal" className="w-16 rounded border border-white/15 bg-black/40 px-2 py-1 text-right text-amber-100" /> %</label>
          {errors.fee && <p role="alert" className="text-[10px] text-red-400">{errors.fee}</p>}
          <div className="mt-3 mb-1 grid grid-cols-[minmax(0,1fr)_64px_76px_76px] gap-1 px-2 text-[9px] font-bold uppercase tracking-wide text-slate-400"><span>Servidor</span><span className="text-center">Margem</span><span className="text-center">Compra</span><span className="text-center">Venda</span></div>
          <ul className="space-y-1.5">
            {SERVER_OPTIONS.map(server => {
              const saved = getServerCoinRate(savedRates, server);
              const draft = touched[server] ? drafts[server] ?? "" : rateText(saved);
              const error = errors[server];
              const dirty = draft.trim() !== rateText(saved);
              const key = serverKey(server);
              const saleIndicator = rateHistoryIndicator(saved, savedHistory[key]);
              const buyIndicator = rateHistoryIndicator(getServerCoinRate(trading.buyRates, server), buyHistory[key]);
              const ranked = rankedByServer.get(key);
              const top = ranked && ranked.rank <= 5 ? ranked.rank : null;
              const topStyles = ["", "border-amber-400/50 bg-amber-500/[0.08]", "border-slate-300/40 bg-slate-300/[0.05]", "border-orange-400/40 bg-orange-400/[0.05]", "border-sky-400/30 bg-sky-400/[0.04]", "border-violet-400/30 bg-violet-400/[0.04]"];
              return (
                <li key={server} className={`rounded-xl border px-2 py-2 ${top ? topStyles[top] : "border-white/10 bg-white/[0.025]"}`}>
                  <div className="grid grid-cols-[minmax(0,1fr)_64px_76px_76px] items-start gap-1">
                    <div className="flex min-w-0 items-center gap-1 pt-1.5"><Globe size={11} className="text-sky-400 flex-shrink-0" /><ServerNameBadge server={server} className="min-w-0" nameClassName="text-[11px] font-bold" /></div>
                    <div className="pt-1 text-center tabular-nums" title="Margem líquida considerando a taxa Market; prévia acompanha os campos">
                      {top && <span className="block text-[9px] font-black text-amber-300">TOP {top}</span>}
                      <span className={`text-[11px] font-black ${!ranked ? "text-slate-500" : ranked.row.net > 0 ? "text-emerald-300" : ranked.row.net < 0 ? "text-rose-300" : "text-slate-400"}`}>{ranked ? marginText(ranked.row.returnPercent) : "—"}</span>
                    </div>
                    <div className="min-w-0"><input aria-label={`Compra do RC em ${server} (k por 1000 RC)`} value={buyDrafts[server] ?? rateText(getServerCoinRate(trading.buyRates, server))} onChange={event => {if (!acceptDecimalDraft(event.currentTarget, buyDrafts[server] ?? rateText(getServerCoinRate(trading.buyRates, server)), 1)) { setErrors(prev => ({...prev, [`buy:${server}`]:"Use apenas números e até uma casa decimal."})); return; } const key = serverKey(server); if (!(key in baselines.current.buys)) baselines.current.buys[key] = getServerCoinRate(trading.buyRates, server); setSaveBlocked(false); setSaveError(""); const value = event.target.value; setBuyDrafts(prev => ({...prev, [server]:value})); setErrors(prev => ({...prev, [`buy:${server}`]:""}));}} disabled={!isBoss || saving} inputMode="decimal" placeholder="—" className="w-full rounded-lg border border-sky-500/25 bg-black/40 px-2 py-1 text-right text-[11px] font-mono text-sky-200 disabled:opacity-50" /><HistoryIndicator {...buyIndicator} /></div>
                    <div className="min-w-0"><div className="relative"><input type="text" inputMode="decimal" disabled={!isBoss || saving} value={draft} onChange={e => { if (!acceptDecimalDraft(e.currentTarget, draft, 1)) { setErrors(prev => ({...prev, [server]:"Use apenas números e até uma casa decimal."})); return; } setDraft(server, e.target.value); }} placeholder="—" aria-label={`Venda do RC em ${server} (k por 1000 RC)`} className={`w-full rounded-lg border bg-black/40 pl-2 pr-5 py-1 text-right text-[11px] font-mono tabular-nums outline-none ${error ? "border-red-500/60 text-red-300" : dirty ? "border-amber-300 text-amber-100" : "border-amber-500/50 text-amber-100 focus:border-amber-300"}`} /><span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] text-amber-500/70 pointer-events-none">k</span></div><HistoryIndicator {...saleIndicator} /></div>
                  </div>
                  {error && <p className="mt-0.5 pl-[19px] text-[9px] text-red-400 leading-snug">Venda: {error}</p>}
                  {errors[`buy:${server}`] && <p className="mt-0.5 pl-[19px] text-[9px] text-red-400">Compra: {errors[`buy:${server}`]}</p>}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[9px] text-slate-500">Margem líquida por servidor · valores em k por 1.000 RC{isDirty ? " · prévia não salva" : ""}. Datas e variações referem-se às alterações salvas.</p>
        </div>

        {/* Estado por ícones; título e aria-label explicam falhas e conflitos. */}
        <div className="px-4 py-2.5 border-t border-white/5 bg-black/30 flex items-center justify-end gap-3 flex-shrink-0">
          {isDirty && <button type="button" onClick={resetDrafts} disabled={saving} title="Descartar alterações pendentes" aria-label="Descartar alterações pendentes" className="text-slate-400 hover:text-white disabled:opacity-40"><RotateCcw size={15} /></button>}
          <span role="status" tabIndex={0} aria-label={saveError || (saving || isDirty ? "Salvando alterações" : "Alterações salvas")} title={saveError || (saving || isDirty ? "Salvando alterações" : "Alterações salvas")}>
            {saveError ? <CircleAlert size={15} className="text-rose-400" /> : saving || isDirty ? <LoaderCircle size={15} className="animate-spin text-amber-300" /> : <Check size={15} className="text-emerald-400" />}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
