import { useEffect, useState } from "react";
import { ArrowLeft, BriefcaseBusiness, GraduationCap, Network, ShieldCheck, Sparkles, UsersRound, X } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../shared/api";

type TechnicianMember = { name:string; jobTitle:string; location:string; age:number|null };

type BenchStrength = {
  overallScore: number;
  benchStrengthScore?: number;
  talentReadinessScore?: number;
  componentScores?: {trainingCompletion:number;workforceAge:number;benchStrength:number;internalMobility:number};
  organization: { score: number; activeEmployees: number; managers: number; managementShare: number; administrativeSupport: number; administrativeShare: number; averageDirectReports: number; definition: string; scoringStandard: string; managerList: Array<{name:string;jobTitle:string;location:string;directReports:number}>; administrativeList: Array<{name:string;jobTitle:string;location:string}> };
  technicianCapacity: { score:number; technicians:number; apprentices:number; medianAge:number|null; ageKnown:number; age60plus:number; age60plusShare:number; locationsWithFewerThanThree:number; definition:string; locations:Array<{location:string;technicians:number;apprentices:number;medianAge:number|null;ageKnown:number;age60plusShare:number;ageBands:{under35:number;age35to49:number;age50to59:number;age60plus:number};members:TechnicianMember[];apprenticeMembers:TechnicianMember[]}> };
  apprenticePipeline: { score:number; conversions:number; currentApprentices:number; terminatedApprentices:number; pipelinePopulation:number; resolvedOutcomes:number; conversionRate:number; resolvedConversionRate:number; overallPipelineProgressRate:number; definition:string; conversionRecords:Array<{employeeName:string;effectiveDate:string;from:string;to:string}> };
  internalMobility: { score?:number; totalRecords:number; dataSource:string; classificationNote:string; scoringStandard?:string; categories:Array<{id:string;label:string;description:string;records:Array<{category:string;employeeName:string;effectiveDate:string;reason:string;details:string;source:string}>}>; technicianCareerFramework:Array<{level:string;keyDifference:string;recommendedDevelopmentTime:string;purpose:string;technicalScope:string;developmentResponsibility:string;advancementEvidence:string}> };
};

