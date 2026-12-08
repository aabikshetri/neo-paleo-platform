import FossilDepthResults from "./FossilDepthResults";
import { encodeCsv, fossilThresholds } from "./fossilResults";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  compareFossilToModern,
  getTaxaBySamples,
  type AnalogueResult,
} from "../../api/taxa";

type SampleRow = { sampleid?: number | null };
type AgeValue = { oldest: string; median: string; youngest: string };
type FossilSample = {
  key: string;
  sampleId: string;
  depth: string;
  ages: Record<string, AgeValue>;
  counts: Record<string, number>;
  percentages: Record<string, number>;
  total: number;
};
type FossilFile = { name: string; taxa: string[]; ageModels: string[]; samples: FossilSample[] };

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(field.trim());
      field = "";
    } else if (character === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") field += character;
  }
  if (field || row.length) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

function parseAge(value: string): AgeValue {
  const [oldest = "—", median = "—", youngest = "—"] = value.split("/").map((item) => item.trim() || "—");
  return { oldest, median, youngest };
}

function parseFossilFile(name: string, text: string): FossilFile {
  const rows = parseCsv(text);
  const depthRow = rows.find((row) => row[0]?.trim().toLowerCase() === "depth");
  const sampleIdRow = rows.find((row) => row[0]?.trim().toLowerCase() === "sample id");
  const teamRows = rows.filter((row) => row[1]?.trim().toUpperCase() === "TEAM" && row[0]?.trim());
  if (!depthRow || !teamRows.length) {
    throw new Error("This file does not contain a Depth row and TEAM taxon rows in the expected Neotoma format.");
  }
  const header = rows[0] ?? [];
  const sampleStart = header.findIndex((value, index) => index >= 4 && /^S?\d+$/i.test(value.trim()));
  if (sampleStart < 0) throw new Error("No Neotoma sample columns were found.");
  const firstTeamIndex = rows.indexOf(teamRows[0]);
  const ageRows = rows.slice(rows.indexOf(depthRow) + 1, firstTeamIndex).filter(
    (row) => row[0]?.trim() && row.slice(sampleStart).some((value) => value.includes("/")),
  );
  const ageModels = ageRows.map((row) => row[0].trim());
  const taxa = teamRows.map((row) => row[0].trim());
  const samples: FossilSample[] = [];
  for (let column = sampleStart; column < Math.max(...rows.map((row) => row.length)); column += 1) {
    const depth = depthRow[column]?.trim() ?? "";
    const sampleId = sampleIdRow?.[column]?.trim() || header[column]?.replace(/^S/i, "") || String(column - sampleStart + 1);
    if (!depth && !sampleIdRow?.[column] && !teamRows.some((row) => row[column]?.trim())) continue;
    const counts: Record<string, number> = {};
    for (const taxonRow of teamRows) {
      const value = Number(taxonRow[column]);
      counts[taxonRow[0].trim()] = Number.isFinite(value) && value > 0 ? value : 0;
    }
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const percentages = Object.fromEntries(
      Object.entries(counts).map(([taxon, count]) => [taxon, total > 0 ? count * 100 / total : 0]),
    );
    samples.push({
      key: `${sampleId}-${column}`,
      sampleId,
      depth,
      counts,
      percentages,
      total,
      ages: Object.fromEntries(ageRows.map((row) => [row[0].trim(), parseAge(row[column] ?? "")])),
    });
  }
  return { name, taxa, ageModels, samples };
}

function normalizedTaxon(value: string) {
  return value.toLowerCase().replace(/[-–—]/g, " ").replace(/\btype\b/g, "").replace(/\s+/g, " ").trim();
}

function suggestedMapping(fossilTaxon: string, modernTaxa: string[]) {
  const exact = modernTaxa.find((taxon) => normalizedTaxon(taxon) === normalizedTaxon(fossilTaxon));
  if (exact) return exact;
  return "";
}

