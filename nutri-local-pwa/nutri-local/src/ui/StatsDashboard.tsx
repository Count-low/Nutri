import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { cloudSyncStatus } from '../data/cloudSync.ts';
import { read, req } from '../data/idb/writer.ts';
import type { LogRow } from '../domain/journal.ts';
import { todayLocal } from '../domain/dates.ts';

type Metric = 'kcal' | 'protein' | 'carbs' | 'fat' | 'fiber';
type Grouping = 'day' | 'week' | 'month';
type Aggregation = 'average' | 'sum';
type ChartType = 'line' | 'bar';
type Values = Record<Metric, number | null>;
interface DayValue { date: string; values: Values; entries: number }
interface PeriodValue { key: string; label: string; values: Values; days: number; entries: number }

const METRICS: { id: Metric; label: string; short: string; unit: string; color: string }[] = [
  { id: 'kcal', label: 'Calories', short: 'kcal', unit: 'kcal', color: '#f5b85c' },
  { id: 'protein', label: 'Protéines', short: 'Prot.', unit: 'g', color: '#66d5a5' },
  { id: 'carbs', label: 'Glucides', short: 'Gluc.', unit: 'g', color: '#72a9fa' },
  { id: 'fat', label: 'Lipides', short: 'Lip.', unit: 'g', color: '#d99bea' },
  { id: 'fiber', label: 'Fibres', short: 'Fibres', unit: 'g', color: '#e68e83' },
];
const NUTRIENT_FIELD: Record<Metric, keyof LogRow> = {
  kcal: 'snap_kcal_100', protein: 'snap_protein_100', carbs: 'snap_carbs_100',
  fat: 'snap_fat_100', fiber: 'snap_fiber_100',
};
const emptyValues = (): Values => ({ kcal: null, protein: null, carbs: null, fat: null, fiber: null });
const fmt = (value: number | null, digits = 0) => value === null || !Number.isFinite(value)
  ? '—'
  : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);

