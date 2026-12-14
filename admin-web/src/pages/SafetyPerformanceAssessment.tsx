import { useEffect, useState } from "react";
import { ArrowLeft, BadgeDollarSign, CircleAlert, ShieldCheck } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../shared/api";

type AnnualRow = { year: number; incidents: number; recordables: number; totalCost: number; royalPaid: number; workersCompPaid: number };
type Component = { id: string; title: string; weight: number; score: number; result: string; description: string };
type Frequency = { location?: string; cause?: string; body?: string; count: number; share: number };
type RecordableCase = { date: string; employee: string; location: string; jobTitle: string; cause: string; body: string; controlReview: string };
type SafetyAnalysis = {
  year: number; title: string; score: number; scoreLabel: string; summary: string;
  annualComparison: AnnualRow[]; components: Component[]; locationFrequency: Frequency[];
  causeFrequency: Frequency[]; bodyFrequency: Frequency[]; recordableCases: RecordableCase[];
  keyFindings: string[]; limitations: string[];
};

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const percent = (value: number) => `${value.toFixed(1)}%`;

function FrequencyPanel({ title, rows, field, color }: { title: string; rows: Frequency[]; field: "location" | "cause" | "body"; color: string }) {
  const max = Math.max(...rows.map((row) => row.count), 1);
  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h3 className="text-lg font-black text-slate-950">{title}</h3>
      <div className="mt-5 space-y-4">
        {rows.map((row) => {
          const label = row[field] || "Not recorded";
          return (
            <div key={label}>
              <div className="flex items-end justify-between gap-3 text-sm"><span className="font-bold text-slate-700">{label}</span><span className="font-black text-slate-950">{row.count} · {percent(row.share)}</span></div>
              <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ backgroundColor: color, width: `${row.count / max * 100}%` }} /></div>
            </div>
          );
        })}
      </div>
    </article>
  );
}