function ModernTaxaPicker({ taxon, taxa, selected, mappings, onChange }: {
  taxon: string; taxa: string[]; selected: string[]; mappings: Record<string, string[]>;
  onChange: (selected: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const visible = taxa.filter(name => name.toLowerCase().includes(query.toLowerCase()));
  return <details className="modern-taxa-picker">
    <summary>{selected.length ? selected.join(" + ") : "Not mapped"}</summary>
    <div className="modern-taxa-options">
      <input aria-label={`Search modern taxa for ${taxon}`} placeholder="Search modern taxa…" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" onClick={() => onChange([])}>Clear selection</button>
      <div className="modern-taxa-checkboxes">
        {visible.map(name => {
          const owner = Object.entries(mappings).find(([other, names]) => other !== taxon && names.includes(name))?.[0];
          return <label key={name}>
            <input type="checkbox" checked={selected.includes(name)} disabled={Boolean(owner)}
              onChange={event => onChange(event.target.checked ? [...selected, name] : selected.filter(item => item !== name))} />
            <span>{name}{owner && <small> — linked to {owner}</small>}</span>
          </label>;
        })}
        {!visible.length && <p>No matching modern taxa.</p>}
      </div>
    </div>
  </details>;
}

export default function FossilAnalogueSearch({ rows, selectionToken }: {
  rows: SampleRow[];
  selectionToken?: string | null;
}) {
  const ids = useMemo(() => rows.flatMap((row) => row.sampleid == null ? [] : [row.sampleid]), [rows]);
  const [fossil, setFossil] = useState<FossilFile | null>(null);
  const [ageModel, setAgeModel] = useState("");
  const [modernTaxa, setModernTaxa] = useState<string[]>([]);
  const [mappings, setMappings] = useState<Record<string, string[]>>({});
  const [error, setError] = useState("");
  const [loadingTaxa, setLoadingTaxa] = useState(false);
  const [comparing, setComparing] = useState(false);

  const [storedCoreResults, setCoreResults] = useState<Array<{ sample: FossilSample; result: AnalogueResult }>>([]);
  const context = JSON.stringify([ids, selectionToken, mappings, fossil?.name]);
  const [resultContext, setResultContext] = useState("");
  const comparisonController = useRef<AbortController | null>(null);
  useEffect(() => () => comparisonController.current?.abort(), [context]);
  const coreResults = resultContext === context ? storedCoreResults : [];

  const frequencies = useMemo(() => Object.fromEntries(
    (fossil?.taxa ?? []).map(taxon => [
      taxon, fossil?.samples.filter(sample => sample.counts[taxon] > 0).length ?? 0,
    ]),
  ), [fossil]);
  const mappedTaxa = (fossil?.taxa ?? []).filter(taxon => mappings[taxon]?.length);
  const hasMappedAbundance = mappedTaxa.some(taxon => frequencies[taxon] > 0);

  const harmonizationCsv = useMemo(() => {
    if (!fossil) return "";
    const maxLinks = Math.max(0, ...Object.values(mappings).map(names => names.length));
    const columns = Array.from({ length: maxLinks }, (_, index) => index);
    const csv = encodeCsv([
      ["Fossil TEAM taxon", ...columns.map(index => `Modern taxon ${index + 1}`)],
      ...fossil.taxa.map(taxon => [taxon, ...columns.map(index => mappings[taxon]?.[index])]),
    ]);
    return `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  }, [fossil, mappings]);

  async function loadFile(file: File) {
    setError("");
    setCoreResults([]);
    setLoadingTaxa(true);
    try {
      const parsed = parseFossilFile(file.name, await file.text());
      const taxaRows = await getTaxaBySamples(ids, "taxon", 1000, selectionToken);
      const available: string[] = Array.from(new Set(
        (taxaRows as Array<{ lumped_taxon: string }>).map((row) => String(row.lumped_taxon))
          .filter((taxon: string) => taxon !== "Other"),
      )).sort();
      setModernTaxa(available);
      const used = new Set<string>();
      setMappings(Object.fromEntries(parsed.taxa.map(taxon => {
        const suggestion = suggestedMapping(taxon, available);
        const names = suggestion && !used.has(suggestion) ? [suggestion] : [];
        names.forEach(name => used.add(name));
        return [taxon, names];
      })));
      setFossil(parsed);
      setAgeModel(parsed.ageModels[0] ?? "");
    } catch (uploadError) {
      setFossil(null);
      setError(uploadError instanceof Error ? uploadError.message : "The fossil file could not be read.");
    } finally {
      setLoadingTaxa(false);
    }
  }

  async function compare() {
    if (!fossil || !hasMappedAbundance) return;
    const controller = new AbortController();
    comparisonController.current = controller;
    setResultContext(context);
    setComparing(true);
    setError("");
    setCoreResults([]);
    const completed: Array<{ sample: FossilSample; result: AnalogueResult }> = [];
    try {
      const samples = [...fossil.samples].sort((a, b) => {
        const aDepth = a.depth.trim() ? Number(a.depth) : NaN;
        const bDepth = b.depth.trim() ? Number(b.depth) : NaN;
        return (Number.isFinite(aDepth) ? aDepth : Infinity) - (Number.isFinite(bDepth) ? bDepth : Infinity);
      });
      for (const coreSample of samples) {
        const composition = mappedTaxa.map(taxon => ({
          taxon, percentage: coreSample.percentages[taxon], modern_taxa: mappings[taxon],
        }));
        const comparison = composition.some(item => item.percentage > 0)
          ? await compareFossilToModern(composition, ids, 10, selectionToken, controller.signal)
          : { error: "No mapped positive abundance", matches: [] };
        completed.push({ sample: coreSample, result: comparison });
      }
      if (!controller.signal.aborted) setCoreResults(completed);
    } catch {
      if (!controller.signal.aborted) setError("The comparison could not be completed. Please run it again.");
    } finally {
      setComparing(false);
    }
  }

  return (
    <section>
      <fieldset disabled={comparing} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <h2>Fossil-to-modern analogue comparison</h2>
      <p>Upload a Neotoma Explorer CSV, harmonize its TEAM taxa, and compare the entire core with the currently filtered modern dataset.</p>
      <label style={{ display: "block", marginTop: "16px" }}>
        <span style={{ display: "block", marginBottom: "5px", fontWeight: 600 }}>Neotoma fossil CSV</span>
        <input type="file" disabled={loadingTaxa} accept=".csv,text/csv" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void loadFile(file);
        }} />
      </label>
      {loadingTaxa && <p style={{ marginTop: "12px" }}>Reading fossil samples and loading modern taxa…</p>}
      {error && <p style={{ marginTop: "12px", color: "#dc2626" }}>{error}</p>}

      {fossil && (
        <>
          <div className="fossil-summary">
            <span><strong>{fossil.samples.length}</strong> core samples</span>
            <span><strong>{fossil.taxa.length}</strong> TEAM taxa</span>
            <span><strong>{modernTaxa.length}</strong> modern taxa available</span>
          </div>
          {fossil.ageModels.length > 0 && <div className="fossil-controls">
            <label>Age-depth model
              <select value={ageModel} onChange={(event) => setAgeModel(event.target.value)}>
                {fossil.ageModels.map((model) => <option key={model}>{model}</option>)}
              </select>
            </label>
          </div>}

          <h3>Taxonomic harmonizer</h3>
          <p>Select one or more equivalent modern names for each fossil TEAM taxon. Selected modern abundances are summed into one group before comparison. Name matches are suggested initially; review and add variants such as species and species-type where appropriate. Each modern name can belong to only one fossil group.</p>
          <p>Frequency is the number of core samples in which the taxon is present.</p>
          <a href={harmonizationCsv} download={`${fossil.name.replace(/\.csv$/i, "")}-harmonization.csv`}>Download harmonization CSV</a>
          <div className="fossil-harmonizer">
            <table className="analysis-table">
              <thead><tr><th>Fossil TEAM taxon</th><th>Frequency</th><th>Linked modern taxa</th></tr></thead>
              <tbody>{fossil.taxa.map(taxon => (
                <tr key={taxon}>
                  <td>{taxon}</td>
                  <td>{frequencies[taxon]}</td>
                  <td><ModernTaxaPicker taxon={taxon} taxa={modernTaxa} selected={mappings[taxon] ?? []} mappings={mappings}
                    onChange={names => setMappings(current => ({ ...current, [taxon]: names }))} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="fossil-compare-actions">
            <span>{mappedTaxa.length} of {fossil.taxa.length} taxa mapped</span>
            <button type="button" disabled={comparing || loadingTaxa || !hasMappedAbundance} onClick={() => void compare()}>
              {comparing ? "Comparing samples…" : "Compare entire core"}
            </button>
          </div>
          <p>Cumulative Bray–Curtis thresholds (Booth et al. 2025). {fossilThresholds.map(
            ({ label, cutoff }) => `${label} <${cutoff}`,
          ).join(" · ")}. Counts cover all eligible modern samples.</p>
          {coreResults.length > 0 && <div style={{ overflowX: "auto", marginTop: 18 }}>
            <h3>Modern analogue quality down-core — top 10</h3>
            <p>Ranked by the number of Good-or-better modern matches, highest first. Ties use shallower depth first. Plots and CSV downloads include all core depths.</p>
            <table className="analysis-table"><thead><tr><th>Depth (cm)</th><th>Sample</th><th>Median age</th>{fossilThresholds.map(({ key, label }) => <th key={key}>{label}</th>)}</tr></thead>
              <tbody>{[...coreResults].filter(row => !row.result.error && row.result.category_counts).sort((a, b) => {
                const count = (row: typeof a) => row.result.category_counts?.good ?? 0;
                return count(b) - count(a) || Number(a.sample.depth) - Number(b.sample.depth);
              }).slice(0, 10).map(({ sample: item, result: comparison }) => <tr key={item.key}>
                <td>{item.depth || "—"}</td><td>{item.sampleId}</td><td>{item.ages[ageModel]?.median ?? "—"}</td>
                {fossilThresholds.map(({ key }) => <td key={key}>{comparison.category_counts?.[key] ?? "—"}</td>)}
              </tr>)}</tbody>
            </table>
          </div>}
          {coreResults.length > 0 && <FossilDepthResults results={coreResults} taxa={fossil.taxa} ageModel={ageModel} fileName={fossil.name} />}
        </>
      )}
      </fieldset>
    </section>
  );
}
