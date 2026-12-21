import { useEffect, useMemo, useState } from "react";
import { SERVER_OPTIONS } from "../constants/servers";
import { ServerNameBadge } from "./ServerIdentity";
import { coinRateText, getServerCoinRate, parseCoinRateInput, type BazaarCoinRates } from "../utils/bazaarCoinRates";
import { analyzeCoinArbitrage } from "../utils/coinRateArbitrage";
import { persistTradingSettings, RC_TRADING_SETTINGS_EVENT, readTradingSettings } from "../services/coinRateTradingSettings";

const format = (n: number | null) => {
  if (n === null) return "—";
  if (n !== 0 && Math.abs(n) < 0.000001) return `${n < 0 ? "−" : ""}<0,000001`;
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 6 });
};

export default function ServerCoinArbitrage({ sellRates, isBoss }: { sellRates: BazaarCoinRates; isBoss: boolean }) {
  const [settings, setSettings] = useState(readTradingSettings);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [feeDraft, setFeeDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => setSettings(readTradingSettings());
    refresh();
    window.addEventListener(RC_TRADING_SETTINGS_EVENT, refresh);
    return () => window.removeEventListener(RC_TRADING_SETTINGS_EVENT, refresh);
  }, []);
  const analysis = useMemo(() => analyzeCoinArbitrage(SERVER_OPTIONS, settings.buyRates, sellRates, settings.feePercent), [settings, sellRates]);
  const dirty = Object.keys(drafts).length > 0 || feeDraft !== null;
  const save = async () => {
    if (!isBoss || saving) return;
    const edits: Record<string, number | null> = {};
    for (const [server, raw] of Object.entries(drafts)) {
      const text = raw.trim();
      const value = text ? parseCoinRateInput(text) : null;
      if (text && value === null) { setError(`Compra em ${server}: informe valor positivo com até uma casa decimal ou deixe vazio.`); return; }
      if ((value ?? 0) !== getServerCoinRate(settings.buyRates, server)) edits[server] = value;
    }
    let fee: number | null = null;
    if (feeDraft !== null) {
      const text = feeDraft.trim().replace(",", ".");
      if (!/^\d+(?:\.\d{1,2})?$/.test(text) || Number(text) > 100) { setError("Informe uma taxa de 0 a 100%, com até duas casas decimais."); return; }
      if (Number(text) !== settings.feePercent) fee = Number(text);
    }
    setSaving(true); setError(""); setMessage("");
    try {
      await persistTradingSettings(edits, fee);
      setDrafts({}); setFeeDraft(null); setMessage("Valores de compra e taxa salvos.");
    } catch { setError("Não foi possível salvar compra e taxa. Verifique sua conexão e permissão."); }
    finally { setSaving(false); }
  };
  return <section className="mt-4 space-y-3 border-t border-amber-500/20 pt-4" aria-label="Análise de compra e venda de RC">
    <div><h4 className="text-sm font-black text-amber-200">Compra e oportunidades</h4><p className="text-[10px] text-slate-400">Valores em k por 1.000 RC. A análise usa os valores salvos; não considera custos de transferência.</p></div>
    <div className="grid grid-cols-2 gap-2 text-[10px]">
      <div className="rounded-lg bg-white/5 p-2 text-slate-300">Média de compra <b className="block text-sky-300">{format(analysis.averageBuy)} k</b></div>
      <div className="rounded-lg bg-white/5 p-2 text-slate-300">Média de venda <b className="block text-amber-300">{format(analysis.averageSell)} k</b></div>
    </div>
    <label className="flex items-center gap-2 text-xs text-slate-300">Taxa sobre a venda
      <input aria-label="Taxa de negociação em porcentagem" value={feeDraft ?? (settings.feePercent === null ? "" : String(settings.feePercent).replace(".", ","))} onChange={e => { setFeeDraft(e.target.value); setError(""); setMessage(""); }} disabled={!isBoss || saving} inputMode="decimal" className="w-20 rounded border border-white/15 bg-black/40 px-2 py-1 text-right text-amber-100 disabled:opacity-50" /> %
    </label>
    {settings.feePercent === null && <p role="alert" className="text-xs text-rose-300">Taxa global inválida; a análise fica indisponível até o Boss corrigi-la.</p>}
    <div className="rounded-xl border border-white/10 overflow-hidden">
      <div className="flex justify-between bg-white/5 px-3 py-2 text-[10px] font-bold uppercase text-slate-400"><span>Servidor</span><span>Compra · k / 1.000 RC</span></div>
      {SERVER_OPTIONS.map(server => <label key={server} className="flex items-center gap-2 border-t border-white/5 px-3 py-1.5">
        <ServerNameBadge server={server} className="flex-1" nameClassName="text-[11px] font-bold" />
        <input aria-label={`Compra do RC em ${server} (k por 1000 RC)`} value={drafts[server] ?? coinRateText(getServerCoinRate(settings.buyRates, server))} onChange={e => { setDrafts(prev => ({ ...prev, [server]: e.target.value })); setError(""); setMessage(""); }} disabled={!isBoss || saving} inputMode="decimal" placeholder="—" className="w-20 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-right text-[11px] text-sky-200 disabled:opacity-50" />
      </label>)}
    </div>
    {isBoss && <div className="flex gap-2"><button type="button" disabled={!dirty || saving} onClick={() => { setDrafts({}); setFeeDraft(null); setError(""); setMessage(""); }} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40">Restaurar compra/taxa</button><button type="button" disabled={!dirty || saving} onClick={() => { void save(); }} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-black disabled:opacity-40">{saving ? "Salvando..." : "Salvar compra/taxa"}</button></div>}
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}{message && <p role="status" className="text-xs text-emerald-300">{message}</p>}
    <div className="space-y-2"><h5 className="text-xs font-black text-emerald-300">Melhores oportunidades líquidas</h5>
      {analysis.profitable.length === 0 ? <p className="text-xs text-slate-400">Nenhuma rota lucrativa com os valores e taxa válidos disponíveis.</p> : analysis.profitable.slice(0, 10).map((route, index) => <div key={`${route.origin}:${route.destination}`} className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2 text-[10px] text-slate-300">
        <div className="flex justify-between gap-2 font-bold"><span>#{index + 1} {route.origin} → {route.destination}</span><span className="text-emerald-300">+{format(route.returnPercent)}%</span></div>
        <p className="mt-1">Compra {format(route.buy)} k · Venda {format(route.sell)} k</p>
        <p>Bruto {format(route.gross)} k · Taxa {format(settings.feePercent)}% ({format(route.fee)} k) · <b className="text-emerald-300">Líquido +{format(route.net)} k</b></p>
      </div>)}
      {analysis.profitable.length > 10 && <p className="text-[10px] text-slate-500">Exibindo as 10 melhores de {analysis.profitable.length} rotas lucrativas.</p>}
      {analysis.unprofitable.length > 0 && <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2 text-[10px] text-rose-300"><p className="font-bold">Rotas sem lucro ({analysis.unprofitable.length})</p>{analysis.unprofitable.slice(0, 3).map(route => <p key={`${route.origin}:${route.destination}`}>{route.origin} → {route.destination}: {format(route.net)} k ({format(route.returnPercent)}%)</p>)}</div>}
    </div>
  </section>;
}
