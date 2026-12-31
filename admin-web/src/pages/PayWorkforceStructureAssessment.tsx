import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, BriefcaseBusiness, CircleDollarSign, Download, Scale, UsersRound } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../shared/api";
import {
  employeeBaseAlignment,
  externalBaseRangeForEmployee,
  hourlyExternalBasis,
  hourlyInternalBenchmark,
  hourlyJobFamily,
  hourlyMarketRateRanges,
  hourlyMarketTotalRanges,
  hourlyMoney,
  money,
  quantile,
  type GrossPayAnalysis,
} from "./CompensationAnalysis";

const components = [
  { title: "FLSA & Pay-Type Consistency", weight: 30, score: 90, icon: Scale, question: "Is Salary/Hourly treatment supported by actual duties and documented consistently?", detail: "Royal’s current classifications show strong consistency. Exact-title overlaps remain visible for periodic duties confirmation, but no classification error has been identified. Exempt status continues to be supported by actual primary duties—not title or salary method alone." },
  { title: "Job Architecture & Career Structure", weight: 20, score: 80, icon: BriefcaseBusiness, question: "Do large job populations have meaningful levels and visible advancement paths?", detail: "Royal has established salary and hourly job families, but several large populations remain bundled under broad titles. The strongest need is a formal Technician pathway, followed by targeted leveling for warehouse, parts, service-advisory, and sales roles." },
  { title: "Internal Base-Pay Consistency", weight: 25, score: 85, icon: UsersRound, question: "Are employees in the same position paid consistently on the same base-pay measure?", detail: "Generally consistent; targeted review needed. Minimum sample size: 5 employees with the same Job Title and valid base-pay data. Salary employees are compared on regular annual pay and hourly employees on hourly rate. Employees at or below the same-title P10 are identified for focused review, not automatically classified as pay inequities. Commission, overtime, bonus, and total gross pay do not drive the internal conclusion." },
  { title: "External Market Alignment", weight: 25, score: 85, icon: CircleDollarSign, question: "Is Royal's current base pay competitive with the applicable external market?", detail: "Generally market aligned; targeted review is limited to positions with employees below the applicable market low end. Salary uses annual base pay. Hourly roles use hourly rate, except identified commission-eligible technical roles where total pay is the appropriate comparison." },
] as const;

const score = Math.round(components.reduce((sum, item) => sum + item.score * item.weight / 100, 0));
const mixedTitles = ["Inside Parts Sales", "Sales Driver - Trailer", "Sr. Service Advisor", "Warehouse Lead"];
const levelingGroups = [
  { family: "Technician & Upfit", titles: ["Apprentice Service Technician", "Apprentice / Intern Technician", "Trailer Mechanic / Technician", "Truck Upfit Specialist", "Van Upfitter", "Sr. Upfit Specialist", "Senior Upfit Specialist"], priority: "Highest", issue: "The largest skilled population is concentrated mainly in Apprentice and Technician titles, with limited formal recognition of advanced capability or employee-development responsibility.", levels: "Apprentice Technician → Technician → Senior Technician → Master Technician" },
  { family: "Warehouse & Inventory", titles: ["Warehouse Associate", "Warehouse Associate / Parts Driver", "Warehouse Lead", "Warehouse Manager"], priority: "High", issue: "A broad associate population can hide differences in inventory knowledge, equipment capability, accuracy, independence, and leadership responsibility.", levels: "Warehouse Associate I → Warehouse Associate II → Senior Associate → Lead / Manager" },
  { family: "Parts Sales", titles: ["Inside Parts Sales", "Outside Parts Sales", "Sales Coordinator", "Outside Parts Sales Manager"], priority: "Medium", issue: "Employees may differ materially by product depth, account responsibility, territory, sales complexity, and coaching expectations even when titles are similar.", levels: "Parts Sales Representative → Senior Parts Sales Representative → Key Account / Territory Lead → Manager" },
  { family: "Service Advisory", titles: ["Service Writer", "Sr. Service Advisor", "Service Shop Supervisor"], priority: "Medium", issue: "The pathway from customer and workflow coordination into senior advisory or shop leadership is not consistently expressed through a common structure.", levels: "Service Writer → Service Advisor → Senior Service Advisor → Shop Supervisor" },
  { family: "Trailer & Equipment Sales", titles: ["Trailer Sales", "Equipment Sales", "Trailer & Equipment Sales", "Equipment Design Consultant", "Trailer Sales Manager"], priority: "Review", issue: "Base pay and commission can reflect territory and production, but titles should still distinguish sales scope, technical consultation, strategic accounts, and leadership responsibility.", levels: "Sales Consultant → Senior Sales Consultant → Strategic / Technical Sales → Sales Manager" },
] as const;

