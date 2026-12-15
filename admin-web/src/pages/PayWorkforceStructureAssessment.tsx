import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, BriefcaseBusiness, CircleDollarSign, Scale, UsersRound } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../shared/api";
import {
  employeeBaseAlignment,
  hourlyExternalBenchmark,
  hourlyInternalBenchmark,
  type GrossPayAnalysis,
} from "./CompensationAnalysis";

const components = [
  { title: "FLSA & Pay-Type Consistency", weight: 30, score: 75, icon: Scale, question: "Is Salary/Hourly treatment supported by actual duties and documented consistently?", detail: "The review begins with exact-title overlaps, then screens similar job families. Different treatment may be appropriate, but exempt status must be supported by the employee's actual primary duties—not the title or salary method alone." },
  { title: "External Market Alignment", weight: 25, score: 85, icon: CircleDollarSign, question: "Is Royal's current base pay competitive with the applicable external market?", detail: "Salary uses annual base pay; hourly roles use hourly rate, except identified commission-eligible technical roles where total pay is the appropriate comparison." },
  { title: "Internal Base-Pay Consistency", weight: 25, score: 80, icon: UsersRound, question: "Are employees in the same position paid consistently on the same base-pay measure?", detail: "Salary employees are compared on regular annual pay and hourly employees on hourly rate. Commission, overtime, bonus, and total gross pay do not drive the internal conclusion." },
  { title: "Job Architecture & Career Structure", weight: 20, score: 80, icon: BriefcaseBusiness, question: "Are roles grouped, named, and leveled clearly enough to support career and pay decisions?", detail: "Royal has established salary and hourly job families and a proposed four-level Technician career path; broader enterprise-wide leveling remains a development priority." },
] as const;

const score = Math.round(components.reduce((sum, item) => sum + item.score * item.weight / 100, 0));
const mixedTitles = ["Inside Parts Sales", "Sales Driver - Trailer", "Sr. Service Advisor", "Warehouse Lead"];
const similarRoleGroups = [
  { group: "Administrative support", salaryTitles: ["Office Administrator"], hourlyTitles: ["Administrative Assistant", "Office Administrator"], recommendation: "Compare decision authority, independent judgment, and primary administrative duties. Administrative work is not exempt merely because it is office-based or salaried." },
  { group: "Service leadership and advisory", salaryTitles: ["Service Manager"], hourlyTitles: ["Service Shop Supervisor", "Service Writer"], recommendation: "Separate true management responsibility from senior technical or customer-service work. Document supervision, hiring or discipline input, and management as the primary duty." },
  { group: "Upfit and technical specialists", salaryTitles: ["Sr. Upfit Specialist", "Senior Upfit Specialist"], hourlyTitles: ["Truck Upfit Specialist", "Van Upfitter", "Trailer Mechanic / Technician"], recommendation: "Technical skill and seniority alone do not establish exemption. Document any qualifying administrative, executive, or professional duties separately from production and repair work." },
] as const;

