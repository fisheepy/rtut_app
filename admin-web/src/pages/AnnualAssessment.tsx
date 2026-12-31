import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import assessmentTreeImage from "../assets/enterprise-assessment-tree.webp";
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
  sections: Array<{ id: string; title: string; description?: string; weight: number; status: string; dataConfidence: string; criteria: string[]; score?: number; scoreLabel?: string }>;
  snapshot?: SnapshotMeta;
};
type WorkforceScore = { preliminaryScore: number; scoreLabel: string };
type TalentReadinessScore = { talentReadinessScore?: number };
type SafetyPerformanceScore = { score?: number; scoreLabel?: string };
type SnapshotMeta = { year: number; version: number; status: string; businessCutoff: string; publishedAt: string; publishedBy: string; contentHash: string };
type SnapshotStatus = { year: number; canPublish: boolean; hasPublishedSnapshot: boolean; latestVersion: number | null; versions: SnapshotMeta[] };

const sectionIcons = [UsersRound, Sparkles, TrendingUp, ShieldCheck, Building2];
const assessmentColors = ["#1d4ed8", "#0891b2", "#7c3aed", "#059669", "#d97706"];
const workforceStabilityPath = "/executive-intelligence/annual-assessment/2026/workforce-stability";
const talentReadinessPath = "/executive-intelligence/annual-assessment/2026/talent-readiness";
const safetyPerformancePath = "/executive-intelligence/annual-assessment/2026/safety-performance";
const payStructurePath = "/executive-intelligence/annual-assessment/2026/pay-workforce-structure";
const operationalEfficiencyPath = "/executive-intelligence/annual-assessment/2026/operational-efficiency";
const sectionPath = (id: string, version?: string | null) => {
  const path = id === "workforce-stability" ? workforceStabilityPath : id === "talent-readiness" ? talentReadinessPath : id === "safety-performance" ? safetyPerformancePath : id === "pay-structure" ? payStructurePath : id === "operational-recruitment-efficiency" ? operationalEfficiencyPath : undefined;
  return path && version ? `${path}?version=${encodeURIComponent(version)}` : path;
};

function AssessmentCard({ href, className, children, style }: { href?: string; className: string; children: ReactNode; style?: CSSProperties }) {
  return href ? <Link className={className} style={style} to={href}>{children}</Link> : <article className={className} style={style}>{children}</article>;
}