export default function PayWorkforceStructureAssessment() {
  const [params] = useSearchParams();
  const version = params.get("version");
  const suffix = version ? `?version=${encodeURIComponent(version)}` : "";
  const [data, setData] = useState<GrossPayAnalysis | null>(null);
  const [error, setError] = useState("");
  const [selectedInternalGroup, setSelectedInternalGroup] = useState("");
  const [selectedInternalMode, setSelectedInternalMode] = useState<"bottom10" | "belowMedian">("bottom10");
  const [downloadingInternalReport, setDownloadingInternalReport] = useState(false);
  const [internalReportError, setInternalReportError] = useState("");
  const [selectedExternalGroup, setSelectedExternalGroup] = useState("");

  useEffect(() => {
    let active = true;
    setData(null); setError("");

    api.get<GrossPayAnalysis>("/executive/annual-assessment/2026/pay-structure" + suffix)
      .then((response) => active && setData(response.data))
      .catch(() => active && setError("Compensation Analysis data could not be loaded."));
    return () => { active = false; };
  }, [suffix]);

  const metrics = useMemo(() => {
    if (!data) return null;
    const salaryResults = data.salaryEmployees.map((employee) => employeeBaseAlignment(employee, data.salaryEmployees));
    const salaryExternalLow = data.salaryEmployees.filter((employee) => {
      if (employee.regularPay == null) return false;
      const market = externalBaseRangeForEmployee(employee);
      return Boolean(market && employee.regularPay < market.min);
    }).length;
    const hourlyExternalLow = data.hourlyEmployees.filter((employee) => {
      const family = hourlyJobFamily(employee.jobTitle);
      const usesTotalPay = hourlyExternalBasis(employee.jobTitle).startsWith("Total Pay") && employee.grossPay != null;
      const market = usesTotalPay ? hourlyMarketTotalRanges[family] : hourlyMarketRateRanges[family];
      const pay = usesTotalPay ? employee.grossPay : employee.hourlyRate;
      return Boolean(market && pay != null && pay < market.min);
    }).length;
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
  const levelingRows = useMemo(() => levelingGroups.map((group) => {
    const employees = [...(data?.salaryEmployees ?? []), ...(data?.hourlyEmployees ?? [])].filter((employee) => (group.titles as readonly string[]).includes(employee.jobTitle));
    return { ...group, count: employees.length, currentTitles: [...new Set(employees.map((employee) => employee.jobTitle))].join(", ") };
  }).filter((group) => group.count > 0), [data]);
  const internalRows = useMemo(() => {
    if (!data) return [];
    const salaryTitles = [...new Set(data.salaryEmployees.map((employee) => employee.jobTitle))];
    const salaryRows = salaryTitles.flatMap((title) => {
      const employees = data.salaryEmployees.filter((employee) => employee.jobTitle === title && employee.regularPay != null);
      if (employees.length < 5) return [];
      const values = employees.map((employee) => employee.regularPay as number);
      const median = quantile(values, .5);
      const p10 = quantile(values, .1);
      const lowEmployees = employees.filter((employee) => (employee.regularPay as number) < median).map((employee) => ({ name: employee.name, pay: employee.regularPay as number }));
      const bottomEmployees = employees.filter((employee) => (employee.regularPay as number) <= p10).map((employee) => ({ name: employee.name, pay: employee.regularPay as number }));
      return [{ key: `Salary:${title}`, payType: "Salary", title, employees: employees.length, median, p10, lowEmployees, bottomEmployees }];
    });
    const hourlyTitles = [...new Set(data.hourlyEmployees.map((employee) => employee.jobTitle))];
    const hourlyRows = hourlyTitles.flatMap((title) => {
      const employees = data.hourlyEmployees.filter((employee) => employee.jobTitle === title && Number.isFinite(employee.hourlyRate));
      if (employees.length < 5) return [];
      const values = employees.map((employee) => employee.hourlyRate);
      const median = quantile(values, .5);
      const p10 = quantile(values, .1);
      const lowEmployees = employees.filter((employee) => employee.hourlyRate < median).map((employee) => ({ name: employee.name, pay: employee.hourlyRate }));
      const bottomEmployees = employees.filter((employee) => employee.hourlyRate <= p10).map((employee) => ({ name: employee.name, pay: employee.hourlyRate }));
      return [{ key: `Hourly:${title}`, payType: "Hourly", title, employees: employees.length, median, p10, lowEmployees, bottomEmployees }];
    });
    return [...salaryRows, ...hourlyRows].sort((a, b) => b.employees - a.employees || a.title.localeCompare(b.title));
  }, [data]);
  const internalEligible = internalRows.reduce((sum, row) => sum + row.employees, 0);
  const internalLow = internalRows.reduce((sum, row) => sum + row.lowEmployees.length, 0);
  const internalLowShare = internalEligible ? internalLow / internalEligible * 100 : 0;
  const internalBottom = internalRows.reduce((sum, row) => sum + row.bottomEmployees.length, 0);
  const internalBottomShare = internalEligible ? internalBottom / internalEligible * 100 : 0;
  const selectedInternal = internalRows.find((row) => row.key === selectedInternalGroup);
  const selectedInternalEmployees = selectedInternal ? (selectedInternalMode === "bottom10" ? selectedInternal.bottomEmployees : selectedInternal.lowEmployees) : [];
  const externalLowRows = useMemo(() => {
    if (!data) return [];
    const salaryGroups = new Map<string, { key: string; payType: string; title: string; basis: string; marketLow: number; employees: Array<{ id: string; name: string; pay: number }> }>();
    data.salaryEmployees.forEach((employee) => {
      if (employee.regularPay == null) return;
      const market = externalBaseRangeForEmployee(employee);
      if (!market || employee.regularPay >= market.min) return;
      const key = `Salary:${employee.jobTitle}`;
      const group = salaryGroups.get(key) ?? { key, payType: "Salary", title: employee.jobTitle, basis: "Annual Base Pay", marketLow: market.min, employees: [] };
      group.employees.push({ id: employee.id, name: employee.name, pay: employee.regularPay });
      salaryGroups.set(key, group);
    });
    const hourlyGroups = new Map<string, { key: string; payType: string; title: string; basis: string; marketLow: number; employees: Array<{ id: string; name: string; pay: number }> }>();
    data.hourlyEmployees.forEach((employee) => {
      const family = hourlyJobFamily(employee.jobTitle);
      const usesTotalPay = hourlyExternalBasis(employee.jobTitle).startsWith("Total Pay") && employee.grossPay != null;
      const market = usesTotalPay ? hourlyMarketTotalRanges[family] : hourlyMarketRateRanges[family];
      const pay = usesTotalPay ? employee.grossPay : employee.hourlyRate;
      if (!market || pay == null || pay >= market.min) return;
      const key = `Hourly:${employee.jobTitle}`;
      const group = hourlyGroups.get(key) ?? { key, payType: "Hourly", title: employee.jobTitle, basis: usesTotalPay ? "Annual Total Pay" : "Hourly Rate", marketLow: market.min, employees: [] };
      group.employees.push({ id: employee.id, name: employee.name, pay });
      hourlyGroups.set(key, group);
    });
    return [...salaryGroups.values(), ...hourlyGroups.values()].sort((a, b) => b.employees.length - a.employees.length || a.title.localeCompare(b.title));
  }, [data]);
  const selectedExternal = externalLowRows.find((row) => row.key === selectedExternalGroup);

  const downloadInternalPayReport = async () => {
    setDownloadingInternalReport(true);
    setInternalReportError("");
    try {
      const csvCell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
      const lines: Array<Array<string | number>> = [
        ["Royal Internal Base-Pay Consistency Report"],
        ["2026 Human Capital & Safety Annual Assessment"],
        [],
        ["Executive Summary"],
        ["Measure", "Result", "Review Standard"],
        ["Eligible employee records reviewed", internalEligible, "Only job titles with at least 5 employees and valid base-pay data are included."],
        ["Employees at or below same-title P10", internalBottom, "Primary review population; no aggregate percentage is presented."],
        ["Employees below same-title median", internalLow, "Distribution context only; no aggregate percentage is presented."],
        ["Pay measure", "Base pay", "Salary: regular annual pay. Hourly: hourly rate. Gross pay, commission, overtime, and bonus are excluded."],
        [],
        ["Position Review"],
        ["Pay Type", "Job Title", "Employees Reviewed", "P10 Threshold", "Employees at / below P10", "Actual Position Share", "Median", "Employees Below Median", "Below-Median Share"],
        ...internalRows.map((row) => [row.payType, row.title, row.employees, row.p10.toFixed(2), row.bottomEmployees.length, `${(row.bottomEmployees.length / row.employees * 100).toFixed(1)}%`, row.median.toFixed(2), row.lowEmployees.length, `${(row.lowEmployees.length / row.employees * 100).toFixed(1)}%`]),
        [],
        ["Employee Detail"],
        ["Pay Type", "Job Title", "Employee", "Base Pay", "P10 Threshold", "Median", "At / Below P10", "Below Median"],
        ...internalRows.flatMap((row) => {
          const bottomNames = new Set(row.bottomEmployees.map((employee) => employee.name));
          return row.lowEmployees.map((employee) => [row.payType, row.title, employee.name, employee.pay.toFixed(2), row.p10.toFixed(2), row.median.toFixed(2), bottomNames.has(employee.name) ? "Yes" : "No", "Yes"]);
        }),
      ];
      const csv = `\uFEFF${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}`;
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `Royal_Internal_Base_Pay_Consistency_Report_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setInternalReportError("The report could not be downloaded. Please refresh the page and try again.");
    } finally {
      setDownloadingInternalReport(false);
    }
  };

  if (!data && !error) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-slate-500">Loading Pay &amp; Workforce Structure…</div>;
  if (!data || !metrics) return <div className="grid min-h-[60vh] place-items-center text-sm font-bold text-rose-700">{error}</div>;

  return <div className="flex flex-col gap-7">
    <style>{`section[class*="border-amber-200"] div[class*="bg-rose-900"] > p:first-child, section[class*="border-amber-200"] div[class*="rounded-2xl"][class*="text-center"][class*="bg-white"] > p:first-child { display: none; }`}</style>
    <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-violet-950 via-indigo-950 to-slate-950 px-7 py-9 text-white shadow-xl">
      <Link className="inline-flex items-center gap-2 text-sm font-bold text-violet-200 hover:text-white" to={`/executive-intelligence/annual-assessment/2026${suffix}`}><ArrowLeft className="h-4 w-4" />Back to Annual Assessment</Link>
      <div className="mt-8 grid gap-7 lg:grid-cols-[1fr_auto] lg:items-end"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-cyan-300">2026 Human Capital &amp; Safety Annual Assessment</p><h1 className="mt-2 text-4xl font-black md:text-5xl">Pay &amp; Workforce Structure</h1><p className="mt-4 max-w-4xl text-base leading-7 text-slate-200">Royal’s pay structure is strong overall: Salary and Hourly classifications are generally consistent, same-position base pay is broadly aligned, and external-market review is concentrated on positions that fall below the applicable market low end. The principal development need is clearer career leveling for large technical and operational job populations.</p></div><div className="rounded-3xl border border-white/20 bg-white/10 px-8 py-6 text-center backdrop-blur"><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-200">2026 Final Score</p><p className="mt-2 text-6xl font-black">{score}</p><p className="mt-1 text-sm font-black text-violet-200">/ 100 · Strong</p></div></div>
    </section>

    <section><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-700">Assessment structure</p><h2 className="mt-1 text-2xl font-black text-slate-950">Four scoring components</h2><div className="mt-5 grid gap-4 lg:grid-cols-2">{components.map((item, index) => { const Icon = item.icon; return <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm" key={item.title}><div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Component {index + 1} · Weight {item.weight}%</p><h3 className="mt-1 text-xl font-black text-slate-950">{item.title}</h3></div><div className="flex items-center gap-3"><Icon className="h-6 w-6 text-violet-600" /><div className="text-right"><p className="text-3xl font-black text-violet-700">{item.score}</p><p className="text-[10px] font-black text-slate-400">/ 100</p></div></div></div><p className="mt-4 rounded-xl bg-violet-50 px-4 py-3 text-sm font-black leading-6 text-violet-950">{item.question}</p><p className="mt-4 text-sm leading-6 text-slate-600">{item.detail}</p></article>; })}</div></section>

    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">{[
      ["Employees reviewed", metrics.population], ["Salary / Hourly", `${metrics.salary} / ${metrics.hourly}`], ["External market aligned", metrics.externalAligned], ["External low review", metrics.externalLow], ["Internal low position", metrics.internalLow],
    ].map(([label, value]) => <div className="rounded-2xl border border-violet-100 bg-white p-5 shadow-sm" key={label}><p className="text-xs font-black uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-3xl font-black text-violet-900">{value}</p></div>)}</section>

    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm"><div className="bg-slate-950 px-7 py-6 text-white"><p className="text-xs font-black uppercase tracking-[0.15em] text-violet-300">Component 1 · FLSA consistency</p><h2 className="mt-1 text-2xl font-black">Exact Same Job Title Across Salary and Hourly</h2><p className="mt-2 text-sm leading-6 text-slate-300">These are the highest-priority reviews because employees share the same formal title but receive different overtime treatment. This is a review flag—not a conclusion that either classification is incorrect.</p></div><div className="overflow-x-auto"><table className="min-w-[1120px] w-full text-left text-sm"><thead className="bg-violet-50 text-xs uppercase tracking-wide text-violet-950"><tr><th className="px-5 py-3">Job Title</th><th className="px-5 py-3">Salary Employees</th><th className="px-5 py-3">Hourly Employees</th><th className="px-5 py-3">Recommendation</th></tr></thead><tbody className="divide-y divide-slate-100">{exactTitleRows.map((row) => <tr className="align-top" key={row.title}><td className="px-5 py-4 font-black text-slate-950">{row.title}</td><td className="px-5 py-4 font-semibold leading-6 text-slate-700">{row.salary.join(", ") || "None"}</td><td className="px-5 py-4 font-semibold leading-6 text-slate-700">{row.hourly.join(", ") || "None"}</td><td className="px-5 py-4 leading-6 text-slate-600">Conduct an employee-specific duties review. Confirm the Salary employee's exemption basis, primary duty, discretion or management authority, supervision scope where applicable, and retain a signed current job description.</td></tr>)}</tbody></table></div></section>

    <section className="overflow-hidden rounded-3xl border border-indigo-200 bg-white shadow-sm"><div className="bg-gradient-to-r from-indigo-950 via-violet-950 to-slate-950 px-7 py-6 text-white"><p className="text-xs font-black uppercase tracking-[0.15em] text-cyan-300">Component 2 · Job architecture &amp; career structure</p><h2 className="mt-1 text-2xl font-black">Large Job Populations Requiring Clear Levels</h2><p className="mt-2 max-w-5xl text-sm leading-6 text-slate-300">The issue is not the number of job titles alone. The review identifies large or strategically important populations where employees with materially different skill, independence, scope, or development responsibility may still be bundled together.</p></div><div className="overflow-x-auto"><table className="min-w-[1280px] w-full text-left text-sm"><thead className="bg-indigo-50 text-xs uppercase tracking-wide text-indigo-950"><tr><th className="px-5 py-3">Job Family</th><th className="px-5 py-3 text-center">Employees</th><th className="px-5 py-3">Current Titles</th><th className="px-5 py-3">Why Leveling Matters</th><th className="px-5 py-3">Recommended Career Structure</th><th className="px-5 py-3">Priority</th></tr></thead><tbody className="divide-y divide-indigo-100">{levelingRows.map((row) => <tr className="align-top" key={row.family}><td className="px-5 py-4 font-black text-slate-950">{row.family}</td><td className="px-5 py-4 text-center text-xl font-black text-indigo-800">{row.count}</td><td className="px-5 py-4 leading-6 text-slate-700">{row.currentTitles}</td><td className="px-5 py-4 leading-6 text-slate-600">{row.issue}</td><td className="px-5 py-4 font-bold leading-6 text-indigo-950">{row.levels}</td><td className="px-5 py-4"><span className={`rounded-full px-3 py-1 text-xs font-black ${row.priority === "Highest" ? "bg-rose-100 text-rose-900" : row.priority === "High" ? "bg-amber-100 text-amber-900" : "bg-indigo-100 text-indigo-900"}`}>{row.priority}</span></td></tr>)}</tbody></table></div><div className="border-t border-indigo-200 bg-indigo-50 px-7 py-5 text-sm leading-6 text-indigo-950"><strong>Recommendation:</strong> define advancement by demonstrated skill, work complexity, independence, quality and safety performance, and—only at the highest technical level—formal responsibility for developing other employees. Do not use tenure alone to assign a level.</div></section>

    <section className="overflow-hidden rounded-3xl border border-amber-200 bg-white shadow-sm"><div className="flex flex-wrap items-end justify-between gap-5 bg-amber-50 px-7 py-6"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-amber-800">Component 3 · Internal Base-Pay Consistency</p><h2 className="mt-1 text-2xl font-black text-slate-950">Same-Position Base-Pay Review</h2><p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">Bottom 10% is the primary focus. Below Median remains visible as distribution context. Only job titles with at least five employees and valid base-pay data are included; gross pay and variable earnings are excluded.</p><button className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-950 px-4 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-slate-950 disabled:cursor-wait disabled:bg-slate-400" disabled={downloadingInternalReport || internalRows.length === 0} onClick={() => void downloadInternalPayReport()} type="button"><Download className="h-4 w-4" />{downloadingInternalReport ? "Preparing Report…" : "Download Report"}</button>{internalReportError && <p className="mt-2 text-sm font-bold text-rose-700">{internalReportError}</p>}</div><div className="grid gap-3 sm:grid-cols-2"><div className="rounded-2xl bg-rose-900 px-6 py-4 text-center text-white shadow-sm"><p className="text-4xl font-black">{internalBottomShare.toFixed(1)}%</p><p className="mt-1 text-xs font-black uppercase tracking-wide text-rose-100">{internalBottom} of {internalEligible} at or below same-title P10</p></div><div className="rounded-2xl bg-white px-6 py-4 text-center shadow-sm"><p className="text-4xl font-black text-amber-900">{internalLowShare.toFixed(1)}%</p><p className="mt-1 text-xs font-black uppercase tracking-wide text-slate-500">{internalLow} of {internalEligible} below median</p></div></div></div><div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-sm"><thead className="bg-amber-950 text-xs uppercase tracking-wide text-white"><tr><th className="px-4 py-3">Pay Type</th><th className="px-4 py-3">Job Title</th><th className="px-4 py-3 text-right">Reviewed</th><th className="px-4 py-3 text-right">P10 Threshold</th><th className="px-4 py-3 text-right">Bottom 10%</th><th className="px-4 py-3 text-right">Actual Share</th><th className="px-4 py-3 text-right">Median</th><th className="px-4 py-3 text-right">Below Median</th></tr></thead><tbody className="divide-y divide-amber-100">{internalRows.map((row) => { const bottomShare = row.bottomEmployees.length / row.employees * 100; const medianShare = row.lowEmployees.length / row.employees * 100; const openList = (mode: "bottom10" | "belowMedian") => { setSelectedInternalGroup(row.key); setSelectedInternalMode(mode); }; return <tr className="hover:bg-amber-50" key={row.key}><td className="px-4 py-4 font-bold text-slate-700">{row.payType}</td><td className="px-4 py-4 font-black text-slate-950">{row.title}</td><td className="px-4 py-4 text-right font-bold">{row.employees}</td><td className="px-4 py-4 text-right font-black text-rose-800">{row.payType === "Hourly" ? hourlyMoney.format(row.p10) : money.format(row.p10)}</td><td className="px-4 py-4 text-right"><button className="font-black text-rose-800 underline decoration-rose-300 underline-offset-4" onClick={() => openList("bottom10")} type="button">{row.bottomEmployees.length}</button></td><td className="px-4 py-4 text-right"><button className="rounded-full bg-rose-100 px-3 py-1 font-black text-rose-900" onClick={() => openList("bottom10")} type="button">{bottomShare.toFixed(1)}%</button></td><td className="px-4 py-4 text-right font-black">{row.payType === "Hourly" ? hourlyMoney.format(row.median) : money.format(row.median)}</td><td className="px-4 py-4 text-right"><button className="text-xs font-black text-amber-800 underline decoration-amber-300 underline-offset-4" onClick={() => openList("belowMedian")} type="button">{row.lowEmployees.length} · {medianShare.toFixed(1)}%</button></td></tr>; })}</tbody></table></div><div className="border-t border-amber-200 bg-amber-50 px-7 py-4 text-xs font-bold leading-5 text-amber-950">For small eligible groups, the lowest one employee can represent more than 10% of the group. “Bottom 10%” therefore means at or below the calculated same-title 10th-percentile pay threshold—not exactly 10% of headcount.</div>{selectedInternal && <div className="border-t border-amber-200 bg-amber-50 px-7 py-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-wide text-amber-800">{selectedInternalMode === "bottom10" ? "Employees at or below the same-title P10 threshold" : "Employees below the same-title median"}</p><h3 className="mt-1 text-xl font-black text-slate-950">{selectedInternal.title} · {selectedInternal.payType}</h3></div><button className="rounded-lg bg-white px-3 py-2 text-xs font-black text-slate-600 shadow-sm" onClick={() => setSelectedInternalGroup("")} type="button">Close list</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{selectedInternalEmployees.map((employee) => <div className="rounded-xl bg-white p-4 shadow-sm" key={employee.name}><p className="font-black text-slate-950">{employee.name}</p><p className="mt-1 text-sm font-bold text-amber-800">{selectedInternal.payType === "Hourly" ? hourlyMoney.format(employee.pay) : money.format(employee.pay)}</p></div>)}</div></div>}</section>

    <section className="overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-5 bg-gradient-to-r from-emerald-950 to-teal-900 px-7 py-6 text-white"><div><p className="text-xs font-black uppercase tracking-wide text-emerald-200">Component 4 · External Market Alignment</p><h2 className="mt-2 text-2xl font-black">Positions Below External Market</h2><p className="mt-3 max-w-4xl text-sm leading-7 text-emerald-50">This review focuses only on positions with one or more employees below the applicable external market low end. Salary uses annual base pay. Hourly uses hourly rate, except commission-eligible technical roles that use total pay when available.</p></div><div className="grid grid-cols-2 gap-3"><div className="rounded-2xl bg-white/10 px-5 py-4 text-center"><p className="text-3xl font-black">{externalLowRows.length}</p><p className="text-[10px] font-black uppercase tracking-wide text-emerald-100">Job titles</p></div><div className="rounded-2xl bg-white/10 px-5 py-4 text-center"><p className="text-3xl font-black">{externalLowRows.reduce((sum, row) => sum + row.employees.length, 0)}</p><p className="text-[10px] font-black uppercase tracking-wide text-emerald-100">Employees</p></div></div></div>
      <div className="overflow-x-auto"><table className="min-w-[880px] w-full text-left text-sm"><thead className="bg-emerald-50 text-xs uppercase tracking-wide text-emerald-950"><tr><th className="px-5 py-3">Pay Type</th><th className="px-5 py-3">Job Title</th><th className="px-5 py-3">Comparison Basis</th><th className="px-5 py-3 text-right">Market Low End</th><th className="px-5 py-3 text-center">Employees Below Market</th></tr></thead><tbody className="divide-y divide-emerald-100">{externalLowRows.map((row) => <tr className="hover:bg-emerald-50/50" key={row.key}><td className="px-5 py-4 font-bold text-slate-600">{row.payType}</td><td className="px-5 py-4 font-black text-slate-950">{row.title}</td><td className="px-5 py-4 font-semibold text-emerald-800">{row.basis}</td><td className="px-5 py-4 text-right font-black">{row.basis === "Hourly Rate" ? hourlyMoney.format(row.marketLow) : money.format(row.marketLow)}</td><td className="px-5 py-4 text-center"><button className="rounded-full bg-rose-100 px-3 py-1 font-black text-rose-900 underline decoration-rose-300 underline-offset-4" onClick={() => setSelectedExternalGroup(row.key)} type="button">{row.employees.length}</button></td></tr>)}</tbody></table></div>
      {selectedExternal && <div className="border-t border-emerald-200 bg-emerald-50 px-7 py-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-wide text-emerald-700">Employees below the external market review threshold</p><h3 className="mt-1 text-xl font-black text-slate-950">{selectedExternal.title} · {selectedExternal.basis}</h3></div><button className="rounded-lg bg-white px-3 py-2 text-xs font-black text-slate-600 shadow-sm" onClick={() => setSelectedExternalGroup("")} type="button">Close list</button></div><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{selectedExternal.employees.map((employee) => <Link className="rounded-xl bg-white p-4 shadow-sm transition hover:ring-2 hover:ring-emerald-300" key={employee.id} to={selectedExternal.payType === "Salary" ? `/compensation-analysis/salary/employees/${employee.id}` : `/compensation-analysis/hourly/employees/${employee.id}`}><p className="font-black text-slate-950">{employee.name}</p><p className="mt-1 text-sm font-bold text-rose-800">{selectedExternal.basis === "Hourly Rate" ? hourlyMoney.format(employee.pay) : money.format(employee.pay)}</p></Link>)}</div></div>}
      <div className="border-t border-emerald-200 bg-slate-50 px-7 py-5"><p className="text-xs font-bold leading-5 text-slate-600">Employees are listed only when the applicable pay measure is below the external market low end. Click an employee count to review the affected employees and open their individual analysis.</p><Link className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white" to="/compensation-analysis">Open Compensation Analysis<ArrowRight className="h-4 w-4" /></Link></div>
    </section>

  </div>;
}
