import { ArrowLeft, BriefcaseBusiness, GraduationCap, Network, ShieldCheck, Sparkles, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";

const components = [
  { number: "1", title: "Training Completion Rate", weight: 25, score: 90, result: "90.2% company completion", detailId: "training-completion-detail", icon: GraduationCap, color: "#2563eb", question: "Are employees completing the training assigned to them?", measures: ["Company completion rate", "Completion rate by location", "Assigned versus completed training", "Locations requiring follow-up"] },
  { number: "2", title: "Workforce Age Distribution", weight: 30, score: 80, result: "Median age 45 · 15.1% age 60+", detailId: "workforce-age-detail", icon: UsersRound, color: "#7c3aed", question: "Does Royal have a sustainable age mix and a plan to transfer knowledge in critical roles?", measures: ["Company age distribution", "Median workforce age", "Employees age 60 and older", "Critical-role aging exposure"] },
  { number: "3", title: "Management & Technical Bench Strength", weight: 25, score: null, result: "Pending review", detailId: "bench-strength-detail", icon: Network, color: "#059669", question: "Does Royal have the next level of management and technical capability ready?", measures: ["Management coverage", "Experienced technician capacity", "Apprentice-to-technician pipeline", "Single-person dependency risk"] },
  { number: "4", title: "Internal Development & Mobility", weight: 20, score: null, result: "Pending review", detailId: "internal-development-detail", icon: Sparkles, color: "#d97706", question: "Is Royal developing and using internal talent?", measures: ["Internal promotions", "Expanded-responsibility changes", "Internal transfers", "Critical roles filled internally"] },
];

const trainingCompletionByLocation = [
  { location: "Cleveland", rate: 97.8 },
  { location: "Corporate", rate: 93.1 },
  { location: "Corporate West", rate: 85.0 },
  { location: "Dearborn", rate: 89.1 },
  { location: "Gaylord", rate: 100.0 },
  { location: "Grand Rapids", rate: 84.8 },
  { location: "Hudsonville", rate: 93.1 },
  { location: "Warren", rate: 97.3 },
  { location: "Wixom", rate: 72.4 },
];

const ageBands = [
  { label: "Under 25", count: 16, share: 7.8 },
  { label: "25–34", count: 33, share: 16.1 },
  { label: "35–44", count: 47, share: 22.9 },
  { label: "45–54", count: 56, share: 27.3 },
  { label: "55–64", count: 39, share: 19.0 },
  { label: "65+", count: 14, share: 6.8 },
];
const ageBarColors = ["#38bdf8", "#22c55e", "#14b8a6", "#6366f1", "#f59e0b", "#f97316"];

const criticalRoleAgeRows = [
  ["Charles Vogel", 71, "Truck Upfit Specialist", "Grand Rapids", "High-skill technical"],
  ["Kathleen Hollinshead", 71, "Accounts Payable Associate", "Corporate", "Corporate"],
  ["Keith Kline", 66, "IT Manager", "East Michigan", "Management / Corporate / High-skill technical"],
  ["Russell Mullen", 66, "Parts Manager", "Warren", "Management"],
  ["John Fell", 65, "Sr. Service Advisor", "Warren", "High-skill technical"],
  ["Ralph Fell", 64, "Parts Manager", "Dearborn Warehouse", "Management"],
  ["Paul Joseph Rodriguez", 63, "General Manager", "Dearborn", "Management"],
  ["William McCullough", 62, "Truck Upfit Specialist", "Cleveland", "High-skill technical"],
  ["Gordon Johnstone Jr.", 61, "Trailer Mechanic / Technician", "Warren", "High-skill technical"],
  ["David Lopez", 61, "Trailer Mechanic / Technician", "Hudsonville", "High-skill technical"],
  ["Scott Chapman", 60, "Service Manager", "Warren", "Management"],
  ["Timur Hashimov", 60, "Trailer Mechanic / Technician", "Warren", "High-skill technical"],
  ["Michael Hursh", 60, "Trailer Mechanic / Technician", "Dearborn", "High-skill technical"],
] as const;

export default function TalentReadinessAssessment() {
  return (
    <div className="flex flex-col gap-7">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-cyan-950 to-blue-950 px-7 py-9 text-white shadow-xl">
        <div className="absolute -right-16 -top-16 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative">
          <Link className="inline-flex items-center gap-2 text-sm font-bold text-cyan-200 hover:text-white" to="/executive-intelligence/annual-assessment/2026"><ArrowLeft className="h-4 w-4" /> Back to Annual Assessment</Link>
          <p className="mt-7 text-xs font-black uppercase tracking-[0.18em] text-cyan-300">2026 Human Capital Assessment</p>
          <h1 className="mt-2 text-3xl font-black sm:text-4xl">Talent Readiness</h1>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-200">Does Royal have enough qualified, prepared, and developing talent to support today’s operation and tomorrow’s growth?</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-black uppercase tracking-wide">Framework Draft</span>
            <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-black uppercase tracking-wide">Score Pending</span>
          </div>
        </div>
      </section>

      <section>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-700">Assessment structure</p>
          <h2 className="mt-1 text-2xl font-black text-slate-950">Four proposed scoring components</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">The framework separates talent capability from turnover and recruitment-process speed. Weights and scoring standards remain open for review.</p>
        </div>
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          {components.map((component) => {
            const Icon = component.icon;
            return (
              <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" key={component.title}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="grid h-11 w-11 place-items-center rounded-xl text-white" style={{ backgroundColor: component.color }}><Icon className="h-6 w-6" /></div>
                    <div><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Component {component.number}</p><h3 className="text-lg font-black text-slate-950">{component.title}</h3></div>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Proposed weight {component.weight}%</span>
                </div>
                <div className="mt-5 flex items-end justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Current result</p><p className="mt-1 text-sm font-black text-slate-900">{component.result}</p></div>
                  <div className="text-right"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Score</p><p className="mt-1 text-2xl font-black" style={{ color: component.score == null ? "#94a3b8" : component.color }}>{component.score == null ? "Pending" : `${component.score} / 100`}</p></div>
                </div>
                <p className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-sm font-bold leading-6 text-slate-800">{component.question}</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {component.measures.map((measure) => <div className="flex items-start gap-2 text-sm text-slate-600" key={measure}><span className="mt-1 font-black" style={{ color: component.color }}>•</span><span>{measure}</span></div>)}
                </div>
                <a className="mt-5 inline-flex items-center gap-2 text-sm font-black hover:underline" href={`#${component.detailId}`} style={{ color: component.color }}>View details <span aria-hidden="true">→</span></a>
              </article>
            );
          })}
        </div>
      </section>

      <section className="scroll-mt-6 overflow-hidden rounded-3xl border border-blue-200 bg-white shadow-sm" id="training-completion-detail">
        <div className="bg-gradient-to-r from-blue-950 via-blue-900 to-cyan-800 px-7 py-6 text-white">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-200">2026 training performance</p>
              <h2 className="mt-1 text-2xl font-black">Training Completion Rate by Location</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-blue-100">One consolidated training measure is used. The assessment does not display separate monthly or training-type completion rates.</p>
            </div>
            <div className="rounded-2xl border border-white/20 bg-white/10 px-6 py-4 text-right">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200">Company completion rate</p>
              <p className="mt-1 text-4xl font-black">90.2%</p>
            </div>
          </div>
        </div>
        <div className="p-7">
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full border-collapse text-left">
              <thead className="bg-slate-100 text-xs font-black uppercase tracking-wide text-slate-600">
                <tr><th className="px-5 py-3">Location</th><th className="px-5 py-3 text-right">Training Completion Rate</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {trainingCompletionByLocation.map((row) => (
                  <tr className="bg-white" key={row.location}>
                    <td className="px-5 py-3 text-sm font-bold text-slate-900">{row.location}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-3">
                        <div className="hidden h-2 w-36 overflow-hidden rounded-full bg-slate-100 sm:block"><div className="h-full rounded-full bg-blue-600" style={{ width: `${row.rate}%` }} /></div>
                        <span className="w-16 text-right text-sm font-black text-slate-950">{row.rate.toFixed(1)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs font-semibold leading-5 text-slate-500">The location view uses the 2026 Monthly Training Scorecard supplied through December 10. It presents the year-to-date completion result by location rather than separate monthly results.</p>
          <div className="mt-6 rounded-2xl border border-blue-200 bg-blue-50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-black uppercase tracking-[0.14em] text-blue-700">Training completion score</p><h3 className="mt-1 text-xl font-black text-blue-950">90 / 100 · Strong</h3></div>
              <p className="text-sm font-bold text-blue-900">90.2% company completion</p>
            </div>
            <div className="mt-4 grid gap-2 text-xs font-bold text-slate-700 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-lg bg-white px-3 py-2">98–100% = 100</div>
              <div className="rounded-lg bg-white px-3 py-2">95–97.9% = 95</div>
              <div className="rounded-lg border-2 border-blue-500 bg-white px-3 py-2 text-blue-900">90–94.9% = 90</div>
              <div className="rounded-lg bg-white px-3 py-2">85–89.9% = 80</div>
              <div className="rounded-lg bg-white px-3 py-2">75–84.9% = 70</div>
              <div className="rounded-lg bg-white px-3 py-2">Below 75% = 55</div>
            </div>
            <p className="mt-4 text-sm leading-6 text-blue-950">The company result meets the strong-performance standard. The score remains below 95 because completion varies materially by location, with Wixom and Grand Rapids requiring the most follow-up.</p>
          </div>
        </div>
      </section>

      <section className="scroll-mt-6 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm" id="workforce-age-detail">
        <div className="bg-gradient-to-r from-indigo-950 to-slate-900 px-7 py-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div><p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-300">2026 workforce profile</p><h2 className="mt-1 text-2xl font-black">Workforce Age Distribution &amp; Critical-Role Aging Risk</h2></div>
            <UsersRound className="h-10 w-10 text-cyan-300" />
          </div>
          <p className="mt-3 max-w-4xl text-sm leading-6 text-slate-200">The review covers 205 employees as of December 31, 2026. Age is used to identify succession, knowledge-transfer, and workforce-continuity needs. It is not used to make employment decisions.</p>
        </div>
        <div className="p-7">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6">
            <div className="mb-5 flex items-end justify-between gap-4"><div><h3 className="text-base font-black text-slate-950">Employee age distribution</h3><p className="mt-1 text-xs text-slate-500">Percentage of 205 employees</p></div><p className="text-xs font-bold text-slate-500">Scale: 0%–30%</p></div>
            <div className="space-y-4">
              {ageBands.map((band, index) => (
                <div className="grid grid-cols-[72px_minmax(0,1fr)_76px] items-center gap-3 sm:grid-cols-[90px_minmax(0,1fr)_96px]" key={band.label}>
                  <p className="text-xs font-black text-slate-700 sm:text-sm">{band.label}</p>
                  <div className="relative h-9 overflow-hidden rounded-lg bg-white shadow-inner">
                    <div className="absolute inset-y-0 left-1/3 border-l border-dashed border-slate-300" />
                    <div className="absolute inset-y-0 left-2/3 border-l border-dashed border-slate-300" />
                    <div className="relative flex h-full items-center justify-end rounded-lg px-3 text-xs font-black text-white" style={{ backgroundColor: ageBarColors[index], width: `${band.share / 30 * 100}%`, minWidth: "54px" }}>{band.share.toFixed(1)}%</div>
                  </div>
                  <p className="text-right text-sm font-black text-slate-950">{band.count} <span className="text-[10px] font-bold text-slate-500">employees</span></p>
                </div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-[72px_minmax(0,1fr)_76px] gap-3 sm:grid-cols-[90px_minmax(0,1fr)_96px]"><span /><div className="flex justify-between text-[10px] font-bold text-slate-400"><span>0%</span><span>10%</span><span>20%</span><span>30%</span></div><span /></div>
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 p-5"><div className="flex items-center gap-3"><UsersRound className="h-5 w-5 text-indigo-600" /><p className="text-sm font-black text-slate-900">Median workforce age</p></div><p className="mt-4 text-3xl font-black text-slate-950">45</p><p className="mt-1 text-xs font-semibold text-slate-500">Company median</p></div>
            <div className="rounded-2xl border border-slate-200 p-5"><div className="flex items-center gap-3"><BriefcaseBusiness className="h-5 w-5 text-indigo-600" /><p className="text-sm font-black text-slate-900">Workforce age 60+</p></div><p className="mt-4 text-3xl font-black text-slate-950">31</p><p className="mt-1 text-xs font-semibold text-slate-500">15.1% of employees</p></div>
            <div className="rounded-2xl border border-slate-200 p-5"><div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-indigo-600" /><p className="text-sm font-black text-slate-900">Critical-role employees age 60+</p></div><p className="mt-4 text-3xl font-black text-slate-950">13</p><p className="mt-1 text-xs font-semibold text-slate-500">Management, corporate, or high-skill roles</p></div>
          </div>
          <div className="mt-6 rounded-2xl border border-violet-200 bg-violet-50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-xs font-black uppercase tracking-[0.14em] text-violet-700">Workforce age distribution score</p><h3 className="mt-1 text-xl font-black text-violet-950">80 / 100 · Meets Royal Standard</h3></div>
              <p className="text-sm font-bold text-violet-900">Balanced workforce profile with continuity planning needed</p>
            </div>
            <div className="mt-4 grid gap-2 text-xs font-bold text-slate-700 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-lg bg-white px-3 py-2">95–100 · Strong balance and documented coverage</div>
              <div className="rounded-lg bg-white px-3 py-2">85–94 · Balanced with limited exposure</div>
              <div className="rounded-lg border-2 border-violet-500 bg-white px-3 py-2 text-violet-900">75–84 · Meets standard; planning needed</div>
              <div className="rounded-lg bg-white px-3 py-2">60–74 · Material continuity exposure</div>
              <div className="rounded-lg bg-white px-3 py-2">Below 60 · Priority attention</div>
            </div>
            <p className="mt-4 text-sm leading-6 text-violet-950">Royal has a broad age distribution and a median age of 45. The score reflects a generally sustainable workforce profile, while recognizing that 13 employees age 60 or older hold management, corporate-level, or high-skill technical roles. Documented knowledge-transfer and backup plans could raise the score in a future assessment.</p>
          </div>
          <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200">
            <div className="bg-slate-100 px-5 py-4"><h3 className="text-base font-black text-slate-950">Critical-role employees age 60 and older</h3><p className="mt-1 text-xs leading-5 text-slate-600">Management, corporate-level, and high-skill technical positions are included. This is a workforce-planning view, not a retirement assumption.</p></div>
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-left text-sm">
                <thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Employee</th><th className="px-5 py-3">Age</th><th className="px-5 py-3">Job Title</th><th className="px-5 py-3">Location</th><th className="px-5 py-3">Critical Role Category</th></tr></thead>
                <tbody className="divide-y divide-slate-200">
                  {criticalRoleAgeRows.map(([name, age, title, location, category]) => <tr className="bg-white" key={name}><td className="whitespace-nowrap px-5 py-3 font-bold text-slate-950">{name}</td><td className="px-5 py-3 font-black text-indigo-700">{age}</td><td className="px-5 py-3 text-slate-700">{title}</td><td className="whitespace-nowrap px-5 py-3 text-slate-700">{location}</td><td className="px-5 py-3 text-slate-600">{category}</td></tr>)}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <section className="scroll-mt-6 rounded-3xl border border-emerald-200 bg-white p-7 shadow-sm" id="bench-strength-detail">
        <p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">Component 3 detail</p>
        <h2 className="mt-1 text-2xl font-black text-slate-950">Management &amp; Technical Bench Strength</h2>
        <p className="mt-3 max-w-4xl text-sm leading-6 text-slate-600">This section will combine management coverage, experienced technician capacity, the apprentice-to-technician pipeline, and single-person dependency risk. Employee and job-title populations are available; successor readiness, technical skill coverage, and backup assignments still require management input before a score is assigned.</p>
        <div className="mt-5 grid gap-3 md:grid-cols-4">
          {["Management coverage", "Experienced technician capacity", "Apprentice pipeline", "Single-person dependencies"].map((label) => <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4" key={label}><p className="text-xs font-black uppercase tracking-wide text-slate-500">{label}</p><p className="mt-3 text-xl font-black text-slate-400">Pending review</p></div>)}
        </div>
      </section>

      <section className="scroll-mt-6 rounded-3xl border border-amber-200 bg-white p-7 shadow-sm" id="internal-development-detail">
        <p className="text-xs font-black uppercase tracking-[0.15em] text-amber-700">Component 4 detail</p>
        <h2 className="mt-1 text-2xl font-black text-slate-950">Internal Development &amp; Mobility</h2>
        <p className="mt-3 max-w-4xl text-sm leading-6 text-slate-600">The 2026 employment-change records will be classified into promotions, expanded responsibility, internal transfers, and other changes. The detailed employee list and scoring result will appear here after the promotion classification is confirmed.</p>
        <div className="mt-5 grid gap-3 md:grid-cols-4">
          {["Internal promotions", "Expanded responsibility", "Internal transfers", "Critical roles filled internally"].map((label) => <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4" key={label}><p className="text-xs font-black uppercase tracking-wide text-slate-500">{label}</p><p className="mt-3 text-xl font-black text-slate-400">Pending review</p></div>)}
        </div>
      </section>

    </div>
  );
}
