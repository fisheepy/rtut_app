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
  sections: Array<{ id: string; title: string; weight: number; status: string }>;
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

      <section className="grid gap-6 rounded-3xl border border-slate-200 bg-white p-7 shadow-lg lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
        <div className="flex justify-center">
          <div
            aria-label="Assessment dimension weights"
            className="relative grid h-72 w-72 place-items-center rounded-full shadow-xl"
            style={{ background: "conic-gradient(#1d4ed8 0 25%, #0891b2 25% 40%, #7c3aed 40% 60%, #059669 60% 80%, #d97706 80% 100%)" }}
          >
            <div className="grid h-44 w-44 place-items-center rounded-full border border-white/70 bg-white text-center shadow-inner">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.16em] text-indigo-600">2026</p>
                <p className="mt-1 text-xl font-black leading-tight text-slate-950">Enterprise<br />Assessment</p>
                <p className="mt-2 text-xs font-bold text-slate-500">Five dimensions</p>
              </div>
            </div>
          </div>
        </div>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">Assessment weighting</p>
          <h2 className="mt-2 text-2xl font-black text-slate-950">One enterprise view, five management lenses</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {assessment.sections.map((section, index) => (
              <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 px-4 py-3" key={section.id}>
                <div className="flex items-center gap-3">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: assessmentColors[index] }} />
                  <span className="text-sm font-bold text-slate-700">{section.title}</span>
                </div>
                <span className="text-sm font-black text-slate-950">{section.weight}%</span>
              </div>
            ))}
          </div>
          <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4">
            <p className="text-sm font-black text-emerald-950">Compliance foundation</p>
            <p className="mt-1 text-sm leading-6 text-emerald-900">Royal maintained full compliance across the assessed HR and Safety processes. Compliance controls and audit history support the assessment but are not scored as a separate dimension.</p>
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
                <p className="mt-2 text-sm leading-6 text-slate-500">Baseline measures, findings, business impact, and 2027 priorities will be developed in this chapter.</p>
                <div className="mt-5 flex items-center gap-2 text-sm font-bold text-indigo-700">Next step pending <ArrowRight className="h-4 w-4" /></div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
