import { ArrowLeft, ArrowRight, BriefcaseBusiness, GraduationCap, Network, ShieldCheck, Sparkles, UserRoundCheck, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";

const components = [
  { number: "1", title: "Required Training Readiness", weight: 20, icon: GraduationCap, color: "#2563eb", question: "Are employees prepared with the training required for their roles?", measures: ["Assigned training completion", "Overdue training", "Completion by location and role", "Orientation completion"], note: "2026 will assess system and assignment readiness. Production training performance begins Jan. 1, 2027." },
  { number: "2", title: "Onboarding Readiness", weight: 20, icon: UserRoundCheck, color: "#0891b2", question: "Are new employees ready to work with essential files and actions completed?", measures: ["First-day readiness", "Critical onboarding task completion", "Open tasks after 30 days", "No-start candidates identified separately"] },
  { number: "3", title: "Critical-Position Coverage", weight: 25, icon: ShieldCheck, color: "#7c3aed", question: "Can Royal maintain continuity when a manager or critical specialist leaves?", measures: ["Open critical positions", "Roles with a confirmed successor", "Average vacancy duration", "Cancelled or consolidated roles separated"] },
  { number: "4", title: "Management & Technical Bench Strength", weight: 20, icon: Network, color: "#059669", question: "Does Royal have the next level of management and technical capability ready?", measures: ["Management coverage", "Experienced technician capacity", "Apprentice-to-technician pipeline", "Single-person dependency risk"] },
  { number: "5", title: "Internal Development & Mobility", weight: 15, icon: Sparkles, color: "#d97706", question: "Is Royal developing and using internal talent?", measures: ["Internal promotions", "Expanded-responsibility changes", "Internal transfers", "Critical roles filled internally"] },
];

const ageBands = ["Under 25", "25–34", "35–44", "45–54", "55–64", "65+"];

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
          <h2 className="mt-1 text-2xl font-black text-slate-950">Five proposed scoring components</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">The framework separates talent capability from turnover and recruitment-process speed. Weights and scoring standards remain open for review.</p>
        </div>
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          {components.map((component, index) => {
            const Icon = component.icon;
            return (
              <article className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm ${index === 2 ? "xl:col-span-2" : ""}`} key={component.title}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="grid h-11 w-11 place-items-center rounded-xl text-white" style={{ backgroundColor: component.color }}><Icon className="h-6 w-6" /></div>
                    <div><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Component {component.number}</p><h3 className="text-lg font-black text-slate-950">{component.title}</h3></div>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Proposed weight {component.weight}%</span>
                </div>
                <p className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-sm font-bold leading-6 text-slate-800">{component.question}</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {component.measures.map((measure) => <div className="flex items-start gap-2 text-sm text-slate-600" key={measure}><span className="mt-1 font-black" style={{ color: component.color }}>•</span><span>{measure}</span></div>)}
                </div>
                {component.note && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">{component.note}</p>}
              </article>
            );
          })}
        </div>
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="bg-gradient-to-r from-indigo-950 to-slate-900 px-7 py-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div><p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-300">Supporting workforce measure</p><h2 className="mt-1 text-2xl font-black">Workforce Age Profile &amp; Continuity Risk</h2></div>
            <UsersRound className="h-10 w-10 text-cyan-300" />
          </div>
          <p className="mt-3 max-w-4xl text-sm leading-6 text-slate-200">Age is not scored by itself. The analysis will identify workforce concentration, succession exposure, and knowledge-transfer needs—especially in management and critical technical roles.</p>
        </div>
        <div className="p-7">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {ageBands.map((band) => <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center" key={band}><p className="text-xs font-black uppercase tracking-wide text-slate-500">{band}</p><p className="mt-3 text-3xl font-black text-slate-300">—</p><p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Count &amp; share pending</p></div>)}
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            {[{ label: "Median workforce age", icon: UsersRound }, { label: "Workforce age 55+", icon: BriefcaseBusiness }, { label: "Critical-role age 55+", icon: ShieldCheck }].map(({ label, icon: Icon }) => <div className="rounded-2xl border border-slate-200 p-5" key={label}><div className="flex items-center gap-3"><Icon className="h-5 w-5 text-indigo-600" /><p className="text-sm font-black text-slate-900">{label}</p></div><p className="mt-4 text-3xl font-black text-slate-300">—</p><p className="mt-1 text-xs font-semibold text-slate-500">Data connection pending</p></div>)}
          </div>
          <div className="mt-5 rounded-2xl border border-cyan-200 bg-cyan-50 p-5">
            <h3 className="text-sm font-black text-cyan-950">Planned drill-downs</h3>
            <p className="mt-2 text-sm leading-6 text-cyan-900">Company · Location · Job family · Manager and above · Technician and critical technical positions</p>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-indigo-200 bg-indigo-50 p-7">
        <div className="flex items-start gap-4"><div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-indigo-700 text-white"><ArrowRight className="h-5 w-5" /></div><div><h2 className="text-lg font-black text-indigo-950">Next review</h2><p className="mt-2 text-sm leading-6 text-indigo-900">Confirm the five scoring components, determine which 2026 data can support each measure, connect available birth-date data, and then establish scoring standards before publishing a Talent Readiness score.</p></div></div>
      </section>
    </div>
  );
}
