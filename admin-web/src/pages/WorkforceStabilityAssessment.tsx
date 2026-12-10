import { useEffect, useState } from "react";
import { ArrowLeft, AlertTriangle, BriefcaseBusiness, CalendarDays, TrendingDown, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../shared/api";

type TurnoverEvent = { name: string; type: string; location: string; jobTitle: string; hireDate: string; terminationDate: string; tenureDays: number | null };
type LocationRow = { location: string; denominator: number; voluntary: number; involuntary: number; total: number; totalRate: number; voluntaryRate: number; involuntaryRate: number };
type CriticalEvent = TurnoverEvent & { replacement: string; replacementDate: string; vacancyDays: number | null; replacementStatus: string };
type Analysis = {
  year: number; status: string; analysisAsOf: string; assumption: string; preliminaryScore: number; scoreLabel: string; royalStandard: number;
  summary: { denominator: number; voluntary: number; involuntary: number; total: number; totalRate: number; voluntaryRate: number; involuntaryRate: number };
  locations: LocationRow[]; unclassified: string[];
  earlyTurnover: { measurableTerminations: number; within90Days: number; within90DaysShare: number; withinOneYear: number; withinOneYearShare: number; employeesWithin90Days: TurnoverEvent[]; employeesWithinOneYear: TurnoverEvent[] };
  locationStability: { threshold: number; highTurnoverLocations: LocationRow[] };
  criticalPositions: { definition: string; totalDepartures: number; openAtYearEnd: number; averageVacancyDays: number; events: CriticalEvent[] };
  componentScores: Array<{ id: string; label: string; weight: number; score: number; value: string; note: string }>;
  calculationNotes: string[];
};

const dateLabel = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-US") : "Needs review";
const scoreStyle = (score: number) => score >= 85 ? "bg-emerald-50 text-emerald-800 border-emerald-200" : score >= 75 ? "bg-blue-50 text-blue-800 border-blue-200" : score >= 60 ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-rose-50 text-rose-800 border-rose-200";

export default function WorkforceStabilityAssessment() {
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get<Analysis>("/executive/annual-assessment/2026/workforce-stability")
      .then(response => setAnalysis(response.data))
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to load Workforce Stability."));
  }, []);

  if (error) return <div className="mx-auto max-w-5xl p-8"><Link className="font-bold text-indigo-700" to="/executive-intelligence/annual-assessment/2026">← Back to Annual Assessment</Link><div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 font-bold text-rose-800">{error}</div></div>;
  if (!analysis) return <div className="p-10 text-center font-bold text-slate-500">Building the Workforce Stability analysis…</div>;

  return (
    <div className="mx-auto max-w-[1500px] space-y-7 px-4 py-6 sm:px-7 lg:px-10">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-blue-950 to-indigo-950 p-7 text-white shadow-xl sm:p-9">
        <Link className="inline-flex items-center gap-2 text-sm font-bold text-cyan-200 hover:text-white" to="/executive-intelligence/annual-assessment/2026"><ArrowLeft className="h-4 w-4" /> Back to 2026 Annual Assessment</Link>
        <div className="mt-7 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end">
          <div><p className="text-xs font-black uppercase tracking-[0.2em] text-cyan-300">2026 Human Capital &amp; Safety Annual Assessment</p><h1 className="mt-2 text-4xl font-black">Workforce Stability</h1><p className="mt-3 max-w-3xl leading-7 text-slate-300">A preliminary review of turnover, early exits, location concentration, and management-level continuity using the system record currently available.</p><p className="mt-4 text-sm font-bold text-white">Assumption: {analysis.assumption}</p></div>
          <div className={`min-w-52 rounded-3xl border p-6 text-center ${scoreStyle(analysis.preliminaryScore)}`}><p className="text-xs font-black uppercase tracking-[0.16em]">Preliminary score</p><p className="mt-2 text-6xl font-black">{analysis.preliminaryScore}</p><p className="mt-1 text-sm font-black">{analysis.scoreLabel}</p><p className="mt-3 text-xs font-bold opacity-75">Royal Standard · {analysis.royalStandard}</p></div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {analysis.componentScores.map(component => <article className={`rounded-2xl border p-5 ${scoreStyle(component.score)}`} key={component.id}><div className="flex items-start justify-between gap-3"><p className="text-sm font-black">{component.label}</p><span className="rounded-full bg-white/70 px-2 py-1 text-xs font-black">{component.weight}%</span></div><p className="mt-5 text-3xl font-black">{component.score}<span className="text-sm opacity-60"> / 100</span></p><p className="mt-2 text-xl font-black">{component.value}</p><p className="mt-2 text-xs font-semibold leading-5 opacity-80">{component.note}</p></article>)}
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><UsersRound className="h-6 w-6 text-indigo-700" /><p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Employee base</p><p className="mt-1 text-3xl font-black text-slate-950">{analysis.summary.denominator}</p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><TrendingDown className="h-6 w-6 text-rose-600" /><p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Total turnover</p><p className="mt-1 text-3xl font-black text-slate-950">{analysis.summary.totalRate.toFixed(1)}% <span className="text-base text-slate-400">({analysis.summary.total})</span></p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><CalendarDays className="h-6 w-6 text-amber-600" /><p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Within first year</p><p className="mt-1 text-3xl font-black text-slate-950">{analysis.earlyTurnover.withinOneYearShare.toFixed(1)}% <span className="text-base text-slate-400">({analysis.earlyTurnover.withinOneYear})</span></p></article>
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><BriefcaseBusiness className="h-6 w-6 text-emerald-700" /><p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Critical roles open</p><p className="mt-1 text-3xl font-black text-slate-950">{analysis.criticalPositions.openAtYearEnd}</p><p className="mt-1 text-xs font-bold text-slate-500">{analysis.criticalPositions.totalDepartures} management departures reviewed</p></article>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">Location Stability</p><h2 className="mt-1 text-2xl font-black text-slate-950">Turnover by location</h2></div><p className="text-sm font-bold text-slate-500">Above {analysis.locationStability.threshold}% is flagged for review</p></div>
        <div className="mt-5 overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-950 text-white"><tr>{["Location", "Employee Base", "Total", "Total Rate", "Voluntary", "Involuntary", "Assessment"].map(label => <th className="px-4 py-3 font-black" key={label}>{label}</th>)}</tr></thead><tbody>{analysis.locations.map(row => <tr className="border-b border-slate-100" key={row.location}><td className="px-4 py-3 font-black text-slate-950">{row.location}</td><td className="px-4 py-3">{row.denominator}</td><td className="px-4 py-3">{row.total}</td><td className="px-4 py-3 font-black">{row.totalRate.toFixed(1)}%</td><td className="px-4 py-3">{row.voluntaryRate.toFixed(1)}% ({row.voluntary})</td><td className="px-4 py-3">{row.involuntaryRate.toFixed(1)}% ({row.involuntary})</td><td className="px-4 py-3">{row.totalRate > analysis.locationStability.threshold ? <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-black text-rose-800">Review concentration</span> : <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">Within threshold</span>}</td></tr>)}</tbody></table></div>
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.15em] text-amber-600">Early Turnover</p><h2 className="mt-1 text-2xl font-black text-slate-950">First-year employee exits</h2><p className="mt-2 text-sm leading-6 text-slate-600">{analysis.earlyTurnover.measurableTerminations} turnover records contain both Hire Date and Termination Date. {analysis.earlyTurnover.within90Days} occurred within 90 days and {analysis.earlyTurnover.withinOneYear} occurred within one year.</p><div className="mt-5 max-h-[430px] overflow-auto"><table className="min-w-full text-left text-sm"><thead className="sticky top-0 bg-slate-100"><tr>{["Employee", "Location", "Hire Date", "Termination Date", "Tenure"].map(label => <th className="px-3 py-2 font-black" key={label}>{label}</th>)}</tr></thead><tbody>{analysis.earlyTurnover.employeesWithinOneYear.map(item => <tr className="border-b border-slate-100" key={`${item.name}-${item.terminationDate}`}><td className="px-3 py-2 font-bold">{item.name}</td><td className="px-3 py-2">{item.location}</td><td className="px-3 py-2">{dateLabel(item.hireDate)}</td><td className="px-3 py-2">{dateLabel(item.terminationDate)}</td><td className="px-3 py-2">{item.tenureDays} days</td></tr>)}</tbody></table></div></article>
        <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">Critical-Position Stability</p><h2 className="mt-1 text-2xl font-black text-slate-950">Management continuity</h2><p className="mt-2 text-sm leading-6 text-slate-600">{analysis.criticalPositions.definition} Average identified vacancy: {analysis.criticalPositions.averageVacancyDays} days.</p><div className="mt-5 max-h-[430px] overflow-auto"><table className="min-w-full text-left text-sm"><thead className="sticky top-0 bg-slate-100"><tr>{["Departed Manager", "Role / Location", "Replacement", "Vacancy", "Match Status"].map(label => <th className="px-3 py-2 font-black" key={label}>{label}</th>)}</tr></thead><tbody>{analysis.criticalPositions.events.map(item => <tr className="border-b border-slate-100" key={`${item.name}-${item.terminationDate}`}><td className="px-3 py-2"><p className="font-bold">{item.name}</p><p className="text-xs text-slate-500">{dateLabel(item.terminationDate)}</p></td><td className="px-3 py-2"><p>{item.jobTitle}</p><p className="text-xs text-slate-500">{item.location}</p></td><td className="px-3 py-2">{item.replacement || "Not identified"}</td><td className="px-3 py-2 font-black">{item.vacancyDays == null ? "Review" : `${item.vacancyDays} days`}</td><td className="px-3 py-2 text-xs font-semibold">{item.replacementStatus}</td></tr>)}</tbody></table></div></article>
      </section>

      {(analysis.unclassified.length > 0 || analysis.calculationNotes.length > 0) && <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6"><div className="flex gap-3"><AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" /><div><h2 className="text-lg font-black text-amber-950">Calculation rules and review notes</h2><ul className="mt-3 space-y-2 text-sm leading-6 text-amber-950">{analysis.calculationNotes.map(note => <li key={note}>• {note}</li>)}{analysis.unclassified.length > 0 && <li>• Termination type needs review: {analysis.unclassified.join(", ")}.</li>}</ul></div></div></section>}
    </div>
  );
}
