import { useEffect, useMemo, useState } from "react";
import { SERVER_OPTIONS, serverKey } from "../constants/servers";
import { fetchCoinRateTimeline, readLocalCoinRateHistory } from "../utils/bazaarCoinRates";
import { dailyCoinRates, type CoinRateChange } from "../utils/coinRateTimeline";

const seriesColor = (index: number) => `hsl(${(index * 137.508 + 42) % 360} 85% 68%)`;

export default function ServerCoinRateChart() {
  const [events, setEvents] = useState<CoinRateChange[] | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    fetchCoinRateTimeline().then(data => { if (active) setEvents(data); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  const rows = useMemo(() => {
    const legacy: CoinRateChange[] = [];
    for (const [server, entry] of Object.entries(readLocalCoinRateHistory())) {
      const firstRecorded = Math.min(...(events || []).filter(event => event.rates && Object.prototype.hasOwnProperty.call(event.rates, server)).map(event => event.at));
      if (entry.prevUpdatedAt && entry.prevUpdatedAt < firstRecorded && entry.prevRate !== undefined) legacy.push({at: entry.prevUpdatedAt, rates: {[server]: entry.prevRate}});
      if (entry.updatedAt && entry.updatedAt < firstRecorded) legacy.push({at: entry.updatedAt, rates: {[server]: entry.rate}});
    }
    return dailyCoinRates([...legacy, ...(events || [])]);
  }, [events]);
  const available = useMemo(() => SERVER_OPTIONS.filter(name => rows.some(row => row.server === serverKey(name))), [rows]);
  const shown = rows.filter(row => selected.includes(row.server));
  const days = Array.from(new Set(shown.map(row => row.day))).sort();
  const values = shown.filter(row => row.rate > 0).map(row => row.rate);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const low = Math.max(0, min - Math.max((max - min) * .1, min * .05, .1));
  const high = max + Math.max((max - min) * .1, max * .05, .1);
  const firstDay = days.length ? Date.parse(`${days[0]}T00:00:00Z`) : 0;
  const lastDay = days.length ? Date.parse(`${days[days.length - 1]}T00:00:00Z`) : 0;
  const x = (day: string) => lastDay === firstDay ? 320 : 55 + (Date.parse(`${day}T00:00:00Z`) - firstDay) * 530 / (lastDay - firstDay);
  const y = (value: number) => 210 - (value - low) / (high - low) * 175;
  return <section className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3 text-xs" aria-label="Histórico de cotações">
    <h4 className="font-bold text-amber-200">Histórico de RC por servidor</h4>
    <p className="mt-1 text-slate-400">Último valor alterado em cada dia UTC. Dias sem alteração não são preenchidos; remoções interrompem a linha. O histórico antigo é limitado às datas já registradas. Coin (k) por 1000 RC.</p>
    {error ? <p role="alert" className="mt-3 text-rose-300">Não foi possível carregar o histórico. Feche e abra o gráfico para tentar novamente.</p> : !events ? <p className="mt-3 text-slate-400">Carregando histórico…</p> : !available.length ? <p className="mt-3 text-slate-400">Nenhuma alteração histórica registrada. Dados anteriores sem data não podem ser reconstruídos.</p> : <>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Selecionar servidores">
        {available.map((name, index) => {
          const key = serverKey(name);
          return <label key={key} className="inline-flex items-center gap-1 text-slate-200"><input type="checkbox" checked={selected.includes(key)} onChange={e => setSelected(current => e.target.checked ? [...current, key] : current.filter(item => item !== key))} /><span style={{color: seriesColor(index)}}>●</span>{name}</label>;
        })}
      </div>
      {!selected.length ? <p className="mt-3 text-slate-400">Selecione um ou mais servidores.</p> : !values.length ? <p className="mt-3 text-slate-400">Não há valores positivos para os servidores selecionados.</p> : <>
        <div className="mt-3 overflow-x-auto"><svg viewBox="0 0 620 260" className="w-full min-w-[420px]" role="img" aria-label="Evolução diária da cotação dos servidores selecionados">
          {[0, 1, 2, 3, 4].map(i => { const value = low + (high - low) * i / 4; return <g key={i}><line x1="55" x2="585" y1={y(value)} y2={y(value)} stroke="#475569" strokeDasharray="3 4" /><text x="49" y={y(value) + 3} textAnchor="end" fill="#94a3b8" fontSize="9">{value.toLocaleString('pt-BR', {maximumFractionDigits: 1})}</text></g>; })}
          {days.filter((_, index) => days.length <= 6 || index === 0 || index === days.length - 1 || index % Math.ceil(days.length / 5) === 0).map(day => <text key={day} x={x(day)} y="228" textAnchor="middle" fill="#94a3b8" fontSize="8">{day.split('-').reverse().join('/')}</text>)}
          {available.map((name, index) => {
            const key = serverKey(name); if (!selected.includes(key)) return null;
            const points = shown.filter(row => row.server === key).sort((a,b) => a.day.localeCompare(b.day));
            let path = "", open = false;
            for (const point of points) { if (!point.rate) { open = false; continue; } path += `${open ? 'L' : 'M'}${x(point.day)},${y(point.rate)} `; open = true; }
            return <g key={key} stroke={seriesColor(index)}><path d={path} fill="none" strokeWidth="2" />{points.filter(point => point.rate > 0).map(point => <circle key={point.day} cx={x(point.day)} cy={y(point.rate)} r="3" fill={seriesColor(index)}><title>{name}: {point.rate.toLocaleString('pt-BR')}k — {point.day.split('-').reverse().join('/')} UTC</title></circle>)}</g>;
          })}
        </svg></div>
        <details className="text-slate-300"><summary className="cursor-pointer">Ver valores e datas em tabela</summary><div className="max-h-40 overflow-auto"><table className="w-full text-left"><thead><tr><th>Data UTC</th><th>Servidor</th><th>Coin (k)</th></tr></thead><tbody>{shown.slice().reverse().map(row => <tr key={`${row.server}-${row.day}`}><td>{row.day.split('-').reverse().join('/')}</td><td>{available.find(n => serverKey(n) === row.server) || row.server}</td><td>{row.rate ? row.rate.toLocaleString('pt-BR') : 'Removida'}</td></tr>)}</tbody></table></div></details>
      </>}
    </>}
  </section>;
}