const baseComponents = [
  { number: "1", title: "Training Completion Rate", weight: 25, score: 90, result: "90.2% company completion", detailId: "training-completion-detail", icon: GraduationCap, color: "#2563eb", question: "Are employees completing the training assigned to them?", measures: ["Company completion rate", "Completion rate by location", "Assigned versus completed training", "Locations requiring follow-up"] },
  { number: "2", title: "Workforce Age Distribution", weight: 30, score: 80, result: "Median age 45 · 15.1% age 60+", detailId: "workforce-age-detail", icon: UsersRound, color: "#7c3aed", question: "Does Royal have a sustainable age mix and a plan to transfer knowledge in critical roles?", measures: ["Company age distribution", "Median workforce age", "Employees age 60 and older", "Critical-role aging exposure"] },
  { number: "3", title: "Management & Technical Bench Strength", weight: 25, score: null as number | null, result: "Pending review", detailId: "bench-strength-detail", icon: Network, color: "#059669", question: "Does Royal have the right organizational balance, technician capacity, and apprentice development pipeline?", measures: ["Management and administrative support mix", "Technician capacity by location", "Technician age mix", "Apprentice-to-Technician development"] },
  { number: "4", title: "Internal Development & Mobility", weight: 20, score: 75, result: "Developing internal-mobility foundation", detailId: "internal-development-detail", icon: Sparkles, color: "#d97706", question: "Is Royal developing and using internal talent?", measures: ["Internal promotions", "Expanded-responsibility changes", "Internal transfers", "Critical roles filled internally"] },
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
  const [searchParams] = useSearchParams();
  const selectedVersion = searchParams.get("version");
  const versionSuffix = selectedVersion ? `?version=${encodeURIComponent(selectedVersion)}` : "";
  const annualAssessmentPath = `/executive-intelligence/annual-assessment/2026${versionSuffix}`;
  const [benchStrength, setBenchStrength] = useState<BenchStrength | null>(null);
  const [benchError, setBenchError] = useState("");
  const [technicianDetail, setTechnicianDetail] = useState<{ title:string; members:TechnicianMember[] } | null>(null);
  const [mobilityDetail, setMobilityDetail] = useState<BenchStrength["internalMobility"]["categories"][number] | null>(null);
  useEffect(() => {
    api.get<BenchStrength>(`/executive/annual-assessment/2026/talent-readiness/bench-strength${versionSuffix}`)
      .then((response) => setBenchStrength(response.data))
      .catch((error) => setBenchError(error instanceof Error ? error.message : "Unable to load the analysis."));
  }, [versionSuffix]);
  const components = baseComponents.map(component => {
    if (component.number === "3" && benchStrength) return { ...component, score: benchStrength.benchStrengthScore ?? benchStrength.overallScore, result: `${benchStrength.technicianCapacity.technicians} technicians · ${benchStrength.apprenticePipeline.conversions} documented conversions` };
    if (component.number === "4" && benchStrength) return { ...component, score: benchStrength.internalMobility.score ?? 75, result: `${benchStrength.internalMobility.categories.find(category => category.id === "promotion")?.records.length || 0} promotions · ${benchStrength.internalMobility.categories.find(category => category.id === "lateral_movement")?.records.length || 0} lateral moves` };
    return component;
  });
  const talentReadinessScore = benchStrength?.talentReadinessScore ?? 85;
  return (
    <div className="flex flex-col gap-7">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-cyan-950 to-blue-950 px-7 py-9 text-white shadow-xl">
        <div className="absolute -right-16 -top-16 h-72 w-72 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative">
          <Link className="inline-flex items-center gap-2 text-sm font-bold text-cyan-200 hover:text-white" to={annualAssessmentPath}><ArrowLeft className="h-4 w-4" /> Back to Annual Assessment</Link>
          <p className="mt-7 text-xs font-black uppercase tracking-[0.18em] text-cyan-300">2026 Human Capital Assessment</p>
          <h1 className="mt-2 text-3xl font-black sm:text-4xl">Talent Readiness</h1>
          <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-200">Does Royal have enough qualified, prepared, and developing talent to support today’s operation and tomorrow’s growth?</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <span className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-black uppercase tracking-wide">2026 Final Analysis</span>
            <span className="rounded-full border border-emerald-300/40 bg-emerald-300/15 px-4 py-2 text-xs font-black uppercase tracking-wide">{talentReadinessScore} / 100 · Strong</span>
          </div>
        </div>
      </section>

      <section>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-700">Assessment structure</p>
          <h2 className="mt-1 text-2xl font-black text-slate-950">Four scoring components</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">The four weighted components produce Royal’s final 2026 Talent Readiness score.</p>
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
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Weight {component.weight}%</span>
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
        <div className="mt-5 overflow-hidden rounded-3xl border border-cyan-200 bg-white shadow-lg">
          <div className="grid lg:grid-cols-[280px_1fr]">
            <div className="flex items-center justify-between gap-5 bg-gradient-to-br from-cyan-950 via-blue-950 to-indigo-950 p-7 text-white lg:flex-col lg:justify-center lg:text-center">
              <div><p className="text-xs font-black uppercase tracking-[0.16em] text-cyan-300">Talent Readiness</p><h3 className="mt-2 text-xl font-black">2026 Final Score</h3></div>
              <div className="grid h-32 w-32 shrink-0 place-items-center rounded-full border-4 border-cyan-300/70 bg-white/10 shadow-xl"><div><p className="text-5xl font-black leading-none">{talentReadinessScore}</p><p className="mt-1 text-xs font-black text-cyan-200">OUT OF 100</p></div></div>
              <span className="rounded-full border border-emerald-300/40 bg-emerald-300/15 px-4 py-2 text-xs font-black uppercase tracking-wide text-emerald-100">Strong</span>
            </div>
            <div className="p-6">
              <div><p className="text-xs font-black uppercase tracking-[0.15em] text-slate-500">Weighted score composition</p><h3 className="mt-1 text-xl font-black text-slate-950">Four components build the final result</h3></div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {[
                  ["Training Completion", 90, 25, "22.5", "border-blue-200 bg-blue-50 text-blue-900"],
                  ["Workforce Age", 80, 30, "24.0", "border-violet-200 bg-violet-50 text-violet-900"],
                  ["Bench Strength", 93, 25, "23.3", "border-emerald-200 bg-emerald-50 text-emerald-900"],
                  ["Internal Mobility", 75, 20, "15.0", "border-amber-200 bg-amber-50 text-amber-900"],
                ].map(([label, score, weight, contribution, color]) => <div className={`rounded-2xl border p-4 ${color}`} key={String(label)}><div className="flex items-start justify-between gap-3"><div><p className="text-sm font-black">{label}</p><p className="mt-1 text-xs font-bold opacity-70">Score {score}/100 · Weight {weight}%</p></div><div className="text-right"><p className="text-2xl font-black leading-none">{contribution}</p><p className="mt-1 text-[9px] font-black uppercase tracking-wide opacity-70">Weighted points</p></div></div></div>)}
              </div>
            </div>
          </div>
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

      <section className="scroll-mt-6 overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-sm" id="bench-strength-detail">
        <div className="bg-gradient-to-r from-emerald-950 via-emerald-900 to-teal-800 px-7 py-6 text-white">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div><p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-200">Component 3 detail</p><h2 className="mt-1 text-2xl font-black">Management &amp; Technical Bench Strength</h2><p className="mt-2 max-w-4xl text-sm leading-6 text-emerald-100">Three measures review organizational structure, technician capacity and age mix, and the documented Apprentice-to-Technician pipeline.</p></div>
            {benchStrength && <div className="rounded-2xl border border-white/20 bg-white/10 px-6 py-4 text-right"><p className="text-[10px] font-black uppercase tracking-wide text-emerald-200">Component score</p><p className="mt-1 text-4xl font-black">{benchStrength.overallScore} / 100</p></div>}
          </div>
        </div>
        <div className="p-7">
          {benchError && <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800">{benchError}</div>}
          {!benchStrength && !benchError && <div className="rounded-2xl bg-slate-50 p-6 text-sm font-bold text-slate-500">Loading the 2026 organization and technician analysis…</div>}
          {benchStrength && <div className="space-y-7">
            <div className="grid gap-4 lg:grid-cols-3">
              {[
                ["1 · Organization Structure Balance", "35% weight", benchStrength.organization.score, `${benchStrength.organization.managementShare.toFixed(1)}% management · ${benchStrength.organization.administrativeShare.toFixed(1)}% administrative support`],
                ["2 · Technician Capacity & Age Mix", "40% weight", benchStrength.technicianCapacity.score, `${benchStrength.technicianCapacity.technicians} experienced technicians · median age ${benchStrength.technicianCapacity.medianAge ?? "—"}`],
                ["3 · Apprentice-to-Technician Development", "25% weight", benchStrength.apprenticePipeline.score, `${benchStrength.apprenticePipeline.conversions} documented conversions · ${benchStrength.apprenticePipeline.currentApprentices} current apprentices`],
              ].map(([title, weight, score, result]) => <article className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5" key={String(title)}><p className="text-xs font-black uppercase tracking-wide text-emerald-700">{title}</p><p className="mt-3 text-3xl font-black text-emerald-950">{score} / 100</p><p className="mt-1 text-xs font-black text-emerald-700">{weight}</p><p className="mt-4 text-sm font-bold leading-6 text-slate-700">{result}</p></article>)}
            </div>

            <div className="rounded-2xl border border-slate-200 p-5">
              <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-wide text-emerald-700">Organization structure</p><h3 className="mt-1 text-xl font-black text-slate-950">Management and Administrative Support Mix</h3></div><p className="text-sm font-black text-emerald-800">{benchStrength.organization.activeEmployees} active / leave employees reviewed</p></div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-slate-500">Management-level positions</p><p className="mt-2 text-2xl font-black">{benchStrength.organization.managers}</p><p className="text-xs font-bold text-emerald-700">{benchStrength.organization.managementShare.toFixed(1)}% of workforce</p></div>
                <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-slate-500">Average direct reports</p><p className="mt-2 text-2xl font-black">{benchStrength.organization.averageDirectReports.toFixed(1)}</p><p className="text-xs font-bold text-slate-500">per identified manager</p></div>
                <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-slate-500">Administrative support</p><p className="mt-2 text-2xl font-black">{benchStrength.organization.administrativeSupport}</p><p className="text-xs font-bold text-emerald-700">{benchStrength.organization.administrativeShare.toFixed(1)}% of workforce</p></div>
                <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-slate-500">Structure assessment</p><p className="mt-2 text-2xl font-black text-emerald-800">{benchStrength.organization.score >= 85 ? "Balanced" : benchStrength.organization.score >= 75 ? "Review" : "Priority Review"}</p><p className="text-xs font-bold text-slate-500">based on workforce mix and span</p></div>
              </div>
              <p className="mt-4 text-xs leading-5 text-slate-500">{benchStrength.organization.definition}</p>
              <div className="mt-4 rounded-xl border-2 border-emerald-300 bg-emerald-50 px-5 py-4 shadow-sm">
                <p className="text-xs font-black uppercase tracking-[0.14em] text-emerald-800">Royal Management Structure Scoring Standard</p>
                <p className="mt-2 text-sm font-bold leading-6 text-emerald-950">A balanced structure scores <span className="font-black">90 / 100</span> when management is <span className="rounded bg-white px-1.5 py-0.5 font-black">10%–17%</span> of the workforce, administrative support is <span className="rounded bg-white px-1.5 py-0.5 font-black">no more than 10%</span>, and the average span is <span className="rounded bg-white px-1.5 py-0.5 font-black">5–10 direct reports</span>.</p>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200">
              <div className="bg-slate-100 px-5 py-4"><h3 className="text-xl font-black text-slate-950">Technician Capacity and Age Mix by Location</h3><p className="mt-1 text-xs leading-5 text-slate-600">Age bands apply to experienced technicians. Apprentices are shown separately.</p></div>
              <div className="overflow-x-auto"><table className="min-w-[980px] w-full border-collapse text-left text-sm"><thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500"><tr>{["Location","Experienced Techs","Apprentices","Under 35","35–49","50–59","60+","Median Age","60+ Share"].map(header=><th className="px-4 py-3" key={header}>{header}</th>)}</tr></thead><tbody className="divide-y divide-slate-200">{benchStrength.technicianCapacity.locations.map(row=>{
                const countButton = (label:string, members:TechnicianMember[], colorClass:string) => <button className={`font-black underline decoration-2 underline-offset-4 disabled:no-underline ${members.length ? colorClass : "cursor-default text-slate-400"}`} disabled={!members.length} onClick={() => setTechnicianDetail({ title: `${row.location} · ${label}`, members })} type="button">{members.length}</button>;
                const under35 = row.members.filter(member => member.age != null && member.age < 35);
                const age35to49 = row.members.filter(member => member.age != null && member.age >= 35 && member.age <= 49);
                const age50to59 = row.members.filter(member => member.age != null && member.age >= 50 && member.age <= 59);
                const age60plus = row.members.filter(member => member.age != null && member.age >= 60);
                return <tr className="bg-white" key={row.location}><td className="px-4 py-3 font-black text-slate-950">{row.location}</td><td className="px-4 py-3">{countButton("Experienced Technicians", row.members, "text-emerald-800 hover:text-emerald-950")}</td><td className="px-4 py-3">{countButton("Apprentices", row.apprenticeMembers, "text-blue-700 hover:text-blue-950")}</td><td className="px-4 py-3">{countButton("Experienced Technicians Under 35", under35, "text-indigo-700 hover:text-indigo-950")}</td><td className="px-4 py-3">{countButton("Experienced Technicians Age 35–49", age35to49, "text-indigo-700 hover:text-indigo-950")}</td><td className="px-4 py-3">{countButton("Experienced Technicians Age 50–59", age50to59, "text-indigo-700 hover:text-indigo-950")}</td><td className="px-4 py-3">{countButton("Experienced Technicians Age 60+", age60plus, "text-indigo-700 hover:text-indigo-950")}</td><td className="px-4 py-3 font-bold">{row.medianAge ?? "—"}</td><td className="px-4 py-3 font-bold">{row.age60plusShare.toFixed(1)}%</td></tr>;
              })}</tbody></table></div>
              <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs leading-5 text-slate-600">{benchStrength.technicianCapacity.definition} {benchStrength.technicianCapacity.locationsWithFewerThanThree} location(s) currently have fewer than three experienced technicians.</div>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-wide text-amber-700">2026 development pipeline</p><h3 className="mt-1 text-xl font-black text-amber-950">Apprentice-to-Technician Conversion</h3></div><div className="text-right"><p className="text-3xl font-black text-amber-950">{benchStrength.apprenticePipeline.resolvedConversionRate.toFixed(1)}%</p><p className="text-xs font-bold text-amber-700">resolved-outcome conversion rate</p></div></div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-xl bg-white p-4"><p className="text-xs font-bold text-slate-500">Converted in 2026</p><p className="mt-2 text-2xl font-black">{benchStrength.apprenticePipeline.conversions}</p></div><div className="rounded-xl bg-white p-4"><p className="text-xs font-bold text-slate-500">Still in development</p><p className="mt-2 text-2xl font-black">{benchStrength.apprenticePipeline.currentApprentices}</p></div><div className="rounded-xl bg-white p-4"><p className="text-xs font-bold text-slate-500">Departed before conversion</p><p className="mt-2 text-2xl font-black">{benchStrength.apprenticePipeline.terminatedApprentices}</p></div><div className="rounded-xl bg-white p-4"><p className="text-xs font-bold text-slate-500">Overall pipeline progress</p><p className="mt-2 text-2xl font-black">{benchStrength.apprenticePipeline.overallPipelineProgressRate.toFixed(1)}%</p><p className="text-xs font-bold text-slate-500">2 converted ÷ 7 total pipeline</p></div></div>
              {benchStrength.apprenticePipeline.conversionRecords.length > 0 ? <div className="mt-5 overflow-x-auto"><table className="min-w-[720px] w-full text-left text-sm"><thead className="text-[10px] font-black uppercase tracking-wide text-amber-800"><tr><th className="px-3 py-2">Employee</th><th className="px-3 py-2">Effective Date</th><th className="px-3 py-2">From</th><th className="px-3 py-2">To</th></tr></thead><tbody>{benchStrength.apprenticePipeline.conversionRecords.map((row,index)=><tr className="border-t border-amber-200" key={`${row.employeeName}-${index}`}><td className="px-3 py-3 font-black">{row.employeeName}</td><td className="px-3 py-3">{row.effectiveDate}</td><td className="px-3 py-3">{row.from}</td><td className="px-3 py-3">{row.to}</td></tr>)}</tbody></table></div> : <p className="mt-5 rounded-xl border border-amber-200 bg-white p-4 text-sm font-bold leading-6 text-amber-950">No 2026 employment-change record currently documents an Apprentice or Intern Technician moving to an experienced Technician / Upfitter title.</p>}
              <p className="mt-4 text-xs leading-5 text-amber-900">{benchStrength.apprenticePipeline.definition}</p>
            </div>
          </div>}
        </div>
      </section>

      <section className="scroll-mt-6 rounded-3xl border border-amber-200 bg-white p-7 shadow-sm" id="internal-development-detail">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-amber-700">Component 4 detail</p><h2 className="mt-1 text-2xl font-black text-slate-950">Internal Development &amp; Mobility</h2><p className="mt-3 max-w-5xl text-sm leading-6 text-slate-600">This section separates routine compensation and benefit activity from lateral organizational movement and documented promotion. It also identifies a structural mobility opportunity in Royal’s technician career path.</p></div><div className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-4 text-right"><p className="text-[10px] font-black uppercase tracking-wide text-amber-700">Component score</p><p className="mt-1 text-4xl font-black text-amber-950">{benchStrength?.internalMobility.score ?? 75} / 100</p><p className="text-xs font-black text-amber-700">Meets Royal Standard</p></div></div>
        {benchStrength && <>
          <div className="mt-6 overflow-hidden rounded-2xl border border-amber-200">
            <div className="flex flex-wrap items-end justify-between gap-3 bg-amber-50 px-5 py-4"><div><p className="text-xs font-black uppercase tracking-wide text-amber-700">2026 Employment Change Summary</p><h3 className="mt-1 text-xl font-black text-amber-950">{benchStrength.internalMobility.totalRecords} records classified</h3></div><p className="max-w-2xl text-xs font-bold leading-5 text-amber-900">Click a count to review the underlying employees and recorded changes.</p></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Category</th><th className="px-5 py-3">Records</th><th className="px-5 py-3">Share</th><th className="px-5 py-3">Classification</th></tr></thead><tbody className="divide-y divide-slate-200">{benchStrength.internalMobility.categories.map(category => <tr key={category.id}><td className="px-5 py-4 font-black text-slate-950">{category.label}</td><td className="px-5 py-4"><button className="font-black text-amber-700 underline decoration-amber-300 decoration-2 underline-offset-4 hover:text-amber-950" onClick={() => setMobilityDetail(category)} type="button">{category.records.length}</button></td><td className="px-5 py-4 font-bold">{benchStrength.internalMobility.totalRecords ? (category.records.length / benchStrength.internalMobility.totalRecords * 100).toFixed(1) : "0.0"}%</td><td className="px-5 py-4 text-slate-600">{category.description}</td></tr>)}</tbody></table></div>
            <div className="border-t border-amber-200 bg-amber-50 px-5 py-4 text-xs leading-5 text-amber-950"><p><span className="font-black">Data source:</span> {benchStrength.internalMobility.dataSource}</p><p className="mt-1"><span className="font-black">Counting rule:</span> {benchStrength.internalMobility.classificationNote}</p></div>
          </div>
          <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-5"><p className="text-xs font-black uppercase tracking-[0.14em] text-amber-800">Internal Mobility Scoring Standard</p><p className="mt-2 text-sm font-bold leading-6 text-amber-950">{benchStrength.internalMobility.scoringStandard || "75 reflects a documented internal-development foundation while the formal technician career path is still being established."}</p><div className="mt-4 grid gap-2 text-xs font-bold text-slate-700 sm:grid-cols-5"><div className="rounded-lg bg-white px-3 py-2">90–100 · Mature pipeline</div><div className="rounded-lg bg-white px-3 py-2">85–89 · Strong mobility</div><div className="rounded-lg border-2 border-amber-500 bg-white px-3 py-2 text-amber-900">75–84 · Foundation established</div><div className="rounded-lg bg-white px-3 py-2">60–74 · Limited pathways</div><div className="rounded-lg bg-white px-3 py-2">Below 60 · Priority attention</div></div></div>

          <div className="mt-7 overflow-hidden rounded-2xl border border-cyan-200">
            <div className="bg-gradient-to-r from-cyan-950 to-blue-950 px-6 py-5 text-white"><p className="text-xs font-black uppercase tracking-[0.14em] text-cyan-200">Recommended career architecture</p><h3 className="mt-1 text-2xl font-black">Royal Technician Career Path</h3></div>
            <div className="overflow-x-auto"><table className="min-w-[1280px] w-full text-left text-sm"><thead className="bg-cyan-50 text-[10px] font-black uppercase tracking-wide text-cyan-900"><tr><th className="px-5 py-3">Level</th><th className="bg-amber-100 px-5 py-3 text-amber-950">Core Step-Up</th><th className="bg-emerald-100 px-5 py-3 text-emerald-950">Suggested Time</th><th className="px-5 py-3">Work &amp; Technical Scope</th><th className="bg-blue-50 px-5 py-3 text-blue-950">People Development</th><th className="px-5 py-3">Promotion Evidence</th></tr></thead><tbody className="divide-y divide-cyan-100">{benchStrength.internalMobility.technicianCareerFramework.map((row,index) => <tr className={index === 3 ? "bg-amber-50" : "bg-white"} key={row.level}><td className="px-5 py-4 font-black text-slate-950">Level {index}<br/><span className="text-cyan-800">{row.level}</span></td><td className="bg-amber-50 px-5 py-4 font-black leading-6 text-amber-950">{row.keyDifference}</td><td className="bg-emerald-50 px-5 py-4 font-black leading-6 text-emerald-950">{row.recommendedDevelopmentTime}</td><td className="px-5 py-4 leading-6 text-slate-700">{row.technicalScope}</td><td className="bg-blue-50/60 px-5 py-4 font-semibold leading-6 text-blue-950">{row.developmentResponsibility}</td><td className="px-5 py-4 leading-6 text-slate-700">{row.advancementEvidence}</td></tr>)}</tbody></table></div>
            <div className="border-t border-cyan-200 bg-cyan-50 px-6 py-4 text-xs font-bold leading-5 text-cyan-950"><span className="font-black">Development-time rule:</span> These ranges are planning guides, not automatic promotions. Advancement requires demonstrated competence, safety, quality, productivity, and the development responsibilities assigned to the next level.</div>
          </div>
        </>}
      </section>

      {technicianDetail && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" onClick={() => setTechnicianDetail(null)} role="presentation">
        <section aria-modal="true" className="max-h-[85vh] w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()} role="dialog">
          <div className="flex items-start justify-between gap-4 bg-gradient-to-r from-emerald-950 to-cyan-900 px-6 py-5 text-white"><div><p className="text-xs font-black uppercase tracking-[0.14em] text-emerald-200">Technician detail</p><h3 className="mt-1 text-xl font-black">{technicianDetail.title}</h3><p className="mt-1 text-sm text-emerald-100">{technicianDetail.members.length} employee{technicianDetail.members.length === 1 ? "" : "s"}</p></div><button aria-label="Close employee list" className="rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => setTechnicianDetail(null)} type="button"><X className="h-5 w-5" /></button></div>
          <div className="max-h-[65vh] overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-[10px] font-black uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Employee</th><th className="px-5 py-3">Job Title</th><th className="px-5 py-3">Location</th><th className="px-5 py-3">Age</th></tr></thead><tbody className="divide-y divide-slate-200">{technicianDetail.members.map((member,index)=><tr key={`${member.name}-${index}`}><td className="px-5 py-3 font-black text-slate-950">{member.name}</td><td className="px-5 py-3 text-slate-700">{member.jobTitle}</td><td className="px-5 py-3 text-slate-700">{member.location}</td><td className="px-5 py-3 font-bold text-slate-900">{member.age ?? "Not available"}</td></tr>)}</tbody></table></div>
        </section>
      </div>}

      {mobilityDetail && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" onClick={() => setMobilityDetail(null)} role="presentation">
        <section aria-modal="true" className="max-h-[88vh] w-full max-w-6xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()} role="dialog">
          <div className="flex items-start justify-between gap-4 bg-gradient-to-r from-amber-900 to-orange-800 px-6 py-5 text-white"><div><p className="text-xs font-black uppercase tracking-[0.14em] text-amber-200">2026 Employment Changes</p><h3 className="mt-1 text-xl font-black">{mobilityDetail.label}</h3><p className="mt-1 text-sm text-amber-100">{mobilityDetail.records.length} record{mobilityDetail.records.length === 1 ? "" : "s"}</p></div><button aria-label="Close employment change details" className="rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => setMobilityDetail(null)} type="button"><X className="h-5 w-5" /></button></div>
          <div className="max-h-[68vh] overflow-auto"><table className="w-full min-w-[1080px] text-left text-sm"><thead className="sticky top-0 bg-slate-100 text-[10px] font-black uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Employee</th><th className="px-5 py-3">Effective Date</th><th className="px-5 py-3">Recorded Changes</th><th className="px-5 py-3">Reason</th><th className="px-5 py-3">Source</th></tr></thead><tbody className="divide-y divide-slate-200">{mobilityDetail.records.map((record,index)=><tr key={`${record.employeeName}-${record.effectiveDate}-${index}`}><td className="px-5 py-3 font-black text-slate-950">{record.employeeName}</td><td className="px-5 py-3 whitespace-nowrap text-slate-700">{record.effectiveDate || "Not recorded"}</td><td className="px-5 py-3 leading-6 text-slate-700">{record.details}</td><td className="px-5 py-3 leading-6 text-slate-700">{record.reason || "Not recorded"}</td><td className="px-5 py-3 text-xs font-bold leading-5 text-slate-500">{record.source}</td></tr>)}</tbody></table></div>
        </section>
      </div>}

    </div>
  );
}
