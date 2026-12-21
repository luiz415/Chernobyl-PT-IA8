import { useMemo } from "react";
import { SERVER_OPTIONS } from "../constants/servers";
import { analyzeCoinArbitrage, type CoinPrices } from "../utils/coinRateArbitrage";

const format = (n: number | null) => {
  if (n === null) return "—";
  if (n !== 0 && Math.abs(n) < 0.000001) return `${n < 0 ? "−" : ""}<0,000001`;
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 6 });
};

export default function ServerCoinArbitrage({ buyRates, sellRates, feePercent, preview }: { buyRates: CoinPrices; sellRates: CoinPrices; feePercent: number | null; preview: boolean }) {
  const analysis = useMemo(() => analyzeCoinArbitrage(SERVER_OPTIONS, buyRates, sellRates, feePercent), [buyRates, sellRates, feePercent]);
  return <section className="mt-4 space-y-2 border-t border-amber-500/20 pt-3" aria-label="Rentabilidade por servidor">
    <div><h4 className="text-xs font-black text-amber-200">Rentabilidade por servidor</h4><p className="text-[10px] text-slate-400">Compra e venda no mesmo servidor · k por 1.000 RC{preview ? " · prévia não salva" : ""}</p></div>
    <div className="flex gap-3 text-[10px] text-slate-400"><span>Média compra: <b className="text-sky-300">{format(analysis.averageBuy)} k</b></span><span>Média venda: <b className="text-amber-300">{format(analysis.averageSell)} k</b></span></div>
    {feePercent === null && <p role="alert" className="text-xs text-rose-300">Taxa inválida: análise indisponível.</p>}
    {analysis.ranked.length === 0 ? <p className="text-xs text-slate-400">Informe compra e venda válidas no mesmo servidor para calcular.</p> : <div className="space-y-1">{analysis.ranked.map((row, index) => <div key={row.server} className={`rounded-lg border p-2 text-[10px] ${row.net > 0 ? "border-emerald-500/25 bg-emerald-500/5" : "border-rose-500/20 bg-rose-500/5"}`}>
      <div className="flex justify-between gap-2 font-bold"><span className="text-slate-200">#{index + 1} {row.server}</span><span className={row.net > 0 ? "text-emerald-300" : "text-rose-300"}>{row.net > 0 ? "+" : ""}{format(row.returnPercent)}% {row.net <= 0 ? "· sem lucro" : ""}</span></div>
      <p className="text-slate-400">Compra {format(row.buy)} k · Venda {format(row.sell)} k · Bruto {format(row.gross)} k</p>
      <p className="text-slate-400">Taxa {format(feePercent)}% ({format(row.fee)} k) · <b className={row.net > 0 ? "text-emerald-300" : "text-rose-300"}>Líquido {format(row.net)} k</b></p>
    </div>)}</div>}
  </section>;
}