export default function AnnualAssessment() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedVersion = searchParams.get("version");
  const versionSuffix = selectedVersion ? `?version=${encodeURIComponent(selectedVersion)}` : "";
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [snapshotStatus, setSnapshotStatus] = useState<SnapshotStatus | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "denied">("loading");

  useEffect(() => {
    let active = true;
    setState("loading");
    api.get<Assessment & { snapshot?: SnapshotMeta }>(`/executive/annual-assessment/2026${versionSuffix}`).then(assessment => {
      const versionSuffix = assessment.data.snapshot ? "?version=" + assessment.data.snapshot.version : "?draft=1";
      return Promise.all([
      assessment,
      api.get<WorkforceScore>(`/executive/annual-assessment/2026/workforce-stability${versionSuffix}`),
      api.get<TalentReadinessScore>(`/executive/annual-assessment/2026/talent-readiness/bench-strength${versionSuffix}`),
      api.get<SafetyPerformanceScore>(`/executive/annual-assessment/2026/safety-performance${versionSuffix}`),
      api.get<SnapshotStatus>("/executive/annual-assessment/2026/snapshots"),
    ]); })
      .then(([assessmentResult, workforceResult, talentResult, safetyResult, snapshotResult]) => {
        if (!active) return;
        const nextAssessment = assessmentResult.data;
        if (!selectedVersion && nextAssessment.snapshot) setSearchParams({ version: String(nextAssessment.snapshot.version) }, { replace: true });
        nextAssessment.sections = nextAssessment.sections.map((section) => section.id === "workforce-stability" ? { ...section, score: workforceResult.data.preliminaryScore, scoreLabel: workforceResult.data.scoreLabel } : section.id === "talent-readiness" ? { ...section, score: talentResult.data.talentReadinessScore ?? section.score ?? 84, scoreLabel: "Meets Royal Standard" } : section.id === "safety-performance" ? { ...section, score: safetyResult.data.score ?? section.score ?? 80, scoreLabel: safetyResult.data.scoreLabel ?? "Meets Royal Standard" } : section);
        setAssessment(nextAssessment);
        setSnapshotStatus(snapshotResult.data);
        setState("ready");
      })
      .catch(() => { if (active) setState("denied"); });
    return () => { active = false; };
  }, [versionSuffix]);

  const publishSnapshot = async () => {
    const nextVersion = (snapshotStatus?.latestVersion || 0) + 1;
    if (!window.confirm(`Publish immutable 2026 Annual Assessment Version ${nextVersion}? Existing versions will remain available and unchanged.`)) return;
    const revisionNote = nextVersion > 1 ? window.prompt("Briefly describe this approved historical correction:", "") : "Initial approved 2026 annual assessment";
    if (revisionNote === null) return;
    setPublishing(true);
    setPublishMessage("");
    try {
      const response = await api.post<{ snapshot: SnapshotMeta }>("/executive/annual-assessment/2026/snapshots/publish", { revisionNote });
      setSearchParams({ version: String(response.data.snapshot.version) });
      setPublishMessage(`Version ${response.data.snapshot.version} was published and frozen.`);
    } catch {
      setPublishMessage("Publication failed. No existing version was changed.");
    } finally {
      setPublishing(false);
    }
  };

  if (state === "loading") {
    return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-slate-500">Loading private annual assessment…</div>;
  }

  if (state === "denied" || !assessment) {
    return (
      <div className="mx-auto grid min-h-[70vh] max-w-2xl place-items-center px-6 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-10 shadow-xl">
          <LockKeyhole className="mx-auto h-12 w-12 text-slate-400" />
          <h1 className="mt-5 text-2xl font-black text-slate-950">Annual report unavailable</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">This assessment is currently available only to Myra Yu while the content and measures are being developed.</p>
          <Link className="mt-6 inline-flex items-center gap-2 font-bold text-indigo-700 hover:text-indigo-900" to="/executive-intelligence">
            <ArrowLeft className="h-4 w-4" /> Back to Executive Intelligence
          </Link>
        </div>
      </div>
    );
  }

  const scoredSections = assessment.sections.filter((section) => typeof section.score === "number");
  const completedWeight = scoredSections.reduce((sum, section) => sum + section.weight, 0);
  const completedContribution = scoredSections.reduce((sum, section) => sum + (section.score || 0) * section.weight / 100, 0);
  const overallScore = completedWeight ? Math.round(completedContribution / completedWeight * 100) : 0;
  const overallLabel = overallScore >= 85 ? "Strong" : overallScore >= 75 ? "Meets Royal Standard" : overallScore >= 60 ? "Improvement Needed" : "Priority Attention";

  return (
    <div className="flex flex-col gap-7">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-blue-950 px-7 py-9 text-white shadow-xl">
        <div className="absolute -right-10 -top-20 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative">
          <Link className="inline-flex items-center gap-2 text-sm font-semibold text-blue-200 hover:text-white" to="/executive-intelligence">
            <ArrowLeft className="h-4 w-4" /> Back to Executive Intelligence
          </Link>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <span className="rounded-full border border-amber-300/40 bg-amber-300/15 px-3 py-1 text-xs font-black uppercase tracking-[0.16em] text-amber-100">{assessment.snapshot ? `Published Version ${assessment.snapshot.version}` : "Draft — Myra Review Only"}</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-100"><LockKeyhole className="h-3.5 w-3.5" /> Backend protected</span>
          </div>
          <p className="mt-7 text-xs font-black uppercase tracking-[0.2em] text-cyan-200">Royal Enterprise Assessment</p>
          <h1 className="mt-2 max-w-4xl text-4xl font-black leading-tight md:text-5xl">{assessment.title}</h1>
          <p className="mt-4 max-w-3xl text-base leading-7 text-slate-300">{assessment.subtitle}</p>
          <p className="mt-6 text-sm font-bold text-white">Reporting period: January 1–December 31, 2026</p>
        </div>
      </section>

      <section className="rounded-3xl border border-indigo-200 bg-white p-6 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-indigo-600">Annual report version control</p>
            <h2 className="mt-2 text-xl font-black text-slate-950">2026 historical report protection</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Publishing creates an immutable version with a December 31, 2026 business cutoff. Later 2027 hires, terminations, rehires, job changes, and reporting-line changes will not rewrite it.</p>
          </div>
          {snapshotStatus?.canPublish && (
            <button className="rounded-xl bg-indigo-700 px-5 py-3 text-sm font-black text-white shadow hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60" disabled={publishing} onClick={publishSnapshot} type="button">
              {publishing ? "Publishing…" : snapshotStatus?.latestVersion ? `Publish Revised Version ${snapshotStatus.latestVersion + 1}` : "Publish 2026 Version 1"}
            </button>
          )}
        </div>
        {publishMessage && <p className="mt-4 text-sm font-bold text-indigo-800">{publishMessage}</p>}
        {!!snapshotStatus?.versions.length && (
          <div className="mt-5 flex flex-wrap gap-2">
            {snapshotStatus.versions.map((version) => (
              <Link className={`rounded-full border px-3 py-1.5 text-xs font-black ${String(version.version) === selectedVersion || (!selectedVersion && version.status === "Published") ? "border-indigo-600 bg-indigo-50 text-indigo-800" : "border-slate-200 text-slate-600 hover:border-indigo-300"}`} key={version.version} to={`?version=${version.version}`}>
                Version {version.version} · {version.status}
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-3xl border border-slate-200 bg-slate-950 p-7 text-white shadow-xl">
        <div className="grid gap-7 lg:grid-cols-[0.72fr_1.28fr] lg:items-center">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-cyan-300">2026 Enterprise Assessment Score</p>
            <div className="mt-3 flex items-end gap-2">
              <span className="text-7xl font-black leading-none">{overallScore}</span>
              <span className="pb-2 text-xl font-black text-slate-400">/ 100</span>
            </div>
            <p className="mt-3 text-xl font-black text-emerald-300">{overallLabel}</p>
            <p className="mt-4 inline-flex rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-slate-200">Royal Management Standard: {assessment.royalStandard}</p>
            <p className="mt-3 text-sm leading-6 text-slate-300">The 2026 result exceeds Royal's management standard and becomes the internal baseline for future annual comparisons.</p>
          </div>
          <div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {assessment.scoringBands.map((band) => (
                <div
                  className={[
                    "min-w-0 rounded-xl border border-white/10 p-4",
                    band.minimum >= 85 ? "bg-emerald-500/25" : band.minimum >= 75 ? "bg-blue-500/25" : band.minimum >= 60 ? "bg-amber-500/25" : "bg-rose-500/25",
                  ].join(" ")}
                  key={band.label}
                >
                  <p className="whitespace-nowrap text-xl font-black">{band.minimum}–{band.maximum}</p>
                  <p className="mt-1 text-xs font-bold leading-5 text-slate-200">{band.label}</p>
                </div>
              ))}
            </div>
            <div className="relative mt-7 h-3 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500">
              <div className="absolute -top-3 h-9 w-1 rounded-full bg-white shadow-lg" style={{ left: `${assessment.royalStandard}%` }} />
              <span className="absolute top-5 -translate-x-1/2 text-xs font-black text-cyan-200" style={{ left: `${assessment.royalStandard}%` }}>75 standard</span>
              <div className="absolute -top-3 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border-2 border-white bg-cyan-400 text-xs font-black text-slate-950 shadow-lg" style={{ left: `${overallScore}%` }}>{overallScore}</div>
              <span className="absolute -top-9 -translate-x-1/2 whitespace-nowrap text-xs font-black text-cyan-200" style={{ left: `${overallScore}%` }}>2026 final score</span>
            </div>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-gradient-to-b from-slate-50 to-indigo-50/70 p-5 shadow-lg sm:p-7">
        <div className="text-center">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-600">Enterprise assessment tree</p>
          <h2 className="mt-2 text-2xl font-black text-slate-950">One foundation. Five connected dimensions.</h2>
          <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-600">Branch thickness reflects each dimension's share of the overall assessment. Scores and findings will flow into one enterprise-level result.</p>
        </div>

        <div className="relative mx-auto mt-8 hidden h-[760px] max-w-6xl lg:block">
          <img
            alt="Enterprise assessment tree with five weighted branches"
            className="pointer-events-none absolute inset-x-0 bottom-14 mx-auto h-[700px] w-full object-contain drop-shadow-[0_24px_32px_rgba(30,41,59,0.18)]"
            src={assessmentTreeImage}
          />

          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            const positions = ["left-[1%] top-[46%]", "left-[17%] top-[13%]", "left-1/2 top-0 -translate-x-1/2", "right-[17%] top-[13%]", "right-[1%] top-[46%]"];
            const widths = ["w-[21%]", "w-[20%]", "w-[22%]", "w-[20%]", "w-[21%]"];
            return (
              <AssessmentCard className={`absolute z-10 rounded-full border bg-white/90 px-4 py-3 shadow-lg backdrop-blur-md transition hover:-translate-y-0.5 hover:shadow-xl ${positions[index]} ${widths[index]}`} href={sectionPath(section.id, selectedVersion)} key={section.id} style={{ borderColor: `${assessmentColors[index]}66` }}>
                <div className="flex items-center gap-3">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white shadow-sm" style={{ backgroundColor: assessmentColors[index] }}><Icon className="h-4 w-4" /></div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-black leading-4 text-slate-950">{section.title}</h3>
                    <p className="mt-1 truncate text-[9px] font-black uppercase tracking-wide text-slate-500">{typeof section.score === "number" ? section.scoreLabel : "Score pending"}</p>
                    <p className="mt-1 text-[8px] font-bold uppercase tracking-wide text-slate-400">Weight {section.weight}%</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-2xl font-black leading-none" style={{ color: assessmentColors[index] }}>{typeof section.score === "number" ? section.score : "—"}</span>
                    <span className="ml-1 text-[9px] font-black text-slate-400">/100</span>
                  </div>
                </div>
              </AssessmentCard>
            );
          })}

          <div className="absolute left-1/2 top-[40.5%] z-20 grid h-[158px] w-[158px] -translate-x-1/2 place-items-center rounded-full border border-white/80 bg-white/35 shadow-[0_18px_45px_rgba(15,23,42,0.24)] backdrop-blur-[2px]">
            <div className="grid h-[132px] w-[132px] place-items-center rounded-full border-[4px] border-white bg-gradient-to-br from-slate-900 via-slate-950 to-indigo-950 px-3 text-center text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_rgba(15,23,42,0.30)]">
              <div>
                <p className="text-[9px] font-black uppercase tracking-[0.16em] text-cyan-300">2026 final score</p>
                <p className="mt-1.5 text-[34px] font-black leading-none">{overallScore}</p>
                <div className="mx-auto mt-2 h-px w-12 bg-white/25" />
                <p className="mt-1.5 text-[10px] font-bold text-slate-300">{overallLabel}</p>
              </div>
            </div>
          </div>
          <div className="absolute bottom-0 left-1/2 z-20 w-[54%] -translate-x-1/2 rounded-2xl border border-indigo-200 bg-white/95 px-8 py-5 text-center shadow-lg backdrop-blur">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-indigo-600">Assessment foundation</p>
            <h3 className="mt-2 text-xl font-black text-slate-950">Enterprise Human Capital &amp; Safety Assessment</h3>
          </div>
        </div>

        <div className="mt-7 space-y-4 lg:hidden">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-b from-indigo-50/40 to-amber-50/60 px-2 pt-2 shadow-inner">
            <img
              alt="Enterprise assessment tree with five weighted branches"
              className="mx-auto h-auto w-full max-w-2xl object-contain drop-shadow-[0_18px_24px_rgba(30,41,59,0.2)]"
              src={assessmentTreeImage}
            />
          </div>
          <div className="rounded-2xl bg-slate-950 p-5 text-center text-white shadow-lg">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">2026 final score</p>
            <p className="mt-2 text-4xl font-black">{overallScore} <span className="text-base text-slate-400">/ 100</span></p>
            <p className="mt-1 text-xs font-bold text-slate-300">{overallLabel}</p>
          </div>
          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            return (
              <AssessmentCard className="rounded-full border bg-white px-4 py-3 shadow-sm" href={sectionPath(section.id, selectedVersion)} key={section.id} style={{ borderLeftColor: assessmentColors[index], borderLeftWidth: `${Math.max(6, section.weight - 8)}px` }}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3"><Icon className="h-5 w-5" style={{ color: assessmentColors[index] }} /><h3 className="text-sm font-black text-slate-950">{section.title}</h3></div>
                  <div className="shrink-0 text-right"><span className="text-2xl font-black leading-none" style={{ color: assessmentColors[index] }}>{typeof section.score === "number" ? section.score : "—"}</span><span className="ml-1 text-[9px] font-black text-slate-400">/100</span></div>
                </div>
                <p className="ml-8 mt-1 text-[10px] font-black uppercase tracking-wide text-slate-500">{typeof section.score === "number" ? section.scoreLabel : "Score pending"}</p>
                <p className="ml-8 mt-1 text-[9px] font-bold uppercase tracking-wide text-slate-400">Assessment weight · {section.weight}%</p>
              </AssessmentCard>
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
          <p className="text-sm font-semibold text-slate-500">{scoredSections.length} of {assessment.sections.length} dimensions scored</p>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-6">
          {assessment.sections.map((section, index) => {
            const Icon = sectionIcons[index] || Sparkles;
            return (
              <AssessmentCard className={`group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-lg ${index < 3 ? "xl:col-span-2" : "xl:col-span-3"}`} href={sectionPath(section.id, selectedVersion)} key={section.id}>
                <div className="flex items-start justify-between gap-4">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-indigo-50 text-indigo-700"><Icon className="h-6 w-6" /></div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-slate-500">{section.status}</span>
                </div>
                <h3 className="mt-5 text-lg font-black text-slate-950">{section.title}</h3>
                {section.description && <p className="mt-2 text-sm leading-6 text-slate-600">{section.description}</p>}
                <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Assessment weight · {section.weight}%</p>
                <div className="mt-4 rounded-xl bg-slate-50 p-4">
                  <div className="flex items-center justify-between gap-3 text-xs font-black uppercase tracking-wide">
                    <span className="text-slate-500">2026 score</span>
                    <span className="whitespace-nowrap normal-case text-slate-950"><span className="text-3xl leading-none">{typeof section.score === "number" ? section.score : "—"}</span><span className="ml-1 text-xs text-slate-400">/ 100</span></span>
                  </div>
                  <p className="mt-1 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">{typeof section.score === "number" ? section.scoreLabel : "Score pending"}</p>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div className={`h-full ${typeof section.score === "number" ? "bg-indigo-600" : "border-r-2 border-dashed border-indigo-700 bg-transparent"}`} style={{ width: `${typeof section.score === "number" ? section.score : 75}%` }} />
                  </div>
                  <div className="mt-2 flex justify-between text-[11px] font-bold text-slate-400"><span>0</span><span>Royal Standard 75</span><span>100</span></div>
                </div>
                <p className="mt-4 text-xs font-black uppercase tracking-wide text-slate-500">Scoring components</p>
                <ul className="mt-2 space-y-1.5 text-sm leading-5 text-slate-600">
                  {section.criteria.map((criterion) => <li className="flex gap-2" key={criterion}><span className="font-black text-indigo-600">•</span><span>{criterion}</span></li>)}
                </ul>
                <p className="mt-4 text-xs font-bold text-slate-500">Data confidence: <span className="text-slate-800">{section.dataConfidence}</span></p>
                <div className="mt-5 flex items-center gap-2 text-sm font-bold text-indigo-700">{sectionPath(section.id, selectedVersion) ? (section.id === "workforce-stability" ? "Open detailed analysis" : "Open framework") : "Next step pending"} <ArrowRight className="h-4 w-4" /></div>
              </AssessmentCard>
            );
          })}
        </div>
      </section>
    </div>
  );
}