export default function SafetyPerformanceAssessment() {
  const [searchParams] = useSearchParams();
  const version = searchParams.get("version");
  const versionSuffix = version ? `?version=${encodeURIComponent(version)}` : "";
  const [data, setData] = useState<SafetyAnalysis | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    api.get<SafetyAnalysis>(`/executive/annual-assessment/2026/safety-performance${versionSuffix}`)
      .then((response) => setData(response.data)).catch(() => setDenied(true));
  }, [versionSuffix]);

  if (!data && !denied) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-slate-500">Loading Safety Performance…</div>;
  if (!data) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-rose-700">Safety Performance is not available.</div>;

  const annualPath = `/executive-intelligence/annual-assessment/2026${versionSuffix}`;
  const current = data.annualComparison.find((row) => row.year === 2026)!;
  const prior = data.annualComparison.find((row) => row.year === 2025)!;
  const weighted = data.components.reduce((sum, component) => sum + component.score * component.weight / 100, 0);

  return (
    <div className="flex flex-col gap-7">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-teal-950 to-slate-950 px-7 py-9 text-white shadow-xl">
        <Link className="inline-flex items-center gap-2 text-sm font-bold text-emerald-200 hover:text-white" to={annualPath}><ArrowLeft className="h-4 w-4" /> Back to Annual Assessment</Link>
        <div className="mt-8 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end">
          <div><p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-300">2026 Human Capital &amp; Safety Annual Assessment</p><h1 className="mt-2 text-4xl font-black md:text-5xl">Safety Performance</h1><p className="mt-4 max-w-4xl text-base leading-7 text-slate-200">{data.summary}</p></div>
          <div className="rounded-3xl border border-white/20 bg-white/10 px-8 py-6 text-center backdrop-blur"><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-200">Preliminary score</p><p className="mt-2 text-6xl font-black">{data.score}</p><p className="mt-1 text-sm font-black text-emerald-200">/ 100 · {data.scoreLabel}</p></div>
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">Assessment structure</p><h2 className="mt-1 text-2xl font-black text-slate-950">Four scoring components</h2></div><p className="text-sm font-black text-emerald-800">Weighted total {weighted.toFixed(1)} / 100</p></div>
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {data.components.map((component, index) => (
            <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" key={component.id}>
              <div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Component {index + 1} · Weight {component.weight}%</p><h3 className="mt-1 text-xl font-black text-slate-950">{component.title}</h3></div><div className="text-right"><p className="text-3xl font-black text-emerald-700">{component.score}</p><p className="text-[10px] font-black text-slate-400">/ 100</p></div></div>
              <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-black leading-6 text-emerald-950">{component.result}</p>
              <p className="mt-4 text-sm leading-6 text-slate-600">{component.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="bg-slate-950 px-7 py-6 text-white"><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-300">Five-year comparison</p><h2 className="mt-1 text-2xl font-black">2022–2026 Incident, Recordable &amp; Cost Trend</h2><p className="mt-2 text-sm leading-6 text-slate-300">2026 is compared with the prior four years. Data before 2022 is excluded.</p></div>
        <div className="overflow-x-auto p-6">
          <table className="min-w-[860px] w-full border-collapse text-left text-sm">
            <thead className="bg-slate-100 text-xs font-black uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Year</th><th className="px-4 py-3 text-right">Total Incidents</th><th className="px-4 py-3 text-right">OSHA Recordable</th><th className="px-4 py-3 text-right">Recordable Share</th><th className="px-4 py-3 text-right">Total Cost</th><th className="px-4 py-3 text-right">Royal Paid</th><th className="px-4 py-3 text-right">Workers’ Comp Paid</th></tr></thead>
            <tbody className="divide-y divide-slate-200">{data.annualComparison.map((row) => <tr className={row.year === 2026 ? "bg-emerald-50" : "bg-white"} key={row.year}><td className="px-4 py-3 font-black text-slate-950">{row.year}</td><td className="px-4 py-3 text-right font-bold">{row.incidents}</td><td className="px-4 py-3 text-right font-bold">{row.recordables}</td><td className="px-4 py-3 text-right font-bold">{percent(row.recordables / row.incidents * 100)}</td><td className="px-4 py-3 text-right font-black">{money.format(row.totalCost)}</td><td className="px-4 py-3 text-right">{money.format(row.royalPaid)}</td><td className="px-4 py-3 text-right">{money.format(row.workersCompPaid)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="grid gap-4 border-t border-slate-200 bg-slate-50 p-6 md:grid-cols-3">
          <div className="rounded-2xl bg-white p-5"><p className="text-xs font-black uppercase text-slate-500">Incident trend vs 2025</p><p className="mt-2 text-2xl font-black text-rose-700">+{percent((current.incidents / prior.incidents - 1) * 100)}</p><p className="mt-1 text-sm text-slate-600">18 compared with 12</p></div>
          <div className="rounded-2xl bg-white p-5"><p className="text-xs font-black uppercase text-slate-500">Recordable trend vs 2025</p><p className="mt-2 text-2xl font-black text-rose-700">+{percent((current.recordables / prior.recordables - 1) * 100)}</p><p className="mt-1 text-sm text-slate-600">13 compared with 8</p></div>
          <div className="rounded-2xl bg-white p-5"><p className="text-xs font-black uppercase text-slate-500">Cost vs 2022–2024 average</p><p className="mt-2 text-2xl font-black text-emerald-700">−48.6%</p><p className="mt-1 text-sm text-slate-600">Cost remained below all three years</p></div>
        </div>
      </section>

      <section>
        <div><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">2026 OSHA recordables</p><h2 className="mt-1 text-2xl font-black text-slate-950">Where incidents occurred and what drove them</h2></div>
        <div className="mt-5 grid gap-5 xl:grid-cols-3"><FrequencyPanel color="#0f766e" field="location" rows={data.locationFrequency} title="Occurrence Location" /><FrequencyPanel color="#c2410c" field="cause" rows={data.causeFrequency} title="Primary Cause Pattern" /><FrequencyPanel color="#7c3aed" field="body" rows={data.bodyFrequency} title="Body Area" /></div>
      </section>

      <section className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
        <article className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6"><div className="flex items-center gap-3"><ShieldCheck className="h-6 w-6 text-emerald-700" /><h2 className="text-xl font-black text-emerald-950">Management interpretation</h2></div><div className="mt-5 space-y-3">{data.keyFindings.map((finding) => <p className="rounded-xl bg-white px-4 py-3 text-sm font-bold leading-6 text-slate-700" key={finding}>{finding}</p>)}</div></article>
        <article className="rounded-3xl border border-amber-200 bg-amber-50 p-6"><div className="flex items-center gap-3"><BadgeDollarSign className="h-6 w-6 text-amber-700" /><h2 className="text-xl font-black text-amber-950">2027 financial outcome</h2></div><p className="mt-5 text-4xl font-black text-amber-950">1.22</p><p className="text-sm font-bold text-amber-800">workers’ compensation renewal factor</p><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"><div className="rounded-xl bg-white p-4"><p className="text-2xl font-black text-slate-950">$60,000</p><p className="text-xs font-bold text-slate-500">estimated savings vs 1.50</p></div><div className="rounded-xl bg-white p-4"><p className="text-2xl font-black text-slate-950">$71,000</p><p className="text-xs font-bold text-slate-500">separate Accident Fund credit</p></div></div><p className="mt-5 text-sm leading-6 text-amber-950">This favorable outcome supports the proposed three days of Safety PTO for eligible employees in 2027, while the recordable trend remains the primary improvement priority.</p></article>
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-950 px-7 py-6 text-white"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-300">Case-level review</p><h2 className="mt-1 text-2xl font-black">2026 OSHA-Recordable Cases</h2></div><div className="rounded-2xl bg-white/10 px-5 py-3 text-center"><p className="text-3xl font-black">13</p><p className="text-[10px] font-black uppercase tracking-wide text-slate-300">recordable cases</p></div></div>
        <div className="overflow-x-auto"><table className="min-w-[1180px] w-full border-collapse text-left text-sm"><thead className="bg-slate-100 text-xs font-black uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Employee</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Job Title</th><th className="px-4 py-3">Cause</th><th className="px-4 py-3">Body Area</th><th className="px-4 py-3">Preventive Control Review</th></tr></thead><tbody className="divide-y divide-slate-200">{data.recordableCases.map((row) => <tr className="bg-white align-top" key={`${row.date}-${row.employee}`}><td className="whitespace-nowrap px-4 py-3 font-bold">{row.date}</td><td className="px-4 py-3 font-black text-slate-950">{row.employee}</td><td className="px-4 py-3">{row.location}</td><td className="px-4 py-3">{row.jobTitle}</td><td className="px-4 py-3">{row.cause}</td><td className="px-4 py-3">{row.body}</td><td className="px-4 py-3 font-semibold text-slate-700">{row.controlReview}</td></tr>)}</tbody></table></div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-slate-50 p-6"><div className="flex items-center gap-3"><CircleAlert className="h-6 w-6 text-slate-600" /><h2 className="text-lg font-black text-slate-950">Sources &amp; limitations</h2></div><div className="mt-4 grid gap-3">{data.limitations.map((item) => <p className="text-sm leading-6 text-slate-600" key={item}>• {item}</p>)}</div><p className="mt-4 text-xs font-bold text-slate-500">Sources: 2026 Incident Tracker; OSHA Recordable Injury Data 2022–2026, updated December 4, 2026; 2027 renewal information supplied by management.</p></section>
    </div>
  );
}
