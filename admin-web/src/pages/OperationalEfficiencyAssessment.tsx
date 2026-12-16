import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BriefcaseBusiness, Gauge, Network, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../shared/api";

type Data = {
  score: number; scoreLabel: string; employeeBase: number;
  companyApp: { registered: number; eligible: number; rate: number };
  glovebox: { registered: number; eligible: number; rate: number };
  adp: { registered: number; eligible: number; rate: number };
  wellness: { registered: number; eligible: number; rate: number };
  hrOperatingLeverage: { hrEmployees: number; employeeBase: number; hrPer100: number; employeesPerHr: number; shrmMedianPer100: number };
  recruitment: { spend: number; impressions: number; clicks: number; applyStarts: number; applications: number; trackedOutcomes: number; actualHires: number; withdrawn: number; declined: number };
};

const components = [
  { title: "Recruitment Efficiency", weight: 30, score: 85, icon: BriefcaseBusiness, description: "Measures recruiting spend, applicant funnel productivity, confirmed hiring outcomes, and candidate loss before start." },
  { title: "Employee Platform Adoption", weight: 25, score: 80, icon: UsersRound, description: "Measures employee registration across the Company App, Glovebox, ADP, and Wellness Portal." },
  { title: "HR Operating Leverage", weight: 15, score: 95, icon: Gauge, description: "Measures how efficiently a lean HR team supports the full workforce through standardized processes, shared data, and connected systems." },
  { title: "HR & Safety System Productivity Gain", weight: 30, score: 95, icon: Network, description: "Measures the productivity improvement enabled by integrated workflows, shared data, automation, and reporting." },
];

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export default function OperationalEfficiencyAssessment() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.get<Data>("/executive/annual-assessment/2026/operational-efficiency").then(r => setData(r.data)).catch(() => setError("Operational Efficiency data could not be loaded.")); }, []);
  const recruiting = useMemo(() => data ? {
    costPerHire: data.recruitment.spend / data.recruitment.actualHires,
    applyToHire: data.recruitment.actualHires / data.recruitment.applications,
    trackedConversion: data.recruitment.actualHires / data.recruitment.trackedOutcomes,
    lossRate: (data.recruitment.withdrawn + data.recruitment.declined) / data.recruitment.trackedOutcomes,
  } : null, [data]);
  if (error) return <div className="rounded-3xl border border-rose-200 bg-rose-50 p-8 font-bold text-rose-800">{error}</div>;
  if (!data || !recruiting) return <div className="grid min-h-[50vh] place-items-center text-sm font-bold text-slate-500">Loading Operational Efficiency…</div>;
  return <div className="space-y-7">
    <Link className="inline-flex items-center gap-2 text-sm font-bold text-indigo-700" to="/executive-intelligence/annual-assessment/2026"><ArrowLeft className="h-4 w-4"/>Back to Annual Assessment</Link>
    <section className="rounded-3xl bg-gradient-to-br from-slate-950 via-amber-950 to-orange-800 p-8 text-white shadow-xl">
      <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-200">2026 Human Capital &amp; Safety Annual Assessment</p>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-6"><div><h1 className="text-4xl font-black">Operational Efficiency</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-amber-50/85">Evaluates recruiting efficiency, employee platform adoption, HR operating leverage, and the productivity gain created by Royal’s new integrated HR &amp; Safety system.</p></div><div className="rounded-2xl bg-white/10 px-6 py-4 text-center"><div className="text-5xl font-black">{data.score}</div><div className="text-xs font-bold uppercase tracking-widest">/ 100 · {data.scoreLabel}</div></div></div>
      <p className="mt-5 rounded-xl border border-amber-200/20 bg-black/15 px-4 py-3 text-sm text-amber-50">Final 2026 score based on validated recruiting, employee-platform adoption, HR staffing, and system-efficiency information.</p>
    </section>

    <section><h2 className="text-2xl font-black text-slate-950">Four scoring components</h2><div className="mt-4 grid gap-4 md:grid-cols-2">{components.map((item) => <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" key={item.title}><div className="flex items-start justify-between gap-4"><div className="flex gap-3"><span className="rounded-xl bg-amber-100 p-2 text-amber-800"><item.icon className="h-5 w-5"/></span><div><h3 className="font-black text-slate-950">{item.title}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{item.description}</p></div></div><div className="shrink-0 text-right"><div className="text-2xl font-black text-slate-950">{item.score}</div><div className="text-xs font-bold text-slate-500">{item.weight}% weight</div></div></div></article>)}</div></section>

    <section className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.2em] text-indigo-700">Component 1</p><h2 className="mt-2 text-2xl font-black">2026 Recruitment Efficiency</h2><p className="mt-2 text-sm text-slate-600">Indeed produced high applicant reach at a low application cost, but the confirmed hire yield and pre-start loss identify the main improvement opportunity.</p><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
      ["Indeed spend", money(data.recruitment.spend)], ["Applications", data.recruitment.applications.toLocaleString()], ["Actual hires", String(data.recruitment.actualHires)], ["Cost per actual hire", money(recruiting.costPerHire)], ["Apply-to-hire yield", percent(recruiting.applyToHire)], ["Tracked outcome conversion", percent(recruiting.trackedConversion)], ["Withdrawn / declined", `${data.recruitment.withdrawn + data.recruitment.declined} of ${data.recruitment.trackedOutcomes}`], ["Pre-start loss", percent(recruiting.lossRate)]
    ].map(([label,value]) => <div className="rounded-xl bg-slate-50 p-4" key={label}><div className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-1 text-xl font-black text-slate-950">{value}</div></div>)}</div>
      <div className="mt-6 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-5">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-700">External benchmark</p><h3 className="mt-1 text-lg font-black text-slate-950">2025 U.S. Nonexecutive Cost per Hire</h3></div><a className="text-sm font-bold text-indigo-700 underline" href="https://www.shrm.org/content/dam/en/shrm/research/2025-recruiting-benchmarking-report.pdf#page=6" rel="noreferrer" target="_blank">SHRM benchmark source</a></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-white p-4 ring-2 ring-indigo-300"><div className="text-xs font-bold uppercase text-indigo-700">Royal Indeed spend</div><div className="mt-1 text-2xl font-black">{money(recruiting.costPerHire)}</div></div><div className="rounded-xl bg-white p-4"><div className="text-xs font-bold uppercase text-slate-500">SHRM average</div><div className="mt-1 text-2xl font-black">$5,475</div></div></div>
      </div>
      <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">Confirmed 2026 recruiting outcomes include 12 actual hires, 4 candidate withdrawals, and 1 declined offer.</p></section>

    <section className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.2em] text-indigo-700">Component 2</p><h2 className="mt-2 text-2xl font-black">Employee Platform Adoption</h2><div className="mt-5 space-y-4">{[
      { name: "Company App", count: `${data.companyApp.registered} of ${data.companyApp.eligible}`, rate: data.companyApp.rate, tone: "bg-indigo-600" },
      { name: "Glovebox", count: `${data.glovebox.registered} of ${data.glovebox.eligible}`, rate: data.glovebox.rate, tone: "bg-emerald-600" },
      { name: "ADP", count: `${data.adp.registered} of ${data.adp.eligible}`, rate: data.adp.rate, tone: "bg-blue-600" },
      { name: "Wellness Portal", count: `${data.wellness.registered} of ${data.wellness.eligible}`, rate: data.wellness.rate, tone: "bg-rose-500" },
    ].map(row => <div key={row.name}><div className="flex justify-between text-sm font-bold"><span>{row.name}</span><span>{row.count} · {percent(row.rate)}</span></div><div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${row.tone}`} style={{ width: `${Math.min(row.rate * 100, 100)}%` }}/></div></div>)}</div><p className="mt-4 text-xs text-slate-500">Current eligible employee base: {data.employeeBase}. Test/developer accounts and terminated employees are excluded.</p></section>

    <section className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.2em] text-indigo-700">Component 3</p><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="mt-2 text-2xl font-black">HR Operating Leverage</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Royal has 2.0 HR FTEs across three employees: Myra 0.6, Stratos 1.0, and Angela 0.4. The connected platform allows this lean HR structure to maintain broad workflow, reporting, and employee-service coverage.</p></div><a className="text-sm font-bold text-indigo-700 underline" href="https://www.shrm.org/content/dam/en/shrm/topics-tools/research/chro-benchmarking-data-brief.pdf#page=6" rel="noreferrer" target="_blank">SHRM 2025 benchmark</a></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><div className="text-xs font-bold uppercase text-slate-500">Royal HR FTEs</div><div className="mt-1 text-2xl font-black">{data.hrOperatingLeverage.hrEmployees.toFixed(1)}</div></div><div className="rounded-xl bg-indigo-50 p-4"><div className="text-xs font-bold uppercase text-indigo-700">Royal HR FTEs per 100 employees</div><div className="mt-1 text-2xl font-black">{data.hrOperatingLeverage.hrPer100.toFixed(2)}</div></div><div className="rounded-xl bg-slate-50 p-4"><div className="text-xs font-bold uppercase text-slate-500">SHRM median FTEs per 100 employees</div><div className="mt-1 text-2xl font-black">{data.hrOperatingLeverage.shrmMedianPer100.toFixed(2)}</div></div></div><p className="mt-4 text-sm font-semibold text-slate-700">Royal operates with approximately {((1 - data.hrOperatingLeverage.hrPer100 / data.hrOperatingLeverage.shrmMedianPer100) * 100).toFixed(0)}% fewer HR FTEs per 100 employees than the SHRM median, demonstrating strong operating leverage from standardized processes and connected systems.</p></section>

    <section className="rounded-3xl border border-slate-200 bg-white p-7 shadow-sm"><p className="text-xs font-black uppercase tracking-[0.2em] text-indigo-700">Component 4</p><h2 className="mt-2 text-2xl font-black">HR &amp; Safety System Productivity Gain</h2><div className="mt-6 grid items-center gap-8 md:grid-cols-[240px_1fr]"><div className="mx-auto grid aspect-square w-full max-w-[240px] place-items-center rounded-full" style={{background:"conic-gradient(#2563eb 0deg 96deg,#06b6d4 96deg 168deg,#10b981 168deg 228deg,#f59e0b 228deg 276deg,#8b5cf6 276deg 324deg,#f43f5e 324deg 360deg)"}}><div className="grid h-[61%] w-[61%] place-items-center rounded-full border-4 border-white bg-white text-center shadow-lg"><div><div className="text-5xl font-black text-indigo-800">30%</div><div className="mt-1 text-[11px] font-black uppercase tracking-wider text-slate-600">Productivity Gain</div></div></div></div><div className="grid gap-x-7 gap-y-4 sm:grid-cols-2">{[["8%","Integrated Workflows","bg-blue-600"],["6%","Single Source of Data","bg-cyan-500"],["5%","Automated Reporting","bg-emerald-500"],["4%","Real-Time Status & History","bg-amber-500"],["4%","System-to-System Handoffs","bg-violet-500"],["3%","Validation & Error Controls","bg-rose-500"]].map(([gain,title,tone]) => <div className="flex items-center gap-3" key={title}><span className={`h-3.5 w-3.5 shrink-0 rounded-full ${tone}`}/><div className="text-sm font-bold text-slate-700"><span className="mr-2 text-lg font-black text-slate-950">+{gain}</span>{title}</div></div>)}</div></div><p className="mt-5 text-xs text-slate-500">Management estimate; 2027 operating data will establish the measured baseline.</p></section>

    <section className="flex flex-wrap items-center justify-between gap-6 rounded-3xl border border-violet-200 bg-gradient-to-r from-violet-950 via-indigo-950 to-blue-950 px-7 py-6 text-white shadow-lg"><div className="flex items-center gap-4"><span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/10 text-cyan-300"><Network className="h-7 w-7"/></span><div><p className="text-xs font-black uppercase tracking-[0.2em] text-cyan-300">Future Organization Planning Target</p><h2 className="mt-1 text-2xl font-black">Fully Embrace AI</h2><p className="mt-1 text-sm font-semibold text-indigo-100">Embed AI into workflows, analysis, reporting, knowledge access, and decision support.</p></div></div><div className="rounded-2xl border border-white/15 bg-white/10 px-7 py-4 text-center"><div className="text-5xl font-black text-cyan-300">+30%</div><div className="mt-1 text-xs font-black uppercase tracking-widest">Productivity Increase Target</div></div></section>
  </div>;
}