export default function PayWorkforceStructureAssessment() {
  const [params] = useSearchParams();
  const version = params.get("version");
  const suffix = version ? `?version=${encodeURIComponent(version)}` : "";
  const [data, setData] = useState<GrossPayAnalysis | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get<GrossPayAnalysis>("/compensation/gross-pay-analysis")
      .then((response) => setData(response.data))
      .catch(() => setError("Compensation Analysis data could not be loaded."));
  }, []);

  const metrics = useMemo(() => {
    if (!data) return null;
    const salaryResults = data.salaryEmployees.map((employee) => employeeBaseAlignment(employee, data.salaryEmployees));
    const hourlyResults = data.hourlyEmployees.map((employee) => hourlyExternalBenchmark(employee));
    const salaryExternalLow = salaryResults.filter((value) => value.includes("External Base Pay Low Position")).length;
    const hourlyExternalLow = hourlyResults.filter((value) => value.includes("Low Position")).length;
    const salaryInternalLow = salaryResults.filter((value) => value.includes("Internal Base Pay Low Position")).length;
    const hourlyInternalLow = data.hourlyEmployees.filter((employee) => Boolean(hourlyInternalBenchmark(employee, data.hourlyEmployees))).length;
    return {
      population: data.salaryEmployees.length + data.hourlyEmployees.length,
      salary: data.salaryEmployees.length,
      hourly: data.hourlyEmployees.length,
      externalLow: salaryExternalLow + hourlyExternalLow,
      externalAligned: data.salaryEmployees.length + data.hourlyEmployees.length - salaryExternalLow - hourlyExternalLow,
      internalLow: salaryInternalLow + hourlyInternalLow,
    };
  }, [data]);

  const exactTitleRows = useMemo(() => mixedTitles.map((title) => ({
    title,
    salary: data?.salaryEmployees.filter((employee) => employee.jobTitle === title).map((employee) => employee.name) ?? [],
    hourly: data?.hourlyEmployees.filter((employee) => employee.jobTitle === title).map((employee) => employee.name) ?? [],
  })), [data]);
  const similarRows = useMemo(() => similarRoleGroups.map((row) => ({
    ...row,
    salary: data?.salaryEmployees.filter((employee) => (row.salaryTitles as readonly string[]).includes(employee.jobTitle)).map((employee) => `${employee.name} · ${employee.jobTitle}`) ?? [],
    hourly: data?.hourlyEmployees.filter((employee) => (row.hourlyTitles as readonly string[]).includes(employee.jobTitle)).map((employee) => `${employee.name} · ${employee.jobTitle}`) ?? [],
  })).filter((row) => row.salary.length && row.hourly.length), [data]);

  if (!data && !error) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-slate-500">Loading Pay &amp; Workforce Structure…</div>;
  if (!data || !metrics) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-rose-700">{error}</div>;

  return <div className="flex flex-col gap-7">
    <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-violet-950 via-indigo-950 to-slate-950 px-7 py-9 text-white shadow-xl">
      <Link className="inline-flex items-center gap-2 text-sm font-bold text-violet-200 hover:text-white" to={`/executive-intelligence/annual-assessment/2026${suffix}`}><ArrowLeft className="h-4 w-4" />Back to Annual Assessment</Link>
      <div className="mt-8 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-cyan-300">2026 Human Capital &amp; Safety Annual Assessment</p><h1 className="mt-2 text-4xl font-black md:text-5xl">Pay &amp; Workforce Structure</h1><p className="mt-4 max-w-4xl text-base leading-7 text-slate-200">Royal has a strong compensation-analysis foundation with current Salary and Hourly pay, internal position comparisons, job-family market benchmarks, and employee-level review. The principal opportunities are targeted external-low positions, same-position base-pay compression, formal job leveling, and documented FLSA duties support.</p></div><div className="rounded-3xl border border-white/20 bg-white/10 px-8 py-6 text-center backdrop-blur"><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-200">Preliminary score</p><p className="mt-2 text-6xl font-black">{score}</p><p className="mt-1 text-sm font-black text-violet-200">/ 100 · Meets Royal Standard</p></div></div>
    </section>

    <section><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-700">Assessment structure</p><h2 className="mt-1 text-2xl font-black text-slate-950">Four scoring components</h2><div className="mt-5 grid gap-4 lg:grid-cols-2">{components.map((item, index) => { const Icon = item.icon; return <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" key={item.title}><div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Component {index + 1} · Weight {item.weight}%</p><h3 className="mt-1 text-xl font-black text-slate-950">{item.title}</h3></div><div className="flex items-center gap-3"><Icon className="h-6 w-6 text-violet-600" /><div className="text-right"><p className="text-3xl font-black text-violet-700">{item.score}</p><p className="text-[10px] font-black text-slate-400">/ 100</p></div></div></div><p className="mt-4 rounded-xl bg-violet-50 px-4 py-3 text-sm font-black leading-6 text-violet-950">{item.question}</p><p className="mt-4 text-sm leading-6 text-slate-600">{item.detail}</p></article>; })}</div></section>

    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">{[
      ["Employees reviewed", metrics.population], ["Salary / Hourly", `${metrics.salary} / ${metrics.hourly}`], ["External market aligned", metrics.externalAligned], ["External low review", metrics.externalLow], ["Internal low position", metrics.internalLow],
    ].map(([label, value]) => <div className="rounded-2xl border border-violet-100 bg-white p-5 shadow-sm" key={label}><p className="text-xs font-black uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-3xl font-black text-violet-900">{value}</p></div>)}</section>

    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"><div className="bg-slate-950 px-7 py-6 text-white"><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-300">Component 1 · FLSA consistency</p><h2 className="mt-1 text-2xl font-black">Exact Same Job Title Across Salary and Hourly</h2><p className="mt-2 text-sm leading-6 text-slate-300">These are the highest-priority reviews because employees share the same formal title but receive different overtime treatment. This is a review flag—not a conclusion that either classification is incorrect.</p></div><div className="overflow-x-auto"><table className="min-w-[1120px] w-full text-left text-sm"><thead className="bg-violet-50 text-xs uppercase tracking-wide text-violet-950"><tr><th className="px-5 py-3">Job Title</th><th className="px-5 py-3">Salary Employees</th><th className="px-5 py-3">Hourly Employees</th><th className="px-5 py-3">Recommendation</th></tr></thead><tbody className="divide-y divide-slate-100">{exactTitleRows.map((row) => <tr className="align-top" key={row.title}><td className="px-5 py-4 font-black text-slate-950">{row.title}</td><td className="px-5 py-4 font-semibold leading-6 text-slate-700">{row.salary.join(", ") || "None"}</td><td className="px-5 py-4 font-semibold leading-6 text-slate-700">{row.hourly.join(", ") || "None"}</td><td className="px-5 py-4 leading-6 text-slate-600">Conduct an employee-specific duties review. Confirm the Salary employee's exemption basis, primary duty, discretion or management authority, supervision scope where applicable, and retain a signed current job description.</td></tr>)}</tbody></table></div></section>

    <section className="overflow-hidden rounded-3xl border border-amber-200 bg-white shadow-sm"><div className="bg-amber-50 px-7 py-6"><p className="text-xs font-black uppercase tracking-[0.15em] text-amber-800">Secondary boundary review</p><h2 className="mt-1 text-2xl font-black text-slate-950">Similar Titles or Related Role Families</h2><p className="mt-2 text-sm leading-6 text-slate-700">These positions should not automatically have the same classification. They are listed because overlapping work could create inconsistency if the real duties are substantially similar.</p></div><div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-sm"><thead className="bg-amber-950 text-xs uppercase tracking-wide text-white"><tr><th className="px-5 py-3">Role Family</th><th className="px-5 py-3">Salary Employees / Titles</th><th className="px-5 py-3">Hourly Employees / Titles</th><th className="px-5 py-3">Recommended Review</th></tr></thead><tbody className="divide-y divide-amber-100">{similarRows.map((row) => <tr className="align-top" key={row.group}><td className="px-5 py-4 font-black text-slate-950">{row.group}</td><td className="px-5 py-4 leading-6 text-slate-700">{row.salary.join("; ")}</td><td className="px-5 py-4 leading-6 text-slate-700">{row.hourly.join("; ")}</td><td className="px-5 py-4 leading-6 text-slate-600">{row.recommendation}</td></tr>)}</tbody></table></div><div className="border-t border-amber-200 bg-amber-50 px-7 py-5 text-sm leading-6 text-amber-950"><strong>Recommended control:</strong> create a short FLSA classification record for every Salary role, link it to the current job description, and re-review it whenever duties, reporting scope, or job title materially change.</div></section>

    <section className="grid gap-5 lg:grid-cols-2">
      <article className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-emerald-700">Component 2 · External Market Alignment</p><h2 className="mt-2 text-2xl font-black text-slate-950">Same logic as Compensation Analysis</h2><p className="mt-3 text-sm leading-7 text-slate-600">External-low status applies when pay is below 105% of the applicable market low end. Salary comparisons use annual base pay. Hourly comparisons use hourly rate, except commission-eligible technical positions that use total pay when gross-pay history is available.</p><Link className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white" to="/compensation-analysis">Open Compensation Analysis<ArrowRight className="h-4 w-4" /></Link></article>
      <article className="rounded-3xl border border-amber-200 bg-white p-6 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-amber-700">Component 3 · Internal Base-Pay Consistency</p><h2 className="mt-2 text-2xl font-black text-slate-950">Base pay—not gross pay</h2><p className="mt-3 text-sm leading-7 text-slate-600">Internal-low status is assigned only when at least five employees share the same job title and the employee's regular annual pay or hourly rate is below that position's median. Gross pay is excluded because commission, overtime, and individual production can materially change it.</p></article>
    </section>

    <section className="rounded-3xl border border-violet-200 bg-violet-50 p-6"><h2 className="text-xl font-black text-violet-950">2027 structure priorities</h2><div className="mt-4 grid gap-3 md:grid-cols-2"><p className="rounded-xl bg-white p-4 text-sm font-bold text-slate-700">1. Review employees flagged below the external low-end threshold before the next compensation cycle.</p><p className="rounded-xl bg-white p-4 text-sm font-bold text-slate-700">2. Validate same-position base-pay differences using tenure, experience, scope, performance, and territory.</p><p className="rounded-xl bg-white p-4 text-sm font-bold text-slate-700">3. Implement the Technician, Senior Technician, and Master Technician career architecture.</p><p className="rounded-xl bg-white p-4 text-sm font-bold text-slate-700">4. Maintain current job descriptions and documented exemption support for mixed Salary/Hourly titles.</p></div></section>
  </div>;
}