function addDays(date: string, count: number): string {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + count);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function mondayOf(date: string): string {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function monthOf(date: string): string { return date.slice(0, 7) + '-01'; }
function dayRows(entries: LogRow[], start: string, end: string): DayValue[] {
  const grouped = new Map<string, LogRow[]>();
  for (const entry of entries) {
    if (entry.deleted_at || entry.log_date < start || entry.log_date > end) continue;
    const rows = grouped.get(entry.log_date) ?? [];
    rows.push(entry);
    grouped.set(entry.log_date, rows);
  }

  // Génère chaque date de la période, même sans repas : le tableau et l'axe X
  // doivent toujours refléter les 7 jours sélectionnés, pas seulement les jours saisis.
  const days: DayValue[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const rows = grouped.get(date) ?? [];
    const values = emptyValues();
    if (rows.length) {
      for (const metric of Object.keys(NUTRIENT_FIELD) as Metric[]) {
        const field = NUTRIENT_FIELD[metric];
        const data = rows.map(row => row[field]);
        values[metric] = data.every(value => typeof value === 'number')
          ? data.reduce((sum, value, i) => sum + Number(value) * rows[i]!.quantity / 100, 0)
          : null;
      }
    }
    days.push({ date, values, entries: rows.length });
  }
  return days;
}
function periodLabel(key: string, grouping: Grouping): string {
  if (grouping === 'day') return new Date(key + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
  if (grouping === 'month') return new Date(key + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
  const start = new Date(key + 'T12:00:00');
  const end = new Date(key + 'T12:00:00');
  end.setDate(end.getDate() + 6);
  const a = start.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
  const b = end.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
  return a + ' – ' + b;
}
function aggregateDays(days: DayValue[], grouping: Grouping, aggregation: Aggregation): PeriodValue[] {
  const groups = new Map<string, DayValue[]>();
  for (const day of days) {
    const key = grouping === 'day' ? day.date : grouping === 'week' ? mondayOf(day.date) : monthOf(day.date);
    const list = groups.get(key) ?? [];
    list.push(day);
    groups.set(key, list);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => {
    const values = emptyValues();
    for (const metric of Object.keys(NUTRIENT_FIELD) as Metric[]) {
      const available = rows.map(row => row.values[metric]).filter((v): v is number => v !== null);
      values[metric] = available.length === 0 ? null
        : aggregation === 'average' && grouping !== 'day'
          ? available.reduce((a, b) => a + b, 0) / available.length
          : available.reduce((a, b) => a + b, 0);
    }
    return { key, label: periodLabel(key, grouping), values, days: rows.filter(row => row.entries > 0).length, entries: rows.reduce((a, b) => a + b.entries, 0) };
  });
}
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const fraction = value / power;
  const step = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return step * power;
}
function makePath(points: Array<[number, number] | null>): string {
  let path = '';
  let open = false;
  for (const point of points) {
    if (!point) { open = false; continue; }
    path += (open ? 'L' : 'M') + point[0].toFixed(1) + ',' + point[1].toFixed(1) + ' ';
    open = true;
  }
  return path.trim();
}

export function StatsDashboard({ db }: { db: IDBDatabase }) {
  const [entries, setEntries] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [range, setRange] = useState('90');
  const [startDate, setStartDate] = useState(() => addDays(todayLocal(), -89));
  const [endDate, setEndDate] = useState(todayLocal());
  const [grouping, setGrouping] = useState<Grouping>('week');
  const [aggregation, setAggregation] = useState<Aggregation>('average');
  const [chartType, setChartType] = useState<ChartType>('line');
  const [selected, setSelected] = useState<Metric[]>(['protein', 'carbs', 'fat']);
  const [showDetail, setShowDetail] = useState(false);
  const cloudState = useSyncExternalStore(cloudSyncStatus.subscribe, cloudSyncStatus.getSnapshot);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    read(db, ['food_log_entries'], async tx => await req(tx.objectStore('food_log_entries').getAll()) as LogRow[])
      .then(rows => { if (!cancelled) { setEntries(rows); setError(''); } })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [db, cloudState]);

  const setRangeValue = (value: string) => {
    setRange(value);
    const today = todayLocal();
    setEndDate(today);
    if (value !== 'custom' && value !== 'all') {
      setStartDate(addDays(today, 1 - Number(value)));
      // Une vue de 7 jours doit montrer chaque journée, pas une unique moyenne hebdomadaire.
      if (value === '7') { setGrouping('day'); setAggregation('sum'); }
    }
    if (value === 'all' && entries.length) {
      const dates = entries.filter(row => !row.deleted_at).map(row => row.log_date).sort();
      if (dates.length) setStartDate(dates[0]!);
    }
  };

  const days = useMemo(() => dayRows(entries, startDate, endDate), [entries, startDate, endDate]);
  const periods = useMemo(() => aggregateDays(days, grouping, aggregation), [days, grouping, aggregation]);
  const selectedMetrics = METRICS.filter(metric => selected.includes(metric.id));
  const averageFor = (metric: Metric) => {
    const values = days
      .filter(day => day.entries > 0 && day.values[metric] !== null)
      .map(day => day.values[metric] as number);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const periodEntryCount = days.reduce((sum, day) => sum + day.entries, 0);
  const recordedDayCount = days.filter(day => day.entries > 0).length;
  const hasCalories = selected.includes('kcal');
  const gramMetrics = selectedMetrics.filter(metric => metric.id !== 'kcal');
  const dualAxis = hasCalories && gramMetrics.length > 0;
  const leftMetrics = dualAxis ? selectedMetrics.filter(metric => metric.id === 'kcal') : selectedMetrics;
  const rightMetrics = dualAxis ? gramMetrics : [];
  const leftMax = niceMax(Math.max(0, ...periods.flatMap(row => leftMetrics.map(metric => row.values[metric.id] ?? 0))) * 1.12);
  const rightMax = dualAxis ? niceMax(Math.max(0, ...periods.flatMap(row => rightMetrics.map(metric => row.values[metric.id] ?? 0))) * 1.12) : leftMax;

  const toggleMetric = (metric: Metric) => {
    setSelected(current => current.includes(metric) ? current.filter(x => x !== metric) : [...current, metric]);
  };

  const plot = useMemo(() => {
    const left = 54, right = 664, top = 24, bottom = 222;
    const width = right - left, height = bottom - top;
    const x = (index: number) => periods.length <= 1 ? left + width / 2 : left + index * width / (periods.length - 1);
    const y = (value: number | null, max: number) => value === null ? null : bottom - (Math.max(0, value) / max) * height;
    return { left, right, top, bottom, width, height, x, y };
  }, [periods.length]);

  const graphSeries = selectedMetrics.map(metric => {
    const isRight = dualAxis && metric.id !== 'kcal';
    const max = isRight ? rightMax : leftMax;
    const points = periods.map((row, i) => {
      const value = row.values[metric.id];
      const yy = plot.y(value, max);
      return yy === null ? null : [plot.x(i), yy] as [number, number];
    });
    return { metric, points, path: makePath(points), isRight, max };
  });

  const dateRangeLabel = days.length
    ? new Date(startDate + 'T12:00:00').toLocaleDateString('fr-FR') + ' → ' + new Date(endDate + 'T12:00:00').toLocaleDateString('fr-FR')
    : 'Aucune donnée sur cette période';

  return (
    <section className="stats-dashboard">
      <div className="stats-heading"><div><h2>Analyse nutritionnelle</h2><p>{loading ? 'Chargement de ton historique…' : dateRangeLabel}</p></div><span className="stats-data-count">{periodEntryCount} saisie(s) · {recordedDayCount}/{days.length} jours renseignés</span></div>

      <div className="stats-overview" aria-label="Moyennes nutritionnelles par jour renseigné">
        {METRICS.map(metric => <button
          type="button"
          className={selected.includes(metric.id) ? 'stats-overview-card selected' : 'stats-overview-card'}
          key={metric.id}
          aria-pressed={selected.includes(metric.id)}
          onClick={() => toggleMetric(metric.id)}
        >
          <span className="stats-overview-label"><i style={{ background: metric.color }} />{metric.label}</span>
          <strong>{fmt(averageFor(metric.id), metric.id === 'kcal' ? 0 : 1)} <small>{metric.unit}</small></strong>
          <span className="stats-overview-foot">moyenne / jour renseigné</span>
        </button>)}
      </div>

      <div className="stats-controls stats-controls-simplified">
        <label className="stats-period-control">Période
          <select value={range} onChange={event => setRangeValue(event.target.value)}>
            <option value="7">7 derniers jours</option>
            <option value="30">30 derniers jours</option>
            <option value="90">3 derniers mois</option>
            <option value="180">6 derniers mois</option>
            <option value="365">12 derniers mois</option>
            <option value="all">Tout l’historique</option>
            <option value="custom">Personnalisée</option>
          </select>
        </label>
        <div className="stats-control-block">
          <span>Regroupement</span>
          <div className="stats-segmented" role="group" aria-label="Regrouper les données">
            <button type="button" className={grouping === 'day' ? 'active' : ''} onClick={() => setGrouping('day')}>Jour</button>
            <button type="button" className={grouping === 'week' ? 'active' : ''} disabled={range === '7'} onClick={() => setGrouping('week')}>Semaine</button>
            <button type="button" className={grouping === 'month' ? 'active' : ''} disabled={range === '7'} onClick={() => setGrouping('month')}>Mois</button>
          </div>
        </div>
        <div className="stats-control-block">
          <span>Graphique</span>
          <div className="stats-segmented" role="group" aria-label="Type de graphique">
            <button type="button" className={chartType === 'line' ? 'active' : ''} onClick={() => setChartType('line')}>Courbes</button>
            <button type="button" className={chartType === 'bar' ? 'active' : ''} onClick={() => setChartType('bar')}>Barres</button>
          </div>
        </div>
        {range === 'custom' && <div className="stats-date-range">
          <label>Du<input type="date" value={startDate} max={endDate} onChange={event => setStartDate(event.target.value)} /></label>
          <label>Au<input type="date" value={endDate} min={startDate} onChange={event => setEndDate(event.target.value)} /></label>
        </div>}
      </div>

      {range === '7' && <p className="hint stats-range-hint">Les jours sans repas restent visibles avec « — » et ne sont jamais assimilés à zéro.</p>}

      {grouping !== 'day' && <div className="stats-aggregation">
        <span>Calcul pour chaque période</span>
        <div className="segmented">
          <button type="button" className={aggregation === 'average' ? 'active' : ''} onClick={() => setAggregation('average')}>Moyenne par jour renseigné</button>
          <button type="button" className={aggregation === 'sum' ? 'active' : ''} onClick={() => setAggregation('sum')}>Total de la période</button>
        </div>
        <p>La moyenne hebdomadaire est calculée sur les journées qui contiennent au moins une saisie ; une journée sans journal n’est pas assimilée à zéro.</p>
      </div>}

      <div className="stats-chart-card">
        <div className="stats-chart-title">
          <b>{selectedMetrics.length ? selectedMetrics.map(metric => metric.label).join(' · ') : 'Aucune courbe sélectionnée'}</b>
          <small>{grouping === 'week' && aggregation === 'average' ? 'Moyenne quotidienne de chaque semaine' : grouping === 'month' && aggregation === 'average' ? 'Moyenne quotidienne de chaque mois' : 'Valeurs enregistrées'}</small>
        </div>
        {loading ? <div className="stats-empty">Lecture de l’historique…</div>
          : error ? <div className="stats-empty error">{error}</div>
          : selectedMetrics.length === 0 ? <div className="stats-empty">Sélectionne au moins une mesure sur l’axe Y.</div>
          : periodEntryCount === 0 ? <div className="stats-empty">Aucune saisie sur cette période. {range === '7' ? 'Les 7 dates restent visibles dans le tableau ci-dessous.' : 'Les dates de la période restent visibles dans le tableau ci-dessous.'} Ajoute un repas au journal pour commencer à tracer tes courbes.</div>
          : (
            <div className="stats-chart-scroll">
              <svg className="stats-svg" viewBox="0 0 720 270" role="img" aria-label="Graphique de suivi nutritionnel">
                {[0, 0.25, 0.5, 0.75, 1].map((fraction, i) => {
                  const yy = plot.bottom - fraction * plot.height;
                  return <g key={i}>
                    <line x1={plot.left} x2={plot.right} y1={yy} y2={yy} stroke="#ffffff16" strokeDasharray={i === 0 ? '0' : '3 5'} />
                    <text x="46" y={yy + 4} textAnchor="end" fill="#9ba3b4" fontSize="10">{fmt(leftMax * fraction)}</text>
                    {dualAxis && <text x="672" y={yy + 4} fill="#9ba3b4" fontSize="10">{fmt(rightMax * fraction)}</text>}
                  </g>;
                })}
                {chartType === 'line' && graphSeries.map(series => <g key={series.metric.id}>
                  <path d={series.path} fill="none" stroke={series.metric.color} strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
                  {series.points.map((point, index) => point ? <circle key={index} cx={point[0]} cy={point[1]} r="3.6" fill={series.metric.color} stroke="#11141a" strokeWidth="1.5"><title>{periods[index]!.label} · {series.metric.label} : {fmt(periods[index]!.values[series.metric.id], 1)} {series.metric.unit}</title></circle> : null)}
                </g>)}
                {chartType === 'bar' && periods.map((period, index) => {
                  const slot = plot.width / Math.max(1, periods.length);
                  const barWidth = Math.min(20, slot * 0.72 / selectedMetrics.length);
                  const startX = plot.x(index) - (barWidth * selectedMetrics.length) / 2;
                  return <g key={period.key}>
                    {selectedMetrics.map((metric, mi) => {
                      const value = period.values[metric.id];
                      if (value === null) return null;
                      const isRight = dualAxis && metric.id !== 'kcal';
                      const max = isRight ? rightMax : leftMax;
                      const height = Math.max(1, (value / max) * plot.height);
                      return <rect key={metric.id} x={startX + mi * barWidth} y={plot.bottom - height} width={Math.max(2, barWidth - 2)} height={height} rx="2" fill={metric.color}><title>{period.label} · {metric.label} : {fmt(value, 1)} {metric.unit}</title></rect>;
                    })}
                  </g>;
                })}
                {periods.map((period, index) => {
                  const stride = Math.max(1, Math.ceil(periods.length / 8));
                  if (index % stride !== 0 && index !== periods.length - 1) return null;
                  return <text key={period.key} x={plot.x(index)} y="246" textAnchor="middle" fill="#9ba3b4" fontSize="10">{period.label}</text>;
                })}
              </svg>
            </div>
          )}
        <div className="stats-legend">
          {selectedMetrics.map(metric => <span key={metric.id}><i style={{ background: metric.color }} />{metric.label} ({metric.unit})</span>)}
        </div>
        {dualAxis && <p className="stats-axis-note">Axe gauche : kcal · Axe droit : grammes (g). Les deux échelles sont indépendantes.</p>}
      </div>

      {periods.length > 0 && <>
        <div className="stats-detail-action">
          <div><strong>Historique détaillé</strong><small>Consulte les valeurs période par période si nécessaire</small></div>
          <button type="button" className="secondary-button compact" aria-expanded={showDetail} onClick={() => setShowDetail(value => !value)}>
            {showDetail ? 'Masquer le détail' : 'Voir le détail'} <span aria-hidden="true">{showDetail ? '⌃' : '⌄'}</span>
          </button>
        </div>
        {showDetail && <div className="stats-table-card">
          <h3>Détail par {grouping === 'day' ? 'jour' : grouping === 'week' ? 'semaine' : 'mois'}</h3>
          <div className="stats-table-wrap"><table className="stats-table">
            <thead><tr><th>Période</th>{selectedMetrics.map(metric => <th key={metric.id}>{metric.short} ({metric.unit})</th>)}<th>Jours</th></tr></thead>
            <tbody>{periods.slice(-18).reverse().map(row => <tr key={row.key}><td>{row.label}</td>{selectedMetrics.map(metric => <td key={metric.id}>{fmt(row.values[metric.id], 1)}</td>)}<td>{row.days}</td></tr>)}</tbody>
          </table></div>
          <p className="stats-table-note">{range === '7' ? 'Les 7 jours calendaires sont affichés. « — » signifie qu’aucune saisie n’a été enregistrée ce jour-là ; ce n’est pas une valeur nulle.' : `Les ${Math.min(18, periods.length)} périodes les plus récentes sont affichées. Les jours sans saisie ne sont pas assimilés à zéro.`}</p>
        </div>}
      </>}
    </section>
  );
}
