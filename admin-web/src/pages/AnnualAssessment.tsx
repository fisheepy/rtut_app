import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../shared/api";

type Assessment = {
  year: number;
  status: string;
  audience: string;
  reportingPeriod: { from: string; to: string };
  title: string;
  subtitle: string;
  royalStandard: number;
  scoringBands: Array<{ minimum: number; maximum: number; label: string }>;
  sections: Array<{ id: string; title: string; weight: number; status: string; dataConfidence: string; criteria: string[] }>;
};

const sectionIcons = [UsersRound, Sparkles, TrendingUp, ShieldCheck, Building2];
const assessmentColors = ["#1d4ed8", "#0891b2", "#7c3aed", "#059669", "#d97706"];

export default function AnnualAssessment() {
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied">("loading");

  useEffect(() => {
    api
      .get<Assessment>("/executive/annual-assessment/2026")
      .then((result) => {
        setAssessment(result.data);
        setState("ready");
      })
      .catch(() => setState("denied"));
  }, []);

  if (state === "loading") {
    return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-slate-500">Loading private annual assessment…</div>;
  }

  if (state === "denied" || !assessment) {
    return (
      <div className="mx-auto grid min-h-[70vh] max-w-2xl place-items-center px-6 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-10 shadow-xl">
          <LockKeyhole className="mx-auto h-12 w-12 text-slate-400" />
          <h1 className="mt-5 text-2xl font-black text-slate-950">Private draft access</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">This assessment is currently available only to Myra Yu while the content and measures are being developed.</p>
          <Link className="mt-6 inline-flex items-center gap-2 font-bold text-indigo-700 hover:text-indigo-900" to="/executive-intelligence">
            <ArrowLeft className="h-4 w-4" /> Back to Executive Intelligence
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-7">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-blue-950 px-7 py-9 text-white shadow-xl">
        <div className="absolute -right-10 -top-20 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative">
          <Link className="inline-flex items-center gap-2 text-sm font-semibold text-blue-200 hover:text-white" to="/executive-intelligence">
            <ArrowLeft className="h-4 w-4" /> Back to Executive Intelligence
          </Link>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <span className="rounded-full border border-amber-300/40 bg-amber-300/15 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-amber-100">Draft — Myra Review Only</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-100"><LockKeyhole className="h-3.5 w-3.5" /> Backend protected</span>
          </div>
          <p className="mt-7 text-xs font-black uppercase tracking-[0.2em] text-cyan-200">Royal Enterprise Assessment</p>
          <h1 className="mt-2 max-w-4xl text-4xl font-black leading-tight md:text-5xl">{assessment.title}</h1>
          <p className="mt-4 max-w-3xl text-base leading-7 text-slate-300">{assessment.subtitle}</p>
          <p className="mt-6 text-sm font-bold text-white">Reporting period: January 1–December 31, 2026</p>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-slate-950 p-7 text-white shadow-xl">
        <div className="grid gap-7 lg:grid-cols-[0.72fr_1.28fr] lg:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-cyan-300">Royal Management Standard</p>
            <div className="mt-3 flex items-end gap-2">
              <span className="text-7xl font-black leading-none">{assessment.royalStandard}</span>
              <span className="pb-2 text-xl font-black text-slate-400">/ 100</span>
            </div>
            <p className="mt-4 text-sm leading-6 text-slate-300">Scores at or above 75 meet Royal's management standard. The 2026 results will become the internal baseline for future annual comparisons.</p>
          </div>
          <div>
            <div className="flex overflow-hidden rounded-2xl border border-white/10">
              {assessment.scoringBands.map((band) => (
                <div
                  className={[
                    "min-w-0 p-4",
                    band.minimum >= 85 ? "bg-emerald-500/25" : band.minimum >= 75 ? "bg-blue-500/25" : band.minimum >= 60 ? "bg-amber-500/25" : "bg-rose-500/25",
                  ].join(" ")}
                  key={band.label}
                  style={{ flexBasis: `${band.maximum - band.minimum + (band.maximum === 100 ? 0 : 1)}%` }}
                >
                  <p className="text-xl font-black">{band.minimum}–{band.maximum}</p>
                  <p className="mt-1 text-xs font-bold leading-5 text-slate-200">{band.label}</p>
                </div>
              ))}
            </div>
            <div className="relative mt-7 h-3 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500">
              <div className="absolute -top-3 h-9 w-1 rounded-full bg-white shadow-lg" style={{ left: `${assessment.royalStandard}%` }} />
              <span className="absolute top-5 -translate-x-1/2 text-xs font-black text-cyan-200" style={{ left: `${assessment.royalStandard}%` }}>75 standard</span>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <article className="rounded-3xl border border-indigo-100 bg-white p-7 shadow-lg">
          <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">Assessment foundation</p>
          <h2 className="mt-2 text-2xl font-black text-slate-950">Build the annual enterprise health baseline</h2>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-slate-600">This private workspace will combine workforce stability, talent readiness, compensation structure, safety performance, and operational and recruitment efficiency. We will complete each chapter together before any executive publication.</p>
        </article>
        <article className="rounded-3xl border border-emerald-200 bg-emerald-50 p-7 shadow-lg">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-7 w-7 text-emerald-700" />
            <div>
              <p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">Phase 1</p>
              <h2 className="mt-1 text-xl font-black text-emerald-950">Private framework active</h2>
            </div>
          </div>
          <p className="mt-4 text-sm leading-6 text-emerald-900">The page structure and access boundary are ready. Scores, findings, and 2027 targets remain intentionally unassigned.</p>
        </article>
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-b from-slate-50 to-indigo-50/70 p-5 shadow-lg sm:p-7">
        <div className="text-center">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-600">Enterprise assessment tree</p>
          <h2 className="mt-2 text-2xl font-black text-slate-950">One foundation. Five connected dimensions.</h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-600">Branch thickness reflects each dimension's share of the overall assessment. Scores and findings will flow into one enterprise-level result.</p>
        </div>

        <div className="relative mx-auto mt-8 hidden h-[720px] max-w-6xl lg:block">
          <svg aria-hidden="true" className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 1000 720">
            <defs>
              <linearGradient id="assessmentTrunk" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#64748b" />
                <stop offset="100%" stopColor="#312e81" />
              </linearGradient>
            </defs>
            <path d="M500 615 C500 545 500 485 500 410" fill="none" stroke="url(#assessmentTrunk)" strokeLinecap="round" strokeWidth="34" />
            <path d="M500 480 C435 390 290 305 165 210" fill="none" stroke={assessmentColors[0]} strokeLinecap="round" strokeWidth="19" />
            <path d="M500 435 C475 330 430 215 390 145" fill="none" stroke={assessmentColors[1]} strokeLinecap="round" strokeWidth="12" />
            <path d="M500 415 C530 310 575 215 610 145" fill="none" stroke={assessmentColors[2]} strokeLinecap="round" strokeWidth="15" />
            <path d="M500 485 C570 405 705 325 835 215" fill="none" stroke={assessmentColors[3]} strokeLinecap="round" strokeWidth="15" />
            <path d="M500 515 C600 490 745 470 850 430" fill="none" stroke={assessmentColors[4]} strokeLinecap="round" strokeWidth="15" />
          </svg>

          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            const positions = ["left-[1%] top-[8%]", "left-[25%] top-0", "right-[25%] top-0", "right-[1%] top-[9%]", "right-[1%] top-[50%]"];
            const widths = ["w-[29%]", "w-[24%]", "w-[24%]", "w-[29%]", "w-[29%]"];
            return (
              <article className={`absolute z-10 rounded-2xl border bg-white/95 p-5 shadow-xl backdrop-blur ${positions[index]} ${widths[index]}`} key={section.id} style={{ borderColor: `${assessmentColors[index]}55` }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="grid h-10 w-10 place-items-center rounded-xl text-white shadow-md" style={{ backgroundColor: assessmentColors[index] }}><Icon className="h-5 w-5" /></div>
                  <span className="rounded-full px-3 py-1 text-sm font-black text-white" style={{ backgroundColor: assessmentColors[index] }}>{section.weight}%</span>
                </div>
                <h3 className="mt-4 text-base font-black text-slate-950">{section.title}</h3>
                <p className="mt-2 text-xs font-black uppercase tracking-wide text-slate-400">2026 score · Pending</p>
                <p className="mt-3 text-sm leading-5 text-slate-600">{section.criteria.slice(0, 2).join(" · ")}</p>
              </article>
            );
          })}

          <div className="absolute bottom-[125px] left-1/2 z-20 w-60 -translate-x-1/2 rounded-3xl border-4 border-white bg-slate-950 px-5 py-5 text-center text-white shadow-2xl">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">2026 overall score</p>
            <p className="mt-2 text-3xl font-black">Pending</p>
            <p className="mt-2 text-xs font-bold text-slate-300">Royal Standard: {assessment.royalStandard}</p>
          </div>
          <div className="absolute bottom-0 left-1/2 z-20 w-[48%] -translate-x-1/2 rounded-[2rem] border border-indigo-200 bg-white px-8 py-6 text-center shadow-xl">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-indigo-600">Assessment foundation</p>
            <h3 className="mt-2 text-xl font-black text-slate-950">Enterprise Human Capital &amp; Safety Assessment</h3>
            <p className="mt-2 text-sm leading-5 text-slate-600">Integrated evaluation of workforce health, organizational readiness, safety performance, and operating effectiveness.</p>
          </div>
        </div>

        <div className="mt-7 space-y-4 lg:hidden">
          <div className="rounded-2xl bg-slate-950 p-5 text-center text-white shadow-lg">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">2026 overall score</p>
            <p className="mt-2 text-3xl font-black">Pending</p>
            <p className="mt-1 text-xs font-bold text-slate-300">Royal Standard: {assessment.royalStandard}</p>
          </div>
          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            return (
              <article className="rounded-2xl border bg-white p-5 shadow-sm" key={section.id} style={{ borderLeftColor: assessmentColors[index], borderLeftWidth: `${Math.max(6, section.weight - 8)}px` }}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3"><Icon className="h-5 w-5" style={{ color: assessmentColors[index] }} /><h3 className="text-sm font-black text-slate-950">{section.title}</h3></div>
                  <span className="text-sm font-black" style={{ color: assessmentColors[index] }}>{section.weight}%</span>
                </div>
                <p className="mt-3 text-xs font-black uppercase tracking-wide text-slate-400">2026 score · Pending</p>
                <p className="mt-2 text-sm leading-5 text-slate-600">{section.criteria.slice(0, 2).join(" · ")}</p>
              </article>
            );
          })}
          <div className="rounded-2xl border border-indigo-200 bg-white p-5 text-center shadow-sm">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-indigo-600">Assessment foundation</p>
            <h3 className="mt-2 text-lg font-black text-slate-950">Enterprise Human Capital &amp; Safety Assessment</h3>
          </div>
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">Assessment chapters</p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">Five dimensions of enterprise health</h2>
          </div>
          <p className="text-sm font-semibold text-slate-500">All scores are pending review</p>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            return (
              <article className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-lg" key={section.id}>
                <div className="flex items-start justify-between gap-4">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-indigo-50 text-indigo-700"><Icon className="h-6 w-6" /></div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-slate-500">{section.status}</span>
                </div>
                <h3 className="mt-5 text-lg font-black text-slate-950">{section.title}</h3>
                <p className="mt-2 text-2xl font-black" style={{ color: assessmentColors[index] }}>{section.weight}%</p>
                <div className="mt-4 rounded-xl bg-slate-50 p-4">
                  <div className="flex items-center justify-between gap-3 text-xs font-black uppercase tracking-wide">
                    <span className="text-slate-500">2026 score</span><span className="text-slate-950">Pending / 100</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full w-3/4 border-r-2 border-dashed border-indigo-700 bg-transparent" />
                  </div>
                  <div className="mt-2 flex justify-between text-[11px] font-bold text-slate-400"><span>0</span><span>Royal Standard 75</span><span>100</span></div>
                </div>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Scoring components</p>
                <ul className="mt-2 space-y-1.5 text-sm leading-5 text-slate-600">
                  {section.criteria.map((criterion) => <li className="flex gap-2" key={criterion}><span className="font-black text-indigo-600">•</span><span>{criterion}</span></li>)}
                </ul>
                <p className="mt-4 text-xs font-bold text-slate-500">Data confidence: <span className="text-slate-800">{section.dataConfidence}</span></p>
                <div className="mt-5 flex items-center gap-2 text-sm font-bold text-indigo-700">Next step pending <ArrowRight className="h-4 w-4" /></div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
