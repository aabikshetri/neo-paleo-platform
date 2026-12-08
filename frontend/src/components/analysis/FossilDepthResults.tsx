import { lazy, Suspense, useState } from "react";
import type { AnalogueResult } from "../../api/taxa";
import { downloadCsv, fossilMatchLabels, fossilThresholds } from "./fossilResults";

const Plot = lazy(() => import("../visualization/PlotlyChart"));
type CoreSample = {
  key: string; sampleId: string; depth: string;
  ages: Record<string, { oldest: string; median: string; youngest: string }>;
  counts: Record<string, number>; percentages: Record<string, number>; total: number;
};
type CoreResult = { sample: CoreSample; result: AnalogueResult };
export default function FossilDepthResults({ results, taxa, ageModel, fileName }: {
  results: CoreResult[]; taxa: string[]; ageModel: string; fileName: string;
}) {
  const [variable, setVariable] = useState<"water_table_depth" | "pH">("water_table_depth");
  const [matchLimit, setMatchLimit] = useState(1);
  const [unit, setUnit] = useState("cm");
  const [selectedCategories, setSelectedCategories] = useState(fossilThresholds.map(({ key }) => key));
  const [axis, setAxis] = useState<"depth" | "age">("depth");
  const [taxaFilter, setTaxaFilter] = useState("all");
  const [matchThreshold, setMatchThreshold] = useState(10);
  const [qualityThreshold, setQualityThreshold] = useState("excellent");
  const useAge = axis === "age" && Boolean(ageModel);
  const axisLabel = useAge ? `Median age (${ageModel})` : "Fossil core depth (cm)";

  function coordinate(sample: CoreSample) {
    const value = useAge ? sample.ages[ageModel]?.median : sample.depth;
    return value?.trim() ? Number(value) : NaN;
  }

  const qualityResults = results.filter(({ result }) => !result.error && result.category_counts);
  const shownQuality = qualityResults.filter(({ sample }) => Number.isFinite(coordinate(sample)));
  const baseName = fileName.replace(/\.csv$/i, "");
  const rankedSamples = taxaFilter === "all" ? results : qualityResults.filter(({ result }) => {
    const count = result.category_counts?.[qualityThreshold];
    return count != null && (taxaFilter === "more" ? count > matchThreshold : count <= matchThreshold);
  });
  const ranked = taxa.map(taxon => ({
    taxon, count: rankedSamples.reduce((sum, { sample }) => sum + (sample.counts[taxon] ?? 0), 0),
  })).filter(item => item.count > 0).sort((a, b) => b.count - a.count || a.taxon.localeCompare(b.taxon)).slice(0, 10);
  const total = rankedSamples.reduce((sum, { sample }) => sum + sample.total, 0);
  const points = results.flatMap(({ sample, result }) => result.error ? [] : result.matches
    .filter(match => match.bray_curtis < Number(fossilThresholds[fossilThresholds.length - 1].cutoff))
    .slice(0, matchLimit).map((match, index) => ({ sample, match, rank: index + 1 })));
  const units = Array.from(new Set(points.filter(point => point.match.water_table_depth != null)
    .map(point => point.match.water_table_depth_units?.trim() || "Unspecified"))).sort();
  const selectedUnit = units.includes(unit) ? unit : units[0] ?? "Unspecified";
  const plotted = points.filter(({ sample, match }) => Number.isFinite(coordinate(sample))
    && match[variable] != null && Number.isFinite(match[variable])
    && (variable === "pH" || (match.water_table_depth_units?.trim() || "Unspecified") === selectedUnit));
  const yLabel = variable === "pH" ? "Modern analogue measured pH" : `Modern analogue measured WTD (${selectedUnit})`;

  function exportMeasurements() {
    downloadCsv(`${baseName}-modern-analogue-measurements.csv`, [
      ["fossil_sample_id", "depth_cm", "age_model", "median_age", "modern_rank", "modern_sample_id", "modern_site", "bray_curtis", "class", "measured_modern_pH", "measured_modern_WTD", "WTD_units", "plotted"],
      ...points.map(point => [point.sample.sampleId, point.sample.depth, ageModel, point.sample.ages[ageModel]?.median,
        point.rank, point.match.sampleid, point.match.sitename, point.match.bray_curtis, point.match.analogue_class,
        point.match.pH, point.match.water_table_depth, point.match.water_table_depth_units, plotted.includes(point)]),
    ]);
  }
  return <div style={{ marginTop: 24 }}>
    <label>X axis<select value={useAge ? "age" : "depth"} onChange={event => setAxis(event.target.value === "age" ? "age" : "depth")}>
      <option value="depth">Depth</option>
      <option value="age" disabled={!ageModel}>Age</option>
    </select></label>
    <h3>Analogue threshold counts by {useAge ? "age" : "depth"}</h3>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16, margin: "12px 0" }}>
      {fossilThresholds.map(({ key: category, label }) => <label key={category}><input type="checkbox" checked={selectedCategories.includes(category)}
        onChange={event => setSelectedCategories(current => event.target.checked ? [...current, category] : current.filter(value => value !== category))} /> {label}</label>)}
    </div>
    <p>Showing {shownQuality.length} core samples with analogue counts and a numeric {useAge ? "median age" : "depth"}.</p>
    <button type="button" onClick={() => downloadCsv(`${baseName}-selected-category-counts.csv`, [
      ["depth_cm", "fossil_sample_id", "age_model", "median_age", ...selectedCategories],
      ...qualityResults.map(({ sample, result }) => [sample.depth, sample.sampleId, ageModel, sample.ages[ageModel]?.median, ...selectedCategories.map(category => result.category_counts?.[category])]),
    ])}>Download selected category counts CSV</button>
    {selectedCategories.length > 0 && shownQuality.length > 0 ? <Suspense fallback={<p>Loading category plot…</p>}><Plot
      data={selectedCategories.map(category => ({ type: "scatter" as const, mode: "markers" as const, name: fossilThresholds.find(({ key }) => key === category)?.label,
        x: shownQuality.map(({ sample }) => coordinate(sample)), y: shownQuality.map(({ result }) => result.category_counts?.[category]),
        text: shownQuality.map(({ sample }) => `Fossil sample ${sample.sampleId}`),
        hovertemplate: `%{text}<br>${axisLabel} %{x}<br>Modern matches %{y}<extra>%{fullData.name}</extra>`, marker: { size: 7 },
      }))}
      layout={{ autosize: true, height: 420, paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: "#94a3b8" },
        xaxis: { title: { text: axisLabel } }, yaxis: { title: { text: "Number of modern matches" }, rangemode: "tozero" },
        margin: { l: 80, r: 25, t: 25, b: 65 }, legend: { orientation: "h" } }}
      config={{ responsive: true, displaylogo: false }} useResizeHandler style={{ width: "100%" }}
    /></Suspense> : <p>{selectedCategories.length ? "No analogue counts have a numeric value for the selected X axis." : "Select a threshold to plot."}</p>}

    <h3>Ten most abundant fossil taxa</h3>
    <div className="fossil-controls">
      <label>Fossil samples<select value={taxaFilter} onChange={event => setTaxaFilter(event.target.value)}>
        <option value="all">Entire core</option>
        <option value="more">More than</option>
        <option value="at-most">At most</option>
      </select></label>
      {taxaFilter !== "all" && <>
        <label>Number of modern analogues<select value={matchThreshold} onChange={event => setMatchThreshold(Number(event.target.value))}>
          {[0, 10, 50, 100].map(count => <option key={count} value={count}>{count}</option>)}
        </select></label>
        <label>Analogue quality<select value={qualityThreshold} onChange={event => setQualityThreshold(event.target.value)}>
          {fossilThresholds.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </>}
    </div>
    {ranked.length > 0 ? <>
    <p>Ranked by summed raw counts across {rankedSamples.length} selected fossil samples. Percentages use their combined count.</p>
    <button type="button" onClick={() => downloadCsv(`${baseName}-top-10-taxa.csv`, [
      ["rank", "fossil_taxon", "total_count", "percent_of_selected_count"],
      ...ranked.map((item, index) => [index + 1, item.taxon, item.count, total ? item.count * 100 / total : 0]),
    ])}>Download top 10 taxa CSV</button>
    <table className="analysis-table"><thead><tr><th>Rank</th><th>Fossil taxon</th><th>Total count</th><th>Percent</th></tr></thead>
      <tbody>{ranked.map((item, index) => <tr key={item.taxon}><td>{index + 1}</td><td>{item.taxon}</td><td>{item.count.toLocaleString()}</td><td>{(total ? item.count * 100 / total : 0).toFixed(2)}%</td></tr>)}</tbody>
    </table>
    </> : <p>{rankedSamples.length ? "The selected fossil samples contain no counted taxa." : "No fossil samples meet the selected analogue filter."}</p>}
    {results.length > 0 && <>
      <h3>Modern analogue environments by fossil {useAge ? "age" : "depth"}</h3>
      <p>Each point shows measured modern WTD or pH. Matches are ranked by lowest Bray–Curtis dissimilarity and must meet the Possible threshold.</p>
      <div className="fossil-controls">
        <label>Y axis<select value={variable} onChange={event => setVariable(event.target.value as typeof variable)}><option value="water_table_depth">Measured modern WTD</option><option value="pH">Measured modern pH</option></select></label>
        <label>Modern matches per fossil sample<select value={matchLimit} onChange={event => setMatchLimit(Number(event.target.value))}><option value={1}>Closest match</option><option value={5}>Closest 5 matches</option><option value={10}>Closest 10 matches</option></select></label>
        {variable === "water_table_depth" && <label>WTD units<select value={selectedUnit} onChange={event => setUnit(event.target.value)}>{units.map(value => <option key={value}>{value}</option>)}</select></label>}
      </div>
      <p>{plotted.length.toLocaleString()} measurements plotted across {new Set(plotted.map(point => point.sample.key)).size} of {results.length} fossil samples. The plot requires a numeric {useAge ? "median age" : "depth"} and a measured value. WTD units are plotted separately.</p>
      <button type="button" onClick={exportMeasurements}>Download analogue measurements CSV</button>
      <button type="button" style={{ marginLeft: 8 }} onClick={() => downloadCsv(`${baseName}-analogue-quality-by-depth.csv`, [
        ["depth_cm", "fossil_sample_id", "age_model", "median_age", ...fossilThresholds.map(({ key }) => key), "error"],
        ...results.map(({ sample, result }) => [sample.depth, sample.sampleId, ageModel, sample.ages[ageModel]?.median, ...fossilThresholds.map(({ key }) => result.category_counts?.[key]), result.error]),
      ])}>Download depth results CSV</button>
      {plotted.length ? <Suspense fallback={<p>Loading depth plot…</p>}><Plot
        data={fossilThresholds.flatMap(({ key: category }) => {
          const group = plotted.filter(point => point.match.analogue_class === category);
          if (!group.length) return [];
          return [{ type: "scatter" as const, mode: "markers" as const, name: fossilMatchLabels[category],
            x: group.map(point => coordinate(point.sample)), y: group.map(point => point.match[variable]),
            text: group.map(point => `Fossil ${point.sample.sampleId} · Modern ${point.match.sampleid} · Rank ${point.rank} · Bray–Curtis ${point.match.bray_curtis.toFixed(3)}`),
            hovertemplate: `%{text}<br>${axisLabel} %{x}<br>Measured value %{y}<extra>%{fullData.name}</extra>`, marker: { size: 8, opacity: .7 },
          }];
        })}
        layout={{ autosize: true, height: 440, paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: "#94a3b8" },
          xaxis: { title: { text: axisLabel } }, yaxis: { title: { text: yLabel } }, margin: { l: 85, r: 25, t: 25, b: 65 }, legend: { orientation: "h" } }}
        config={{ responsive: true, displaylogo: false }} useResizeHandler style={{ width: "100%" }}
      /></Suspense> : <p>No qualifying measurements are available for the selected axes and units.</p>}
    </>}
  </div>;
}
