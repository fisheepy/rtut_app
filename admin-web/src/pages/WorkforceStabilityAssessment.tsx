import { useEffect, useState } from "react";
import {
  ArrowLeft,
  AlertTriangle,
  X,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../shared/api";

type TurnoverEvent = {
  name: string;
  type: string;
  location: string;
  jobTitle: string;
  hireDate: string;
  terminationDate: string;
  tenureDays: number | null;
  dataReviewNote?: string;
};
type LocationRow = {
  location: string;
  denominator: number;
  voluntary: number;
  involuntary: number;
  total: number;
  totalRate: number;
  voluntaryRate: number;
  involuntaryRate: number;
};
type CriticalEvent = TurnoverEvent & {
  replacement: string;
  replacementDate: string;
  vacancyDays: number | null;
  replacementStatus: string;
};
type TechnicianMember = {
  name: string;
  jobTitle: string;
  location: string;
  status: string;
  hireDate: string;
  terminationDate: string;
  terminationType: string;
};
type Analysis = {
  year: number;
  status: string;
  analysisAsOf: string;
  assumption: string;
  preliminaryScore: number;
  scoreLabel: string;
  royalStandard: number;
  summary: {
    denominator: number;
    voluntary: number;
    involuntary: number;
    total: number;
    totalRate: number;
    voluntaryRate: number;
    involuntaryRate: number;
  };
  locations: LocationRow[];
  turnoverEvents: TurnoverEvent[];
  unclassified: string[];
  voluntarySurvey: {
    asOf: string;
    responses: number;
    eligibleVoluntaryDepartures: number;
    responseRate: number;
    wouldRejoin: number;
    managementCommunicationConcerns: number;
    payBenefitConcerns: number;
    roleCareerWorkloadConcerns: number;
    trainingGenerallySufficient: number;
    grandRapidsResponses: number;
    grandRapidsManagementConcerns: number;
    longTenuredResponses: number;
    longTenuredManagementConcerns: number;
    methodology: string;
  };
  earlyTurnover: {
    measurableTerminations: number;
    incompleteRecords: TurnoverEvent[];
    tenureDistribution: Array<{
      id: string;
      label: string;
      total: number;
      voluntary: number;
      involuntary: number;
      percentage: number;
      events: TurnoverEvent[];
    }>;
    within90Days: number;
    within90DaysShare: number;
    withinOneYear: number;
    withinOneYearShare: number;
    employeesWithin90Days: TurnoverEvent[];
    employeesWithinOneYear: TurnoverEvent[];
  };
  locationStability: {
    threshold: number;
    highTurnoverLocations: LocationRow[];
    technicianDefinition: string;
    technicianSummary: {
      denominator: number;
      terminations: number;
      turnoverRate: number;
      members: TechnicianMember[];
    };
    technicianLocations: Array<{
      location: string;
      denominator: number;
      terminations: number;
      turnoverRate: number;
      members: TechnicianMember[];
    }>;
    apprenticeInternTechnicianDefinition: string;
    apprenticeInternTechnicianSummary: {
      denominator: number;
      terminations: number;
      turnoverRate: number;
      members: TechnicianMember[];
    };
    apprenticeInternTechnicianLocations: Array<{
      location: string;
      denominator: number;
      terminations: number;
      turnoverRate: number;
      members: TechnicianMember[];
    }>;
  };
  technicianRetention: {
    turnoverRate: number;
    terminations: number;
    denominator: number;
    voluntary: number;
    involuntary: number;
    apprenticeInternTurnoverRate: number;
    apprenticeInternTerminations: number;
    apprenticeInternDenominator: number;
    apprenticeInternVoluntary: number;
    apprenticeInternInvoluntary: number;
    benchmark: {
      dieselShopOverall: number;
      understaffedDieselShops: number;
      truckDealerExperiencedTechnician: number;
      truckDealerAllTechnicians: number;
      apprenticeTrainee: number;
    };
    assessment: string;
  };
  criticalPositions: {
    definition: string;
    totalDepartures: number;
    openAtYearEnd: number;
    averageVacancyDays: number;
    events: CriticalEvent[];
  };
  componentScores: Array<{
    id: string;
    label: string;
    weight: number;
    score: number;
    value: string;
    note: string;
    scoringRule: string;
    detailTarget: string;
  }>;
  calculationNotes: string[];
};

const dateLabel = (value: string) =>
  value
    ? new Date(`${value}T12:00:00`).toLocaleDateString("en-US")
    : "Needs review";
const scoreStyle = (score: number) =>
  score >= 85
    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
    : score >= 75
      ? "bg-blue-50 text-blue-800 border-blue-200"
      : score >= 60
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-rose-50 text-rose-800 border-rose-200";

export default function WorkforceStabilityAssessment() {
  const [searchParams] = useSearchParams();
  const selectedVersion = searchParams.get("version");
  const versionSuffix = selectedVersion ? `?version=${encodeURIComponent(selectedVersion)}` : "";
  const annualAssessmentPath = `/executive-intelligence/annual-assessment/2026${versionSuffix}`;
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [error, setError] = useState("");
  const [turnoverDetail, setTurnoverDetail] = useState<{
    title: string;
    events: TurnoverEvent[];
  } | null>(null);
  const [technicianDetail, setTechnicianDetail] = useState<{
    title: string;
    members: TechnicianMember[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    setAnalysis(null);

    api
      .get<Analysis>(`/executive/annual-assessment/2026/workforce-stability${versionSuffix}`)
      .then((response) => active && setAnalysis(response.data))
      .catch((requestError) => active &&
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Unable to load Workforce Stability.",
        ),
      );
    return () => { active = false; };
  }, [versionSuffix]);

  if (error)
    return (
      <div className="mx-auto max-w-5xl p-8">
        <Link
          className="font-bold text-indigo-700"
          to={annualAssessmentPath}
        >
          ← Back to Annual Assessment
        </Link>
        <div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 font-bold text-rose-800">
          {error}
        </div>
      </div>
    );
  if (!analysis)
    return (
      <div className="p-10 text-center font-bold text-slate-500">
        Building the Workforce Stability analysis…
      </div>
    );

  const showTurnoverEmployees = (
    type: "Voluntary" | "Involuntary",
    location?: string,
  ) => {
    const events = analysis.turnoverEvents.filter(
      (event) =>
        event.type === type && (!location || event.location === location),
    );
    setTurnoverDetail({
      title: `${location || "Royal Total"} · ${type} Terminations`,
      events,
    });
  };

  const showTenureEmployees = (
    band: Analysis["earlyTurnover"]["tenureDistribution"][number],
    type?: "Voluntary" | "Involuntary",
  ) => {
    const events = type
      ? band.events.filter((event) => event.type === type)
      : band.events;
    setTurnoverDetail({
      title: `${band.label} · ${type || "All"} Terminations`,
      events,
    });
  };

  const showTechnicianEmployees = (title: string, members: TechnicianMember[]) => {
    setTechnicianDetail({ title, members });
  };


  return (
    <div className="mx-auto max-w-[1500px] space-y-7 px-4 py-6 sm:px-7 lg:px-10">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-blue-950 to-indigo-950 p-7 text-white shadow-xl sm:p-9">
        <Link
          className="inline-flex items-center gap-2 text-sm font-bold text-cyan-200 hover:text-white"
          to={annualAssessmentPath}
        >
          <ArrowLeft className="h-4 w-4" /> Back to 2026 Annual Assessment
        </Link>
        <div className="mt-7 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-cyan-300">
              2026 Human Capital &amp; Safety Annual Assessment
            </p>
            <h1 className="mt-2 text-4xl font-black">Workforce Stability</h1>
            <p className="mt-3 max-w-3xl leading-7 text-slate-300">
              A preliminary review of turnover, early exits, location
              concentration, and management-level continuity using the system
              record currently available.
            </p>
            <p className="mt-4 text-sm font-bold text-white">
              Assumption: {analysis.assumption}
            </p>
          </div>
          <div
            className={`min-w-52 rounded-3xl border p-6 text-center ${scoreStyle(analysis.preliminaryScore)}`}
          >
            <p className="text-xs font-black uppercase tracking-[0.16em]">
              Preliminary score
            </p>
            <p className="mt-2 text-6xl font-black">
              {analysis.preliminaryScore}
            </p>
            <p className="mt-1 text-sm font-black">{analysis.scoreLabel}</p>
            <p className="mt-3 text-xs font-bold opacity-75">
              Royal Standard · {analysis.royalStandard}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">
              Workforce Stability Score
            </p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">
              Six scoring components
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Each raw score is multiplied by its internal weight. The five
              weighted contributions total the preliminary Workforce Stability
              score.
            </p>
          </div>
          <div className="rounded-2xl bg-slate-950 px-5 py-3 text-right text-white">
            <p className="text-[10px] font-black uppercase tracking-wide text-cyan-300">
              Weighted total
            </p>
            <p className="text-3xl font-black">
              {analysis.preliminaryScore}
              <span className="text-sm text-slate-400"> / 100</span>
            </p>
          </div>
        </div>
        <div className="mt-6 space-y-3">
          {analysis.componentScores.map((component, index) => {
            const contribution = (component.score * component.weight) / 100;
            return (
              <article
                className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-5 lg:grid-cols-[52px_1.15fr_130px_130px_1.3fr_auto] lg:items-center"
                key={component.id}
              >
                <div className="grid h-10 w-10 place-items-center rounded-full bg-slate-950 text-sm font-black text-white">
                  {index + 1}
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-950">
                    {component.label}
                  </h3>
                  <p className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-400">
                    Weight {component.weight}%
                  </p>
                  <p className="mt-1 text-xs font-bold text-slate-500">
                    Contributes {contribution.toFixed(1)} pts
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    Raw score
                  </p>
                  <p
                    className={`mt-1 inline-flex rounded-full border px-3 py-1 text-lg font-black ${scoreStyle(component.score)}`}
                  >
                    {component.score} / 100
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    Current result
                  </p>
                  <p className="mt-1 text-2xl font-black text-indigo-700">
                    {component.value}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-semibold leading-5 text-slate-700">
                    {component.note}
                  </p>
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    <span className="font-black text-slate-700">
                      Scoring rule:
                    </span>{" "}
                    {component.scoringRule}
                  </p>
                </div>
                <a
                  className="inline-flex items-center justify-center rounded-xl bg-indigo-700 px-4 py-2 text-xs font-black text-white hover:bg-indigo-800"
                  href={`#${component.detailTarget}`}
                >
                  View details
                </a>
              </article>
            );
          })}
        </div>
      </section>

      <section className="space-y-5">
        <article
          className="scroll-mt-6 rounded-3xl border border-blue-200 bg-blue-50 p-6"
          id="total-turnover-detail"
        >
          <p className="text-xs font-black uppercase tracking-[0.15em] text-blue-700">
            1 · Total Turnover · 30% Weight
          </p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-5xl font-black text-blue-950">
                {analysis.summary.totalRate.toFixed(1)}%
              </p>
              <p className="mt-2 text-sm font-bold text-blue-900">
                {analysis.summary.total} valid turnover events ÷{" "}
                {analysis.summary.denominator} employee base
              </p>
            </div>
            <div
              className={`rounded-2xl border px-5 py-3 text-center ${scoreStyle(analysis.componentScores[0].score)}`}
            >
              <p className="text-xs font-black uppercase">Score</p>
              <p className="text-3xl font-black">
                {analysis.componentScores[0].score}
              </p>
            </div>
          </div>
          <p className="mt-5 text-sm leading-6 text-blue-950">
            Royal’s management threshold is 20% annual turnover. The rate
            includes voluntary and involuntary terminations and excludes
            retirements, deaths, no-start candidates, and test accounts.
          </p>
          <div className="mt-6 grid gap-4 lg:grid-cols-[1.1fr_1fr]">
            <div className="rounded-2xl border border-blue-200 bg-white p-5">
              <p className="text-xs font-black uppercase tracking-wide text-blue-700">
                Benchmark analysis
              </p>
              <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-emerald-50 p-3">
                  <p className="text-2xl font-black text-emerald-800">
                    {analysis.summary.totalRate.toFixed(1)}%
                  </p>
                  <p className="mt-1 text-[11px] font-bold text-emerald-700">
                    Royal 2026 YTD
                  </p>
                </div>
                <div className="rounded-xl bg-amber-50 p-3">
                  <p className="text-2xl font-black text-amber-800">20%</p>
                  <p className="mt-1 text-[11px] font-bold text-amber-700">
                    Royal target
                  </p>
                </div>
                <div className="rounded-xl bg-slate-100 p-3">
                  <p className="text-2xl font-black text-slate-800">25%</p>
                  <p className="mt-1 text-[11px] font-bold text-slate-600">
                    Truck-dealer industry
                  </p>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 text-slate-700">
                Royal is{" "}
                <strong>
                  {Math.max(0, 20 - analysis.summary.totalRate).toFixed(1)}{" "}
                  percentage points below
                </strong>{" "}
                its internal target and{" "}
                <strong>
                  {Math.max(0, 25 - analysis.summary.totalRate).toFixed(1)}{" "}
                  points below
                </strong>{" "}
                the closest public commercial-truck dealership benchmark. This
                supports a <strong>Strong Performance</strong> assessment while
                preserving room for location-level improvement.
              </p>
              <div className="mt-3 flex flex-wrap gap-3 text-xs font-black">
                <a
                  className="text-blue-700 hover:underline"
                  href="https://www.atdworkforcestudy.com/files/2026-atd-sample-report.pdf#page=3"
                  rel="noreferrer"
                  target="_blank"
                >
                  ATD Dealership Workforce Study
                </a>
                <a
                  className="text-blue-700 hover:underline"
                  href="https://www.aseonline.org/News-Events/Articles/ase-releases-the-2025-employee-turnover-survey"
                  rel="noreferrer"
                  target="_blank"
                >
                  ASE Michigan Turnover Survey
                </a>
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border border-blue-200 bg-white">
              <div className="bg-blue-950 px-4 py-3 text-xs font-black uppercase tracking-wide text-white">
                Total Turnover Scoring Standard
              </div>
              <div className="divide-y divide-blue-100 text-sm">
                {[
                  ["≤15%", "100 · Exceptional"],
                  [">15%–17%", "95 · Strong"],
                  [">17%–20%", "90 · Meets/Exceeds Target"],
                  [">20%–23%", "85 · Better Than Industry"],
                  [">23%–25%", "80 · Near Industry Benchmark"],
                  [">25%–30%", "70 · Improvement Needed"],
                  [">30%", "55 · Priority Attention"],
                ].map(([range, score]) => (
                  <div
                    className="flex items-center justify-between px-4 py-2.5"
                    key={range}
                  >
                    <span className="font-bold text-slate-700">{range}</span>
                    <span className="font-black text-blue-950">{score}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </article>
        <article
          className="scroll-mt-6 rounded-3xl border border-violet-200 bg-violet-50 p-6"
          id="voluntary-turnover-detail"
        >
          <p className="text-xs font-black uppercase tracking-[0.15em] text-violet-700">
            2 · Voluntary Turnover · 20% Weight
          </p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-5xl font-black text-violet-950">
                {analysis.summary.voluntaryRate.toFixed(1)}%
              </p>
              <p className="mt-2 text-sm font-bold text-violet-900">
                {analysis.summary.voluntary} voluntary departures ·{" "}
                {analysis.summary.involuntary} involuntary departures
              </p>
            </div>
            <div
              className={`rounded-2xl border px-5 py-3 text-center ${scoreStyle(analysis.componentScores[1].score)}`}
            >
              <p className="text-xs font-black uppercase">Score</p>
              <p className="text-3xl font-black">
                {analysis.componentScores[1].score}
              </p>
            </div>
          </div>
          <p className="mt-5 text-sm leading-6 text-violet-950">
            This component isolates employee-initiated exits to evaluate
            retention. Involuntary turnover remains in Total Turnover but does
            not reduce this component’s voluntary rate.
          </p>
          <div className="mt-6 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <div className="rounded-2xl border border-violet-200 bg-white p-6">
              <p className="text-xs font-black uppercase tracking-wide text-violet-700">
                Benchmark analysis
              </p>
              <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-emerald-50 p-4">
                  <p className="text-3xl font-black text-emerald-800">
                    {analysis.summary.voluntaryRate.toFixed(1)}%
                  </p>
                  <p className="mt-1 text-xs font-bold text-emerald-700">
                    Royal 2026 YTD
                  </p>
                </div>
                <div className="rounded-xl bg-amber-50 p-4">
                  <p className="text-3xl font-black text-amber-800">12%</p>
                  <p className="mt-1 text-xs font-bold text-amber-700">
                    Royal control line
                  </p>
                </div>
                <div className="rounded-xl bg-slate-100 p-4">
                  <p className="text-3xl font-black text-slate-800">16%</p>
                  <p className="mt-1 text-xs font-bold text-slate-600">
                    Michigan employer benchmark
                  </p>
                </div>
              </div>
              <p className="mt-5 text-sm leading-7 text-slate-700">
                Royal is{" "}
                <strong>
                  {Math.max(
                    0,
                    12 - analysis.summary.voluntaryRate,
                  ).toFixed(1)}{" "}
                  percentage points below
                </strong>{" "}
                its internal control line and{" "}
                <strong>
                  {Math.max(
                    0,
                    16 - analysis.summary.voluntaryRate,
                  ).toFixed(1)}{" "}
                  points below
                </strong>{" "}
                the ASE Michigan employer benchmark. ASE reported 16%
                voluntary turnover for 2024 among 235 Michigan employers,
                including substantial durable-goods manufacturing, trade, and
                service representation.
              </p>
              <a
                className="mt-4 inline-flex text-xs font-black text-violet-700 hover:underline"
                href="https://www.aseonline.org/News-Events/Articles/ase-releases-the-2025-employee-turnover-survey"
                rel="noreferrer"
                target="_blank"
              >
                ASE Michigan Employee Turnover Survey
              </a>
            </div>
            <div className="overflow-hidden rounded-2xl border border-violet-200 bg-white">
              <div className="bg-violet-950 px-6 py-4 text-sm font-black uppercase tracking-[0.12em] text-white">
                Voluntary Turnover Scoring Standard
              </div>
              <div className="divide-y divide-violet-100 text-base">
                {[
                  ["≤8%", "100 · Exceptional retention"],
                  [">8%–10%", "95 · Strong"],
                  [">10%–12%", "90 · Meets/Exceeds Control Line"],
                  [">12%–14%", "85 · Favorable"],
                  [">14%–16%", "80 · Near Michigan Benchmark"],
                  [">16%–20%", "70 · Improvement Needed"],
                  [">20%", "55 · Priority Attention"],
                ].map(([range, score]) => (
                  <div
                    className="grid grid-cols-2 items-center px-6 py-4"
                    key={range}
                  >
                    <span className="font-bold text-slate-700">{range}</span>
                    <span className="text-right font-black text-violet-950">
                      {score}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </article>
      </section>

      <div
        className="scroll-mt-6 flex flex-col-reverse gap-7"
        id="early-turnover-detail"
      >
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-700">
              All measurable turnover
            </p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">
              Seniority distribution at termination
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Distribution of {analysis.earlyTurnover.measurableTerminations} employees by completed service at the time of termination.
            </p>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-bold text-slate-600">
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-emerald-500" />Voluntary</span>
            <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-rose-500" />Involuntary</span>
          </div>
        </div>
        <div className="flex flex-col-reverse">
        <div className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50 p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.14em] text-indigo-700">
                2026 Voluntary Termination Survey
              </p>
              <h3 className="mt-1 text-xl font-black text-indigo-950">
                What employees valued—and why they left
              </h3>
            </div>
            <p className="text-xs font-bold text-indigo-700">
              As of {dateLabel(analysis.voluntarySurvey.asOf)}
            </p>
          </div>
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
              <p className="text-xs font-black uppercase tracking-[0.14em] text-emerald-700">What employees said Royal did well</p>
              <h4 className="mt-2 text-lg font-black text-emerald-950">Positive experience remained after departure</h4>
              <div className="mt-4 space-y-3">
                <div className="rounded-xl border border-emerald-100 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-black text-slate-900">Training and preparation</p>
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-black text-emerald-900">{analysis.voluntarySurvey.trainingGenerallySufficient} of {analysis.voluntarySurvey.responses}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-slate-600">Every respondent indicated that training was generally sufficient. Training was not identified as a common reason for leaving.</p>
                </div>
                <div className="rounded-xl border border-emerald-100 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-black text-slate-900">Relationship with Royal</p>
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-black text-emerald-900">{analysis.voluntarySurvey.wouldRejoin} of {analysis.voluntarySurvey.responses}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-slate-600">Most respondents would consider returning. This suggests that many departures did not reflect a complete breakdown in the employee’s overall relationship with Royal.</p>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
              <p className="text-xs font-black uppercase tracking-[0.14em] text-rose-700">Repeated concerns and departure reasons</p>
              <h4 className="mt-2 text-lg font-black text-rose-950">Three themes appeared repeatedly</h4>
              <div className="mt-4 space-y-3">
                {[
                  ["Pay or benefits", analysis.voluntarySurvey.payBenefitConcerns, "Pay competitiveness, healthcare or benefit cost, and benefit clarity"],
                  ["Management, communication, or culture", analysis.voluntarySurvey.managementCommunicationConcerns, "Supervisor relationships, unresolved concerns, communication, and workplace culture"],
                  ["Role fit, career path, or workload", analysis.voluntarySurvey.roleCareerWorkloadConcerns, "Job fit, expanded duties, advancement opportunities, staffing, and workload"],
                ].map(([label, value, detail]) => (
                  <div className="rounded-xl border border-rose-100 bg-white p-4" key={String(label)}>
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-black text-slate-900">{label}</p>
                      <span className="rounded-full bg-rose-100 px-3 py-1 text-sm font-black text-rose-900">{value} of {analysis.voluntarySurvey.responses}</span>
                    </div>
                    <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-[0.8fr_1.2fr]">
            <div className="rounded-xl border border-indigo-100 bg-white p-4">
              <p className="text-xs font-black uppercase tracking-wide text-indigo-700">Survey coverage</p>
              <p className="mt-2 text-2xl font-black text-indigo-950">{analysis.voluntarySurvey.responses} of {analysis.voluntarySurvey.eligibleVoluntaryDepartures}</p>
              <p className="mt-1 text-sm leading-6 text-slate-600">{analysis.voluntarySurvey.responseRate.toFixed(1)}% of eligible voluntary departures responded. Results show recurring signals, not the views of every departing employee.</p>
            </div>
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="font-black text-amber-950">Grand Rapids concentration</p>
                <p className="mt-1 text-sm leading-6 text-amber-900">
                  Grand Rapids supplied {analysis.voluntarySurvey.grandRapidsResponses} of {analysis.voluntarySurvey.responses} responses and {analysis.voluntarySurvey.grandRapidsManagementConcerns} of the {analysis.voluntarySurvey.managementCommunicationConcerns} management, communication, or culture concerns.
                </p>
              </div>
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                <p className="font-black text-rose-950">Long-tenured survey signal</p>
                <p className="mt-1 text-sm leading-6 text-rose-900">
                  {analysis.voluntarySurvey.longTenuredResponses} survey respondents had more than three years of service. {analysis.voluntarySurvey.longTenuredManagementConcerns} raised management, communication, or culture concerns. This is directional because only part of the long-tenured exit group completed the survey.
                </p>
              </div>
            </div>
          </div>
          <p className="mt-4 text-xs leading-5 text-indigo-800">{analysis.voluntarySurvey.methodology}</p>
        </div>
        <div className="mt-6 space-y-5">
          {analysis.earlyTurnover.tenureDistribution.map((band) => {
            const denominator = analysis.earlyTurnover.measurableTerminations || 1;
            return (
              <div
                className={`grid gap-2 rounded-2xl p-3 md:grid-cols-[190px_1fr_220px] md:items-center ${band.id === "more-than-3-years" ? "border border-rose-200 bg-rose-50" : ""}`}
                key={band.id}
              >
                <div>
                  <p className="font-black text-slate-900">{band.label}</p>
                  <p className="mt-1 inline-flex rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-black text-indigo-800">
                    {band.percentage.toFixed(1)}% of all measurable exits
                  </p>
                </div>
                <div className="flex h-8 overflow-hidden rounded-lg bg-slate-100" title={`${band.total} employees`}>
                  <div className="grid place-items-center bg-emerald-500 text-xs font-black text-white" style={{ width: `${band.voluntary / denominator * 100}%` }}>
                    {band.voluntary > 0 ? band.voluntary : ""}
                  </div>
                  <div className="grid place-items-center bg-rose-500 text-xs font-black text-white" style={{ width: `${band.involuntary / denominator * 100}%` }}>
                    {band.involuntary > 0 ? band.involuntary : ""}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm font-bold md:justify-end">
                  <button
                    className="text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950"
                    onClick={() => showTenureEmployees(band)}
                    type="button"
                  >
                    {band.total} total ({band.percentage.toFixed(1)}%)
                  </button>
                  <button
                    className="text-emerald-700 underline decoration-emerald-300 underline-offset-4 hover:text-emerald-950 disabled:cursor-default disabled:text-slate-400 disabled:no-underline"
                    disabled={!band.voluntary}
                    onClick={() => showTenureEmployees(band, "Voluntary")}
                    type="button"
                  >
                    {band.voluntary} voluntary
                  </button>
                  <button
                    className="text-rose-700 underline decoration-rose-300 underline-offset-4 hover:text-rose-950 disabled:cursor-default disabled:text-slate-400 disabled:no-underline"
                    disabled={!band.involuntary}
                    onClick={() => showTenureEmployees(band, "Involuntary")}
                    type="button"
                  >
                    {band.involuntary} involuntary
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        </div>
      </section>

      <article
        className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <p className="text-xs font-black uppercase tracking-[0.15em] text-amber-600">
          3 · Early Turnover · 20% Weight
        </p>
        <h2 className="mt-1 text-2xl font-black text-slate-950">
          First-year employee exits
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {analysis.earlyTurnover.measurableTerminations} turnover records
          contain both Hire Date and Termination Date.{" "}
          {analysis.earlyTurnover.within90Days} occurred within 90 days and{" "}
          {analysis.earlyTurnover.withinOneYear} occurred within one year.
        </p>
        {analysis.earlyTurnover.incompleteRecords.length > 0 && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-black">Date review needed</p>
            {analysis.earlyTurnover.incompleteRecords.map((item) => (
              <p className="mt-2 leading-6" key={`${item.name}-${item.terminationDate}`}>
                <strong>{item.name}</strong>: {item.dataReviewNote || "Hire Date or Termination Date is missing."}
              </p>
            ))}
          </div>
        )}
        <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_1.15fr]">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <p className="text-xs font-black uppercase tracking-wide text-amber-700">
              2026 current result
            </p>
            <p className="mt-3 text-5xl font-black text-amber-950">
              {analysis.earlyTurnover.withinOneYearShare.toFixed(1)}%
            </p>
            <p className="mt-2 text-sm font-bold text-amber-900">
              {analysis.earlyTurnover.withinOneYear} first-year exits ÷ {analysis.earlyTurnover.measurableTerminations} measurable turnover records
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl bg-white p-3">
                <p className="text-2xl font-black text-amber-950">58%</p>
                <p className="mt-1 text-[11px] font-bold text-slate-600">Automotive dealership benchmark</p>
              </div>
              <div className="rounded-xl bg-emerald-100 p-3">
                <p className="text-2xl font-black text-emerald-800">
                  {Math.max(0, 58 - analysis.earlyTurnover.withinOneYearShare).toFixed(1)} percentage points
                </p>
                <p className="mt-1 text-[11px] font-bold text-emerald-700">
                  Lower than the automotive dealership benchmark
                </p>
              </div>
            </div>
            <div className={`mt-5 inline-flex rounded-2xl border px-5 py-3 ${scoreStyle(analysis.componentScores[2].score)}`}>
              <span className="text-sm font-black uppercase">Score&nbsp;</span>
              <span className="text-2xl font-black">{analysis.componentScores[2].score} / 100</span>
            </div>
            <p className="mt-5 text-sm leading-6 text-slate-700">
              The measure is the percentage of all measurable 2026 turnover records whose employment ended within one year of the applicable hire or rehire date.
              The industry reference reflects HR4’s 2026 automotive retail finding that 58% of turnover occurs before one year of service.
            </p>
            <a
              className="mt-3 inline-flex text-xs font-black text-amber-800 hover:underline"
              href="https://hr4.ca/documents/2026_The-State-of-the-Automotive-Workforce.pdf#page=3"
              rel="noreferrer"
              target="_blank"
            >
              HR4 2026 State of the Automotive Workforce
            </a>
          </div>
          <div className="overflow-hidden rounded-2xl border border-amber-200 bg-white">
            <div className="bg-amber-950 px-6 py-4 text-sm font-black uppercase tracking-[0.12em] text-white">
              Early Turnover Scoring Standard
            </div>
            <div className="divide-y divide-amber-100 text-base">
              {[
                ["≤20%", "100 · Exceptional"],
                [">20%–30%", "95 · Strong"],
                [">30%–40%", "90 · Favorable"],
                [">40%–50%", "85 · Better Than Industry"],
                [">50%–58%", "80 · Near Industry Benchmark"],
                [">58%–65%", "70 · Improvement Needed"],
                [">65%", "55 · Priority Attention"],
              ].map(([range, score]) => (
                <div className="grid grid-cols-2 items-center px-6 py-3.5" key={range}>
                  <span className="font-bold text-slate-700">{range}</span>
                  <span className="text-right font-black text-amber-950">{score}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </article>
      </div>

      <section
        className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
        id="location-stability-detail"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.15em] text-indigo-600">
              4 · Location Stability · 10% Weight
            </p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">
              Turnover by location
            </h2>
          </div>
          <p className="text-sm font-bold text-slate-500">
            Above {analysis.locationStability.threshold}% is flagged for review
          </p>
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Technician turnover includes {analysis.locationStability.technicianDefinition} Apprentice / Intern Technician is shown separately. Rate = terminations ÷ the corresponding employee base.
        </p>
        <div className="mt-5 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-950 text-white">
              <tr>
                {[
                  "Location",
                  "Employee Base",
                  "Terminations",
                  "Turnover Rate",
                  "Voluntary",
                  "Involuntary",
                  "Technician / Upfitter Turnover",
                  "Apprentice / Intern Technician",
                  "Assessment",
                ].map((label) => (
                  <th className="px-4 py-3 font-black" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b-2 border-indigo-200 bg-indigo-50">
                <td className="px-4 py-4 text-base font-black text-indigo-950">
                  Royal Total
                </td>
                <td className="px-4 py-4 text-base font-black text-indigo-950">
                  {analysis.summary.denominator}
                </td>
                <td className="px-4 py-4 text-base font-black text-indigo-950">
                  {analysis.summary.total}
                </td>
                <td className="px-4 py-4 text-base font-black text-indigo-950">
                  {analysis.summary.totalRate.toFixed(1)}%
                </td>
                <td className="px-4 py-4">
                  <button
                    className="font-black text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950"
                    onClick={() => showTurnoverEmployees("Voluntary")}
                    type="button"
                  >
                    {analysis.summary.voluntaryRate.toFixed(1)}% (
                    {analysis.summary.voluntary})
                  </button>
                </td>
                <td className="px-4 py-4">
                  <button
                    className="font-black text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950"
                    onClick={() => showTurnoverEmployees("Involuntary")}
                    type="button"
                  >
                    {analysis.summary.involuntaryRate.toFixed(1)}% (
                    {analysis.summary.involuntary})
                  </button>
                </td>
                <td className="px-4 py-4">
                  <button className="font-black text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950" onClick={() => showTechnicianEmployees("Royal Total · Technician / Upfitter", analysis.locationStability.technicianSummary.members)} type="button">
                    {analysis.locationStability.technicianSummary.turnoverRate.toFixed(1)}% ({analysis.locationStability.technicianSummary.terminations}/{analysis.locationStability.technicianSummary.denominator})
                  </button>
                </td>
                <td className="px-4 py-4">
                  <button className="font-black text-indigo-700 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950" onClick={() => showTechnicianEmployees("Royal Total · Apprentice / Intern Technician", analysis.locationStability.apprenticeInternTechnicianSummary.members)} type="button">
                    {analysis.locationStability.apprenticeInternTechnicianSummary.turnoverRate.toFixed(1)}% ({analysis.locationStability.apprenticeInternTechnicianSummary.terminations}/{analysis.locationStability.apprenticeInternTechnicianSummary.denominator})
                  </button>
                </td>
                <td className="px-4 py-4">
                  <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-black text-blue-800">
                    Company result
                  </span>
                </td>
              </tr>
              {analysis.locations.map((row) => {
                const technicianRow = analysis.locationStability.technicianLocations.find((item) => item.location === row.location);
                const apprenticeInternRow = analysis.locationStability.apprenticeInternTechnicianLocations.find((item) => item.location === row.location);
                return (
                <tr className="border-b border-slate-100" key={row.location}>
                  <td className="px-4 py-3 font-black text-slate-950">
                    {row.location}
                  </td>
                  <td className="px-4 py-3">{row.denominator}</td>
                  <td className="px-4 py-3">{row.total}</td>
                  <td className="px-4 py-3 font-black">
                    {row.totalRate.toFixed(1)}%
                  </td>
                  <td className="px-4 py-3">
                    <button
                      className="font-bold text-indigo-700 underline decoration-indigo-200 underline-offset-4 disabled:cursor-default disabled:text-slate-400 disabled:no-underline"
                      disabled={!row.voluntary}
                      onClick={() =>
                        showTurnoverEmployees("Voluntary", row.location)
                      }
                      type="button"
                    >
                      {row.voluntaryRate.toFixed(1)}% ({row.voluntary})
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      className="font-bold text-indigo-700 underline decoration-indigo-200 underline-offset-4 disabled:cursor-default disabled:text-slate-400 disabled:no-underline"
                      disabled={!row.involuntary}
                      onClick={() =>
                        showTurnoverEmployees("Involuntary", row.location)
                      }
                      type="button"
                    >
                      {row.involuntaryRate.toFixed(1)}% ({row.involuntary})
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    {technicianRow?.denominator ? (
                      <button className="font-black text-indigo-700 underline decoration-indigo-200 underline-offset-4 hover:text-indigo-950" onClick={() => showTechnicianEmployees(`${row.location} · Technician / Upfitter`, technicianRow.members)} type="button">
                        {technicianRow.turnoverRate.toFixed(1)}% ({technicianRow.terminations}/{technicianRow.denominator})
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {apprenticeInternRow?.denominator ? (
                      <button className="font-black text-indigo-700 underline decoration-indigo-200 underline-offset-4 hover:text-indigo-950" onClick={() => showTechnicianEmployees(`${row.location} · Apprentice / Intern Technician`, apprenticeInternRow.members)} type="button">
                        {apprenticeInternRow.turnoverRate.toFixed(1)}% ({apprenticeInternRow.terminations}/{apprenticeInternRow.denominator})
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {row.totalRate > analysis.locationStability.threshold ? (
                      <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-black text-rose-800">
                        Review concentration
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">
                        Within threshold
                      </span>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="scroll-mt-6 rounded-3xl border border-cyan-200 bg-gradient-to-br from-cyan-50 to-blue-50 p-6 shadow-sm" id="technician-retention-detail">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-700">5 · Technician Retention · 15% Weight</p>
            <h2 className="mt-1 text-2xl font-black text-slate-950">Technician / Upfitter retention</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">Royal’s experienced technician group is compared with diesel-shop and commercial truck-dealer turnover benchmarks. Apprentice / Intern results are displayed as a separate small-sample risk signal.</p>
          </div>
          <div className="rounded-2xl bg-cyan-950 px-6 py-4 text-center text-white">
            <p className="text-3xl font-black">{analysis.technicianRetention.turnoverRate.toFixed(1)}%</p>
            <p className="mt-1 text-xs font-black uppercase tracking-wide text-cyan-200">{analysis.technicianRetention.assessment}</p>
            <p className="mt-2 text-xs font-bold text-cyan-100">{analysis.technicianRetention.voluntary} voluntary · {analysis.technicianRetention.involuntary} involuntary</p>
          </div>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            ["Royal Technician / Upfitter", analysis.technicianRetention.turnoverRate, `${analysis.technicianRetention.terminations} / ${analysis.technicianRetention.denominator}`],
            ["Diesel shops overall", analysis.technicianRetention.benchmark.dieselShopOverall, "Industry benchmark"],
            ["Experienced truck-dealer tech", analysis.technicianRetention.benchmark.truckDealerExperiencedTechnician, "A-Tech / team leader"],
            ["All truck-dealer technicians", analysis.technicianRetention.benchmark.truckDealerAllTechnicians, "All technician levels"],
          ].map(([label, value, note]) => (
            <div className="rounded-2xl border border-cyan-100 bg-white p-5" key={String(label)}>
              <p className="text-sm font-black text-slate-700">{label}</p>
              <p className="mt-2 text-3xl font-black text-cyan-950">{Number(value).toFixed(1)}%</p>
              <p className="mt-1 text-xs font-bold text-slate-500">{note}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-sm font-black uppercase tracking-wide text-amber-800">Apprentice / Intern risk signal</p>
            <p className="mt-2 text-3xl font-black text-amber-950">{analysis.technicianRetention.apprenticeInternTurnoverRate.toFixed(1)}%</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-black text-blue-800">{analysis.technicianRetention.apprenticeInternVoluntary} voluntary</span>
              <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-black text-rose-800">{analysis.technicianRetention.apprenticeInternInvoluntary} involuntary</span>
            </div>
            <p className="mt-2 text-sm leading-6 text-amber-900">{analysis.technicianRetention.apprenticeInternTerminations} departures in an employee base of {analysis.technicianRetention.apprenticeInternDenominator}. The small sample is monitored separately and does not directly determine the Technician Retention score.</p>
            <div className="mt-4 rounded-xl border border-amber-300 bg-white p-4">
              <div className="flex items-end justify-between gap-3">
                <div><p className="text-xs font-black uppercase tracking-wide text-amber-700">Apprentice / Trainee benchmark</p><p className="mt-1 text-2xl font-black text-amber-950">{analysis.technicianRetention.benchmark.apprenticeTrainee.toFixed(1)}%</p></div>
                <p className="text-right text-sm font-black text-rose-700">Royal is {(analysis.technicianRetention.apprenticeInternTurnoverRate - analysis.technicianRetention.benchmark.apprenticeTrainee).toFixed(1)} points higher</p>
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-600">Closest published dealership comparison: C-Tech / Apprentice / Trainee annualized turnover. Directional because Royal’s employee base is eight.</p>
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-cyan-100 bg-white">
            <div className="bg-cyan-950 px-5 py-3 text-sm font-black text-white">Technician Retention Scoring Standard</div>
            <div className="divide-y divide-cyan-50 text-sm">{[
              ["≤16.5%", "100 · Strong"], [">16.5%–20%", "95 · Favorable"], [">20%–25%", "85 · Moderate Retention Concern"], [">25%–28%", "80 · Near Truck-Dealer Benchmark"], [">28%–35%", "70 · Improvement Needed"], [">35%", "55 · Priority Attention"],
            ].map(([range, score]) => <div className="grid grid-cols-2 px-5 py-3" key={range}><span className="font-bold text-slate-700">{range}</span><span className="text-right font-black text-cyan-950">{score}</span></div>)}</div>
          </div>
        </div>
        <p className="mt-4 text-xs leading-5 text-slate-600">Sources: American Transportation Research Institute, <a className="font-bold text-cyan-800 underline" href="https://truckingresearch.org/wp-content/uploads/2025/08/ATRI-Addressing-the-Shortage-of-Qualified-Diesel-Technicians-08-2025.pdf#page=18" rel="noreferrer" target="_blank">Addressing the Shortage of Qualified Diesel Technicians</a>; American Truck Dealers, <a className="font-bold text-cyan-800 underline" href="https://www.atdworkforcestudy.com/files/2026-atd-sample-report.pdf#page=3" rel="noreferrer" target="_blank">Dealership Workforce Study sample</a>; Canadian Automobile Dealers Association, <a className="font-bold text-cyan-800 underline" href="https://s3-prod-canada.autonews.com/2024-09/2024%20CADA%20National%20Workforce%20Study%20%28English%29.pdf#page=26" rel="noreferrer" target="_blank">2024 National Workforce Study</a>.</p>
      </section>

      <section>
        <article
          className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
          id="critical-position-detail"
        >
          <p className="text-xs font-black uppercase tracking-[0.15em] text-emerald-700">
            6 · Critical-Position Stability · 10% Weight
          </p>
          <h2 className="mt-1 text-2xl font-black text-slate-950">
            Management continuity
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {analysis.criticalPositions.definition} Average identified vacancy:{" "}
            {analysis.criticalPositions.averageVacancyDays} days.
          </p>
          <div className="mt-5 max-h-[430px] overflow-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-100">
                <tr>
                  {[
                    "Departed Manager",
                    "Role / Location",
                    "Coverage / Role Disposition",
                    "Vacancy",
                    "Match Status",
                  ].map((label) => (
                    <th className="px-3 py-2 font-black" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {analysis.criticalPositions.events.map((item) => (
                  <tr
                    className="border-b border-slate-100"
                    key={`${item.name}-${item.terminationDate}`}
                  >
                    <td className="px-3 py-2">
                      <p className="font-bold">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        {dateLabel(item.terminationDate)}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <p>{item.jobTitle}</p>
                      <p className="text-xs text-slate-500">{item.location}</p>
                    </td>
                    <td className="px-3 py-2">
                      {item.replacement || "Not identified"}
                    </td>
                    <td className="px-3 py-2 font-black">
                      {item.replacementStatus.startsWith("Closed")
                        ? "Not applicable"
                        : item.vacancyDays == null
                        ? "Review"
                        : `${item.vacancyDays} days`}
                    </td>
                    <td className="px-3 py-2 text-xs font-semibold">
                      {item.replacementStatus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      {(analysis.unclassified.length > 0 ||
        analysis.calculationNotes.length > 0) && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6">
          <div className="flex gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
            <div>
              <h2 className="text-lg font-black text-amber-950">
                Calculation rules and review notes
              </h2>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-amber-950">
                {analysis.calculationNotes.map((note) => (
                  <li key={note}>• {note}</li>
                ))}
                {analysis.unclassified.length > 0 && (
                  <li>
                    • Termination type needs review:{" "}
                    {analysis.unclassified.join(", ")}.
                  </li>
                )}
              </ul>
            </div>
          </div>
        </section>
      )}

      {turnoverDetail && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setTurnoverDetail(null)}
          role="presentation"
        >
          <section
            aria-modal="true"
            className="max-h-[85vh] w-full max-w-5xl overflow-hidden rounded-3xl bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-950 px-6 py-5 text-white">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-300">
                  Turnover employee details
                </p>
                <h2 className="mt-1 text-2xl font-black">
                  {turnoverDetail.title}
                </h2>
                <p className="mt-1 text-sm text-slate-300">
                  {turnoverDetail.events.length} employee
                  {turnoverDetail.events.length === 1 ? "" : "s"}
                </p>
              </div>
              <button
                aria-label="Close turnover employee details"
                className="rounded-full bg-white/10 p-2 hover:bg-white/20"
                onClick={() => setTurnoverDetail(null)}
                type="button"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-auto p-6">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {[
                      "Employee",
                      "Termination Date",
                      "Type",
                      "Job Title",
                      "Location",
                      "Hire Date",
                      "Tenure",
                    ].map((label) => (
                      <th
                        className="px-3 py-3 font-black text-slate-700"
                        key={label}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {turnoverDetail.events.map((event, index) => (
                    <tr
                      className="border-b border-slate-100"
                      key={`${event.name}-${event.terminationDate}-${index}`}
                    >
                      <td className="px-3 py-3 font-black text-slate-950">
                        {event.name}
                      </td>
                      <td className="px-3 py-3">
                        {event.terminationDate
                          ? dateLabel(event.terminationDate)
                          : "Q3 baseline — date needs review"}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-black ${event.type === "Voluntary" ? "bg-blue-100 text-blue-800" : "bg-rose-100 text-rose-800"}`}
                        >
                          {event.type}
                        </span>
                      </td>
                      <td className="px-3 py-3">{event.jobTitle}</td>
                      <td className="px-3 py-3">{event.location}</td>
                      <td className="px-3 py-3">{dateLabel(event.hireDate)}</td>
                      <td className="px-3 py-3">
                        {event.tenureDays == null
                          ? "Needs review"
                          : `${event.tenureDays} days`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {technicianDetail && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" onClick={() => setTechnicianDetail(null)} role="presentation">
          <section aria-modal="true" className="max-h-[85vh] w-full max-w-5xl overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()} role="dialog">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-950 px-6 py-5 text-white">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-300">Technician employee base details</p>
                <h2 className="mt-1 text-2xl font-black">{technicianDetail.title}</h2>
                <p className="mt-1 text-sm text-slate-300">{technicianDetail.members.length} employees · includes current Active/Leave and 2026 terminations</p>
              </div>
              <button aria-label="Close technician employee details" className="rounded-full bg-white/10 p-2 hover:bg-white/20" onClick={() => setTechnicianDetail(null)} type="button"><X className="h-5 w-5" /></button>
            </div>
            <div className="max-h-[65vh] overflow-auto p-6">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100"><tr>{["Employee", "Status", "Job Title", "Location", "Hire Date", "Termination"].map((label) => <th className="px-3 py-3 font-black text-slate-700" key={label}>{label}</th>)}</tr></thead>
                <tbody>{technicianDetail.members.map((member, index) => (
                  <tr className="border-b border-slate-100" key={`${member.name}-${member.terminationDate}-${index}`}>
                    <td className="px-3 py-3 font-black text-slate-950">{member.name}</td>
                    <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-black ${member.status === "Terminated" ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}`}>{member.status}</span></td>
                    <td className="px-3 py-3">{member.jobTitle}</td><td className="px-3 py-3">{member.location}</td>
                    <td className="px-3 py-3">{dateLabel(member.hireDate)}</td>
                    <td className="px-3 py-3">{member.terminationDate ? `${dateLabel(member.terminationDate)} · ${member.terminationType}` : "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
